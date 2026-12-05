import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { spawnSync } from 'node:child_process';
import { project, task, SEED } from '../../fixtures/contracts/builders.js';
import { loadSelectedTask, taskSelection } from '../../src/shared/project.js';

async function fixture() {
  const root = await mkdtemp(join(tmpdir(), 'kit-command-')), definition = task();
  definition.condition.allowed_access = ['workspace-write'];
  const directory = join(root, 'tasks/small-trial/v1'); await mkdir(directory, { recursive: true });
  await writeFile(join(root, 'project.json'), JSON.stringify(project()));
  await writeFile(join(directory, 'task.json'), JSON.stringify(definition));
  await writeFile(join(directory, 'seed.txt'), SEED); return root;
}
test('task selection rejects traversal and unlisted revisions', async () => {
  for (const value of ['../other@v1', 'task@../v1', 'task@v1/else', 'task', 'task@v..1']) assert.throws(() => taskSelection(value));
  const root = await fixture(), selected = await loadSelectedTask(root, 'small-trial@v1');
  assert.equal(selected.task.seed.sha256, task().seed.sha256);
  const record = project(); record.tasks = [];
  await writeFile(join(root, 'project.json'), JSON.stringify(record));
  await assert.rejects(() => loadSelectedTask(root, 'small-trial@v1'));
});
test('CLI doctor reports unsupported client without invoking inference or leaking provider configuration', async () => {
  const root = await fixture();
  const result = spawnSync(process.execPath, ['dist/src/cli.js', '--json', 'doctor', '--project', root, '--task', 'small-trial@v1', '--agent', 'codex', '--client-executable', process.execPath, '--included-plan', '--acknowledge-setup'], { encoding: 'utf8', env: { ...process.env, OPENAI_API_KEY: 'synthetic-secret-do-not-print' } });
  assert.equal(result.status, 3, result.stderr); const report = JSON.parse(result.stdout);
  assert.equal(report.data.ready, false); assert(report.data.checks.some((check: { id: string; status: string }) => check.id === 'client' && check.status === 'fail'));
  assert(!result.stdout.includes('synthetic-secret-do-not-print'));
});
test('CLI start presents conditions without creating a run or spending allowance unless confirmed', async () => {
  const root = await fixture();
  const result = spawnSync(process.execPath, ['dist/src/cli.js', 'start', '--json', '--project', root, '--task', 'small-trial@v1', '--agent', 'codex', '--model', 'selected-model', '--client-executable', process.execPath, '--limit-seconds', '120'], { encoding: 'utf8' });
  assert.equal(result.status, 3, result.stderr); const report = JSON.parse(result.stdout);
  assert.equal(report.data.configuration.model, 'selected-model'); assert.equal(report.data.limit.seconds, 120);
  assert.match(report.next_action, /confirm-run/); assert.equal(report.data.run_id, undefined);
});
test('isolated check CLI requires reviewed configuration and rejects a shell-string command before execution', async () => {
  const root = await fixture(), config = join(root, 'worker.json');
  await writeFile(config, JSON.stringify({ worker: { jobRoot: root, readOnlyMounts: [] }, command: 'echo must-not-run', inputs: [] }));
  const invoke = (args: string[]) => spawnSync(process.execPath, ['dist/src/cli.js', '--json', 'run-check', '--config', config, ...args], { encoding: 'utf8' });
  const unreviewed = invoke([]); assert.equal(unreviewed.status, 2); assert.equal(JSON.parse(unreviewed.stdout).code, 'INVALID_ARGUMENT');
  const malformed = invoke(['--reviewed-config']); assert.equal(malformed.status, 2); assert.equal(JSON.parse(malformed.stdout).code, 'WORKER_CONFIG_INVALID');
  assert(!malformed.stdout.includes('must-not-run'));
});
