import { exportEvidence } from '../../src/evidence/export.js';
import { hashFile } from '../../src/artifacts/index.js';
import { mergeEvidence } from '../../src/core/seal.js';
import { normalizeEvidence } from '../../src/clients/evidence.js';
import { NativeClientAdapter } from '../../src/clients/adapter.js';
import { prepareRun, setRunOutcome } from '../../src/core/lifecycle.js';
import { inspectRecorder } from '../../src/core/recorder.js';
import { task, project } from '../../fixtures/contracts/builders.js';
import { webBodies, webFixture, ROOT, TURN, EXEC, line } from '../clients/codex-web-fixture.js';
import type { PrepareRequest, LaunchSpec } from '../../src/core/client.js';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { FixtureClient } from '../github/fixture.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm, realpath, writeFile, readFile, chmod, symlink, lstat, cp, mkdir } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { canonicalJson, recordDigest, sha256Bytes } from '../../src/contracts/index.js';
import { reanalyzeCapturedRun, readDerivedEvidenceView, packageDerivedEvidence, submitDerivedPackage, readDerivedPackage, validateDerivedPackage, exportDerivedEvidence, derivedSubmissionHeader } from '../../src/derived/index.js';
import { verifyNativeEvidence } from '../../src/validation/evidence.js';
import { getRun } from '../../src/core/state.js';
import { startRun, resumeRun, stopRun } from '../../src/core/lifecycle.js';
import { sealRun } from '../../src/core/seal.js';
import { packageRun, readLocalPackage, validateLocalPackage } from '../../src/shared/package.js';
import { FakeClient } from '../../fixtures/core/fake-client.js';
import { derivedFixture, inventoryTree } from './fixture.js';
import { SEED } from '../../fixtures/contracts/builders.js';
async function temp(t: { after(fn: () => Promise<void>): void }) { const dir = await realpath(await mkdtemp(join(tmpdir(), 'ack-derived-'))); t.after(() => rm(dir, { recursive: true, force: true })); return dir; }
async function candidate(t: { after(fn: () => Promise<void>): void }, pairs = 3, output = false) { const dir = await temp(t), f = await derivedFixture(dir, { pairs, output }); const view = await reanalyzeCapturedRun({ runDirectory: f.run.run_directory, outputDirectory: join(dir, 'analysis'), reportedOutcome: f.outcome, artifactPaths: f.artifactPaths }); return { dir, f, view }; }

test('bounded N-pair reanalysis preserves historical bytes, identities and limited poor output through independent package admission', async t => {
  for (const pairs of [1, 3]) {
    const dir = await temp(t), f = await derivedFixture(dir, { pairs, output: true }); const before = await inventoryTree(f.run.run_directory), outputBefore = await inventoryTree(f.run.workspace);
    const view = await reanalyzeCapturedRun({ runDirectory: f.run.run_directory, outputDirectory: join(dir, 'analysis'), reportedOutcome: f.outcome, artifactPaths: f.artifactPaths });
    assert.equal(view.proof.compatibility.pairs.length, pairs); assert.equal(view.proof.historical.outcome, null); assert.equal(view.header.harness.adapter_version, '1.0.0'); assert.equal(view.header.run_id, f.run.run_id);
    assert.equal(f.normalized.gaps.length, pairs * 2 + 2); assert.equal(view.proof.historical.normalized_sha256, recordDigest(f.normalized));
    assert.equal(view.normalized.extensions!.recorder_limit && (view.normalized.extensions!.recorder_limit as { natural_native_completion: boolean }).natural_native_completion, false);
    const bundle = await packageDerivedEvidence({ analysisDirectory: view.analysis_directory, outputDirectory: join(dir, 'package'), reviewed: true });
    const verdict = await validateDerivedPackage(await readDerivedPackage(join(dir, 'package')));
    assert.deepEqual(verdict.gaps, []); assert.deepEqual(verdict.ineligible, []); assert.equal(bundle.run_id, f.run.run_id);
    assert.equal((await readFile(join(bundle.export_directory, 'rough-output/output.txt'))).toString(), 'Retained rough original.');
    assert.deepEqual(await inventoryTree(f.run.run_directory), before); assert.deepEqual(await inventoryTree(f.run.workspace), outputBefore);
    assert.equal((await getRun(f.run.run_directory)).outcome, null); assert.equal((await getRun(f.run.run_directory)).sealed_at, null);
  }
});

test('source/analysis/package mutation and destination changes fail on reopen', async t => {
  for (const mode of ['source', 'normalized', 'proof', 'destination', 'part']) {
    const { dir, f, view } = await candidate(t); const bundle = await packageDerivedEvidence({ analysisDirectory: view.analysis_directory, outputDirectory: join(dir, 'package'), reviewed: true });
    if (mode === 'source') await writeFile(join(f.run.workspace, 'unused.txt'), 'new unrelated output'); // adding unused files is not selected evidence
    if (mode === 'source') await writeFile(join(f.run.run_directory, 'private/native/stream'), 'changed');
    if (mode === 'normalized') { const p = join(view.analysis_directory, view.files.find(f => f.id === 'normalized')!.path); await chmod(p, 0o600); await writeFile(p, '{}'); }
    if (mode === 'proof') { const p = join(view.analysis_directory, 'analysis.json'); await chmod(p, 0o600); const changed = structuredClone(view); changed.proof.historical.collection_seq++; await writeFile(p, canonicalJson(changed)); }
    if (mode === 'destination') { const p = join(dir, 'package/package.json'); await chmod(p, 0o600); bundle.project.repository = 'other/destination'; await writeFile(p, canonicalJson(bundle)); }
    if (mode === 'part') { const p = bundle.artifacts[0]!.parts[0]!.path; await chmod(p, 0o600); await writeFile(p, 'corrupt'); }
    await assert.rejects(() => readDerivedPackage(join(dir, 'package')), () => true, mode);
  }
});

test('fixed historical profile rejects extra/equal-count different gaps, wrong SHA/count/root/complete/version and missing wall proof', async t => {
  for (const mode of ['extra-gap', 'equal-gap', 'sha', 'count', 'root', 'complete', 'version', 'limit']) {
    const dir = await temp(t), f = await derivedFixture(dir), collection = f.recorder.find(e => e.type === 'evidence_collected')!;
    if (mode === 'extra-gap') f.normalized.gaps.push({ code: 'hidden-child', description: 'No child evidence.', session_id: null, source_id: null, required: true });
    if (mode === 'equal-gap') f.normalized.gaps.at(-1)!.code = 'hidden-child';
    if (mode === 'extra-gap' || mode === 'equal-gap') { collection.payload.normalized_sha256 = recordDigest(f.normalized); collection.payload.required_gaps = f.normalized.gaps.length; }
    if (mode === 'sha') collection.payload.normalized_sha256 = '0'.repeat(64);
    if (mode === 'count') collection.payload.required_gaps = 1;
    if (mode === 'root') collection.payload.root_session_id = 'foreign';
    if (mode === 'complete') collection.payload.complete = true;
    if (mode === 'version') f.run.capabilities.adapter_version = '1.1.0';
    if (mode === 'limit') f.recorder.find(e => e.type === 'process_exited')!.payload.ended_monotonic_ms = 1;
    await f.sync(); await assert.rejects(() => reanalyzeCapturedRun({ runDirectory: f.run.run_directory, outputDirectory: join(dir, 'analysis'), reportedOutcome: f.outcome, artifactPaths: [] }), () => true, mode);
  }
});

test('derived view is never a lifecycle input and cannot overlap source run or workspace', async t => {
  const { dir, f, view } = await candidate(t), before = await inventoryTree(f.run.run_directory), adapter = new FakeClient();
  for (const action of [() => startRun({ runDirectory: view.analysis_directory, adapter }), () => resumeRun({ runDirectory: view.analysis_directory, adapter }), () => stopRun(view.analysis_directory)]) await assert.rejects(action);
  assert.equal(adapter.launches, 0); assert.deepEqual(await inventoryTree(f.run.run_directory), before);
  for (const path of [join(f.run.run_directory, 'derived'), join(f.run.workspace, 'derived')]) await assert.rejects(() => reanalyzeCapturedRun({ runDirectory: f.run.run_directory, outputDirectory: path, reportedOutcome: f.outcome, artifactPaths: [] }), /overlaps/);
  await assert.rejects(() => readLocalPackage(view.analysis_directory)); assert.equal((await readDerivedEvidenceView(join(dir, 'analysis'))).kind, 'verified-derived-evidence-view');
});

test('review and privacy changes revoke exact evidence, including either duplicate ID and nested values', async t => {
  const { dir, view } = await candidate(t);
  await assert.rejects(() => exportDerivedEvidence({ analysisDirectory: view.analysis_directory, outputDirectory: join(dir, 'unreviewed'), reviewed: false }), /review/);
  for (const [i, secret] of ['item_1', view.proof.compatibility.pairs[0]!.execution_id, 'Synthetic answer.'].entries()) await assert.rejects(() => exportDerivedEvidence({ analysisDirectory: view.analysis_directory, outputDirectory: join(dir, `secret-${i}`), reviewed: true, secretValues: [secret] }), /privacy/i);
  await assert.rejects(() => exportDerivedEvidence({ analysisDirectory: view.analysis_directory, outputDirectory: join(dir, 'redacted'), reviewed: true, rules: [{ artifact_id: 'segment-1-stream', record_ordinal: 2, json_pointer: '/item/id', category: 'account' }] }), /privacy/);
});

test('public admission recomputes proof and rejects donor-modified report, history, runtime, redaction or missing raw pair', async t => {
  const { dir, f, view } = await candidate(t), bundle = await packageDerivedEvidence({ analysisDirectory: view.analysis_directory, outputDirectory: join(dir, 'package'), reviewed: true });
  const header = derivedSubmissionHeader(view, bundle, 'donor');
  const originalArtifacts = bundle.artifacts.map(a => ({ id: a.id, role: a.role, name: a.name, media_type: a.media_type, sha256: a.sha256, size_bytes: a.size_bytes, path: join(bundle.export_directory, a.id === 'redactions' ? 'redactions.json' : `${a.id}/${a.name}`) }));
  for (const mode of ['positive', 'proof-version', 'proof-gap', 'history', 'runtime', 'redaction', 'raw', 'omit-proof']) {
    const artifacts = structuredClone(originalArtifacts), submission = structuredClone(header);
    const rewrite = async (id: string, value: unknown) => { const file = artifacts.find(a => a.id === id)!; const bytes = Buffer.from(typeof value === 'string' ? value : canonicalJson(value)); file.path = join(dir, `${mode}-${id}`); await writeFile(file.path, bytes); file.sha256 = sha256Bytes(bytes); file.size_bytes = bytes.length; };
    if (mode === 'proof-version' || mode === 'proof-gap') { const proof = structuredClone(view.proof); if (mode === 'proof-version') proof.interpretation = 'unknown'; else proof.historical.collection_seq++; await rewrite('derived-analysis', proof); }
    if (mode === 'history') await rewrite('historical-normalized', { ...f.normalized, gaps: f.normalized.gaps.slice(1) });
    if (mode === 'runtime') submission.harness.adapter_version = '1.1.0';
    if (mode === 'redaction') { const value = JSON.parse(await readFile(artifacts.find(a => a.id === 'redactions')!.path, 'utf8')); value.required_evidence_redacted = true; await rewrite('redactions', value); }
    if (mode === 'raw') await rewrite('segment-1-stream', f.bodies.stream!.replace('"item.started"', '"item.completed"'));
    if (mode === 'omit-proof') artifacts.splice(artifacts.findIndex(a => a.id === 'derived-analysis'), 1);
    const verdict = await verifyNativeEvidence({ task: f.run.task, seed: Buffer.from(SEED), submission, artifacts });
    if (mode === 'positive') { assert.deepEqual(verdict.gaps, []); assert.deepEqual(verdict.ineligible, []); } else assert(verdict.gaps.length || verdict.ineligible.length, mode);
  }
});

test('new adapter ordinary seal/export/package/reopen admits untouched compatible records and rejects required privacy edits', async t => {
  const dir = await temp(t), f = await derivedFixture(dir, { modern: true });
  const sealed = await sealRun({ runDirectory: f.run.run_directory, artifactPaths: [] }); assert.equal(sealed.capabilities.adapter_version, '1.1.0');
  const bundle = await packageRun({ runDirectory: sealed.run_directory, outputDirectory: join(dir, 'ordinary'), reviewed: true });
  const verdict = await validateLocalPackage(await readLocalPackage(join(dir, 'ordinary')), 'donor'); assert.deepEqual(verdict.gaps, []); assert.deepEqual(verdict.ineligible, []);
  assert.equal((await readFile(join(bundle.export_directory, 'segment-1-stream/segment-1-stream.bin'))).toString(), f.bodies.stream);
  await assert.rejects(() => packageRun({ runDirectory: sealed.run_directory, outputDirectory: join(dir, 'private'), reviewed: true, rules: [{ artifact_id: 'segment-1-stream', record_ordinal: 3, json_pointer: '/item/results/0/snippet', category: 'secret' }] }), /compatibility|Privacy/);
});


test('derived CLI uses explicit source/analysis paths and completes local reanalysis-package-check without lifecycle or inference', async t => {
  const dir = await temp(t), f = await derivedFixture(dir), before = await inventoryTree(f.run.run_directory), cli = join(process.cwd(), 'dist/src/cli.js');
  await writeFile(join(dir, 'outcome.json'), canonicalJson(f.outcome)); await writeFile(join(dir, 'artifacts.json'), '[]');
  const command = async (args: string[]) => JSON.parse((await promisify(execFile)(process.execPath, [cli, '--json', ...args], { maxBuffer: 8 * 1024 * 1024 })).stdout);
  const result = await command(['reanalyze', '--source-run', f.run.run_directory, '--out', join(dir, 'cli-analysis'), '--outcome', join(dir, 'outcome.json'), '--artifacts', join(dir, 'artifacts.json')]); assert.equal(result.ok, true); assert.equal(result.data.historical_outcome, null);
  await command(['package-derived', '--analysis', join(dir, 'cli-analysis'), '--out', join(dir, 'cli-package'), '--reviewed']);
  const checked = await command(['check-derived-package', '--package', join(dir, 'cli-package')]); assert.equal(checked.ok, true); assert.deepEqual(checked.data.gaps, []);
  await assert.rejects(() => command(['reanalyze', '--run', f.run.run_directory]));
  await assert.rejects(() => command(['check-package', '--package', join(dir, 'cli-package')]));
  assert.deepEqual(await inventoryTree(f.run.run_directory), before);
});

test('export/package refuse real and symlink-resolved source-workspace destinations without creating files', async t => {
  const { dir, f, view } = await candidate(t), before = await inventoryTree(f.run.workspace);
  await symlink(f.run.workspace, join(dir, 'workspace-alias'), process.platform === 'win32' ? 'junction' : 'dir');
  for (const parent of [f.run.workspace, join(dir, 'workspace-alias')]) {
    await assert.rejects(() => exportDerivedEvidence({ analysisDirectory: view.analysis_directory, outputDirectory: join(parent, 'export'), reviewed: true }), /overlaps/);
    await assert.rejects(() => packageDerivedEvidence({ analysisDirectory: view.analysis_directory, outputDirectory: join(parent, 'package'), reviewed: true }), /overlaps/);
    await assert.rejects(() => lstat(join(parent, 'export')), { code: 'ENOENT' });
    await assert.rejects(() => lstat(join(parent, 'package')), { code: 'ENOENT' });
  }
  assert.deepEqual(await inventoryTree(f.run.workspace), before);
});

test('in-memory publication uses same run ID and idempotent PR, keeps original immutable and blocks changed package before upload', async t => {
  const { dir, f, view } = await candidate(t), before = await inventoryTree(f.run.run_directory);
  await packageDerivedEvidence({ analysisDirectory: view.analysis_directory, outputDirectory: join(dir, 'package'), reviewed: true });
  const client = new FixtureClient(); client.pullExists = false; client.fileBytes.set('tasks/small-trial/v1/task.json', Buffer.from(canonicalJson(f.run.task)));
  const first = await submitDerivedPackage(client, { packageDirectory: join(dir, 'package') }), count = client.uploads;
  const next = await submitDerivedPackage(client, { packageDirectory: join(dir, 'package') });
  assert.equal(first.run_id, f.run.run_id); assert.equal(next.run_id, f.run.run_id); assert.equal(client.pullCreations, 1); assert.equal(client.uploads, count); assert(next.reused);
  assert.deepEqual(await inventoryTree(f.run.run_directory), before);
  const p = join(dir, 'package/package.json'), changed = JSON.parse(await readFile(p, 'utf8')); changed.project.repository = 'redirect/elsewhere'; await chmod(p, 0o600); await writeFile(p, canonicalJson(changed));
  await assert.rejects(() => submitDerivedPackage(client, { packageDirectory: join(dir, 'package') }), /destination/); assert.equal(client.uploads, count);
});


test('submission validates package location before creating any lock or making provider calls', async t => {
  const { dir, f, view } = await candidate(t), client = new FixtureClient();
  const runBefore = await inventoryTree(f.run.run_directory), workspaceBefore = await inventoryTree(f.run.workspace);
  for (const path of [f.run.run_directory, f.run.workspace, view.analysis_directory]) await assert.rejects(() => submitDerivedPackage(client, { packageDirectory: path }));
  assert.deepEqual(await inventoryTree(f.run.run_directory), runBefore); assert.deepEqual(await inventoryTree(f.run.workspace), workspaceBefore); assert.equal(client.uploads, 0); assert.equal(client.rawCalls.length, 0);
  await packageDerivedEvidence({ analysisDirectory: view.analysis_directory, outputDirectory: join(dir, 'package'), reviewed: true });
  const nested = join(f.run.workspace, 'crafted-package'); await cp(join(dir, 'package'), nested, { recursive: true });
  const p = join(nested, 'package.json'), forged = JSON.parse(await readFile(p, 'utf8')); forged.export_directory = join(nested, 'export');
  for (const a of forged.artifacts) for (const part of a.parts) part.path = part.path.replace(join(dir, 'package'), nested);
  await chmod(p, 0o600); await writeFile(p, canonicalJson(forged)); const copiedBefore = await inventoryTree(nested);
  await assert.rejects(() => readDerivedPackage(nested), /overlaps/); await assert.rejects(() => submitDerivedPackage(client, { packageDirectory: nested }), /overlaps/);
  assert.deepEqual(await inventoryTree(nested), copiedBefore); assert.equal(client.uploads, 0);
});


test('real synthetic adapter 1.2 process naturally completes array and scalar web evidence through ordinary seal/export/package/admission', async t => {
  for (const scalar of [false, true]) {
  const dir = await temp(t), home = join(dir, 'home'), projectDirectory = join(dir, 'project'), taskDirectory = join(projectDirectory, 'task'); await mkdir(taskDirectory, { recursive: true });
  const definition = task();
  assert(process.platform === 'linux' || process.platform === 'darwin' || process.platform === 'win32'); assert(process.arch === 'x64' || process.arch === 'arm64');
  definition.prerequisites.platforms = [{ os: process.platform, arch: process.arch }];
  await writeFile(join(taskDirectory, 'seed.txt'), SEED); await writeFile(join(taskDirectory, 'task.json'), canonicalJson(definition)); await writeFile(join(projectDirectory, 'project.json'), canonicalJson(project()));
  class SyntheticNative extends NativeClientAdapter {
    override async probe() { return { ...await new FakeClient().probe(), adapter_version: '1.2.0' }; }
    // Fixed local Node script only. This readiness seam never calls an installed agent.
    override async assertLaunchReady() {}
    override async prepare(request: PrepareRequest): Promise<LaunchSpec> {
      const bodies = webBodies(SEED, true), native = join(home, '.codex', 'sessions'), hookDirectory = join(request.runDirectory, 'private/hooks', request.segmentId);
      if (scalar) { bodies.stream = bodies.stream!.replace('"queries":["café"]', '"query":"café"'); bodies.transcript = bodies.transcript!.replace('"queries":["café"],"query":null', '"query":"café","queries":null'); }
      await mkdir(native, { recursive: true }); await mkdir(hookDirectory, { recursive: true });
      const transcript = join(native, `rollout-${ROOT}.jsonl`); await writeFile(transcript, bodies.transcript!);
      const hooks = bodies.hooks!.trimEnd().split('\n').map(s => JSON.parse(s)); hooks[0].payload.transcript_path = transcript;
      for (const [i, hook] of hooks.entries()) await writeFile(join(hookDirectory, `${String(i).padStart(12, '0')}-11111111-1111-4111-8111-111111111111.json`), line(hook));
      const script = join(request.runDirectory, 'private/synthetic.cjs'); await writeFile(script, `process.stdout.write(${JSON.stringify(bodies.stream)});`);
      return { executable: process.execPath, argv: [script], cwd: request.workspace, stdin_path: null, set_environment: {}, unset_environment: [], selected_configuration: request.configuration, native_session_id: ROOT, declaration_sha256: request.declarationDigest, metadata: { fixture: true } };
    }
  }
  const adapter = new SyntheticNative('codex', { homeDirectory: home, environment: {} });
  const prepared = await prepareRun({ projectDirectory, taskDirectory, task: definition, adapter, configuration: { model: 'example-model', effort: null }, accessMode: 'workspace', runRoot: join(dir, 'runs'), workspaceRoot: join(dir, 'workspaces'), acknowledgedHumanSteps: true });
  const ended = await startRun({ runDirectory: prepared.run_directory, adapter });
  assert.equal(ended.segments[0]!.process!.capture_complete, true); assert.equal(ended.segments[0]!.evidence_complete, true); assert.equal(ended.segments[0]!.terminal_reason, 'completed');
  const recorder = await inspectRecorder(join(ended.run_directory, 'recorder.ndjson'), ended.run_id);
  assert.equal(recorder.events.find(e => e.type === 'process_exited')!.payload.termination_reason, 'unknown'); assert.equal(recorder.events.find(e => e.type === 'capture_closed')!.payload.complete, true); assert.equal(recorder.events.find(e => e.type === 'evidence_collected')!.payload.complete, true);
  await setRunOutcome(ended.run_directory, { status: 'failed', terminal_reason: 'completed', missing_deliverables: [{ role: 'output', reason: 'failed' }], observed_violations: [] });
  await sealRun({ runDirectory: ended.run_directory, artifactPaths: [] });
  await packageRun({ runDirectory: ended.run_directory, outputDirectory: join(dir, 'ordinary-natural'), reviewed: true });
  const verdict = await validateLocalPackage(await readLocalPackage(join(dir, 'ordinary-natural')), 'donor'); assert.deepEqual(verdict.gaps, []); assert.deepEqual(verdict.ineligible, []); assert.equal(verdict.evidence!.extensions?.recorder_limit, undefined);
  }
});


test('ordinary export selects a separate corroboration report for each captured segment', async t => {
  const dir = await temp(t), f = await derivedFixture(dir, { modern: true }), run = await sealRun({ runDirectory: f.run.run_directory, artifactPaths: [] });
  // Export-only sealed fixture: distinct current turns, each with its own owning
  // transcript/hooks. This does not claim a real resumed execution or admission.
  const secondBodies = webBodies(SEED, true);
  for (const key of Object.keys(secondBodies)) secondBodies[key] = secondBodies[key]!.replaceAll(TURN, '55555555-5555-4555-8555-555555555555').replaceAll(EXEC, 'exec-66666666-6666-4666-8666-666666666666');
  const secondDir = join(run.run_directory, 'private/second'); await mkdir(secondDir);
  const inventory = await webFixture(secondDir, secondBodies); inventory.runId = run.run_id; inventory.segmentId = 'segment-2';
  inventory.sources[0]!.complete = true; inventory.gaps = [];
  const second = await normalizeEvidence('codex', inventory), normalized = mergeEvidence([{ segmentId: 'segment-1', evidence: f.normalized }, { segmentId: 'segment-2', evidence: second }]);
  for (const source of inventory.sources) {
    const id = `segment-2-${source.artifact_id}`, path = `sealed/evidence/${id}.bin`;
    await writeFile(join(run.run_directory, path), await readFile(source.path));
    const facts = await hashFile(join(run.run_directory, path)); run.sealed_files.push({ id, role: 'native-evidence', name: `${id}.bin`, path, sha256: facts.sha256, size_bytes: facts.size_bytes });
  }
  const nf = run.sealed_files.find(f => f.id === 'normalized')!; await chmod(join(run.run_directory, nf.path), 0o600); await writeFile(join(run.run_directory, nf.path), canonicalJson(normalized));
  const digest = await hashFile(join(run.run_directory, nf.path)); nf.sha256 = digest.sha256; nf.size_bytes = digest.size_bytes;
  run.segments.push({ ...run.segments[0]!, id: 'segment-2' });
  const seal = { schema_version: 1, run_id: run.run_id, declaration_sha256: run.execution_declaration_sha256, outcome_sha256: recordDigest(run.outcome), sealed_at: run.sealed_at, files: run.sealed_files };
  await chmod(join(run.run_directory, 'sealed/seal.json'), 0o600); await writeFile(join(run.run_directory, 'sealed/seal.json'), canonicalJson(seal)); run.seal_sha256 = recordDigest(seal); await writeFile(join(run.run_directory, 'run.json'), canonicalJson(run));
  const result = await exportEvidence({ runDirectory: run.run_directory, outputDirectory: join(dir, 'segments-export'), reviewed: true });
  for (const segment of ['segment-1', 'segment-2']) {
    const file = result.files.find(f => f.id === `${segment}-stream`)!;
    assert.equal((await readFile(join(dir, 'segments-export', file.path))).toString(), segment === 'segment-1' ? f.bodies.stream : secondBodies.stream);
  }
});
