import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, writeFile, readFile, cp, rm, realpath, access } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { fileURLToPath } from 'node:url';
import { canonicalJson, recordDigest } from '../../src/contracts/index.js';
import { task, project, SEED } from '../../fixtures/contracts/builders.js';
import { FakeClient } from '../../fixtures/core/fake-client.js';
import { FixtureClient } from '../github/fixture.js';
import { prepareRun, startRun, setRunOutcome, sealRun } from '../../src/core/index.js';
import { packageRun, readLocalPackage, submitPackage, submissionHeader } from '../../src/shared/package.js';
import type { EvidenceExport } from '../../src/evidence/export.js';

interface FixtureOutput { id: string; role: string; name: string; bytes: string }
async function fixture(t: { after(fn: () => Promise<void>): void }, outputs: FixtureOutput[] = []) {
  const root = await realpath(await mkdtemp(join(tmpdir(), 'package-test-'))); t.after(() => rm(root, { recursive: true, force: true }));
  const directory = join(root, 'project'), taskDirectory = join(directory, 'tasks/small-trial/v1'); await mkdir(taskDirectory, { recursive: true });
  // This fixture executes Node on the current host; it does not expand a published task's support matrix.
  assert(['linux', 'darwin', 'win32'].includes(process.platform)); assert(['x64', 'arm64'].includes(process.arch));
  const syntheticTask = task(); syntheticTask.prerequisites.platforms = [{ os: process.platform as 'linux'|'darwin'|'win32', arch: process.arch as 'x64'|'arm64' }];
  syntheticTask.deliverables.push({ role: 'notes', path: 'notes.md', media_type: 'text/markdown', size_ceiling_bytes: 1024 * 1024, required_for_success: false, allowed_absence_reasons: [] });
  await writeFile(join(directory, 'project.json'), canonicalJson(project())); await writeFile(join(taskDirectory, 'task.json'), canonicalJson(syntheticTask)); await writeFile(join(taskDirectory, 'seed.txt'), SEED);
  const adapter = new FakeClient(), run = await prepareRun({ projectDirectory: directory, taskDirectory, task: syntheticTask, adapter, configuration: { model: 'example-model', effort: null }, accessMode: 'workspace', workspaceRoot: join(root, 'workspaces'), acknowledgedHumanSteps: true });
  await startRun({ runDirectory: run.run_directory, adapter });
  await setRunOutcome(run.run_directory, { status: 'failed', terminal_reason: 'failed', missing_deliverables: outputs.some(file => file.role === 'output') ? [] : [{ role: 'output', reason: 'failed' }], observed_violations: [] });
  for (const file of outputs) await writeFile(join(run.workspace, file.name), file.bytes);
  const sealed = await sealRun({ runDirectory: run.run_directory, artifactPaths: outputs.map(file => ({ id: file.id, role: file.role, path: file.name })) });
  return { root, adapter, run: sealed, output: join(root, 'package') };
}
const optionalOutputs: FixtureOutput[] = [
  { id: 'result', role: 'output', name: 'output.txt', bytes: 'Original required benchmark result.\n' },
  { id: 'pipeline-study', role: 'notes', name: 'notes.md', bytes: 'Private study note: /home/private-person/project and host private-machine.local\n' },
  { id: 'scratch', role: 'extra-notes', name: 'scratch.md', bytes: 'Original optional scratch notes.\n' },
];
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

test('optional generated outputs can be withheld with exact ID disclosure while all original bytes stay sealed', async t => {
  const f = await fixture(t, optionalOutputs), originalFiles = [...f.run.sealed_files.map(file => join(f.run.run_directory, file.path)), join(f.run.run_directory, 'sealed/seal.json'), join(f.run.run_directory, 'seal-plan.json')];
  const originalBytes = await Promise.all(originalFiles.map(file => readFile(file)));
  const options = { runDirectory: f.run.run_directory, outputDirectory: f.output, reviewed: true, excludeOutputIds: ['pipeline-study'] };
  const bundle = await packageRun(options), reread = await readLocalPackage(f.output);
  assert.equal(recordDigest(bundle), recordDigest(reread)); assert.deepEqual(bundle.excluded_output_ids, ['pipeline-study']);
  assert(!bundle.artifacts.some(file => file.id === 'pipeline-study')); assert(bundle.artifacts.some(file => file.id === 'result')); assert(bundle.artifacts.some(file => file.id === 'scratch'));
  await assert.rejects(() => access(join(bundle.export_directory, 'pipeline-study')), { code: 'ENOENT' });
  await assert.rejects(() => access(join(f.output, 'parts/pipeline-study')), { code: 'ENOENT' });
  const exported = JSON.parse(await readFile(join(bundle.export_directory, 'export.json'), 'utf8')) as EvidenceExport;
  const journal = JSON.parse(await readFile(join(f.run.run_directory, `private/export-${recordDigest(exported)}.json`), 'utf8'));
  assert.deepEqual(exported.excluded_output_ids, ['pipeline-study']); assert.deepEqual(journal.excluded_output_ids, ['pipeline-study']);
  assert(!journal.files.some((file: { artifact_id: string }) => file.artifact_id === 'pipeline-study'));
  assert.deepEqual(submissionHeader(f.run, bundle, 'donor').extensions?.withheld_optional_outputs, ['pipeline-study']);
  assert.deepEqual((await packageRun(options)).artifacts, bundle.artifacts); assert.equal(f.adapter.launches, 1);
  assert.deepEqual(await Promise.all(originalFiles.map(file => readFile(file))), originalBytes);
  assert.equal(await readFile(join(f.run.workspace, 'notes.md'), 'utf8'), optionalOutputs[1]!.bytes);
});

test('package retries keep the exact withheld output set and only a new directory permits a new selection', async t => {
  const f = await fixture(t, optionalOutputs), options = { runDirectory: f.run.run_directory, outputDirectory: f.output, reviewed: true, excludeOutputIds: ['pipeline-study', 'scratch'] };
  const bundle = await packageRun(options);
  assert.deepEqual((await packageRun({ ...options, excludeOutputIds: ['scratch', 'pipeline-study'] })).artifacts, bundle.artifacts);
  const { excludeOutputIds: _selection, ...withoutExclusions } = options;
  await assert.rejects(() => packageRun(withoutExclusions), { code: 'PACKAGE_PLAN_CHANGED' });
  for (const excludeOutputIds of [[], ['scratch'], ['pipeline-study']])
    await assert.rejects(() => packageRun({ ...options, excludeOutputIds }), { code: 'PACKAGE_PLAN_CHANGED' });
  const separate = await packageRun({ ...options, outputDirectory: join(f.root, 'another-package'), excludeOutputIds: ['scratch'] });
  assert(separate.artifacts.some(file => file.id === 'pipeline-study')); assert.equal(f.adapter.launches, 1);
});

test('unknown, duplicate and invalid exclusions are refused before creating a package', async t => {
  const f = await fixture(t, optionalOutputs), options = { runDirectory: f.run.run_directory, outputDirectory: f.output, reviewed: true };
  await assert.rejects(() => packageRun({ ...options, excludeOutputIds: ['absent-output'] }), { code: 'UNKNOWN_OUTPUT_EXCLUSION' });
  for (const excludeOutputIds of [['pipeline-study', 'pipeline-study'], ['../notes.md'], [''], ['NOTES'], [1], null, 'pipeline-study'])
    await assert.rejects(() => packageRun({ ...options, excludeOutputIds: excludeOutputIds as string[] }), { code: 'INVALID_OUTPUT_EXCLUSION' });
  await assert.rejects(() => access(f.output), { code: 'ENOENT' });
});

test('required roles and every evidence or reserved supplemental role cannot be excluded', async t => {
  const reserved = ['native-evidence', 'recorder', 'normalized-evidence', 'shared-skill', 'redaction-manifest'];
  const f = await fixture(t, [...optionalOutputs, ...reserved.map((role, index) => ({ id: `reserved-${index}`, role, name: `reserved-${index}.txt`, bytes: 'Synthetic generated file using a reserved role.\n' }))]);
  const options = { runDirectory: f.run.run_directory, outputDirectory: f.output, reviewed: true };
  const evidenceId = f.run.sealed_files.find(file => file.role === 'native-evidence' && file.id.startsWith('segment-'))!.id;
  for (const id of ['result', 'normalized', 'recorder', evidenceId, ...reserved.map((_, index) => `reserved-${index}`)])
    await assert.rejects(() => packageRun({ ...options, excludeOutputIds: [id] }), { code: 'OUTPUT_EXCLUSION_FORBIDDEN' });
  await assert.rejects(() => access(f.output), { code: 'ENOENT' });
});

test('package, plan, export and private journal must agree on the exact optional selection', async t => {
  const f = await fixture(t, optionalOutputs), options = { runDirectory: f.run.run_directory, outputDirectory: f.output, reviewed: true, excludeOutputIds: ['pipeline-study'] };
  const bundle = await packageRun(options), packagePath = join(f.output, 'package.json'), planPath = join(f.output, 'package-plan.json'), exportPath = join(f.output, 'export/export.json');
  const plan = JSON.parse(await readFile(planPath, 'utf8')), exported = JSON.parse(await readFile(exportPath, 'utf8'));
  const journalPath = join(f.run.run_directory, `private/export-${recordDigest(exported)}.json`), journal = JSON.parse(await readFile(journalPath, 'utf8'));
  await writeFile(packagePath, canonicalJson({ ...bundle, excluded_output_ids: [] }));
  await assert.rejects(() => readLocalPackage(f.output), { code: 'PACKAGE_PLAN_CHANGED' });
  await writeFile(packagePath, canonicalJson(bundle));
  await writeFile(planPath, canonicalJson({ ...plan, excluded_output_ids: [] }));
  await assert.rejects(() => readLocalPackage(f.output), { code: 'PACKAGE_PLAN_CHANGED' });
  await writeFile(planPath, canonicalJson(plan));
  await writeFile(exportPath, canonicalJson({ ...exported, excluded_output_ids: [] }));
  await assert.rejects(() => readLocalPackage(f.output), { code: 'PACKAGE_EXPORT_CHANGED' });
  await assert.rejects(() => packageRun(options), { code: 'PACKAGE_EXPORT_CHANGED' });
  await writeFile(exportPath, canonicalJson(exported));
  await writeFile(journalPath, canonicalJson({ ...journal, excluded_output_ids: [] }));
  await assert.rejects(() => readLocalPackage(f.output), { code: 'PACKAGE_EXPORT_CHANGED' });
  await writeFile(journalPath, canonicalJson(journal));
  assert.equal((await readLocalPackage(f.output)).run_id, f.run.run_id);
  const client = new FixtureClient();
  await writeFile(packagePath, canonicalJson({ ...bundle, excluded_output_ids: ['result'] }));
  await assert.rejects(() => submitPackage(client, { packageDirectory: f.output }), { code: 'OUTPUT_EXCLUSION_FORBIDDEN' });
  assert.equal(client.uploads, 0); assert.equal(client.pullCreations, 0);
});

test('deleting required or optional files without a matching sealed selection is rejected', async t => {
  const f = await fixture(t, optionalOutputs), bundle = await packageRun({ runDirectory: f.run.run_directory, outputDirectory: f.output, reviewed: true });
  const exportPath = join(bundle.export_directory, 'export.json'), exported = JSON.parse(await readFile(exportPath, 'utf8')) as EvidenceExport;
  assert.equal(bundle.excluded_output_ids, undefined); assert.equal(exported.excluded_output_ids, undefined);
  assert.equal((await readLocalPackage(f.output)).run_id, f.run.run_id);
  for (const id of ['result', 'pipeline-study', 'normalized', 'recorder']) {
    await writeFile(exportPath, canonicalJson({ ...exported, files: exported.files.filter(file => file.id !== id) }));
    await assert.rejects(() => readLocalPackage(f.output), { code: 'PACKAGE_EXPORT_CHANGED' });
  }
});

test('package CLI accepts exact optional IDs and displays their public disclosure without their contents', async t => {
  const f = await fixture(t, optionalOutputs);
  const { stdout } = await promisify(execFile)(process.execPath, [fileURLToPath(new URL('../../src/cli.js', import.meta.url)), '--json', 'package', '--run', f.run.run_directory, '--out', f.output, '--reviewed', '--exclude-output', 'pipeline-study', 'scratch']);
  const result = JSON.parse(stdout);
  assert.equal(result.ok, true); assert.deepEqual(result.data.withheld_optional_outputs, ['pipeline-study', 'scratch']);
  assert(!result.data.artifacts.some((file: { id: string }) => ['pipeline-study', 'scratch'].includes(file.id)));
  assert(!stdout.includes('private-person')); assert(!stdout.includes('private-machine.local'));
  assert.deepEqual((await readLocalPackage(f.output)).excluded_output_ids, ['pipeline-study', 'scratch']);
  assert.equal(f.adapter.launches, 1);
});
