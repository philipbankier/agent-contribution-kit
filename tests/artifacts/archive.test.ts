import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, writeFile, readFile, rm, stat, symlink, readdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { crc32, deflateRawSync } from 'node:zlib';
import { createArchive, extractArchive, validateArchivePath } from '../../src/artifacts/index.js';
async function temp(t:test.TestContext){const p=await mkdtemp(join(tmpdir(),'archive-test-'));t.after(()=>rm(p,{recursive:true,force:true}));return p;}
const code=(expected:string)=>(error:unknown)=>{assert.equal((error as {code?:string}).code,expected);return true;};
interface Entry {name:string;data?:Buffer;mode?:number;method?:number;crc?:number;declaredSize?:number;flags?:number}
/** Independent fixture writer intentionally permits illegal paths/types and corrupt metadata. */
function zipFixture(entries:Entry[]):Buffer {
 const locals:Buffer[]=[],centrals:Buffer[]=[];let offset=0;
 for(const e of entries){
  const name=Buffer.from(e.name);const data=e.data??Buffer.alloc(0);const method=e.method??0;const bytes=method===8?deflateRawSync(data):data;const crc=e.crc??crc32(data);const size=e.declaredSize??data.length;
  const local=Buffer.alloc(30);local.writeUInt32LE(0x04034b50,0);local.writeUInt16LE(20,4);local.writeUInt16LE(e.flags??0x800,6);local.writeUInt16LE(method,8);local.writeUInt32LE(crc,14);local.writeUInt32LE(bytes.length,18);local.writeUInt32LE(size,22);local.writeUInt16LE(name.length,26);
  locals.push(local,name,bytes);
  const central=Buffer.alloc(46);central.writeUInt32LE(0x02014b50,0);central.writeUInt16LE((3<<8)|20,4);central.writeUInt16LE(20,6);central.writeUInt16LE(e.flags??0x800,8);central.writeUInt16LE(method,10);central.writeUInt32LE(crc,16);central.writeUInt32LE(bytes.length,20);central.writeUInt32LE(size,24);central.writeUInt16LE(name.length,28);central.writeUInt32LE(((e.mode??0o100644)<<16)>>>0,38);central.writeUInt32LE(offset,42);
  centrals.push(central,name);offset+=local.length+name.length+bytes.length;
 }
 const centralBytes=Buffer.concat(centrals);const end=Buffer.alloc(22);end.writeUInt32LE(0x06054b50,0);end.writeUInt16LE(entries.length,8);end.writeUInt16LE(entries.length,10);end.writeUInt32LE(centralBytes.length,12);end.writeUInt32LE(offset,16);return Buffer.concat([...locals,centralBytes,end]);
}
async function rejectZip(t:test.TestContext,entries:Entry[],options:Parameters<typeof extractArchive>[2],expected?:string){
 const p=await temp(t);const archive=join(p,'test.zip');await writeFile(archive,zipFixture(entries));
 if(expected)await assert.rejects(extractArchive(archive,join(p,'out'),options),code(expected));else await assert.rejects(extractArchive(archive,join(p,'out'),options));await assert.rejects(stat(join(p,'out')),{code:'ENOENT'});
}

test('ZIP64 round trip preserves source files and extracts as data only',async t=>{
 const p=await temp(t);const source=join(p,'source');await mkdir(join(source,'assets'),{recursive:true});await mkdir(join(source,'empty'));
 await writeFile(join(source,'assets','name.txt'),'hello \u03b1');await writeFile(join(source,'run.sh'),'#!/bin/sh\ntouch escaped\n',{mode:0o755});
 const built=await createArchive(source,join(p,'bundle.zip'),{compress:true});assert.equal(built.entries,4);assert.equal(built.files.length,2);
 const zip=await readFile(built.path);assert.ok(zip.includes(Buffer.from([0x50,0x4b,0x06,0x06])),'ZIP64 end record present');
 const unpack=await extractArchive(built.path,join(p,'unpacked'));assert.equal(unpack.expanded_size_bytes,built.expanded_size_bytes);
 assert.equal(await readFile(join(unpack.path,'assets','name.txt'),'utf8'),'hello \u03b1');assert.equal((await stat(join(unpack.path,'run.sh'))).mode&0o111,0);
 assert.equal((await stat(join(unpack.path,'empty'))).isDirectory(),true);await assert.rejects(stat(join(p,'escaped')),{code:'ENOENT'});
});
test('valid stored and deflated fixtures pass under exact declared limits',async t=>{
 const p=await temp(t);const archive=join(p,'ok.zip');await writeFile(archive,zipFixture([{name:'source/a',data:Buffer.from('abcd')},{name:'source/b',data:Buffer.from('efgh'),method:8}]));
 const result=await extractArchive(archive,join(p,'out'),{maxEntries:2,maxExpandedBytes:8,allowedRoots:['source']});assert.equal(result.expanded_size_bytes,8);assert.equal(result.files.length,2);
});
for(const path of ['../escaped','/absolute','C:/windows','a\\b','a/../b','a//b','CON.txt','x/NUL','x<y','x>y','x"y','x|y','x?y','x*y','trailing.','a /b','x\u0000y','e\u0301.txt']){
 test(`reject unsafe archive path ${JSON.stringify(path)}`,async t=>{assert.throws(()=>validateArchivePath(path));await rejectZip(t,[{name:path,data:Buffer.from('x')}],{});});
}
test('reject symlink, device and FIFO archive entries',async t=>{
 for(const mode of [0o120777,0o020666,0o060666,0o010666])await rejectZip(t,[{name:'entry',data:Buffer.from('payload'),mode}],{},'ARCHIVE_SPECIAL_FILE');
});
test('reject duplicate, case-colliding and file-directory aliases before writing',async t=>{
 for(const names of [['same','same'],['Foo/a','foo/b'],['file','file/child']])await rejectZip(t,names.map(name=>({name,data:Buffer.from('x')})),{},'PATH_COLLISION');
});
test('declared byte, entry, root and metadata ceilings reject otherwise valid fixtures',async t=>{
 const entries=[{name:'source/first',data:Buffer.from('abcd')},{name:'source/second',data:Buffer.from('efgh')}];
 await rejectZip(t,entries,{maxExpandedBytes:7},'ARCHIVE_SIZE_LIMIT');await rejectZip(t,entries,{maxEntries:1},'ARCHIVE_ENTRY_LIMIT');
 await rejectZip(t,entries,{allowedRoots:['other']},'UNEXPECTED_ROOT');await rejectZip(t,entries,{maxMetadataBytes:1},'ARCHIVE_METADATA_LIMIT');
});
test('CRC corruption and expansion beyond declared bytes are rejected and disposable output removed',async t=>{
 await rejectZip(t,[{name:'crc',data:Buffer.from('hello'),crc:0}],{},'ARCHIVE_INTEGRITY');
 await rejectZip(t,[{name:'bomb',data:Buffer.alloc(1024*1024,0),method:8,declaredSize:1}],{maxExpandedBytes:100});
});
test('encryption, unsupported compression and HTML pretending to be an archive fail',async t=>{
 await rejectZip(t,[{name:'encrypted',flags:0x801,data:Buffer.alloc(12),declaredSize:0}],{},'ARCHIVE_ENCRYPTED');await rejectZip(t,[{name:'unsupported',method:99}],{},'ARCHIVE_COMPRESSION');
 const p=await temp(t);await writeFile(join(p,'not.zip'),'<html>not a zip</html>');await assert.rejects(extractArchive(join(p,'not.zip'),join(p,'out')));await assert.rejects(stat(join(p,'out')),{code:'ENOENT'});
});
test('archive creation rejects links, modified inputs, unsafe destination and excessive expansion',async t=>{
 const p=await temp(t);const source=join(p,'source');await mkdir(source);await writeFile(join(source,'file'),'original');
 await assert.rejects(createArchive(source,join(source,'inside.zip')),code('UNSAFE_PATH'));
 await assert.rejects(createArchive(source,join(p,'big.zip'),{maxExpandedBytes:1}),code('ARCHIVE_SIZE_LIMIT'));
 await assert.rejects(createArchive(source,join(p,'changed.zip'),{onEntry:async()=>{await writeFile(join(source,'late'),'added');}}),code('SOURCE_CHANGED'));
 await assert.rejects(stat(join(p,'changed.zip')),{code:'ENOENT'});
 if(process.platform!=='win32'){await symlink(join(source,'file'),join(source,'link'));await assert.rejects(createArchive(source,join(p,'link.zip')),code('UNSAFE_FILE'));}
});
test('existing extraction destination is preserved and cancellation removes only new disposable output',async t=>{
 const p=await temp(t);await writeFile(join(p,'archive.zip'),zipFixture([{name:'a',data:Buffer.from('abc')},{name:'b',data:Buffer.from('def')}]));
 await mkdir(join(p,'existing'));await writeFile(join(p,'existing','mine'),'keep');await assert.rejects(extractArchive(join(p,'archive.zip'),join(p,'existing')),code('DESTINATION_EXISTS'));assert.equal(await readFile(join(p,'existing','mine'),'utf8'),'keep');
 const abort=new AbortController();await assert.rejects(extractArchive(join(p,'archive.zip'),join(p,'cancelled'),{signal:abort.signal,onEntry:()=>abort.abort()}),code('TRANSFER_INTERRUPTED'));
 await assert.rejects(stat(join(p,'cancelled')),{code:'ENOENT'});assert.deepEqual((await readdir(p)).sort(),['archive.zip','existing']);
});

test('compressed output ceiling and cancellation do not publish a partial archive',async t=>{
 const p=await temp(t);const source=join(p,'source');await mkdir(source);await writeFile(join(source,'large'),Buffer.alloc(2*1024*1024,0x55));
 await assert.rejects(createArchive(source,join(p,'bounded.zip'),{maxArchiveBytes:1}),code('ARCHIVE_SIZE_LIMIT'));
 const controller=new AbortController();await assert.rejects(createArchive(source,join(p,'cancelled.zip'),{signal:controller.signal,onEntry:()=>controller.abort()}),code('TRANSFER_INTERRUPTED'));
 assert.deepEqual(await readdir(p),['source']);
});
test('archive creation is deterministic across separate destinations',async t=>{
 const p=await temp(t);const source=join(p,'source');await mkdir(source);await writeFile(join(source,'file'),'same bytes');
 const a=await createArchive(source,join(p,'a.zip'));const b=await createArchive(source,join(p,'b.zip'));assert.equal(a.sha256,b.sha256);
});
