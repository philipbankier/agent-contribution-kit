import { open } from 'node:fs/promises';
import type { ProcessIdentity } from './types.js';

/** Linux start ticks survive PID reuse; unsupported hosts do not pretend kill(0) proves identity. */
export async function processIdentity(pid: number): Promise<ProcessIdentity | null> {
  if (!Number.isSafeInteger(pid) || pid <= 0 || process.platform !== 'linux') return null;
  try {
    const handle = await open(`/proc/${pid}/stat`, 'r');
    let text: string;
    try { const bytes = Buffer.alloc(64 * 1024); const { bytesRead } = await handle.read(bytes, 0, bytes.length, 0); if (bytesRead === bytes.length) return null; text = bytes.subarray(0, bytesRead).toString('utf8'); } finally { await handle.close(); }
    const end = text.lastIndexOf(')'); const fields = text.slice(end + 2).trim().split(/\s+/);
    if (end < 0 || !fields[19] || !/^\d+$/.test(fields[19])) return null;
    return { pid, platform: 'linux', start_token: fields[19] };
  } catch { return null; }
}
export async function matchesProcess(identity: ProcessIdentity | null): Promise<boolean> {
  if (!identity || identity.platform !== process.platform) return false;
  const current = await processIdentity(identity.pid);
  return current !== null && current.start_token === identity.start_token;
}
