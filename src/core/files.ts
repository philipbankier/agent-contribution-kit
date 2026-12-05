import { constants } from 'node:fs';
import { mkdir, open, unlink } from 'node:fs/promises';
import { dirname } from 'node:path';
import { createHash } from 'node:crypto';
import { ContributeError } from '../shared/errors.js';

export async function hashFile(path: string, maxBytes = Number.MAX_SAFE_INTEGER): Promise<{ sha256: string; size_bytes: number }> {
  const source = await open(path, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0) | (constants.O_NONBLOCK ?? 0));
  try {
    const before = await source.stat();
    if (!before.isFile() || before.size > maxBytes || !Number.isSafeInteger(before.size)) throw new ContributeError('FILE_LIMIT', 'The selected file is not regular or exceeds its limit.', 8, 'Choose a regular file within the task limit.');
    const hash = createHash('sha256'), buffer = Buffer.alloc(64 * 1024); let total = 0;
    while (true) { const { bytesRead } = await source.read(buffer, 0, buffer.length, null); if (!bytesRead) break; total += bytesRead; if (total > maxBytes) throw new ContributeError('FILE_LIMIT', 'The file grew beyond its limit.', 8, 'Stop the writer and retry.'); hash.update(buffer.subarray(0, bytesRead)); }
    const after = await source.stat();
    if (total !== before.size || after.size !== before.size || after.mtimeMs !== before.mtimeMs || after.ctimeMs !== before.ctimeMs) throw new ContributeError('FILE_CHANGED', 'The file changed during hashing.', 7, 'Stop the writer and retry.');
    return { sha256: hash.digest('hex'), size_bytes: total };
  } finally { await source.close(); }
}
export async function copyVerifiedFile(sourcePath: string, destination: string, expected: { sha256: string; size_bytes: number }): Promise<void> {
  await mkdir(dirname(destination), { recursive: true, mode: 0o700 });
  const source = await open(sourcePath, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0) | (constants.O_NONBLOCK ?? 0));
  let created = false;
  try {
    const before = await source.stat();
    if (!before.isFile() || before.size !== expected.size_bytes) throw new ContributeError('FILE_CHANGED', 'The input file no longer matches its declared size.', 7, 'Re-run readiness before starting.');
    const target = await open(destination, 'wx', 0o600); created = true;
    try {
      const hash = createHash('sha256'), buffer = Buffer.alloc(64 * 1024); let total = 0;
      while (true) {
        const { bytesRead } = await source.read(buffer, 0, buffer.length, null); if (!bytesRead) break;
        total += bytesRead; if (total > expected.size_bytes) throw new ContributeError('FILE_CHANGED', 'The source grew while being copied.', 7, 'Stop its writer and retry.');
        const bytes = buffer.subarray(0, bytesRead); hash.update(bytes); await target.writeFile(bytes);
      }
      const after = await source.stat();
      if (total !== expected.size_bytes || hash.digest('hex') !== expected.sha256 || before.size !== after.size || before.mtimeMs !== after.mtimeMs || before.ctimeMs !== after.ctimeMs) throw new ContributeError('FILE_CHANGED', 'The source changed or its digest did not match.', 7, 'Re-run readiness before starting.');
      await target.sync();
    } finally { await target.close(); }
  } catch (error) { if (created) await unlink(destination).catch(() => undefined); throw error; }
  finally { await source.close(); }
}
