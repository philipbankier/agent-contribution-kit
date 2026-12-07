import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, writeFile, readFile, cp, rm, realpath } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { canonicalJson } from '../../src/contracts/index.js';
import { task, project, SEED } from '../../fixtures/contracts/builders.js';
import { FakeClient } from '../../fixtures/core/fake-client.js';
import { FixtureClient } from '../github/fixture.js';
import { prepareRun, startRun, setRunOutcome, sealRun } from '../../src/core/index.js';
import { packageRun, readLocalPackage, submitPackage } from '../../src/shared/package.js';

async function fixture(t: { after(fn: () => Promise<void>): void }) {
  const root = await realpath(await mkdtemp(join(tmpdir(), 'package-test-'))); t.after(() => rm(root, { recursive: true, force: true }));
  const directory = join(root, 'project'), taskDirectory = join(directory, 'tasks/small-trial/v1'); await mkdir(taskDirectory, { recursive: true });
  // This fixture executes Node on the current host; it does not expand a published task's support matrix.
  assert(['linux', 'darwin', 'win32'].includes(process.platform)); assert(['x64', 'arm64'].includes(process.arch));
  const syntheticTask = task(); syntheticTask.prerequisites.platforms = [{ os: process.platform as 'linux'|'darwin'|'win32', arch: process.arch as 'x64'|'arm64' }];
  await writeFile(join(directory, 'project.json'), canonicalJson(project())); await writeFile(join(taskDirectory, 'task.json'), canonicalJson(syntheticTask)); await writeFile(join(taskDirectory, 'seed.txt'), SEED);
  const adapter = new FakeClient(), run = await prepareRun({ projectDirectory: directory, taskDirectory, task: syntheticTask, adapter, configuration: { model: 'example-model', effort: null }, accessMode: 'workspace', workspaceRoot: join(root, 'workspaces'), acknowledgedHumanSteps: true });
  await startRun({ runDirectory: run.run_directory, adapter });
  await setRunOutcome(run.run_directory, { status: 'failed', terminal_reason: 'failed', missing_deliverables: [{ role: 'output', reason: 'failed' }], observed_violations: [] });
  await sealRun({ runDirectory: run.run_directory, artifactPaths: [] });
  return { root, adapter, run, output: join(root, 'package') };
}
test('packaging a faithful failed trial preserves its sealed bytes and resumes local chunks without inference', async t => {
  const f = await fixture(t), options = { runDirectory: f.run.run_directory, outputDirectory: f.output, reviewed: true };
  const first = await packageRun(options), second = await packageRun(options);
  assert.equal(f.adapter.launches, 1); assert.deepEqual(second.artifacts, first.artifacts); assert.equal((await readLocalPackage(f.output)).run_id, f.run.run_id);
  assert(!first.artifacts.some(artifact => artifact.role === 'output')); assert(first.artifacts.some(artifact => artifact.id === 'redactions'));
  await assert.rejects(() => packageRun({ ...options, metadata: { rebuild: { mode: 'full_source', source_artifact_ids: ['source'], instructions_artifact_id: 'instructions', external_prerequisites: [] } } }), { code: 'PACKAGE_PLAN_CHANGED' });
});
test('a forged package cannot redirect a chunk outside its reviewed local directory', async t => {
  const f = await fixture(t), bundle = await packageRun({ runDirectory: f.run.run_directory, outputDirectory: f.output, reviewed: true });
  const first = bundle.artifacts[0]!.parts[0]!, outside = join(f.root, 'other-private-file'); await cp(first.path, outside); first.path = outside;
  await writeFile(join(f.output, 'package.json'), canonicalJson(bundle)); await assert.rejects(() => readLocalPackage(f.output), { code: 'PACKAGE_PATH_UNSAFE' });
});
test('claimed normalized observations must match the reviewed artifact bytes', async t => {
  const f = await fixture(t), bundle = await packageRun({ runDirectory: f.run.run_directory, outputDirectory: f.output, reviewed: true });
  bundle.normalized.observations.model[0]!.value = 'different-model'; await writeFile(join(f.output, 'package.json'), canonicalJson(bundle));
  await assert.rejects(() => readLocalPackage(f.output), { code: 'PACKAGE_INDEX_CHANGED' });
});
test('unsupported synthetic native evidence is rejected before any GitHub upload', async t => {
  const f = await fixture(t); await packageRun({ runDirectory: f.run.run_directory, outputDirectory: f.output, reviewed: true });
  const client = new FixtureClient(); await assert.rejects(() => submitPackage(client, { packageDirectory: f.output }), { code: 'LOCAL_ADMISSION_FAILED' }); assert.equal(client.uploads, 0); assert.equal(client.pullCreations, 0);
});
test('a reviewed package cannot redirect its public upload destination to a matching cloned project', async t => {
  const f = await fixture(t), bundle = await packageRun({ runDirectory: f.run.run_directory, outputDirectory: f.output, reviewed: true });
  bundle.project.repository = 'other-owner/other-project'; await writeFile(join(f.output, 'package.json'), canonicalJson(bundle));
  await assert.rejects(() => readLocalPackage(f.output), { code: 'PACKAGE_PLAN_CHANGED' });
  const client = new FixtureClient(); await assert.rejects(() => submitPackage(client, { packageDirectory: f.output }), { code: 'PACKAGE_PLAN_CHANGED' }); assert.equal(client.uploads, 0); assert.equal(client.pullCreations, 0);
});
