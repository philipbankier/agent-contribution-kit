import { constants, type BigIntStats } from 'node:fs';
import { open, lstat, mkdir, link, unlink, chmod } from 'node:fs/promises';
import type { FileHandle } from 'node:fs/promises';
import { dirname, basename, join, resolve } from 'node:path';
import { randomUUID } from 'node:crypto';
import { ContributeError } from '../shared/errors.js';
import { ARTIFACT_LIMITS, type FileOptions } from './types.js';

export function fail(code: string, message: string, exit: 2 | 5 | 7 | 8 = 8): never {
  throw new ContributeError(code, message, exit, exit === 5
    ? 'Retry the transfer using the existing run; do not repeat model work.'
    : 'Check the declared input, limits and destination before retrying.');
}
export function checkAbort(signal?: AbortSignal): void {
  if (signal?.aborted) fail('TRANSFER_INTERRUPTED', 'The file operation was interrupted.', 5);
}
export function integer(value: number, name: string, minimum = 0): number {
  if (!Number.isSafeInteger(value) || value < minimum) fail('INVALID_LIMIT', `${name} must be a safe integer at least ${minimum}.`, 2);
  return value;
}
export function digest(value: string): string {
  if (!/^[a-f0-9]{64}$/.test(value)) fail('INVALID_DIGEST', 'A SHA-256 digest is invalid.', 2);
  return value;
}
export function bounds(options: FileOptions): number {
  const max = integer(options.maxBytes ?? ARTIFACT_LIMITS.totalBytes, 'maxBytes');
  if (options.expectedSha256 !== undefined) digest(options.expectedSha256);
  if (options.expectedSizeBytes !== undefined) integer(options.expectedSizeBytes, 'expectedSizeBytes');
  return max;
}
export function matches(result: {size_bytes: number; sha256: string}, options: FileOptions): void {
  if ((options.expectedSha256 !== undefined && options.expectedSha256 !== result.sha256)
    || (options.expectedSizeBytes !== undefined && options.expectedSizeBytes !== result.size_bytes)) {
    fail('INTEGRITY_MISMATCH', 'The file does not match its declared size and digest.');
  }
}
export function sameFile(a: BigIntStats, b: BigIntStats): boolean {
  return a.dev === b.dev && a.ino === b.ino && a.size === b.size && a.mtimeNs === b.mtimeNs
    && a.ctimeNs === b.ctimeNs && a.mode === b.mode;
}
export async function regularFile(path: string): Promise<{handle: FileHandle; before: BigIntStats}> {
  const before = await lstat(path, {bigint: true});
  if (!before.isFile() || before.isSymbolicLink()) fail('UNSAFE_FILE', 'Only regular files can be packaged.');
  const handle = await open(path, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0) | (constants.O_NONBLOCK ?? 0));
  try {
    const observed = await handle.stat({bigint: true});
    if (!observed.isFile() || !sameFile(before, observed)) fail('SOURCE_CHANGED', 'The input changed while it was being opened.', 7);
    if (observed.size > BigInt(Number.MAX_SAFE_INTEGER)) fail('SIZE_LIMIT', 'The input exceeds supported file sizes.');
    return {handle, before};
  } catch (error) { await handle.close(); throw error; }
}
export async function unchanged(path: string, handle: FileHandle, before: BigIntStats): Promise<void> {
  const [current, atPath] = await Promise.all([handle.stat({bigint:true}), lstat(path,{bigint:true})]);
  if (!sameFile(before,current) || !sameFile(before,atPath)) fail('SOURCE_CHANGED', 'The input changed during packaging.', 7);
}
export async function absent(path: string): Promise<void> {
  try { await lstat(path); } catch (error) { if ((error as NodeJS.ErrnoException).code === 'ENOENT') return; throw error; }
  fail('DESTINATION_EXISTS', 'The destination already exists; existing files are preserved.', 7);
}
export async function ownedDirectory(path: string): Promise<void> {
  try { await mkdir(path, {mode:0o700}); } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error;
  }
  const info=await lstat(path);
  if (!info.isDirectory() || info.isSymbolicLink()) fail('UNSAFE_PATH', 'A regular directory is required.');
}
export async function temporaryFile(destination: string): Promise<{path:string; handle: FileHandle}> {
  const path=join(dirname(resolve(destination)), `.${basename(destination)}.${randomUUID()}.partial`);
  return {path, handle:await open(path,'wx',0o600)};
}
/** Hard-link publication is exclusive: rename alone could overwrite an existing destination. */
export async function publishExclusive(temp: string, destination: string, mode = 0o400): Promise<void> {
  await chmod(temp,mode);
  try { await link(temp,destination); } catch(error) {
    if ((error as NodeJS.ErrnoException).code === 'EEXIST') fail('DESTINATION_EXISTS','The destination already exists; existing files are preserved.',7);
    throw error;
  }
  await unlink(temp);
}
export async function removeIfPresent(path: string): Promise<void> {
  try { await unlink(path); } catch(error) { if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error; }
}
export async function writeAll(handle: FileHandle, bytes: Uint8Array): Promise<void> {
  let offset=0;
  while(offset<bytes.byteLength) {
    const {bytesWritten}=await handle.write(bytes,offset,bytes.byteLength-offset);
    if(bytesWritten===0) fail('WRITE_FAILED','Writing the file made no progress.',5);
    offset+=bytesWritten;
  }
}
export function canonical(value: unknown): string {
  function sort(v: unknown): unknown {
    if(Array.isArray(v)) return v.map(sort);
    if(v!==null && typeof v==='object') return Object.fromEntries(Object.entries(v).sort(([a],[b])=>a<b?-1:a>b?1:0).map(([k,x])=>[k,sort(x)]));
    return v;
  }
  return `${JSON.stringify(sort(value),null,2)}\n`;
}
