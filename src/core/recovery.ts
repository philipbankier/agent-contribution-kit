import { lstat, unlink } from 'node:fs/promises';
import { join } from 'node:path';
import { readBounded } from '../shared/io.js';
import { parseJsonStrict } from '../contracts/index.js';
import { ContributeError } from '../shared/errors.js';
import { getRun, updateRun } from './state.js';
import { matchesProcess } from './process-identity.js';
import { inspectRecorder } from './recorder.js';
import type { RunState } from './types.js';

function pidExists(pid: number): boolean { try { process.kill(pid, 0); return true; } catch (error) { return (error as NodeJS.ErrnoException).code !== 'ESRCH'; } }
async function releaseDeadLock(path: string): Promise<void> {
  let identity: Awaited<ReturnType<typeof lstat>>;
  try { identity = await lstat(path); } catch (error) { if ((error as NodeJS.ErrnoException).code === 'ENOENT') return; throw error; }
  if (!identity.isFile() || identity.isSymbolicLink()) throw new ContributeError('UNSAFE_LOCK', 'The lock path is not a regular file.', 8, 'Inspect the local state without deleting another writer’s lock.');
  const text = (await readBounded(path, 4096)).toString('utf8').trim(); let pid: number;
  if (/^\d+$/.test(text)) pid = Number(text);
  else { const parsed = parseJsonStrict(text); pid = parsed && typeof parsed === 'object' && !Array.isArray(parsed) && typeof parsed.pid === 'number' ? parsed.pid : 0; }
  if (!Number.isSafeInteger(pid) || pid <= 0 || pidExists(pid)) throw new ContributeError('LOCK_OWNER_UNVERIFIED', 'A lock owner is active or cannot be identified safely.', 5, 'Inspect the original process; this helper will not remove an unverified lock.');
  const current = await lstat(path); if (current.ino !== identity.ino || current.dev !== identity.dev) throw new ContributeError('LOCK_CHANGED', 'The lock changed during recovery.', 5, 'Retry after the other operation settles.');
  await unlink(path);
}
/** Recovery never invents missing terminal records or guesses that a living PID is stale. */
export async function recoverRun(runDirectory: string): Promise<RunState> {
  const run = await getRun(runDirectory);
  if (await matchesProcess(run.controller_identity)) throw new ContributeError('RUN_STILL_ACTIVE', 'The original run controller is still active.', 5, 'Use status or stop on the active run.');
  if (await matchesProcess(run.process_identity)) throw new ContributeError('CLIENT_STILL_ACTIVE', 'The original native client is still active without its controller.', 5, 'Stop it in its original terminal before recovering local bookkeeping.');
  await releaseDeadLock(join(run.run_directory, '.execution.lock')); await releaseDeadLock(join(run.run_directory, '.recorder-writer.lock')); await releaseDeadLock(join(run.run_directory, '.state.lock'));
  let recorderComplete = false;
  try { recorderComplete = (await inspectRecorder(join(run.run_directory, 'recorder.ndjson'), run.run_id)).complete; } catch { /* a missing or unreadable recorder remains incomplete */ }
  return updateRun(run.run_directory, r => {
    if (r.lifecycle === 'running') r.lifecycle = 'interrupted'; r.process_identity = null; r.controller_identity = null;
    if (!recorderComplete || r.segments.some(s => s.process === null)) r.blockers.push({ code: 'RECOVERY_EVIDENCE_GAP', message: 'Controller recovery cannot reconstruct missing recorder or process-ending evidence.', next_action: 'Preserve the partial capture; begin a new trial if exact continuation cannot be established.' });
  });
}
