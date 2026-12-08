import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, realpath, rm, readFile, writeFile, chmod } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { canonicalJson, recordDigest, sha256Bytes } from '../../src/contracts/index.js';
import { CODEX_WEB_INTERPRETATION, CODEX_WEB_INTERPRETATION_V1, corroborateCodexWeb } from '../../src/clients/codex-web.js';
import { normalizeEvidence, interpretCapturedCodexInventory } from '../../src/clients/evidence.js';
import { getRun } from '../../src/core/state.js';
import { DERIVED_NATURAL_KIND, derivedSubmissionHeader, reanalyzeCapturedRun, readDerivedEvidenceView, packageDerivedEvidence, readDerivedPackage, validateDerivedPackage, exportDerivedEvidence } from '../../src/derived/index.js';
import { verifyNativeEvidence } from '../../src/validation/evidence.js';
import { ROOT, TURN, line } from '../clients/codex-web-fixture.js';
import { SEED, project } from '../../fixtures/contracts/builders.js';
import { naturalFixture } from './natural-fixture.js';
import { inventoryTree } from './fixture.js';

async function temp(t: { after(fn: () => Promise<void>): void }) { const dir = await realpath(await mkdtemp(join(tmpdir(), 'ack-derived-natural-'))); t.after(() => rm(dir, { recursive: true, force: true })); return dir; }
async function analyze(dir: string, f: Awaited<ReturnType<typeof naturalFixture>>) { return reanalyzeCapturedRun({ runDirectory: f.run.run_directory, outputDirectory: join(dir, 'analysis'), reportedOutcome: f.outcome, artifactPaths: f.artifactPaths }); }

test('frozen historical v1 replays exact scalar gaps while v2 proves natural completion through export, package and independent admission', async t => {
  for (const [pairs, produced] of [[1, false], [3, true]] as const) {
    const dir = await temp(t), f = await naturalFixture(dir, { pairs, output: produced, produced, auxiliary: !produced });
    const before = await inventoryTree(f.run.run_directory), workspaceBefore = await inventoryTree(f.run.workspace);
    const legacy = await corroborateCodexWeb(f.inventory.sources, ROOT, '0.164.0', {}, CODEX_WEB_INTERPRETATION_V1);
    assert.equal(legacy.pairs.length, 0); assert.deepEqual([...legacy.rejected].sort(), ['non-compatible-stream-gap', 'unique-paired-web-completion-required']);
    assert.equal(f.normalized.gaps.length, 2 * pairs + 1); assert(f.normalized.gaps.every(g => g.required));
    const current = await normalizeEvidence('codex', await interpretCapturedCodexInventory(f.inventory)); assert.deepEqual(current.gaps, []);
    const view = await analyze(dir, f);
    assert.equal(view.proof.kind, DERIVED_NATURAL_KIND); assert.equal(view.proof.interpretation, CODEX_WEB_INTERPRETATION); assert.equal(view.proof.compatibility.pairs.length, pairs);
    assert.equal(view.proof.historical.normalized_sha256, recordDigest(f.normalized)); assert.equal(view.proof.historical.outcome, null);
    assert.equal(view.header.harness.adapter_version, '1.1.0'); assert.equal(view.header.segments[0]!.termination_reason, 'completed');
    assert.equal(view.proof.natural_completion!.recorded_process_termination_reason, 'unknown'); assert.equal(view.proof.natural_completion!.derived_segment_termination_reason, 'completed');
    assert.equal(view.reported_outcome.status, produced ? 'produced' : 'failed'); assert.equal(view.normalized.extensions?.recorder_limit, undefined);
    const bundle = await packageDerivedEvidence({ analysisDirectory: view.analysis_directory, outputDirectory: join(dir, 'package'), reviewed: true });
    const verdict = await validateDerivedPackage(await readDerivedPackage(join(dir, 'package')));
    assert.deepEqual(verdict.gaps, []); assert.deepEqual(verdict.ineligible, []);
    if (!produced) {
      assert.equal(bundle.artifacts.find(a => a.id === 'original-tar')!.role, 'supporting-source-tar');
      assert.equal(bundle.artifacts.find(a => a.id === 'original-tar')!.media_type, 'application/octet-stream');
      assert.equal((await readFile(join(bundle.export_directory, 'original-tar/source.tar.gz'))).toString(), 'Synthetic original tar bytes; deliberately not a ZIP.');
      assert.equal(canonicalJson(view.reported_outcome.missing_deliverables), canonicalJson([{ role: 'output', reason: 'failed' }]));
    }
    assert.deepEqual(await inventoryTree(f.run.run_directory), before); assert.deepEqual(await inventoryTree(f.run.workspace), workspaceBefore);
    const original = await getRun(f.run.run_directory); assert.equal(original.outcome, null); assert.equal(original.lifecycle, 'interrupted'); assert.equal(original.segments[0]!.terminal_reason, 'unknown');
    assert.equal(original.segments[0]!.process!.termination_reason, 'unknown'); assert.equal(original.segments[0]!.evidence_complete, false);
  }
});

test('natural profile rejects wrong endings, early stops, raw terminal contradictions and profile substitution', async t => {
  for (const mode of ['wall-outcome', 'unknown-outcome', 'interrupted-outcome', 'old-adapter', 'new-adapter', 'claimed-ending', 'process-ending', 'exit-code', 'signal', 'capture', 'stream-terminal', 'foreign-terminal', 'later-stream', 'later-transcript', 'missing-stop', 'foreign-stop', 'active-stop', 'no-end']) {
    const dir = await temp(t), f = await naturalFixture(dir);
    if (mode === 'wall-outcome') Object.assign(f.outcome, { status: 'limit_reached', terminal_reason: 'wall_time_limit' });
    if (mode === 'unknown-outcome') f.outcome.terminal_reason = 'unknown';
    if (mode === 'interrupted-outcome') f.outcome.status = 'interrupted';
    if (mode === 'old-adapter') f.run.capabilities.adapter_version = '1.0.0';
    if (mode === 'new-adapter') f.run.capabilities.adapter_version = '1.2.0';
    if (mode === 'claimed-ending') f.run.segments[0]!.terminal_reason = 'completed';
    if (mode === 'process-ending') f.recorder.find(e => e.type === 'process_exited')!.payload.termination_reason = 'wall_time_limit';
    if (mode === 'exit-code') f.recorder.find(e => e.type === 'process_exited')!.payload.exit_code = 1;
    if (mode === 'signal') f.recorder.find(e => e.type === 'process_exited')!.payload.signal = 'SIGTERM';
    if (mode === 'capture') f.recorder.find(e => e.type === 'capture_closed')!.payload.complete = false;
    if (mode === 'stream-terminal') f.bodies.stream = f.bodies.stream!.replace(line({ type: 'turn.completed' }), '');
    if (mode === 'foreign-terminal') f.bodies.transcript = f.bodies.transcript!.replace(line({ type: 'event_msg', payload: { type: 'task_complete', turn_id: TURN } }), line({ type: 'event_msg', payload: { type: 'task_complete', turn_id: 'foreign' } }));
    if (mode === 'later-stream') f.bodies.stream += line({ type: 'item.started', item: { id: 'later', type: 'command_execution', command: 'more work' } });
    if (mode === 'later-transcript') f.bodies.transcript += line({ type: 'event_msg', payload: { type: 'agent_message', message: 'More work after end.' } });
    if (mode === 'missing-stop') f.bodies.hooks = f.bodies.hooks!.replace('"hook_event_name":"Stop"', '"hook_event_name":"Unrecognized"');
    if (mode === 'foreign-stop') f.bodies.hooks = f.bodies.hooks!.replace('"hook_event_name":"Stop","session_id":"' + ROOT + '","turn_id":"' + TURN + '"', '"hook_event_name":"Stop","session_id":"' + ROOT + '","turn_id":"foreign"');
    if (mode === 'active-stop') f.bodies.hooks = f.bodies.hooks!.replace('"stop_hook_active":false', '"stop_hook_active":true');
    if (mode === 'no-end') f.bodies.hooks = f.bodies.hooks!.replace('"hook_event_name":"SessionEnd"', '"hook_event_name":"Unrecognized"');
    await f.recollect(); await assert.rejects(() => analyze(dir, f), () => true, mode);
  }
});

test('natural reconciliation rejects exact-history mutations, additional equal-count loss, children and ordinary scalar-free history', async t => {
  for (const mode of ['extra-gap', 'equal-gap', 'count', 'sha', 'root', 'collection-seq', 'collection-complete', 'child', 'no-scalar', 'raw-truncated', 'terminal-reference']) {
    const dir = await temp(t), f = await naturalFixture(dir), collection = f.recorder.find(e => e.type === 'evidence_collected')!;
    if (mode === 'extra-gap') f.normalized.gaps.push({ code: 'hidden-child', description: 'Missing child.', required: true, session_id: ROOT, source_id: null });
    if (mode === 'equal-gap') f.normalized.gaps[1]!.code = 'hidden-child';
    if (mode === 'extra-gap' || mode === 'equal-gap') { collection.payload.normalized_sha256 = recordDigest(f.normalized); collection.payload.required_gaps = f.normalized.gaps.length; }
    if (mode === 'count') collection.payload.required_gaps = 2;
    if (mode === 'sha') collection.payload.normalized_sha256 = '0'.repeat(64);
    if (mode === 'root') collection.payload.root_session_id = 'foreign';
    if (mode === 'collection-seq') f.run.segments[0]!.recorder_seq_end = f.run.segments[0]!.recorder_seq_end! - 1;
    if (mode === 'collection-complete') collection.payload.complete = true;
    if (mode === 'child') { f.normalized.sessions.push({ id: 'child', parent_id: ROOT, source_ids: [], terminal_observed: true }); collection.payload.normalized_sha256 = recordDigest(f.normalized); }
    if (mode === 'terminal-reference') { f.normalized.observations.terminal!.record_ordinal--; collection.payload.normalized_sha256 = recordDigest(f.normalized); }
    if (mode === 'no-scalar') { f.bodies.stream = f.bodies.stream!.replace('"action":{"type":"search","query":"café"}', '"action":{"type":"search","queries":["café"]}'); f.bodies.transcript = f.bodies.transcript!.replace('"action":{"type":"search","query":"café","queries":null}', '"action":{"type":"search","queries":["café"],"query":null}'); await f.recollect(); }
    if (mode === 'raw-truncated') { f.bodies.stream += '{"truncated"'; await f.recollect(); }
    await f.sync(); await assert.rejects(() => analyze(dir, f), () => true, mode);
  }
});

test('coherently recollected historical boundaries cannot hide contradictory root or turn identity fields', async t => {
  for (const boundary of ['task_started', 'task_complete', 'turn.completed', 'Stop', 'SessionEnd']) for (const key of ['session_id', 'root_turn_id']) {
    const dir = await temp(t), f = await naturalFixture(dir);
    const source = boundary === 'turn.completed' ? 'stream' : ['Stop', 'SessionEnd'].includes(boundary) ? 'hooks' : 'transcript';
    f.bodies[source] = f.bodies[source]!.trimEnd().split('\n').map(text => {
      // Preserve the malformed duplicate-ID web records byte-for-byte.
      if (source === 'stream' && !text.includes('"type":"turn.completed"')) return text + '\n';
      const record = JSON.parse(text), payload = source === 'stream' ? record : record.payload;
      if (payload.type === boundary || payload.hook_event_name === boundary) payload[key] = 'foreign';
      return line(record);
    }).join('');
    await f.recollect();
    assert.equal(f.recorder.find(e => e.type === 'evidence_collected')!.payload.normalized_sha256, recordDigest(f.normalized));
    await assert.rejects(() => analyze(dir, f), () => true, `${boundary}:${key}`);
  }
});

test('public natural proof is recomputed; submitted ending, witness bytes, history and privacy changes cannot override it', async t => {
  const dir = await temp(t), f = await naturalFixture(dir), view = await analyze(dir, f);
  const bundle = await packageDerivedEvidence({ analysisDirectory: view.analysis_directory, outputDirectory: join(dir, 'package'), reviewed: true });
  const base = bundle.artifacts.map(a => ({ id: a.id, role: a.role, name: a.name, media_type: a.media_type, sha256: a.sha256, size_bytes: a.size_bytes, path: join(bundle.export_directory, a.id === 'redactions' ? 'redactions.json' : `${a.id}/${a.name}`) }));
  for (const mode of ['positive', 'kind', 'refinement', 'witness', 'old-hash', 'unknown-ending', 'wall-ending', 'omit-proof', 'redaction', 'terminal-bytes']) {
    const artifacts = structuredClone(base), header = derivedSubmissionHeader(view, bundle, 'donor');
    const rewrite = async (id: string, value: unknown) => { const file = artifacts.find(a => a.id === id)!; const bytes = Buffer.from(typeof value === 'string' ? value : canonicalJson(value)); file.path = join(dir, `${mode}-${id}`); await writeFile(file.path, bytes); file.sha256 = sha256Bytes(bytes); file.size_bytes = bytes.length; };
    if (['kind', 'refinement', 'witness', 'old-hash'].includes(mode)) {
      const proof = structuredClone(view.proof);
      if (mode === 'kind') proof.kind = 'codex-web-reanalysis-v1';
      if (mode === 'refinement') (proof.natural_completion as unknown as Record<string, unknown>).historical_segment_termination_reason = 'completed';
      if (mode === 'witness') proof.natural_completion!.stream_terminal.record_ordinal--;
      if (mode === 'old-hash') proof.historical.normalized_sha256 = '0'.repeat(64);
      await rewrite('derived-analysis', proof);
    }
    if (mode === 'unknown-ending') { header.segments = structuredClone(header.segments); header.segments[0]!.termination_reason = 'unknown'; header.outcome = { ...header.outcome, terminal_reason: 'unknown' }; }
    if (mode === 'wall-ending') { header.segments = structuredClone(header.segments); header.segments[0]!.termination_reason = 'wall_time_limit'; header.outcome = { ...header.outcome, status: 'limit_reached', terminal_reason: 'wall_time_limit' }; }
    if (mode === 'omit-proof') artifacts.splice(artifacts.findIndex(a => a.id === 'derived-analysis'), 1);
    if (mode === 'redaction') { const redactions = JSON.parse(await readFile(artifacts.find(a => a.id === 'redactions')!.path, 'utf8')); redactions.required_evidence_redacted = true; await rewrite('redactions', redactions); }
    if (mode === 'terminal-bytes') await rewrite('segment-1-transcript', f.bodies.transcript!.replace('"task_complete"', '"turn_aborted"'));
    const verdict = await verifyNativeEvidence({ task: f.run.task, seed: Buffer.from(SEED), submission: header, artifacts });
    if (mode === 'positive') { assert.deepEqual(verdict.gaps, []); assert.deepEqual(verdict.ineligible, []); } else assert(verdict.gaps.length || verdict.ineligible.length, mode);
  }
  await assert.rejects(() => exportDerivedEvidence({ analysisDirectory: view.analysis_directory, outputDirectory: join(dir, 'privacy'), reviewed: true, secretValues: ['café'] }), /privacy/i);
  assert.equal((await readDerivedEvidenceView(view.analysis_directory)).proof.kind, DERIVED_NATURAL_KIND);
});


test('natural CLI reports the separately proven ending and packages without changing the source run', async t => {
  const dir = await temp(t), f = await naturalFixture(dir), before = await inventoryTree(f.run.run_directory);
  await writeFile(join(dir, 'outcome.json'), canonicalJson(f.outcome)); await writeFile(join(dir, 'artifacts.json'), '[]');
  await rm(join(f.run.project_directory, 'project.json'));
  await writeFile(join(dir, 'reviewed-project.json'), canonicalJson(project()));
  const cli = join(process.cwd(), 'dist/src/cli.js');
  const command = async (args: string[]) => JSON.parse((await promisify(execFile)(process.execPath, [cli, '--json', ...args], { maxBuffer: 4 * 1024 * 1024 })).stdout);
  const result = await command(['reanalyze', '--source-run', f.run.run_directory, '--out', join(dir, 'analysis'), '--outcome', join(dir, 'outcome.json'), '--artifacts', join(dir, 'artifacts.json'), '--project', join(dir, 'reviewed-project.json')]);
  assert.equal(result.data.natural_native_completion, true); assert.equal(result.data.historical_adapter, '1.1.0');
  assert.equal(result.data.project_selection, 'explicit_reviewed');
  assert.equal(result.data.historical_outcome, null); assert.equal(result.data.reported_outcome.status, 'failed');
  await command(['package-derived', '--analysis', join(dir, 'analysis'), '--out', join(dir, 'package'), '--reviewed']);
  const verdict = await command(['check-derived-package', '--package', join(dir, 'package')]); assert.deepEqual(verdict.data.gaps, []); assert.deepEqual(verdict.data.ineligible, []);
  assert.deepEqual(await inventoryTree(f.run.run_directory), before);
  await assert.rejects(() => readFile(join(f.run.project_directory, 'project.json')));
});

test('a separately reviewed destination supports programmatic historical tasks without creating source configuration', async t => {
  const dir = await temp(t), f = await naturalFixture(dir);
  await rm(join(f.run.project_directory, 'project.json'));
  const before = await inventoryTree(f.run.run_directory), projectBefore = await inventoryTree(f.run.project_directory);
  const options = { runDirectory: f.run.run_directory, outputDirectory: join(dir, 'analysis'), reportedOutcome: f.outcome, artifactPaths: f.artifactPaths };
  await assert.rejects(() => reanalyzeCapturedRun(options), /source project.json.*--project/);
  const wrong = project(); wrong.tasks = ['tasks/other/v1/task.json'];
  await assert.rejects(() => reanalyzeCapturedRun({ ...options, project: wrong }), /exact historical task/);
  const selected = project(); selected.repository = 'creator/later-reviewed-destination';
  const view = await reanalyzeCapturedRun({ ...options, project: selected });
  assert.equal(view.project_selection.source, 'explicit_reviewed'); assert.equal(view.project_selection.definition_sha256, recordDigest(selected));
  const bundle = await packageDerivedEvidence({ analysisDirectory: view.analysis_directory, outputDirectory: join(dir, 'package'), reviewed: true });
  assert.equal(bundle.project.repository, selected.repository); assert.deepEqual((await validateDerivedPackage(bundle)).gaps, []);
  const path = join(view.analysis_directory, 'analysis.json'); await chmod(path, 0o600);
  const changed = structuredClone(view); changed.project_selection.project.repository = 'other/tampered';
  await writeFile(path, canonicalJson(changed)); await assert.rejects(() => readDerivedEvidenceView(view.analysis_directory), /project changed/);
  await assert.rejects(() => readDerivedPackage(join(dir, 'package')), /project changed/);
  assert.deepEqual(await inventoryTree(f.run.run_directory), before); assert.deepEqual(await inventoryTree(f.run.project_directory), projectBefore);
});
