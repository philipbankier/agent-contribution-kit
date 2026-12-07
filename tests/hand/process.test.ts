import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { setTimeout as delay } from 'node:timers/promises';
import { runTool, toolEnvironment } from '../../src/hand/process.js';

test('timeout kills a real owned POSIX descendant after its wrapper exits with inherited capture pipes', { skip: process.platform === 'win32', timeout: 8000 }, async t => {
  const root = await mkdtemp(join(tmpdir(), 'hand descendant cleanup ')), pidFile = join(root, 'descendant.pid'), heartbeat = join(root, 'heartbeat.txt');
  let descendant: number | undefined;
  async function stillRunning(): Promise<boolean> {
    if (descendant === undefined) return false;
    try {
      if (process.platform === 'linux') {
        const stat = await readFile(`/proc/${descendant}/stat`, 'utf8');
        if (['Z', 'X'].includes(stat.slice(stat.lastIndexOf(')') + 2).split(' ')[0]!)) return false;
        // Do not signal a reused PID during failure cleanup.
        const command = await readFile(`/proc/${descendant}/cmdline`, 'utf8');
        if (!command.includes(join(root, 'descendant.cjs'))) return false;
      }
      process.kill(descendant, 0); return true;
    } catch (error) { if (['ENOENT', 'ESRCH'].includes((error as NodeJS.ErrnoException).code ?? '')) return false; throw error; }
  }
  t.after(async () => { if (await stillRunning()) try { process.kill(descendant!, 'SIGKILL'); } catch { /* already ended */ } await rm(root, { recursive: true, force: true }); });
  await writeFile(join(root, 'descendant.cjs'), `const fs=require('node:fs');\nfs.writeFileSync(process.argv[2],'started');\nprocess.stdout.write('descendant-ready\\n');\nprocess.send('ready');\nsetInterval(()=>fs.appendFileSync(process.argv[2],'tick\\n'),50);\n`);
  await writeFile(join(root, 'wrapper.cjs'), `const fs=require('node:fs'),{spawn}=require('node:child_process');\nconst child=spawn(process.execPath,[process.argv[2],process.argv[4]],{stdio:['ignore','inherit','inherit','ipc']});\nfs.writeFileSync(process.argv[3],String(child.pid));\nchild.once('message',()=>process.exit(0));\n`);
  const timeoutMs = 1000, started = Date.now();
  const result = await runTool({ executable: process.execPath }, [join(root, 'wrapper.cjs'), join(root, 'descendant.cjs'), pidFile, heartbeat], { cwd: root, env: toolEnvironment(root), timeoutMs });
  descendant = Number(await readFile(pidFile, 'utf8')); assert.ok(Number.isSafeInteger(descendant) && descendant > 0);
  assert.equal(result.code, 0, 'The wrapper exited successfully before descendant cleanup.');
  assert.equal(result.reason, 'timed_out'); assert.match(result.stdout.toString(), /descendant-ready/);
  assert.ok(Date.now() - started < timeoutMs + 1500, 'Cleanup should close inherited pipes promptly, without the hard-stop fallback.');
  const deadline = Date.now() + 500; while (await stillRunning() && Date.now() < deadline) await delay(20);
  assert.equal(await stillRunning(), false, 'The descendant must have ended, not merely lost capture readers.');
  const finalBytes = await readFile(heartbeat); await delay(100); assert.deepEqual(await readFile(heartbeat), finalBytes, 'No timed-out descendant keeps writing control outputs.');
});
