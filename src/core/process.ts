import { spawn } from 'node:child_process';
import { mkdir, open } from 'node:fs/promises';
import { join } from 'node:path';
import { constants } from 'node:fs';
import { ContributeError } from '../shared/errors.js';
import { assertSafeRelativePath } from '../contracts/index.js';
import type { TerminationReason } from '../contracts/types.js';
import type { LaunchOptions, LaunchSpec, ProcessResult, RunningSession } from './client.js';
import { matchesProcess, processIdentity } from './process-identity.js';

/** Spawn native argv directly; ordinary exit status never becomes task success. */
export async function launchProcess(spec: LaunchSpec, options: LaunchOptions): Promise<RunningSession> {
  assertSafeRelativePath(options.segmentId);
  if (options.segmentId.includes('/') || !Number.isSafeInteger(options.maxCaptureBytes) || options.maxCaptureBytes < 1 || (options.remainingWallTimeMs !== null && (!Number.isFinite(options.remainingWallTimeMs) || options.remainingWallTimeMs <= 0))) throw new ContributeError('INVALID_LAUNCH', 'Launch bounds are invalid or the declared limit has elapsed.', 3, 'Start a permitted new trial or correct the launch bounds.');
  if (spec.argv.some(v => typeof v !== 'string' || v.includes('\0')) || !spec.executable || spec.executable.includes('\0')) throw new ContributeError('INVALID_LAUNCH', 'Native arguments are invalid.', 2, 'Use validated native CLI arguments.');
  const directory = join(options.runDirectory, 'private', 'captures', options.segmentId); await mkdir(directory, { recursive: true, mode: 0o700 });
  const stdoutPath = join(directory, 'stdout.ndjson'), stderrPath = join(directory, 'stderr.bin');
  const stdoutFile = await open(stdoutPath, 'wx', 0o600); let stderrFile: Awaited<ReturnType<typeof open>>;
  try { stderrFile = await open(stderrPath, 'wx', 0o600); } catch (error) { await stdoutFile.close(); throw error; }
  const environment: NodeJS.ProcessEnv = { ...(options.environment ?? process.env) };
  for (const name of spec.unset_environment) delete environment[name];
  for (const [name, value] of Object.entries(spec.set_environment)) {
    if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(name) || value.includes('\0')) { await stdoutFile.close(); await stderrFile.close(); throw new ContributeError('INVALID_ENVIRONMENT', 'A launch environment entry is invalid.', 2, 'Use valid environment variable names and values.'); }
    environment[name] = value;
  }
  let stdinFile: Awaited<ReturnType<typeof open>> | null = null;
  if (spec.stdin_path !== null) {
    try { stdinFile = await open(spec.stdin_path, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0) | (constants.O_NONBLOCK ?? 0)); if (!(await stdinFile.stat()).isFile()) throw new Error('not regular'); }
    catch { await stdoutFile.close(); await stderrFile.close(); await stdinFile?.close().catch(() => undefined); throw new ContributeError('SEED_UNREADABLE', 'The exact prompt input cannot be opened safely.', 3, 'Restore the sealed prompt input.'); }
  }
  const startedAt = new Date().toISOString(); const startedMonotonic = performance.now();
  const child = spawn(spec.executable, spec.argv, { cwd: spec.cwd, env: environment, shell: false, detached: process.platform !== 'win32', windowsHide: true, stdio: ['pipe', 'pipe', 'pipe'] });
  let exited = false;
  const exit = new Promise<{ code: number | null; signal: NodeJS.Signals | null; at: string; monotonic: number }>(resolve => {
    const finish = (code: number | null, signal: NodeJS.Signals | null) => { exited = true; resolve({ code, signal, at: new Date().toISOString(), monotonic: performance.now() }); };
    child.once('exit', finish);
    child.once('error', () => finish(null, null));
  });
  try { await new Promise<void>((resolve, reject) => { child.once('spawn', resolve); child.once('error', reject); }); }
  catch { await stdoutFile.close(); await stderrFile.close(); await stdinFile?.close(); throw new ContributeError('CLIENT_LAUNCH_FAILED', 'The native client could not start.', 3, 'Check the executable and run doctor again.'); }
  const pid = child.pid!; const identity = await processIdentity(pid);
  let cause: TerminationReason = 'unknown', captureComplete = true, total = 0, closed = false;
  let killTimer: NodeJS.Timeout | null = null, deadline: NodeJS.Timeout | null = null;
  const signal = async (name: NodeJS.Signals) => {
    if (closed) return;
    if (process.platform === 'linux' && !(await matchesProcess(identity))) return;
    try { if (process.platform !== 'win32') process.kill(-pid, name); else child.kill(name); } catch { /* already exited, or unable to signal; capture reports final facts */ }
  };
  const stop = (reason: TerminationReason = 'user_stopped') => {
    if (closed || exited || cause !== 'unknown') return; cause = reason;
    void signal('SIGTERM'); killTimer = setTimeout(() => { void signal('SIGKILL'); }, 3000); killTimer.unref();
  };
  const record = async (type: string, payload: Parameters<LaunchOptions['recorder']['append']>[1]) => {
    try { await options.recorder.append(type, payload); } catch { captureComplete = false; if (closed && cause === 'unknown') cause = 'recorder_failed'; else stop('recorder_failed'); }
  };
  // Attach readers before awaiting recorder fsync so a verbose client cannot deadlock its stdout pipe.
  const capture = async (stream: NodeJS.ReadableStream, file: Awaited<ReturnType<typeof open>>, source: string) => {
    let offset = 0;
    try {
      for await (const raw of stream) {
        const bytes = Buffer.isBuffer(raw) ? raw : Buffer.from(raw);
        const allowed = Math.max(0, Math.min(bytes.length, options.maxCaptureBytes - total)); total += allowed;
        if (allowed) { await file.writeFile(bytes.subarray(0, allowed)); await record('native_record', { source, offset, length: allowed }); offset += allowed; }
        if (allowed !== bytes.length) { captureComplete = false; await record('capture_gap', { source, reason: 'capture_limit', offset, omitted_bytes_in_chunk: bytes.length - allowed }); stop('recorder_failed'); }
      }
      await file.sync();
    } catch { captureComplete = false; stop('recorder_failed'); }
    finally { await file.close().catch(() => { captureComplete = false; }); }
  };
  const stdoutCapture = capture(child.stdout!, stdoutFile, `private/captures/${options.segmentId}/stdout.ndjson`);
  const stderrCapture = capture(child.stderr!, stderrFile, `private/captures/${options.segmentId}/stderr.bin`);
  await record('process_started', { pid, declaration_sha256: spec.declaration_sha256, started_at: startedAt, started_monotonic_ms: startedMonotonic, detached_descendants_guaranteed_stopped: false });
  const input = (async () => {
    try {
      if (stdinFile) {
        const buffer = Buffer.alloc(64 * 1024);
        while (true) {
          const { bytesRead } = await stdinFile.read(buffer, 0, buffer.length, null); if (!bytesRead) break;
          await new Promise<void>((resolve, reject) => { child.stdin!.write(Buffer.from(buffer.subarray(0, bytesRead)), error => error ? reject(error) : resolve()); });
        }
      }
      child.stdin!.end();
    } catch { await record('capture_gap', { source: 'stdin', reason: 'prompt_input_incomplete' }); captureComplete = false; stop('recorder_failed'); }
    finally { await stdinFile?.close().catch(() => undefined); }
  })();
  child.stdin!.on('error', () => { /* the input pump records an incomplete write when it is awaiting input */ });
  if (options.remainingWallTimeMs !== null) {
    const expiry = startedMonotonic + options.remainingWallTimeMs;
    const tick = () => { const left = expiry - performance.now(); if (left <= 0) stop('wall_time_limit'); else { deadline = setTimeout(tick, Math.min(left, 2_147_000_000)); deadline.unref(); } };
    tick();
  }
  const finished = (async (): Promise<ProcessResult> => {
    const ended = await exit; const endedMonotonic = ended.monotonic; const endedAt = ended.at; closed = true;
    if (killTimer) clearTimeout(killTimer); if (deadline) clearTimeout(deadline);
    // Descendants can inherit stdio after root exit. Bound pipe draining and mark the lost tail explicitly.
    let drainTimer: NodeJS.Timeout | null = null;
    const drained = Promise.all([stdoutCapture, stderrCapture, input]);
    const drainLimit = new Promise<void>(resolve => { drainTimer = setTimeout(() => { captureComplete = false; child.stdout?.destroy(); child.stderr?.destroy(); child.stdin?.destroy(); resolve(); }, 5000); });
    await Promise.race([drained, drainLimit]); if (drainTimer) clearTimeout(drainTimer); await drained.catch(() => undefined);
    if (cause === 'unknown' && ended.signal) cause = 'process_killed';
    await record('process_exited', { pid, exit_code: ended.code, signal: ended.signal, termination_reason: cause, ended_at: endedAt, ended_monotonic_ms: endedMonotonic });
    await record('capture_closed', { complete: captureComplete, captured_bytes: total });
    return { pid, exit_code: ended.code, signal: ended.signal, started_at: startedAt, ended_at: endedAt, termination_reason: cause, stdout_path: stdoutPath, stderr_path: stderrPath, capture_complete: captureComplete };
  })();
  return { pid, finished, stop };
}
