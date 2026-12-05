import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createServer } from 'node:net';
import { lstat, mkdir, mkdtemp, readFile, readdir, rm, symlink, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { createHash } from 'node:crypto';
import { createLinuxWorker, type WorkerCommand, type WorkerResult } from '../../../src/worker/index.js';
import { runProfileCommand, type ProfileCommand } from '../../../src/profiles/openpop/map.js';
import { ContributeError } from '../../../src/shared/errors.js';

const runtime = ['bin', 'lib', 'lib64'].map(name => ({ source: `/usr/${name}`, target: `/usr/${name}` }));
const command = (script: string, extra: Partial<WorkerCommand> = {}): WorkerCommand => ({ implementation_id: 'boundary-canary-v1', executable: '/usr/bin/python3', argv: ['-c', script], cwd: '/work', timeout_seconds: 6, env: {}, requires_disposable_worker: true, ...extra });
const codeIs = (code: string) => (error: unknown) => error instanceof ContributeError && error.code === code;

test('real Linux execution boundary: namespace, resource and credential canaries (no skip or host fallback)', { timeout: 120_000 }, async t => {
  const root = await mkdtemp('/tmp/contribute-worker-canaries-');
  const jobs = join(root, 'jobs'), source = join(root, 'source'), tools = join(root, 'tools');
  await Promise.all([mkdir(jobs, { mode: 0o700 }), mkdir(source), mkdir(tools)]);
  const canary = join(root, 'host-secret.txt'), hostWrite = join(root, 'host-write.txt');
  await writeFile(canary, 'SYNTHETIC-HOST-CREDENTIAL-CANARY', { mode: 0o600 });
  await writeFile(join(source, 'input.txt'), 'source-before'); await writeFile(join(tools, 'readonly.txt'), 'trusted-tool-data');
  const worker = await createLinuxWorker({ jobRoot: jobs, readOnlyMounts: [...runtime, { source: tools, target: '/tools' }], limits: { memory_bytes: 128 * 1024 ** 2, processes: 16, cpu_percent: 100, writable_bytes: 8 * 1024 ** 2, file_bytes: 4 * 1024 ** 2, writable_entries: 1000, capture_bytes: 16 * 1024, timeout_seconds: 10 } });
  const results: WorkerResult[] = [];
  const run = async (script: string, extra: Partial<WorkerCommand> = {}) => { const result = await worker.run(command(script, extra)); results.push(result); return result; };
  try {
    await t.test('host credential/read/write/env denial, readonly tools and disposable writable project', async () => {
      const previous = process.env.CONTRIBUTE_SYNTHETIC_HOST_SECRET; process.env.CONTRIBUTE_SYNTHETIC_HOST_SECRET = 'SYNTHETIC-ENV-CANARY';
      let result: WorkerResult;
      try { result = await worker.run(command(`
import os, json
from pathlib import Path
checks = {}
for key, path in [('host_read', ${JSON.stringify(canary)}), ('proc_escape', '/proc/1/root' + ${JSON.stringify(canary)})]:
    try: Path(path).read_text(); checks[key] = False
    except OSError: checks[key] = True
for key, path in [('host_write', ${JSON.stringify(hostWrite)}), ('tool_write', '/tools/readonly.txt'), ('root_write', '/undeclared.txt')]:
    try: Path(path).write_text('altered'); checks[key] = False
    except OSError: checks[key] = True
checks['env_secret_absent'] = 'CONTRIBUTE_SYNTHETIC_HOST_SECRET' not in os.environ
checks['auth_env_absent'] = all(k not in os.environ for k in ['SSH_AUTH_SOCK', 'DBUS_SESSION_BUS_ADDRESS', 'GITHUB_TOKEN', 'GOOGLE_APPLICATION_CREDENTIALS'])
checks['home_empty'] = list(Path.home().iterdir()) == []
checks['host_bus_absent'] = not Path('/run/user').exists()
checks['private_pid'] = os.getpid() < 10
status = dict(line.split(':', 1) for line in Path('/proc/self/status').read_text().splitlines() if ':' in line)
checks['capabilities_dropped'] = int(status['CapEff'].strip(), 16) == 0
checks['no_new_privileges'] = status['NoNewPrivs'].strip() == '1'
checks['source_read'] = Path('/work/project/input.txt').read_text() == 'source-before'
Path('/work/project/input.txt').write_text('private-copy-after')
Path('/out/allowed.txt').write_text('allowed output')
print(json.dumps(checks))
`), { inputs: [{ source, target: 'project' }] }); results.push(result); }
      finally { if (previous === undefined) delete process.env.CONTRIBUTE_SYNTHETIC_HOST_SECRET; else process.env.CONTRIBUTE_SYNTHETIC_HOST_SECRET = previous; }
      assert.equal(result.exit_code, 0, await readFile(result.stderr_path, 'utf8')); assert.equal(result.termination, 'exited');
      const facts = JSON.parse(await readFile(result.stdout_path, 'utf8')) as Record<string, boolean>;
      assert.equal(Object.keys(facts).length, 13); for (const [key, value] of Object.entries(facts)) assert.equal(value, true, key);
      assert.equal(await readFile(canary, 'utf8'), 'SYNTHETIC-HOST-CREDENTIAL-CANARY');
      await assert.rejects(lstat(hostWrite), { code: 'ENOENT' });
      assert.equal(await readFile(join(source, 'input.txt'), 'utf8'), 'source-before');
      assert.equal(await readFile(join(tools, 'readonly.txt'), 'utf8'), 'trusted-tool-data');
      assert.deepEqual(result.output_files, [{ path: 'allowed.txt', size_bytes: 14, sha256: createHash('sha256').update('allowed output').digest('hex') }]);
      assert.equal((await lstat(result.stdout_path)).mode & 0o077, 0); assert.equal((await lstat(result.job_directory)).mode & 0o077, 0);
      assert.equal(result.isolation.cgroup_limits_verified, true);
      assert.deepEqual(result.isolation.private_namespaces, ['user', 'mount', 'pid', 'network', 'ipc', 'uts', 'cgroup']);
    });
    await t.test('host loopback positive control is reachable outside and denied inside', async () => {
      const server = createServer(socket => { socket.on('error', () => undefined); socket.end('host-only'); });
      await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
      try {
        const port = (server.address() as { port: number }).port;
        const { connect } = await import('node:net');
        await new Promise<void>((resolve, reject) => { const socket = connect(port, '127.0.0.1', () => { socket.destroy(); resolve(); }); socket.once('error', reject); });
        const result = await run(`import socket\ns = socket.socket(); s.settimeout(1)\ntry: s.connect(('127.0.0.1', ${port})); raise Exception('host reachable')\nexcept OSError: print('NETWORK_DENIED')`);
        assert.equal(result.exit_code, 0, await readFile(result.stderr_path, 'utf8')); assert.equal((await readFile(result.stdout_path, 'utf8')).trim(), 'NETWORK_DENIED');
      } finally { await new Promise<void>((resolve, reject) => server.close(error => error ? reject(error) : resolve())); }
    });
    await t.test('two peers can communicate inside the job network namespace', async () => {
      const result = await run("import socket\nserver=socket.socket(); server.bind(('127.0.0.1', 0)); server.listen(1)\nclient=socket.socket(); client.connect(server.getsockname())\npeer, address=server.accept(); client.sendall(b'job-only'); assert peer.recv(8)==b'job-only'\nprint('PRIVATE_PEERS_CONNECTED')");
      assert.equal(result.exit_code, 0, await readFile(result.stderr_path, 'utf8'));
      assert.equal((await readFile(result.stdout_path, 'utf8')).trim(), 'PRIVATE_PEERS_CONNECTED');
    });
    await t.test('timeout kills detached descendants before output inspection', async () => {
      const script = `import os, time\nfrom pathlib import Path\nif os.fork() == 0:\n os.setsid(); time.sleep(2); Path('/out/escaped-child').write_text('bad'); os._exit(0)\nPath('/out/started').write_text('started')\ntime.sleep(10)`;
      const result = await run(script, { timeout_seconds: 1 }); assert.equal(result.termination, 'timed_out');
      await new Promise(resolve => setTimeout(resolve, 2200));
      assert.deepEqual(await readdir(result.output_directory), ['started']);
    });
    await t.test('cancellation terminates an active namespace and its scope', async () => {
      const controller = new AbortController();
      const pending = worker.run(command('import time; time.sleep(10)'), { signal: controller.signal });
      const timer = setTimeout(() => controller.abort(), 500);
      try { const result = await pending; results.push(result); assert.equal(result.termination, 'aborted'); }
      finally { clearTimeout(timer); }
      await assert.rejects(worker.run(command('pass'), { signal: controller.signal }), codeIs('WORKER_ABORTED'));
    });
    await t.test('further user namespaces are disabled', async () => {
      const result = await run("import subprocess\np = subprocess.run(['/usr/bin/unshare', '--user', '--map-root-user', '/usr/bin/true'], capture_output=True)\nassert p.returncode != 0\nprint('NESTED_USERNS_DENIED')");
      assert.equal(result.exit_code, 0, await readFile(result.stderr_path, 'utf8'));
      assert.equal((await readFile(result.stdout_path, 'utf8')).trim(), 'NESTED_USERNS_DENIED');
    });
    await t.test('stdout and stderr share one hard capture ceiling', async () => {
      const result = await run("import os\nwhile True: os.write(1, b'x' * 65536); os.write(2, b'y' * 65536)");
      assert.equal(result.termination, 'capture_limit'); assert.equal(result.capture_complete, false);
      assert.equal((await lstat(result.stdout_path)).size + (await lstat(result.stderr_path)).size, 16 * 1024);
    });
    await t.test('kernel cgroup process ceiling actually rejects excess children', async () => {
      const result = await run(`import subprocess\nchildren=[]\ntry:\n for i in range(64): children.append(subprocess.Popen(['/usr/bin/sleep','10']))\nexcept OSError: print('PROCESS_LIMIT_ENFORCED')\nfinally:\n for child in children: child.kill(); child.wait()`);
      assert.equal(result.exit_code, 0, await readFile(result.stderr_path, 'utf8')); assert.match(await readFile(result.stdout_path, 'utf8'), /PROCESS_LIMIT_ENFORCED/);
    });
    await t.test('kernel cgroup memory ceiling stops an oversized allocation', async () => {
      const result = await run("data = bytearray(512 * 1024 * 1024)\nprint('MEMORY_LIMIT_BYPASSED')");
      assert.notEqual(result.exit_code, 0); assert.doesNotMatch(await readFile(result.stdout_path, 'utf8'), /MEMORY_LIMIT_BYPASSED/);
    });
    await t.test('per-file resource limit stops oversized writes', async () => {
      const result = await run("open('/out/too-big', 'wb').write(b'x' * (6 * 1024 * 1024))");
      assert.notEqual(result.exit_code, 0); assert.equal((await lstat(join(result.output_directory, 'too-big'))).size, 4 * 1024 ** 2);
    });
    await t.test('aggregate storage ceiling is checked even when a short job beats the monitor', async () => {
      const result = await run("from pathlib import Path\nfor i in range(3): Path('/out/' + str(i)).write_bytes(b'x' * (3 * 1024 * 1024))");
      assert.equal(result.termination, 'storage_limit'); assert.deepEqual(result.output_files, []);
    });
    await t.test('ProfileCommand executes argv literally and returns private output for review', async () => {
      const arg = '$(touch /out/not-created); `false`';
      const profile: ProfileCommand = command('import sys; print(sys.argv[1])', { argv: ['-c', 'import sys; print(sys.argv[1])', arg] });
      const result = await runProfileCommand(profile, worker); results.push(result);
      assert.equal(result.exit_code, 0); assert.equal((await readFile(result.stdout_path, 'utf8')).trim(), arg); assert.deepEqual(result.output_files, []);
    });
    await t.test('unapproved environment and host executable fail before execution', async () => {
      await assert.rejects(worker.run(command('pass', { env: { GITHUB_TOKEN: 'synthetic' } })), codeIs('WORKER_ENVIRONMENT'));
      await assert.rejects(worker.run(command('pass', { executable: '/home/user/tool' })), codeIs('WORKER_COMMAND_PATH'));
      await assert.rejects(worker.run(command('pass', { timeout_seconds: 11 })), codeIs('WORKER_COMMAND'));
    });
    await t.test('input symlinks cannot import outside files', async () => {
      const before = await readdir(jobs);
      await symlink(canary, join(source, 'bad-link'));
      await assert.rejects(worker.run(command('pass'), { inputs: [{ source, target: 'project' }] }));
      await rm(join(source, 'bad-link'));
      assert.deepEqual(await readdir(jobs), before);
    });
    await t.test('output symlinks cannot trick privileged output inspection', async () => {
      const result = await run(`import os\nos.symlink(${JSON.stringify(canary)}, '/out/forbidden-link')`);
      assert.equal(result.termination, 'storage_limit'); assert.deepEqual(result.output_files, []);
    });
    await t.test('credential configuration nested within a selected input is rejected', async () => {
      await mkdir(join(source, '.codex')); await writeFile(join(source, '.codex', 'auth.json'), 'SYNTHETIC-CREDENTIAL-ONLY');
      try { await assert.rejects(worker.run(command('pass'), { inputs: [{ source, target: 'project' }] }), codeIs('WORKER_CREDENTIAL_PATH')); }
      finally { await rm(join(source, '.codex'), { recursive: true }); }
    });
    await t.test('runtime sockets and broad account mounts are rejected', async () => {
      await assert.rejects(createLinuxWorker({ jobRoot: jobs, readOnlyMounts: [{ source: '/home', target: '/tools' }] }), codeIs('WORKER_MOUNTS'));
      await assert.rejects(createLinuxWorker({ jobRoot: jobs, readOnlyMounts: [{ source: '/usr', target: '/usr' }] }), codeIs('WORKER_MOUNTS'));
      const socketRoot = join(root, 'socket-runtime'); await mkdir(socketRoot);
      const socket = createServer(); await new Promise<void>(resolve => socket.listen(join(socketRoot, 'auth.sock'), resolve));
      try { await assert.rejects(createLinuxWorker({ jobRoot: jobs, readOnlyMounts: [{ source: socketRoot, target: '/tools' }] }), codeIs('WORKER_RUNTIME_SPECIAL_FILE')); }
      finally { await new Promise<void>(resolve => socket.close(() => resolve())); }
    });
    await t.test('missing runtime loader fails closed and cannot execute host command', async () => {
      const narrow = await createLinuxWorker({ jobRoot: jobs, readOnlyMounts: [{ source: '/usr/bin/true', target: '/runtime/true' }], limits: { writable_bytes: 8 * 1024 ** 2, file_bytes: 4 * 1024 ** 2 } });
      const result = await narrow.run(command('', { executable: '/runtime/true', argv: [] }));
      assert.notEqual(result.exit_code, 0); await narrow.dispose(result);
    });
    await t.test('a real mount setup failure never releases candidate code or falls back to host execution', async () => {
      const obsolete = join(root, 'obsolete-runtime'); await writeFile(obsolete, 'synthetic runtime');
      const failing = await createLinuxWorker({ jobRoot: jobs, readOnlyMounts: [...runtime, { source: obsolete, target: '/runtime/obsolete' }], limits: { writable_bytes: 8 * 1024 ** 2, file_bytes: 4 * 1024 ** 2 } });
      await rm(obsolete);
      let failure: ContributeError | undefined;
      try { await failing.run(command(`from pathlib import Path\nPath(${JSON.stringify(hostWrite)}).write_text('must never execute')`)); }
      catch (error) { assert.ok(error instanceof ContributeError); failure = error; }
      assert.equal(failure?.code, 'WORKER_UNAVAILABLE');
      await assert.rejects(lstat(hostWrite), { code: 'ENOENT' });
      const details = failure!.details as { private_job: { job_id: string; job_directory: string } };
      assert.ok((await readFile(join(details.private_job.job_directory, 'stderr.bin'), 'utf8')).includes('bwrap:'));
      await failing.dispose(details.private_job);
    });
    await t.test('disposal rejects other jobs and removes owned completed jobs only', async () => {
      const result = results[0]!; await assert.rejects(worker.dispose({ ...result, job_directory: source }), codeIs('WORKER_DISPOSE'));
    });
  } finally {
    for (const result of results) await worker.dispose(result);
    await rm(root, { recursive: true, force: true });
  }
});
