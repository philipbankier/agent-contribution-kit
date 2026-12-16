import { constants } from 'node:fs';
import { lstat, mkdir, open, realpath, rename, unlink } from 'node:fs/promises';
import { dirname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import { randomUUID } from 'node:crypto';
import { parseJsonStrict } from '../contracts/json.js';
import type { JsonValue } from '../contracts/types.js';
import { ContributeError } from './errors.js';

/** Read one regular file without following a final symlink or allocating beyond a declared bound. */
export async function readBounded(path: string, limit: number): Promise<Buffer> {
  if (!Number.isSafeInteger(limit) || limit < 0) throw new RangeError('Invalid read bound');
  const handle = await open(path, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0) | (constants.O_NONBLOCK ?? 0));
  try {
    const before = await handle.stat();
    if (!before.isFile() || before.size > limit) throw new ContributeError('FILE_LIMIT', 'The file is not regular or exceeds its size limit.', 8, 'Use a regular file within the published limit.');
    const data = Buffer.alloc(Math.min(before.size + 1, limit + 1));
    let offset = 0;
    while (offset < data.length) {
      const { bytesRead } = await handle.read(data, offset, data.length - offset, null);
      if (!bytesRead) break;
      offset += bytesRead;
    }
    const after = await handle.stat();
    if (offset !== before.size || after.size !== before.size || after.mtimeMs !== before.mtimeMs || after.ctimeMs !== before.ctimeMs) {
      throw new ContributeError('FILE_CHANGED', 'The file changed while it was being read.', 7, 'Stop the writer and retry.');
    }
    return data.subarray(0, offset);
  } finally { await handle.close(); }
}
/** Read and strictly parse one JSON file under a single limit. Evidence files grow with the length of a trial,
 * and the parser alone stops at 1 MiB whatever size the read allowed. */
export async function readJson(path: string, limit: number): Promise<JsonValue> {
  return parseJsonStrict(await readBounded(path, limit), { maxBytes: limit, maxNodes: Math.max(200_000, Math.floor(limit / 16)) });
}

/** Atomic replacement in an already trusted directory; never use this as a path validation substitute. */
export async function writeAtomic(path: string, data: string | Uint8Array, mode = 0o600): Promise<void> {
  await mkdir(dirname(path), { recursive: true, mode: 0o700 });
  const temporary = join(dirname(path), `.${randomUUID()}.tmp`);
  const handle = await open(temporary, 'wx', mode);
  try {
    await handle.writeFile(data); await handle.sync(); await handle.close();
    await rename(temporary, path);
    if (process.platform !== 'win32') {
      const directory = await open(dirname(path), constants.O_RDONLY);
      try { await directory.sync(); } finally { await directory.close(); }
    }
  } catch (error) {
    await handle.close().catch(() => undefined);
    await unlink(temporary).catch(() => undefined);
    throw error;
  }
}

/** Resolve a relative file beneath a real trusted root, rejecting links in every existing component. */
export async function resolveWithin(root: string, path: string, allowMissing = false): Promise<string> {
  if (!path || isAbsolute(path) || path.includes('\\') || path.includes('\0') || /^[A-Za-z]:/.test(path)) {
    throw new ContributeError('UNSAFE_PATH', 'The path must stay inside the selected directory.', 8, 'Use a normal relative path.');
  }
  const pieces = path.split('/');
  if (pieces.some(p => !p || p === '.' || p === '..')) throw new ContributeError('UNSAFE_PATH', 'The path contains a traversal or empty segment.', 8, 'Use a normal relative path.');
  const base = await realpath(root); let cursor = base;
  for (let index = 0; index < pieces.length; index++) {
    cursor = join(cursor, pieces[index]!);
    try {
      const info = await lstat(cursor);
      if (info.isSymbolicLink() || (!info.isDirectory() && index < pieces.length - 1) || (!info.isDirectory() && !info.isFile())) throw new ContributeError('UNSAFE_PATH', 'The path contains a link or special file.', 8, 'Use regular files within the selected directory.');
    } catch (error) {
      if (allowMissing && (error as NodeJS.ErrnoException).code === 'ENOENT') continue;
      throw error;
    }
  }
  const rel = relative(base, resolve(cursor));
  if (rel === '..' || rel.startsWith(`..${sep}`) || isAbsolute(rel)) throw new ContributeError('UNSAFE_PATH', 'The path escapes its root.', 8, 'Use a relative path within the selected directory.');
  return cursor;
}

/** Cooperative writer lock. Never guesses that an existing lock is stale and deletes another writer's state. */
export async function withFileLock<T>(path: string, operation: () => Promise<T>): Promise<T> {
  await mkdir(dirname(path), { recursive: true, mode: 0o700 });
  const lock = await open(path, 'wx', 0o600).catch(error => {
    const code = (error as NodeJS.ErrnoException).code;
    // Windows may report EPERM while a competing exclusive handle is closing
    // or its deletion is pending. It still grants no lock: bounded callers may
    // retry, but no caller may delete or take over the existing writer's state.
    if (code === 'EEXIST' || (process.platform === 'win32' && code === 'EPERM')) throw new ContributeError('STATE_LOCKED', 'The state lock is occupied or temporarily unavailable.', 5, 'Wait for the operation to finish; inspect a stale lock before recovering it.');
    throw error;
  });
  const identity = await lock.stat();
  try {
    await lock.writeFile(`${JSON.stringify({ pid: process.pid, created_at: new Date().toISOString() })}\n`);
    await lock.sync();
    return await operation();
  } finally {
    await lock.close();
    const current = await lstat(path).catch(() => null);
    if (current?.ino === identity.ino && current?.dev === identity.dev) await unlink(path);
  }
}
