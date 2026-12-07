import { spawn } from 'node:child_process';
import { lstat, mkdir, realpath } from 'node:fs/promises';
import { dirname, isAbsolute, resolve } from 'node:path';
import { ContributeError } from '../shared/errors.js';

export interface HandTool { executable: string; /** Trusted test/deployment prefix, never taken from a donor record. */ argvPrefix?: readonly string[] }
export interface ToolRun { code: number | null; signal: NodeJS.Signals | null; reason: 'exited' | 'missing' | 'timed_out' | 'capture_limit' | 'aborted'; stdout: Buffer; stderr: Buffer }
export function handError(code: string, message: string): never { throw new ContributeError(code, message, 3, 'Inspect the local hand-control report and use the documented tool/source configuration. No model or network action is needed for this helper.'); }
export function validateTool(tool: HandTool): HandTool {
  if (!tool || typeof tool.executable !== 'string' || !tool.executable || tool.executable.includes('\0') || tool.executable.length > 4096 || !isAbsolute(tool.executable) || tool.argvPrefix !== undefined && (!Array.isArray(tool.argvPrefix) || tool.argvPrefix.length > 16 || tool.argvPrefix.some(v => typeof v !== 'string' || v.includes('\0') || v.length > 4096))) handError('HAND_TOOL', 'Supply an absolute trusted tool executable and bounded arguments.');
  return { executable: resolve(tool.executable), ...(tool.argvPrefix ? { argvPrefix: [...tool.argvPrefix] } : {}) };
}
/** Only OS/runtime location fields survive. No token, agent, Python, Git, preload or proxy settings. */
export function toolEnvironment(home: string): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = { HOME: home, USERPROFILE: home, XDG_CONFIG_HOME: home, XDG_CACHE_HOME: home, LANG: 'C.UTF-8', LC_ALL: 'C.UTF-8', PYTHONNOUSERSITE: '1' };
  for (const key of ['PATH', 'SystemRoot', 'SYSTEMROOT', 'WINDIR', 'TEMP', 'TMP', 'TMPDIR']) if (process.env[key]) env[key] = process.env[key];
  return env;
}
export async function freshDirectory(path: string): Promise<string> {
  if (!isAbsolute(path) || resolve(path) !== path || await realpath(dirname(path)) !== dirname(path)) handError('HAND_DIRECTORY', 'Use a new absolute directory beneath an existing regular parent.');
  await mkdir(path, { mode: 0o700 }); return path;
}
export async function regularRoot(path: string): Promise<string> {
  if (!isAbsolute(path) || resolve(path) !== path || await realpath(path) !== path || !(await lstat(path)).isDirectory()) handError('HAND_DIRECTORY', 'Select a canonical regular directory, without redirected ancestors.');
  return path;
}
/** Local trusted tools only; not a sandbox for submitted code. Captures are bounded across both streams. */
export async function runTool(tool: HandTool, argv: readonly string[], options: { cwd: string; env: NodeJS.ProcessEnv; timeoutMs: number; captureBytes?: number; signal?: AbortSignal }): Promise<ToolRun> {
  const selected = validateTool(tool), cap = options.captureBytes ?? 2 * 1024 ** 2;
  if (!Number.isSafeInteger(options.timeoutMs) || options.timeoutMs < 1 || options.timeoutMs > 600_000 || !Number.isSafeInteger(cap) || cap < 1 || cap > 16 * 1024 ** 2) handError('HAND_LIMIT', 'The local tool limits are outside their supported bounds.');
  if (options.signal?.aborted) return { code: null, signal: null, reason: 'aborted', stdout: Buffer.alloc(0), stderr: Buffer.alloc(0) };
  return new Promise(done => {
    const child = spawn(selected.executable, [...selected.argvPrefix ?? [], ...argv], { cwd: options.cwd, env: options.env, shell: false, detached: process.platform !== 'win32', windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
    const chunks: Buffer[][] = [[], []]; let size = 0, reason: ToolRun['reason'] = 'exited', settled = false, exited = false;
    let code: number | null = null, exitSignal: NodeJS.Signals | null = null;
    // The detached POSIX group can outlive its leader while descendants still hold the capture pipes.
    // Keep timeout/abort cleanup aimed at that group until close; the leader's exit is not group completion.
    const kill = () => { try { if (process.platform !== 'win32' && child.pid) process.kill(-child.pid, 'SIGKILL'); else if (!exited) child.kill('SIGKILL'); } catch { /* already stopped */ } };
    const stop = (why: ToolRun['reason']) => { if (reason === 'exited') reason = why; kill(); };
    const abort = () => stop('aborted'); options.signal?.addEventListener('abort', abort, { once: true });
    const timer = setTimeout(() => stop('timed_out'), options.timeoutMs);
    const finish = () => { if (settled) return; settled = true; clearTimeout(timer); clearTimeout(hardStop); options.signal?.removeEventListener('abort', abort); done({ code, signal: exitSignal, reason, stdout: Buffer.concat(chunks[0]!), stderr: Buffer.concat(chunks[1]!) }); };
    // A broken trusted tool may leave capture descriptors open; never hang the caller indefinitely.
    const hardStop = setTimeout(() => { stop('timed_out'); child.stdout.destroy(); child.stderr.destroy(); child.unref(); finish(); }, options.timeoutMs + 3000);
    [child.stdout, child.stderr].forEach((stream, index) => stream.on('data', (data: Buffer) => { const available = Math.max(0, cap - size); if (available) chunks[index]!.push(data.subarray(0, available)); size += data.length; if (size > cap) stop('capture_limit'); }));
    child.once('error', () => { reason = 'missing'; finish(); });
    child.once('exit', (value, signal) => { exited = true; code = value; exitSignal = signal; });
    child.once('close', finish);
  });
}
