import { createHash } from 'node:crypto';
import { resolve } from 'node:path';
import type { FileHandle } from 'node:fs/promises';
import { ARTIFACT_LIMITS, type FileDigest, type FileOptions } from './types.js';
import { absent, bounds, checkAbort, fail, matches, publishExclusive, regularFile, removeIfPresent, temporaryFile, unchanged, writeAll } from './internal.js';

/** A bounded reader over a fixed file range. The caller verifies source identity afterward. */
export async function* readRange(handle: FileHandle, offset: number, size: number, signal?: AbortSignal): AsyncGenerator<Buffer> {
  let read=0;
  while(read<size) {
    checkAbort(signal);
    const buffer=Buffer.allocUnsafe(Math.min(ARTIFACT_LIMITS.ioBufferBytes,size-read));
    const result=await handle.read(buffer,0,buffer.length,offset+read);
    if(result.bytesRead===0) fail('SOURCE_CHANGED','The input was truncated during reading.',7);
    read+=result.bytesRead;
    yield buffer.subarray(0,result.bytesRead);
  }
  checkAbort(signal);
}
export async function hashFile(path: string, options: FileOptions = {}): Promise<FileDigest> {
  const max=bounds(options);checkAbort(options.signal);
  const {handle,before}=await regularFile(path);
  try {
    const size=Number(before.size);
    if(size>max) fail('SIZE_LIMIT','The input exceeds the configured byte ceiling.');
    const hash=createHash('sha256');let bytes=0;
    for await(const chunk of readRange(handle,0,size,options.signal)) {
      hash.update(chunk);bytes+=chunk.length;await options.onProgress?.(bytes);
    }
    await unchanged(path,handle,before);
    const result={path:resolve(path),size_bytes:bytes,sha256:hash.digest('hex')};matches(result,options);return result;
  } finally {await handle.close();}
}
/** Snapshots to a new read-only regular file. Never changes the original or overwrites a destination. */
export async function snapshotFile(source: string, destination: string, options: FileOptions = {}): Promise<FileDigest> {
  const max=bounds(options);await absent(destination);checkAbort(options.signal);
  const {handle,before}=await regularFile(source);
  let temp: Awaited<ReturnType<typeof temporaryFile>> | undefined;
  try {
    const size=Number(before.size);if(size>max) fail('SIZE_LIMIT','The input exceeds the configured byte ceiling.');
    temp=await temporaryFile(destination);const hash=createHash('sha256');let bytes=0;
    for await(const chunk of readRange(handle,0,size,options.signal)) {
      await writeAll(temp.handle,chunk);hash.update(chunk);bytes+=chunk.length;await options.onProgress?.(bytes);
    }
    await unchanged(source,handle,before);
    const result={path:resolve(destination),size_bytes:bytes,sha256:hash.digest('hex')};matches(result,options);
    await temp.handle.sync();await temp.handle.close();
    await publishExclusive(temp.path,destination);
    return result;
  } finally {
    await handle.close();
    if(temp){await temp.handle.close().catch(()=>undefined);await removeIfPresent(temp.path);}
  }
}
/** Provider downloads can use this without buffering an asset or trusting Content-Length. */
export async function writeVerifiedFile(
  source: AsyncIterable<Uint8Array>, destination: string, options: FileOptions & {expectedSha256: string; expectedSizeBytes: number},
): Promise<FileDigest> {
  const max=bounds(options);await absent(destination);checkAbort(options.signal);
  if(options.expectedSizeBytes>max) fail('SIZE_LIMIT','The declared file exceeds the configured byte ceiling.');
  const temp=await temporaryFile(destination);const hash=createHash('sha256');let size=0;
  try {
    for await(const chunk of source) {
      checkAbort(options.signal);
      if(!(chunk instanceof Uint8Array)) fail('INVALID_STREAM','The provider returned a non-byte stream.',5);
      size+=chunk.byteLength;
      if(size>max || size>options.expectedSizeBytes) fail('SIZE_LIMIT','The stream exceeded its declared byte ceiling.');
      await writeAll(temp.handle,chunk);hash.update(chunk);await options.onProgress?.(size);
    }
    checkAbort(options.signal);
    const result={path:resolve(destination),size_bytes:size,sha256:hash.digest('hex')};matches(result,options);
    await temp.handle.sync();await temp.handle.close();await publishExclusive(temp.path,destination);return result;
  } finally {await temp.handle.close().catch(()=>undefined);await removeIfPresent(temp.path);}
}
