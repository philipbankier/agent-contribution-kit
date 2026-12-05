import { spawn } from 'node:child_process';
import { lstat, mkdir, mkdtemp, open, readFile, readlink, realpath, rm, statfs, writeFile } from 'node:fs/promises';
import { dirname, isAbsolute, join, posix } from 'node:path';
import { randomUUID } from 'node:crypto';
import { canonicalJson, assertSafeRelativePath } from '../contracts/index.js';
import { ContributeError } from '../shared/errors.js';
import { copyInputs, credentialPath, fail, inspectRuntime, inspectTree, regularPath, within } from './files.js';
import type { LinuxWorker, LinuxWorkerOptions, ReadOnlyMount, WorkerCommand, WorkerLimits, WorkerResult, WorkerRunOptions } from './types.js';
export type * from './types.js';

export const DEFAULT_WORKER_LIMITS: Readonly<WorkerLimits> = Object.freeze({ memory_bytes: 8 * 1024 ** 3, processes: 256, cpu_percent: 200, capture_bytes: 16 * 1024 ** 2, writable_bytes: 32 * 1024 ** 3, writable_entries: 150_000, file_bytes: 8 * 1024 ** 3, timeout_seconds: 7200 });
const BIN = Object.freeze({ bwrap: '/usr/bin/bwrap', systemd: '/usr/bin/systemd-run', control: '/usr/bin/systemctl', limits: '/usr/bin/prlimit' });
const ENVIRONMENT_KEYS = new Set(['PYTHONPATH', 'JAVA_HOME', 'ANDROID_HOME', 'ANDROID_SDK_ROOT', 'ANDROID_NDK_ROOT', 'LIBGL_ALWAYS_SOFTWARE', 'EGL_PLATFORM', 'SDL_VIDEODRIVER', 'DISPLAY', 'LD_LIBRARY_PATH', 'OMP_NUM_THREADS']);
const PATH_ENVIRONMENT_KEYS = new Set(['PYTHONPATH', 'JAVA_HOME', 'ANDROID_HOME', 'ANDROID_SDK_ROOT', 'ANDROID_NDK_ROOT', 'LD_LIBRARY_PATH']);
const namespaceNames = ['user', 'mount', 'pid', 'network', 'ipc', 'uts', 'cgroup'] as const;

function unavailable(message: string): never { throw new ContributeError('WORKER_UNAVAILABLE', message, 3, 'Use a supported Linux machine with bubblewrap, cgroup v2 and a delegated systemd user manager. Never execute the candidate on the publishing host as a fallback.'); }
function validateLimits(overrides: Partial<WorkerLimits> = {}): WorkerLimits {
  if (Object.keys(overrides).some(key => !Object.hasOwn(DEFAULT_WORKER_LIMITS, key))) fail('WORKER_LIMITS', 'Unknown worker resource limit.');
  const limits = { ...DEFAULT_WORKER_LIMITS, ...overrides };
  for (const value of Object.values(limits)) if (!Number.isSafeInteger(value) || value < 1) fail('WORKER_LIMITS', 'Worker limits must be positive whole numbers.');
  if (limits.memory_bytes < 64 * 1024 ** 2 || limits.memory_bytes > 1024 ** 4 || limits.processes < 8 || limits.processes > 4096 || limits.cpu_percent > 12800 || limits.capture_bytes > 128 * 1024 ** 2 || limits.writable_bytes > 1024 ** 4 || limits.writable_entries > 1_000_000 || limits.file_bytes > limits.writable_bytes || limits.timeout_seconds > 86400) fail('WORKER_LIMITS', 'Worker resource limits are outside supported bounds.');
  return limits;
}
function targetPath(path: string): string {
  if (typeof path !== 'string' || !isAbsolute(path) || posix.normalize(path) !== path || path.includes('\\') || path.includes('\0')) fail('WORKER_SANDBOX_PATH', 'Use an explicit normalized sandbox path.');
  assertSafeRelativePath(path.slice(1)); return path;
}
function visible(path: string, mounts: readonly ReadOnlyMount[]): boolean { return within(path, '/work') || within(path, '/out') || mounts.some(mount => within(path, mount.target)) || /^\/(?:bin|lib|lib64)(?:\/|$)/.test(path) && mounts.some(mount => within(mount.target, '/usr')); }
function validateCommand(command: WorkerCommand, mounts: readonly ReadOnlyMount[], limits: WorkerLimits): void {
  if (!command || command.requires_disposable_worker !== true || typeof command.implementation_id !== 'string' || !/^[a-z0-9]+(?:[-_][a-z0-9]+)*$/.test(command.implementation_id) || command.implementation_id.length > 128 || !Number.isSafeInteger(command.timeout_seconds) || command.timeout_seconds < 1 || command.timeout_seconds > limits.timeout_seconds) fail('WORKER_COMMAND', 'The worker needs an explicit supported command and bounded timeout.');
  if (!visible(targetPath(command.executable), mounts) || !visible(targetPath(command.cwd), mounts)) fail('WORKER_COMMAND_PATH', 'The command uses a host path outside its sandbox mounts.');
  if (!Array.isArray(command.argv) || command.argv.length > 1024 || command.argv.some(arg => typeof arg !== 'string' || arg.includes('\0') || Buffer.byteLength(arg) > 64 * 1024) || command.argv.reduce((sum, arg) => sum + Buffer.byteLength(arg), 0) > 256 * 1024) fail('WORKER_ARGUMENTS', 'Command arguments exceed the supported argv boundary.');
  if (!command.env || typeof command.env !== 'object' || Array.isArray(command.env) || Object.keys(command.env).length > ENVIRONMENT_KEYS.size) fail('WORKER_ENVIRONMENT', 'Worker environment is malformed.');
  for (const [name, value] of Object.entries(command.env)) {
    if (!ENVIRONMENT_KEYS.has(name) || typeof value !== 'string' || value.includes('\0') || value.length > 4096) fail('WORKER_ENVIRONMENT', 'Only documented tool environment fields may enter the worker.');
    if (PATH_ENVIRONMENT_KEYS.has(name) && value.split(':').some(path => !path || !visible(targetPath(path), mounts))) fail('WORKER_ENVIRONMENT', 'A tool environment path is outside the declared sandbox mounts.');
  }
}
async function boundedCommand(executable: string, args: string[], env: NodeJS.ProcessEnv, timeout = 5000): Promise<{ code: number | null; text: string }> {
  return new Promise(resolveResult => {
    const child = spawn(executable, args, { env, shell: false, stdio: ['ignore', 'pipe', 'ignore'] }); let output = '', done = false;
    const finish = (code: number | null) => { if (done) return; done = true; clearTimeout(timer); resolveResult({ code, text: output }); };
    const timer = setTimeout(() => { child.kill('SIGKILL'); child.stdout.destroy(); finish(null); }, timeout);
    child.stdout.on('data', chunk => { if (Buffer.byteLength(output) + chunk.length > 32 * 1024) { child.kill('SIGKILL'); child.stdout.destroy(); finish(null); } else output += chunk.toString('utf8'); });
    child.once('error', () => finish(null)); child.once('close', finish);
  });
}
async function verifyCgroup(unit: string, env: NodeJS.ProcessEnv, limits: WorkerLimits, deadline: number, signal: AbortSignal): Promise<string> {
  while (Date.now() < deadline && !signal.aborted) {
    const result = await boundedCommand(BIN.control, ['--user', 'show', unit, '--property=ControlGroup', '--value'], env, 1500);
    const path = result.text.trim();
    if (result.code === 0 && path && path.startsWith('/user.slice/') && path.endsWith(`/${unit}`) && !path.includes('..')) {
      const root = `/sys/fs/cgroup${path}`;
      try {
        const [memory, swap, processes, cpu] = await Promise.all(['memory.max', 'memory.swap.max', 'pids.max', 'cpu.max'].map(file => readFile(join(root, file), 'utf8').then(value => { if (value.length > 256) unavailable('Unexpected resource-controller response.'); return value.trim(); })));
        const fields = cpu!.split(' ').map(Number);
        if (memory !== String(limits.memory_bytes) || swap !== '0' || processes !== String(limits.processes) || fields.length !== 2 || !fields.every(Number.isFinite) || fields[0]! <= 0 || fields[1]! <= 0 || Math.abs(fields[0]! / fields[1]! * 100 - limits.cpu_percent) > 0.001) unavailable('The new job cgroup did not enforce its requested resource limits.');
        return root;
      } catch (error) { if (error instanceof ContributeError) throw error; }
    }
    await new Promise(resolveDelay => setTimeout(resolveDelay, 50));
  }
  unavailable('The new worker cgroup could not be verified before execution.');
}
async function ensureStopped(cgroup: string): Promise<void> {
  const deadline = Date.now() + 2500;
  do {
    const processes = await readFile(join(cgroup, 'cgroup.procs'), 'utf8').catch((error: NodeJS.ErrnoException) => {
      if (error.code === 'ENOENT') return '';
      // systemd can remove a dead scope between open and read; confirm disappearance on the next poll.
      if (error.code === 'ENODEV') return 'retry';
      throw error;
    });
    if (!processes.trim()) return;
    await new Promise(done => setTimeout(done, 20));
  } while (Date.now() < deadline);
  unavailable('Worker descendants remain after scope termination.');
}
async function ensureFailedSetupStopped(unit: string, env: NodeJS.ProcessEnv): Promise<void> {
  const status = await boundedCommand(BIN.control, ['--user', 'show', unit, '--property=ControlGroup', '--property=LoadState', '--property=ActiveState'], env, 2500);
  const fields = Object.fromEntries(status.text.trim().split('\n').map(line => { const split = line.indexOf('='); return [line.slice(0, split), line.slice(split + 1)]; }));
  const path = fields.ControlGroup;
  if (path && path.startsWith('/user.slice/') && path.endsWith(`/${unit}`) && !path.includes('..')) { await ensureStopped(`/sys/fs/cgroup${path}`); return; }
  if (path === '' && fields.LoadState === 'not-found' && fields.ActiveState === 'inactive') return;
  unavailable('The failed startup scope could not be confirmed empty.');
}

async function verifyNamespaces(stream: import('node:stream').Readable | import('node:stream').Writable | null | undefined): Promise<number> {
  if (!stream || !('read' in stream)) unavailable('The sandbox namespace evidence channel is unavailable.');
  const timer = setTimeout(() => stream.destroy(new Error('Namespace evidence timeout')), 8000);
  let raw = '';
  try {
    for await (const chunk of stream) { raw += Buffer.from(chunk as Uint8Array).toString('utf8'); if (raw.length > 16 * 1024) unavailable('Unexpected sandbox namespace evidence.'); }
    const facts = JSON.parse(raw) as Record<string, unknown>, pid = facts['child-pid'];
    if (!Number.isSafeInteger(pid) || Number(pid) < 1) unavailable('The sandbox did not report its process identity.');
    for (const namespace of ['user', 'mnt', 'pid', 'net', 'ipc', 'uts', 'cgroup']) {
      const [host, sandbox] = await Promise.all([readlink(`/proc/self/ns/${namespace}`), readlink(`/proc/${pid}/ns/${namespace}`)]);
      if (host === sandbox) unavailable(`The sandbox ${namespace} namespace was not private.`);
    }
    return Number(pid);
  } catch { unavailable('Private sandbox namespaces could not be verified before execution.'); }
  finally { clearTimeout(timer); }
}

/** Linux-only, private user-systemd scopes plus bubblewrap. No host execution fallback. */
export async function createLinuxWorker(options: LinuxWorkerOptions): Promise<LinuxWorker> {
  if (process.platform !== 'linux' || !process.getuid || process.getuid() === 0) unavailable('The worker requires a non-root Linux user and an isolated per-job scope.');
  const limits = validateLimits(options.limits), root = await regularPath(options.jobRoot, true), info = await lstat(root);
  if (info.uid !== process.getuid() || (info.mode & 0o077) !== 0) fail('WORKER_JOB_ROOT', 'Worker jobs need a caller-owned private parent directory.');
  if (credentialPath(root)) fail('WORKER_JOB_ROOT', 'The job parent cannot be an account or system directory.');
  const runtime = `/run/user/${process.getuid()}`, runtimeInfo = await lstat(await regularPath(runtime, true));
  if (runtimeInfo.uid !== process.getuid() || (runtimeInfo.mode & 0o077) !== 0 || !(await lstat(join(runtime, 'bus'))).isSocket()) unavailable('A private user systemd manager socket is unavailable.');
  const env = { PATH: '/usr/bin:/bin', LANG: 'C.UTF-8', XDG_RUNTIME_DIR: runtime, DBUS_SESSION_BUS_ADDRESS: `unix:path=${runtime}/bus` };
  for (const path of Object.values(BIN)) { const file = await lstat(await regularPath(path)); if (!file.isFile() || file.uid !== 0 || (file.mode & 0o022) !== 0 || !(file.mode & 0o111)) unavailable('A required system isolation executable is missing or writable by an untrusted user.'); }
  const manager = await boundedCommand(BIN.control, ['--user', 'show', '--property=Version', '--value'], env);
  if (manager.code !== 0 || !manager.text.trim()) unavailable('The user systemd manager is not available.');
  if (!Array.isArray(options.readOnlyMounts) || options.readOnlyMounts.length < 1 || options.readOnlyMounts.length > 32) fail('WORKER_MOUNTS', 'Select a bounded explicit set of read-only runtime/tool mounts.');
  const mounts: ReadOnlyMount[] = [];
  for (const mount of options.readOnlyMounts) {
    const source = await regularPath(mount.source), target = targetPath(mount.target);
    if (credentialPath(source) || !['/usr', '/tools', '/runtime', '/opt', '/etc/fonts', '/etc/ld.so.cache'].some(allowed => within(target, allowed)) || mounts.some(other => within(target, other.target) || within(other.target, target)) || within(source, root) || within(root, source)) fail('WORKER_MOUNTS', 'A runtime mount overlaps private paths, account data, another mount or job storage.');
    await inspectRuntime(source); mounts.push({ source, target });
  }
  const jobs = new Map<string, { directory: string; finished: boolean }>();
  async function run(command: WorkerCommand, runOptions: WorkerRunOptions = {}): Promise<WorkerResult> {
    const selected = structuredClone(command); validateCommand(selected, mounts, limits);
    if (runOptions.signal?.aborted) throw new ContributeError('WORKER_ABORTED', 'The job was cancelled before preparation.', 5, 'Start a new job if verification is still needed.');
    const id = randomUUID(), unit = `contribute-worker-${id}.scope`, directory = await mkdtemp(join(root, 'job-'));
    const work = join(directory, 'work'), out = join(directory, 'out'); await mkdir(work, { mode: 0o700 }); await mkdir(out, { mode: 0o700 });
    const stdoutPath = join(directory, 'stdout.bin'), stderrPath = join(directory, 'stderr.bin');
    let preparedStdout: import('node:fs/promises').FileHandle | undefined;
    let preparedStderr: import('node:fs/promises').FileHandle | undefined;
    try {
      const fs = await statfs(root, { bigint: true }); if (fs.bavail * fs.bsize < BigInt(limits.writable_bytes + limits.capture_bytes)) fail('WORKER_DISK_RESERVE', 'The selected job volume lacks the declared writable reserve.');
      await copyInputs(runOptions.inputs ?? [], work, limits);
      preparedStdout = await open(stdoutPath, 'wx', 0o600); preparedStderr = await open(stderrPath, 'wx', 0o600);
    } catch (error) { await preparedStdout?.close(); await preparedStderr?.close(); await rm(directory, { recursive: true, force: true }); throw error; }
    const stdout = preparedStdout, stderr = preparedStderr;
    jobs.set(id, { directory, finished: false });
    const args = ['--user', '--scope', '--quiet', '--collect', `--unit=${unit}`, `--property=MemoryMax=${limits.memory_bytes}`, '--property=MemorySwapMax=0', `--property=TasksMax=${limits.processes}`, `--property=CPUQuota=${limits.cpu_percent}%`, `--property=RuntimeMaxSec=${selected.timeout_seconds + 15}`, '--', BIN.limits, `--fsize=${limits.file_bytes}:${limits.file_bytes}`, '--nofile=1024:1024', '--core=0:0', '--memlock=0:0', '--', BIN.bwrap, '--unshare-user', '--unshare-pid', '--unshare-net', '--unshare-ipc', '--unshare-uts', '--unshare-cgroup', '--disable-userns', '--die-with-parent', '--new-session', '--cap-drop', 'ALL', '--clearenv', '--block-fd', '3', '--info-fd', '4'];
    const directories = new Set<string>();
    for (const mount of mounts) { let parent = dirname(mount.target); while (parent !== '/') { directories.add(parent); parent = dirname(parent); } }
    for (const path of [...directories].sort((a, b) => a.length - b.length)) args.push('--dir', path);
    for (const mount of mounts) args.push('--ro-bind', mount.source, mount.target);
    if (mounts.some(mount => within(mount.target, '/usr'))) args.push('--symlink', 'usr/bin', '/bin', '--symlink', 'usr/sbin', '/sbin', '--symlink', 'usr/lib', '/lib', '--symlink', 'usr/lib64', '/lib64');
    args.push('--proc', '/proc', '--remount-ro', '/proc', '--dev', '/dev', '--size', String(Math.min(512 * 1024 ** 2, Math.floor(limits.memory_bytes / 4))), '--tmpfs', '/tmp', '--dir', '/home', '--size', String(32 * 1024 ** 2), '--tmpfs', '/home/worker', '--bind', work, '/work', '--bind', out, '/out', '--remount-ro', '/', '--setenv', 'HOME', '/home/worker', '--setenv', 'PATH', '/usr/bin:/bin', '--setenv', 'LANG', 'C.UTF-8', '--setenv', 'TMPDIR', '/tmp', '--setenv', 'XDG_CACHE_HOME', '/home/worker/.cache');
    for (const [name, value] of Object.entries(selected.env)) args.push('--setenv', name, value);
    args.push('--chdir', selected.cwd, '--', selected.executable, ...selected.argv);
    const child = spawn(BIN.systemd, args, { cwd: directory, env, shell: false, detached: true, stdio: ['ignore', 'pipe', 'pipe', 'pipe', 'pipe'] });
    const state: { termination: WorkerResult['termination'] } = { termination: 'exited' }; let bytes = 0, started = false, stopping: Promise<void> | null = null, timeout: NodeJS.Timeout | undefined, storageTimer: NodeJS.Timeout | undefined, storageScan: Promise<void> | null = null;
    let startedAt = new Date().toISOString(), cgroup = '', launcherStopped = false, cleanupConfirmed = false;
    const kill = (reason: WorkerResult['termination']) => {
      if (state.termination === 'exited') state.termination = reason;
      stopping ??= (async () => { await boundedCommand(BIN.control, ['--user', 'kill', '--kill-whom=all', '--signal=KILL', unit], env, 2500); try { if (child.pid && !launcherStopped) process.kill(-child.pid, 'SIGKILL'); } catch { /* scope already gone */ } })();
      return stopping;
    };
    const checkStorage = async () => {
      try { const a = await inspectTree(work, limits, false), b = await inspectTree(out, limits, false); if (a.bytes + b.bytes > limits.writable_bytes || a.entries + b.entries > limits.writable_entries) await kill('storage_limit'); }
      catch { await kill('storage_limit'); }
    };
    const abort = () => { void kill('aborted'); }; runOptions.signal?.addEventListener('abort', abort, { once: true });
    const copyCapture = async (stream: NonNullable<typeof child.stdout>, file: typeof stdout) => {
      for await (const chunk of stream) {
        const data = Buffer.from(chunk as Uint8Array), allowed = Math.min(data.length, Math.max(0, limits.capture_bytes - bytes)); bytes += data.length;
        if (allowed) await file.writeFile(data.subarray(0, allowed));
        if (bytes > limits.capture_bytes) await kill('capture_limit');
      }
    };
    const captures = [copyCapture(child.stdout!, stdout), copyCapture(child.stderr!, stderr)];
    for (const capture of captures) void capture.catch(() => kill('aborted'));
    const end = new Promise<{ code: number | null; signal: NodeJS.Signals | null }>((done, reject) => { child.once('error', error => { launcherStopped = true; reject(error); }); child.once('exit', (code, signal) => { launcherStopped = true; done({ code, signal }); }); });
    void end.catch(() => undefined);
    const setup = new AbortController();
    try {
      cgroup = await Promise.race([verifyCgroup(unit, env, limits, Date.now() + 10_000, setup.signal), end.then(() => unavailable('The isolation process ended before its boundary could be verified.'))]);
      const sandboxPid = await verifyNamespaces(child.stdio[4]);
      const scopeProcesses = (await readFile(join(cgroup, 'cgroup.procs'), 'utf8')).trim().split('\n').map(Number);
      if (!scopeProcesses.includes(sandboxPid)) unavailable('The sandbox process is outside its verified resource scope.');
      const gate = child.stdio[3]; if (!gate || !('write' in gate)) unavailable('The sandbox startup barrier is unavailable.');
      if (runOptions.signal?.aborted) { await kill('aborted'); } else {
        startedAt = new Date().toISOString(); started = true; gate.end('1');
        timeout = setTimeout(() => { void kill('timed_out'); }, selected.timeout_seconds * 1000);
        storageTimer = setInterval(() => {
          if (storageScan) return;
          storageScan = checkStorage().finally(() => { storageScan = null; });
        }, 250);
      }
      const result = await end;
      if (timeout) clearTimeout(timeout); if (storageTimer) clearInterval(storageTimer);
      // Stop the entire scope, including detached descendants, before inspecting output paths.
      await kill(state.termination);
      await ensureStopped(cgroup);
      cleanupConfirmed = true;
      await storageScan; await checkStorage();
      await Promise.race([Promise.all(captures), new Promise<never>((_, reject) => setTimeout(() => { child.stdout?.destroy(); child.stderr?.destroy(); reject(new ContributeError('WORKER_CAPTURE_TIMEOUT', 'Worker capture did not close after its scope was killed.', 6, 'Preserve the private job and inspect the host isolation setup.')); }, 5000).unref())]);
      const output = state.termination === 'storage_limit' ? [] : (await inspectTree(out, limits, true)).files;
      const record: WorkerResult = { schema_version: 1, job_id: id, implementation_id: selected.implementation_id, job_directory: directory, workspace_directory: work, output_directory: out, stdout_path: stdoutPath, stderr_path: stderrPath, exit_code: result.code, signal: result.signal, termination: state.termination, started_at: startedAt, ended_at: new Date().toISOString(), capture_complete: state.termination !== 'capture_limit', output_files: output, isolation: { implementation: 'linux-bubblewrap-systemd-v1', private_namespaces: namespaceNames, cgroup_limits_verified: true, limits: { ...limits }, writable_storage: 'private-directory-with-monitored-ceiling', raw_logs_private: true } };
      await writeFile(join(directory, 'result.json'), canonicalJson(record), { flag: 'wx', mode: 0o600 }); return record;
    } catch (error) {
      await kill('aborted'); child.stdout?.destroy(); child.stderr?.destroy(); child.stdio[4]?.destroy();
      await Promise.race([Promise.allSettled([end, ...captures]), new Promise<void>(done => setTimeout(done, 5000).unref())]);
      const details = { private_job: { job_id: id, job_directory: directory } };
      try {
        if (!launcherStopped) unavailable('The isolation launcher has not terminated.');
        if (cgroup) await ensureStopped(cgroup); else await ensureFailedSetupStopped(unit, env);
        cleanupConfirmed = true;
      } catch { cleanupConfirmed = false; throw new ContributeError('WORKER_CLEANUP_UNCONFIRMED', 'Worker termination could not be confirmed; the job remains non-disposable.', 8, 'Inspect the dedicated execution host and confirm the scope is empty before manual recovery.', details); }
      if (!started) throw new ContributeError('WORKER_UNAVAILABLE', 'Isolation setup failed before the submitted command was released.', 3, 'Inspect the private worker logs and fix the Linux isolation setup. Never fall back to host execution.', details);
      throw new ContributeError('WORKER_EVIDENCE_FAILED', 'The worker stopped, but complete output evidence could not be collected.', 6, 'Inspect the private diagnostic directory; do not publish this failed execution as complete.', details);
    } finally {
      setup.abort();
      if (timeout) clearTimeout(timeout); if (storageTimer) clearInterval(storageTimer); runOptions.signal?.removeEventListener('abort', abort); await stdout.close(); await stderr.close(); jobs.get(id)!.finished = cleanupConfirmed;
    }
  }
  return { run, async dispose(result) { const job = jobs.get(result.job_id); if (!job || !job.finished || job.directory !== result.job_directory || !within(job.directory, root) || await realpath(job.directory) !== job.directory) fail('WORKER_DISPOSE', 'Only this instance’s completed private jobs can be disposed.'); await rm(job.directory, { recursive: true, force: false }); jobs.delete(result.job_id); } };
}
