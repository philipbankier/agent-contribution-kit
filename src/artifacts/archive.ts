import { constants, fstat, open as openCallback, close as closeCallback, type BigIntStats } from 'node:fs';
import { lstat, mkdir, open, readdir, rm } from 'node:fs/promises';
import { dirname, isAbsolute, join, relative, resolve } from 'node:path';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { createHash } from 'node:crypto';
import yazl from 'yazl';
import yauzl from 'yauzl';
import { ContributeError } from '../shared/errors.js';
import { ARTIFACT_LIMITS, type ArchiveEntryDigest, type ArchiveOptions, type ArchiveResult, type ExtractionResult } from './types.js';
import { absent, checkAbort, fail, integer, publishExclusive, regularFile, removeIfPresent, sameFile, temporaryFile, unchanged, writeAll } from './internal.js';
import { hashFile, readRange } from './files.js';
import { assertAllowedRoot, PathInventory, validateArchivePath } from './paths.js';

interface Limits {entries:number;expanded:number;archive:number;metadata:number}
function limits(options:ArchiveOptions):Limits {
  return {
    entries:integer(options.maxEntries??ARTIFACT_LIMITS.maxArchiveEntries,'maxEntries'),
    expanded:integer(options.maxExpandedBytes??ARTIFACT_LIMITS.totalBytes,'maxExpandedBytes'),
    archive:integer(options.maxArchiveBytes??ARTIFACT_LIMITS.totalBytes,'maxArchiveBytes'),
    metadata:integer(options.maxMetadataBytes??ARTIFACT_LIMITS.maxMetadataBytes,'maxMetadataBytes'),
  };
}
interface SourceEntry {path:string;directory:boolean;stats:BigIntStats}
async function inventory(root:string,options:ArchiveOptions):Promise<SourceEntry[]> {
  const lim=limits(options);const rootInfo=await lstat(root,{bigint:true});
  if(!rootInfo.isDirectory()||rootInfo.isSymbolicLink())fail('UNSAFE_FILE','An archive source must be a real directory.');
  const result:SourceEntry[]=[];const paths=new PathInventory();let expanded=0,metadata=0;
  async function visit(directory:string,prefix:string):Promise<void> {
    checkAbort(options.signal);
    const items=await readdir(directory,{withFileTypes:true});items.sort((a,b)=>a.name<b.name?-1:a.name>b.name?1:0);
    for(const item of items) {
      const path=prefix?`${prefix}/${item.name}`:item.name;
      const info=await lstat(join(directory,item.name),{bigint:true});
      if(info.isSymbolicLink()||(!info.isDirectory()&&!info.isFile()))fail('UNSAFE_FILE','Source archives cannot contain links or special files.');
      const normalized=validateArchivePath(path,info.isDirectory());assertAllowedRoot(normalized,info.isDirectory(),options.allowedRoots);paths.add(normalized,info.isDirectory());
      if(result.length>=lim.entries)fail('ARCHIVE_ENTRY_LIMIT','The archive has too many entries.');
      metadata+=Buffer.byteLength(path)+64;if(metadata>lim.metadata)fail('ARCHIVE_METADATA_LIMIT','Archive path metadata exceeds its ceiling.');
      if(info.size>BigInt(Number.MAX_SAFE_INTEGER))fail('SIZE_LIMIT','An archive member exceeds supported sizes.');
      if(info.isFile()){expanded+=Number(info.size);if(!Number.isSafeInteger(expanded)||expanded>lim.expanded)fail('ARCHIVE_SIZE_LIMIT','Expanded archive bytes exceed their ceiling.');}
      result.push({path:normalized,directory:info.isDirectory(),stats:info});
      if(info.isDirectory())await visit(join(directory,item.name),normalized);
    }
  }
  await visit(root,'');return result;
}

/** Produces a ZIP64 archive without following links or repairing source content. */
export async function createArchive(sourceDirectory:string,destination:string,options:ArchiveOptions={}):Promise<ArchiveResult> {
  const lim=limits(options);const root=resolve(sourceDirectory);const output=resolve(destination);
  const rel=relative(root,output);
  if(!rel||(!rel.startsWith(`..${process.platform==='win32'?'\\':'/'}`)&&rel!=='..'&&!isAbsolute(rel)))fail('UNSAFE_PATH','The archive destination must be outside its source tree.');
  await absent(output);const sources=await inventory(root,options);const temp=await temporaryFile(output);
  const zip=new yazl.ZipFile();const outputStream=zip.outputStream as Readable;
  const active=new Set<Readable>();const files:ArchiveEntryDigest[]=[];let outputBytes=0;let expanded=0;
  const hash=createHash('sha256');
  const abort=()=>{const error=new Error('Archive operation interrupted');for(const stream of active)stream.destroy(error);outputStream.destroy(error);};
  options.signal?.addEventListener('abort',abort,{once:true});
  const onZipError=(error:Error)=>outputStream.destroy(error);zip.on('error',onZipError);
  // Attach the consumer before feeding lazily opened streams; it always bounds emitted bytes.
  const writing=(async()=>{
    for await(const bytes of outputStream) {
      checkAbort(options.signal);const chunk=Buffer.isBuffer(bytes)?bytes:Buffer.from(bytes);
      outputBytes+=chunk.length;if(outputBytes>lim.archive)fail('ARCHIVE_SIZE_LIMIT','The archive exceeds its compressed byte ceiling.');
      hash.update(chunk);await writeAll(temp.handle,chunk);
    }
  })();
  // Mark a rejection handled while producers are being registered.
  void writing.catch(()=>undefined);
  try {
    for(const source of sources) {
      checkAbort(options.signal);
      if(source.directory)zip.addEmptyDirectory(source.path,{mtime:new Date('2026-01-01T00:00:00Z'),mode:0o40755});
      else zip.addReadStreamLazy(source.path,{
        size:Number(source.stats.size),compress:options.compress??false,forceZip64Format:true,
        mtime:new Date('2026-01-01T00:00:00Z'),mode:(source.stats.mode&0o111n)?0o100755:0o100644,
      },callback=>{
        (async()=>{
          if(outputStream.destroyed)fail('TRANSFER_INTERRUPTED','Archive creation was interrupted.',5);
          const path=join(root,source.path);const opened=await regularFile(path);
          if(outputStream.destroyed){await opened.handle.close();fail('TRANSFER_INTERRUPTED','Archive creation was interrupted.',5);}
          if(!sameFile(opened.before,source.stats)){await opened.handle.close();fail('SOURCE_CHANGED','An archive input changed after inventory.',7);}
          const stream=Readable.from((async function*(){
            const memberHash=createHash('sha256');
            try {
              for await(const bytes of readRange(opened.handle,0,Number(source.stats.size),options.signal)){memberHash.update(bytes);yield bytes;}
              await unchanged(path,opened.handle,opened.before);
              files.push({path:source.path,size_bytes:Number(source.stats.size),sha256:memberHash.digest('hex')});expanded+=Number(source.stats.size);
              await options.onEntry?.(source.path);
            } finally {await opened.handle.close();}
          })());
          stream.on('error',error=>zip.emit('error',error));
          active.add(stream);stream.once('close',()=>active.delete(stream));callback(null,stream);
        })().catch(error=>callback(error,Readable.from([])));
      });
    }
    zip.end({forceZip64Format:true,comment:''});await writing;checkAbort(options.signal);
    const after=await inventory(root,options);
    if(after.length!==sources.length || after.some((entry,index)=>entry.path!==sources[index]?.path||!sameFile(entry.stats,sources[index]!.stats)))fail('SOURCE_CHANGED','The source tree changed while the archive was created.',7);
    await temp.handle.sync();await temp.handle.close();await publishExclusive(temp.path,output);
    return {path:output,size_bytes:outputBytes,sha256:hash.digest('hex'),entries:sources.length,expanded_size_bytes:expanded,files};
  } catch(error) {
    for(const stream of active)stream.destroy();outputStream.destroy();await writing.catch(()=>undefined);checkAbort(options.signal);throw error;
  } finally {
    options.signal?.removeEventListener('abort',abort);
    await temp.handle.close().catch(()=>undefined);await removeIfPresent(temp.path);
  }
}

const crcTable=Uint32Array.from({length:256},(_,value)=>{
  let crc=value;for(let i=0;i<8;i++)crc=(crc&1)?0xedb88320^(crc>>>1):crc>>>1;return crc>>>0;
});
function crcUpdate(crc:number,bytes:Uint8Array):number {
  for(const byte of bytes)crc=crcTable[(crc^byte)&0xff]!^(crc>>>8);return crc;
}
async function descriptorStats(fd:number):Promise<BigIntStats> {
  return new Promise((resolve,reject)=>fstat(fd,{bigint:true},(error,stats)=>error?reject(error):resolve(stats)));
}
async function openZip(path:string,lim:Limits):Promise<{zip:yauzl.ZipFile;fd:number;before:BigIntStats}> {
  const before=await lstat(path,{bigint:true});
  if(!before.isFile()||before.isSymbolicLink())fail('UNSAFE_FILE','The archive must be a regular file.');
  if(before.size>BigInt(lim.archive))fail('ARCHIVE_SIZE_LIMIT','The archive exceeds its compressed byte ceiling.');
  const fd=await new Promise<number>((resolve,reject)=>openCallback(path,constants.O_RDONLY|(constants.O_NOFOLLOW??0)|(constants.O_NONBLOCK??0),(error,fd)=>error?reject(error):resolve(fd)));
  try {
    if(!sameFile(before,await descriptorStats(fd)))fail('SOURCE_CHANGED','The archive changed while opening.',7);
    const zip=await new Promise<yauzl.ZipFile>((resolve,reject)=>yauzl.fromFd(fd,{autoClose:false,lazyEntries:true,decodeStrings:true,validateEntrySizes:true,strictFileNames:true},(error,zip)=>error?reject(error):resolve(zip)));
    return {zip,fd,before};
  } catch(error) {await new Promise<void>(resolve=>closeCallback(fd,()=>resolve()));throw error;}
}
interface PlannedEntry {entry:yauzl.Entry;path:string;directory:boolean}
async function scan(zip:yauzl.ZipFile,options:ArchiveOptions):Promise<PlannedEntry[]> {
  const lim=limits(options);if(zip.entryCount>lim.entries)fail('ARCHIVE_ENTRY_LIMIT','The archive has too many entries.');
  let expanded=0,metadata=Buffer.byteLength(zip.comment),extraFields=0;const paths=new PathInventory();const entries:PlannedEntry[]=[];
  return new Promise((resolve,reject)=>{
    const cleanup=()=>{zip.removeListener('entry',onEntry);zip.removeListener('end',onEnd);zip.removeListener('error',onError);};
    const onError=(error:Error)=>{cleanup();reject(error);};
    const onEnd=()=>{cleanup();resolve(entries);};
    const onEntry=(entry:yauzl.Entry)=>{
      try {
        checkAbort(options.signal);
        if(entries.length>=lim.entries)fail('ARCHIVE_ENTRY_LIMIT','The archive has too many entries.');
        if(entry.isEncrypted()||(entry.generalPurposeBitFlag&0x40)!==0)fail('ARCHIVE_ENCRYPTED','Encrypted archive entries are unsupported.');
        if(entry.compressionMethod!==0&&entry.compressionMethod!==8)fail('ARCHIVE_COMPRESSION','The archive uses unsupported compression.');
        integer(entry.uncompressedSize,'expanded entry bytes');integer(entry.compressedSize,'compressed entry bytes');
        const mode=(entry.externalFileAttributes>>>16)&0xffff;const type=mode&0o170000;
        const directory=entry.fileName.endsWith('/');
        if(type!==0&&type!==(directory?0o040000:0o100000))fail('ARCHIVE_SPECIAL_FILE','Archive links and special files are forbidden.');
        if((entry.externalFileAttributes&0x10)!==0&&!directory)fail('ARCHIVE_SPECIAL_FILE','An archive directory has an inconsistent path.');
        if(directory&&(entry.uncompressedSize!==0||entry.compressedSize!==0))fail('ARCHIVE_SPECIAL_FILE','Directory entries must have no payload.');
        const path=validateArchivePath(entry.fileName,directory);assertAllowedRoot(path,directory,options.allowedRoots);paths.add(path,directory);
        extraFields+=entry.extraFields.length;
        if(entry.extraFields.length>64||extraFields>200_000)fail('ARCHIVE_METADATA_LIMIT','Archive extra-field metadata exceeds its structural ceiling.');
        metadata+=entry.fileNameLength+entry.extraFieldLength+entry.fileCommentLength+46;
        if(metadata>lim.metadata)fail('ARCHIVE_METADATA_LIMIT','Archive metadata exceeds its ceiling.');
        expanded+=entry.uncompressedSize;if(!Number.isSafeInteger(expanded)||expanded>lim.expanded)fail('ARCHIVE_SIZE_LIMIT','Expanded archive bytes exceed their ceiling.');
        entries.push({entry,path,directory});zip.readEntry();
      } catch(error){cleanup();reject(error);}
    };
    zip.on('entry',onEntry);zip.once('end',onEnd);zip.once('error',onError);zip.readEntry();
  });
}

/** Extracts data only into a newly created private directory; never executes members. */
export async function extractArchive(archive:string,destination:string,options:ArchiveOptions={}):Promise<ExtractionResult> {
  const lim=limits(options);checkAbort(options.signal);await absent(destination);
  const source=await openZip(archive,lim);const files:ArchiveEntryDigest[]=[];let expanded=0;
  let created:BigIntStats|undefined;let active:Readable|undefined;let zipError:Error|undefined;
  const permanentError=(error:Error)=>{zipError=error;active?.destroy(error);};source.zip.on('error',permanentError);
  const abort=()=>active?.destroy(new Error('Archive operation interrupted'));options.signal?.addEventListener('abort',abort,{once:true});
  try {
    // All declared paths, types and resource ceilings are validated before any output is written.
    const planned=await scan(source.zip,options);checkAbort(options.signal);
    await mkdir(destination,{mode:0o700});created=await lstat(destination,{bigint:true});
    for(const {entry,path,directory} of planned) {
      checkAbort(options.signal);if(zipError)throw zipError;
      const target=join(destination,path);
      if(directory){await mkdir(target,{recursive:true,mode:0o700});continue;}
      await mkdir(dirname(target),{recursive:true,mode:0o700});
      const output=await open(target,constants.O_WRONLY|constants.O_CREAT|constants.O_EXCL|(constants.O_NOFOLLOW??0),0o600);
      try {
        active=await new Promise<Readable>((resolve,reject)=>source.zip.openReadStream(entry,(error,stream)=>error?reject(error):resolve(stream)));
        const hash=createHash('sha256');let size=0,crc=0xffffffff;
        for await(const data of active) {
          checkAbort(options.signal);const bytes=Buffer.isBuffer(data)?data:Buffer.from(data);
          size+=bytes.length;expanded+=bytes.length;
          if(size>entry.uncompressedSize||expanded>lim.expanded)fail('ARCHIVE_SIZE_LIMIT','Actual decompressed bytes exceed the declared ceiling.');
          hash.update(bytes);crc=crcUpdate(crc,bytes);await writeAll(output,bytes);
        }
        if(size!==entry.uncompressedSize || ((crc^0xffffffff)>>>0)!==entry.crc32)fail('ARCHIVE_INTEGRITY','An archive member failed its byte length or CRC check.');
        await output.sync();files.push({path,size_bytes:size,sha256:hash.digest('hex')});await options.onEntry?.(path);
      } finally {active?.destroy();active=undefined;await output.close();}
    }
    checkAbort(options.signal);if(zipError)throw zipError;
    const [after,atPath]=await Promise.all([descriptorStats(source.fd),lstat(archive,{bigint:true})]);
    if(!sameFile(source.before,after)||!sameFile(source.before,atPath))fail('SOURCE_CHANGED','The archive changed during extraction.',7);
    return {path:resolve(destination),entries:planned.length,expanded_size_bytes:expanded,files};
  } catch(error) {
    active?.destroy();
    if(created) {
      const current=await lstat(destination,{bigint:true}).catch(()=>undefined);
      if(current && current.dev===created.dev && current.ino===created.ino)await rm(destination,{recursive:true,force:true});
    }
    checkAbort(options.signal);
    if(error instanceof ContributeError)throw error;
    throw new ContributeError('ARCHIVE_INVALID','The archive is malformed or could not be fully extracted.',8,'Inspect the declared archive and available disk space before retrying.');
  } finally {
    options.signal?.removeEventListener('abort',abort);
    await new Promise<void>(resolve=>{if(!source.zip.isOpen){resolve();return;}source.zip.once('close',resolve);source.zip.close();});
    source.zip.removeListener('error',permanentError);
  }
}
