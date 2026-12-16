import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, writeFile, readFile, rm, symlink, chmod, readdir, realpath } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { canonicalJson, parseRecord, recordDigest, sha256Bytes } from '../../src/contracts/index.js';
import { prepareRun, doctor, startRun, resumeRun, getRun, stopRun, setRunOutcome, sealRun, verifyRunSeal, markPackaged, markSubmitted, Recorder, inspectRecorder, processIdentity, matchesProcess, launchProcess, versionMatches, recoverRun, proveRecorderLimit } from '../../src/core/index.js';
import { readNdjson, exportEvidence } from '../../src/evidence/index.js';
import { FakeClient } from '../../fixtures/core/fake-client.js';
import { ResumingTranscriptClient } from '../../fixtures/core/resuming-transcript-client.js';
import { task as makeTask, SEED } from '../../fixtures/contracts/builders.js';
import type { PrepareRunOptions } from '../../src/core/types.js';
import type { LaunchSpec, ProbeOptions } from '../../src/core/client.js';
import type { JsonObject } from '../../src/contracts/types.js';
import { inheritedPipeFixture } from '../helpers/inherited-pipe.js';

async function setup(t: { after(fn: () => Promise<void>): void }, mode: ConstructorParameters<typeof FakeClient>[0] = 'normal') {
  const directory = await realpath(await mkdtemp(join(tmpdir(), 'contribute-core-'))); t.after(() => rm(directory, { recursive: true, force: true }));
  const project = join(directory, 'project'), taskDir = join(project, 'tasks', 'small-trial'); await mkdir(taskDir, { recursive: true });
  const task = makeTask();
  assert(process.platform === 'linux' || process.platform === 'darwin' || process.platform === 'win32');
  assert(process.arch === 'x64' || process.arch === 'arm64');
  task.prerequisites.platforms = [{ os: process.platform, arch: process.arch }];
  await writeFile(join(taskDir, 'seed.txt'), SEED); await writeFile(join(taskDir, 'task.json'), canonicalJson(task));
  const adapter = new FakeClient(mode);
  const options: PrepareRunOptions = { projectDirectory: project, taskDirectory: taskDir, task, adapter, configuration: { model: 'example-model', effort: null }, accessMode: 'workspace', runRoot: join(directory, 'runs'), workspaceRoot: join(directory, 'workspaces'), acknowledgedHumanSteps: true };
  return { directory, options, adapter };
}

test('doctor checks readiness without inference; unsupported clients or API billing block before launch', async t => {
  const { options, adapter } = await setup(t); assert.equal((await doctor(options)).ready, true); assert.equal(adapter.launches, 0);
  adapter.supported = false; assert.equal((await doctor(options)).ready, false); await assert.rejects(prepareRun(options)); assert.equal(adapter.launches, 0);
  adapter.supported = true; adapter.account = 'api'; await assert.rejects(prepareRun(options)); assert.equal(adapter.launches, 0);
});
test('doctor checks the Codex adapter effort before preparing a trial', async t => {
  const { options, adapter } = await setup(t);
  options.configuration = { model: 'gpt-6.3-astra', effort: 'persistent' };
  assert.equal((await doctor(options)).ready, true);
  options.configuration.effort = 'unsupported';
  const report = await doctor(options);
  assert.equal(report.ready, false);
  assert.equal(report.checks.find(c => c.id === 'adapter-effort')?.status, 'fail');
  assert.equal(adapter.launches, 0);
});
test('doctor separates recording limitations from execution but preserves explicit capability requirements', async t => {
  const { options, adapter } = await setup(t);
  const original = adapter.probe.bind(adapter), policies: (ProbeOptions['evidencePolicy'])[] = [];
  const limited = { ...adapter, id: adapter.id, probe: async (probeOptions: ProbeOptions = {}) => {
    policies.push(probeOptions.evidencePolicy);
    const capabilities = await original();
    return { ...capabilities, recording: { flags: [], limitations: ['Native transcripts are unavailable.'] },
      capabilities: [], supported: probeOptions.evidencePolicy === 'reviewed',
      blockers: probeOptions.evidencePolicy === 'reviewed' ? [] : [{ code: 'CLIENT_CAPABILITIES_MISSING', message: 'Strict capture requires native evidence.', next_action: 'Use a recording-capable client.' }] };
  }, prepare: adapter.prepare.bind(adapter), resume: adapter.resume.bind(adapter), launch: adapter.launch.bind(adapter), collect: adapter.collect.bind(adapter), normalize: adapter.normalize.bind(adapter) };
  options.adapter = limited;
  options.task.extensions = { evidence_policy: 'reviewed' };
  options.task.condition.required_capabilities = [];
  const reviewed = await doctor(options);
  assert.equal(reviewed.ready, true);
  assert(reviewed.checks.some(check => check.status === 'advisory' && check.message.includes('limited evidence')));
  options.task.condition.required_capabilities = ['native-evidence'];
  assert.equal((await doctor(options)).ready, false);
  options.task.condition.required_capabilities = [];
  options.task.extensions = { evidence_policy: 'strict' };
  assert.equal((await doctor(options)).ready, false);
  delete options.task.extensions;
  assert.equal((await doctor(options)).ready, false);
  assert.deepEqual(policies, ['reviewed','reviewed','strict','strict']);
  assert.equal(adapter.launches, 0);
});
test('fresh workspace contains only pinned inputs, preserving approved skill and excluding prior result canary', async t => {
  const { options } = await setup(t); await writeFile(join(options.projectDirectory, 'old-result-canary.txt'), 'PREVIOUS WINNING SOLUTION');
  await writeFile(join(options.taskDirectory, 'skill.md'), 'Approved useful skill.'); options.task.instructions.skills.push({ path: 'skill.md', sha256: sha256Bytes('Approved useful skill.') }); await writeFile(join(options.taskDirectory, 'task.json'), canonicalJson(options.task));
  const run = await prepareRun(options); assert.deepEqual((await readdir(run.workspace)).sort(), ['seed.txt', 'skill.md']); assert.equal(await readFile(join(run.workspace, 'skill.md'), 'utf8'), 'Approved useful skill.');
  assert.ok(!canonicalJson(run).includes('PREVIOUS WINNING SOLUTION')); assert.equal(run.lifecycle, 'ready');
});
test('trusted preparation keeps raw archives external and seals its exact expanded workspace before inference', async t => {
  const { options, adapter } = await setup(t);
  const archive = Buffer.from('archive containing approved source AND a previous-entry canary');
  await writeFile(join(options.projectDirectory, 'kit.zip'), archive);
  options.task.inputs.push({ id: 'kit', filename: 'kit.zip', locator: { provider: 'local', path: 'kit.zip' }, size_bytes: archive.length, sha256: sha256Bytes(archive), extraction_root: 'source', required: true });
  options.task.prerequisites.input_download_bytes += archive.length;
  await writeFile(join(options.taskDirectory, 'task.json'), canonicalJson(options.task));
  options.workspacePreparation = { id: 'fixture-preparation-v1', materialize: async ({ destination, inputs }) => {
    assert.equal(inputs.length, 1); assert.equal(inputs[0]!.source, join(options.projectDirectory, 'kit.zip'));
    await mkdir(join(destination, 'source'), { recursive: true }); await writeFile(join(destination, 'source/approved.txt'), 'approved source');
  } };
  const run = await prepareRun(options);
  assert.deepEqual((await readdir(run.workspace)).sort(), ['seed.txt', 'source']);
  assert.equal(run.workspace_snapshot?.file_count, 2); assert.equal(run.prepared_files.filter(f => f.role === 'input').length, 1);
  assert.equal((await startRun({ runDirectory: run.run_directory, adapter })).lifecycle, 'stopped'); assert.equal(adapter.launches, 1);
});
test('prepared workspace detects edits and injected prior-result files before the first request', async t => {
  const { options, adapter } = await setup(t);
  options.workspacePreparation = { id: 'fixture-preparation-v1', materialize: async ({ destination }) => { await mkdir(destination); await writeFile(join(destination, 'approved.txt'), 'approved source'); } };
  const first = await prepareRun(options); await writeFile(join(first.workspace, 'approved.txt'), 'changed source');
  await assert.rejects(startRun({ runDirectory: first.run_directory, adapter }), { code: 'WORKSPACE_CHANGED' });
  const second = await prepareRun(options); await writeFile(join(second.workspace, 'previous-entry.txt'), 'prior result');
  await assert.rejects(startRun({ runDirectory: second.run_directory, adapter }), { code: 'WORKSPACE_CHANGED' }); assert.equal(adapter.launches, 0);
});
test('prepared workspace refuses symlinks and preserves a readable failed setup record', async t => {
  const { options } = await setup(t);
  options.workspacePreparation = { id: 'fixture-preparation-v1', materialize: async ({ destination }) => { await mkdir(destination); await symlink(options.taskDirectory, join(destination, 'escape'), 'junction'); } };
  await assert.rejects(prepareRun(options));
  const ids = await readdir(options.runRoot!); assert.equal(ids.length, 1); assert.equal((await getRun(join(options.runRoot!, ids[0]!))).lifecycle, 'blocked');
});
test('changed seed, missing prerequisites and in-repository workspaces fail readiness', async t => {
  const { options, adapter } = await setup(t); await writeFile(join(options.taskDirectory, 'seed.txt'), 'changed'); await assert.rejects(prepareRun(options)); assert.equal(adapter.launches, 0);
  await writeFile(join(options.taskDirectory, 'seed.txt'), SEED); options.task.prerequisites.commands.push({ id: 'missing', executable: 'contribute-no-such-tool', version_range: '1.0.0' }); assert.equal((await doctor(options)).ready, false);
  options.task.prerequisites.commands = []; options.workspaceRoot = join(options.projectDirectory, '.contribute', 'work'); assert.equal((await doctor(options)).ready, false);
});
test('version comparisons fail closed for unsupported syntax', () => {
  assert.ok(versionMatches('22.19.0', '>=22.19.0 <27.0.0')); assert.ok(versionMatches('0.164.0', '=0.164.0')); assert.ok(versionMatches('6000.6.8f1', '6000.6.8f1'));
  assert.equal(versionMatches('22.18.0', '>=22.19.0'), false); assert.equal(versionMatches('1.2.3', '*'), false);
});
test('real subprocess lifecycle records failure without inferring artifact success', async t => {
  const { options, adapter } = await setup(t); const prepared = await prepareRun(options); let observedId: string | null = null;
  const run = await startRun({ runDirectory: prepared.run_directory, adapter, onStarted: state => { observedId = state.run_id; } });
  assert.equal(observedId, run.run_id); assert.equal(adapter.launches, 1); assert.equal(run.lifecycle, 'stopped'); assert.equal(run.outcome, null); assert.equal(run.segments[0]!.terminal_reason, 'failed'); assert.equal(run.segments[0]!.evidence_complete, true);
  const recorder = await inspectRecorder(join(run.run_directory, 'recorder.ndjson'), run.run_id); assert.equal(recorder.complete, true); assert.ok(recorder.events.some(e => e.type === 'process_started')); assert.ok(recorder.events.some(e => e.type === 'capture_closed'));
  await setRunOutcome(run.run_directory, { status: 'failed', terminal_reason: 'failed', missing_deliverables: [{ role: 'output', reason: 'failed' }], observed_violations: [] });
});
test('missing native response and missing child raw log retain explicit evidence gaps', async t => {
  const { options, adapter } = await setup(t, 'missing-child'); const prepared = await prepareRun(options); const run = await startRun({ runDirectory: prepared.run_directory, adapter });
  assert.equal(run.lifecycle, 'interrupted'); assert.equal(run.segments[0]!.evidence_complete, false);
  const normalized = parseRecord('normalized-evidence', await readFile(join(run.run_directory, run.segments[0]!.normalized_path!))); assert.ok(normalized.gaps.some(g => g.session_id === 'child-1' && g.required));
});
test('quota termination stays interrupted; exact native continuation appends a segment without changing the declaration', async t => {
  const { options, adapter } = await setup(t, 'quota'); const prepared = await prepareRun(options); const first = await startRun({ runDirectory: prepared.run_directory, adapter });
  assert.equal(first.lifecycle, 'interrupted'); await assert.rejects(setRunOutcome(first.run_directory, { status: 'limit_reached', terminal_reason: 'quota_exhausted', missing_deliverables: [], observed_violations: [] }));
  adapter.mode = 'normal'; const resumed = await resumeRun({ runDirectory: first.run_directory, adapter }); assert.equal(resumed.segments.length, 2); assert.equal(resumed.segments[1]!.native_session_id, first.segments[0]!.native_session_id); assert.equal(resumed.execution_declaration_sha256, first.execution_declaration_sha256); assert.ok(resumed.segments[1]!.recorder_seq_start > resumed.segments[0]!.recorder_seq_end!);
});
test('resume rechecks native version, task and initial bytes rather than reusing a stale doctor result', async t => {
  const { options, adapter } = await setup(t, 'quota'); const prepared = await prepareRun(options); const run = await startRun({ runDirectory: prepared.run_directory, adapter });
  adapter.version = '9.9.9'; await assert.rejects(resumeRun({ runDirectory: run.run_directory, adapter })); assert.equal(adapter.launches, 1);
  adapter.version = '0.164.0'; await writeFile(join(options.taskDirectory, 'seed.txt'), 'altered'); await assert.rejects(resumeRun({ runDirectory: run.run_directory, adapter })); assert.equal(adapter.launches, 1);
});
test('predeclared wall time stops a running process while a retrospective limit edit is rejected', async t => {
  const { options, adapter } = await setup(t, 'hang'); options.limit = { kind: 'elapsed_wall_time', seconds: 1 };
  const prepared = await prepareRun(options); const began = performance.now(); const run = await startRun({ runDirectory: prepared.run_directory, adapter });
  assert.ok(performance.now() - began < 5000); assert.equal(run.segments[0]!.terminal_reason, 'wall_time_limit');
  await assert.rejects(resumeRun({ runDirectory: run.run_directory, adapter }));
  const state = JSON.parse(await readFile(join(run.run_directory, 'run.json'), 'utf8')); state.execution_declaration.limit.seconds = 9999; await writeFile(join(run.run_directory, 'run.json'), JSON.stringify(state)); await assert.rejects(getRun(run.run_directory));
});
test('verified stop signals the tracked process, never a reused or forged PID', async t => {
  const { options, adapter } = await setup(t, 'hang'); options.limit = { kind: 'elapsed_wall_time', seconds: 2 }; const prepared = await prepareRun(options);
  const run = await startRun({ runDirectory: prepared.run_directory, adapter, onStarted: async state => {
    if (process.platform === 'linux') assert.equal((await stopRun(state.run_directory)).requested, true);
    else await assert.rejects(stopRun(state.run_directory), { code: 'PROCESS_IDENTITY_UNVERIFIED' });
  } });
  assert.equal(run.segments[0]!.terminal_reason, process.platform === 'linux' ? 'user_stopped' : 'wall_time_limit');
  const identity = await processIdentity(process.pid);
  if (process.platform === 'linux') { assert(identity); assert.equal(await matchesProcess(identity), true); assert.equal(await matchesProcess({ ...identity, start_token: '0' }), false); }
  else { assert.equal(identity, null); assert.equal(await matchesProcess({ pid: process.pid, platform: process.platform, start_token: 'forged' }), false); }
});
test('bounded NDJSON preserves invalid, oversized and unterminated raw lines as explicit gaps', async t => {
  const { directory } = await setup(t); const path = join(directory, 'native.ndjson'); const bytes = Buffer.from('{"ok":1}\n' + 'x'.repeat(10000) + '\n{"ok":2}\n{"partial":'); await writeFile(path, bytes);
  const entries = []; for await (const item of readNdjson(path, { maxLineBytes: 128 })) entries.push(item);
  assert.deepEqual(entries.map(e => e.kind), ['record', 'gap', 'record', 'gap']); assert.equal(entries[1]!.kind === 'gap' && entries[1]!.reason, 'oversized_line'); assert.deepEqual(await readFile(path), bytes);
});
test('recorder queue preserves sequence and detects missing records and truncated tails', async t => {
  const { directory } = await setup(t); const id = randomUUID(); const recorder = await Recorder.open(directory, id, 'segment-1'); await recorder.append('prepared', { declaration_sha256: 'a'.repeat(64) });
  await Promise.all(Array.from({ length: 20 }, (_, i) => recorder.append('checkpoint', { i }))); await recorder.close();
  const path = join(directory, 'recorder.ndjson'); const valid = await inspectRecorder(path, id); assert.equal(valid.complete, true); assert.equal(valid.count, 21);
  const original = await readFile(path, 'utf8'); const lines = original.trimEnd().split('\n'); lines.splice(4, 1); await writeFile(path, `${lines.join('\n')}\n`); assert.equal((await inspectRecorder(path, id)).complete, false); await assert.rejects(Recorder.open(directory, id, 'segment-2'));
  await writeFile(path, original.slice(0, -4)); assert.equal((await inspectRecorder(path, id)).complete, false);
});
test('capture and recorder failure stop execution and keep incomplete evidence explicit', async t => {
  const { directory } = await setup(t); const script = join(directory, 'flood.cjs'); await writeFile(script, "process.stdout.write('x'.repeat(100000));setTimeout(()=>{},10000);");
  const events: string[] = []; const spec: LaunchSpec = { executable: process.execPath, argv: [script], cwd: directory, stdin_path: null, set_environment: {}, unset_environment: [], selected_configuration: { model: 'fake', effort: null }, native_session_id: null, declaration_sha256: 'a'.repeat(64), metadata: {} };
  const session = await launchProcess(spec, { runDirectory: directory, segmentId: 'segment-1', recorder: { append: async type => { events.push(type); } }, maxCaptureBytes: 128, remainingWallTimeMs: null }); const result = await session.finished;
  assert.equal(result.capture_complete, false); assert.equal(result.termination_reason, 'recorder_failed'); assert.ok(events.includes('capture_gap')); assert.ok((await readFile(result.stdout_path)).length <= 128);
  const failure = await launchProcess(spec, { runDirectory: directory, segmentId: 'segment-2', recorder: { append: async () => { throw new Error('disk full fixture'); } }, maxCaptureBytes: 128, remainingWallTimeMs: null }); assert.equal((await failure.finished).capture_complete, false);
});
test('sealing snapshots output bytes; later workspace edits do not alter package bytes or permit further inference', async t => {
  const { options, adapter } = await setup(t); const prepared = await prepareRun(options); const ended = await startRun({ runDirectory: prepared.run_directory, adapter });
  await writeFile(join(ended.workspace, 'output.txt'), 'Original model output.'); await setRunOutcome(ended.run_directory, { status: 'failed', terminal_reason: 'failed', missing_deliverables: [], observed_violations: [] });
  const sealed = await sealRun({ runDirectory: ended.run_directory, artifactPaths: [{ id: 'output', role: 'output', path: 'output.txt' }], descendantsSettled: true });
  await writeFile(join(ended.workspace, 'output.txt'), 'Unreviewed later work.'); await verifyRunSeal(sealed); assert.equal(await readFile(join(sealed.run_directory, sealed.sealed_files.find(f => f.id === 'output')!.path), 'utf8'), 'Original model output.'); await assert.rejects(resumeRun({ runDirectory: sealed.run_directory, adapter }));
  const packaged = await markPackaged(sealed.run_directory, 'a'.repeat(64)); assert.equal(packaged.lifecycle, 'packaged'); const submitted = await markSubmitted(sealed.run_directory, { manifest_sha256: 'a'.repeat(64), repository: 'donor/project', pr_number: 1 }); assert.equal(submitted.lifecycle, 'submitted');
});
test('privacy export preserves safe source bytes, redacts secrets and flags required model-field redaction', async t => {
  const { options, adapter, directory } = await setup(t, 'secret'); const prepared = await prepareRun(options); const ended = await startRun({ runDirectory: prepared.run_directory, adapter });
  await setRunOutcome(ended.run_directory, { status: 'failed', terminal_reason: 'failed', missing_deliverables: [{ role: 'output', reason: 'failed' }], observed_violations: [] });
  const sealed = await sealRun({ runDirectory: ended.run_directory, artifactPaths: [] });
  await assert.rejects(exportEvidence({ runDirectory: ended.run_directory, outputDirectory: join(directory, 'unreviewed'), reviewed: false }));
  const exported = await exportEvidence({ runDirectory: ended.run_directory, outputDirectory: join(directory, 'exported'), reviewed: true });
  const native = exported.files.find(f => f.id.endsWith('-stdout'))!; const raw = await readFile(join(directory, 'exported', native.path), 'utf8'); assert.doesNotMatch(raw, /abcdefghijklmnopqrstuvwxyz123456|opaque-sensitive-credential|opaque-id-credential/); assert.match(raw, /REDACTED:secret/); assert.equal(exported.admission, 'pending');
  const modelRedacted = await exportEvidence({ runDirectory: ended.run_directory, outputDirectory: join(directory, 'model-redacted'), reviewed: true, rules: [{ artifact_id: native.id, record_ordinal: 1, json_pointer: '/model', category: 'other' }] }); assert.equal(modelRedacted.admission, 'needs_evidence');
  const normalized = parseRecord('normalized-evidence', await readFile(join(directory, 'model-redacted', 'normalized', 'normalized.json'))); assert.equal(normalized.observations.model[0]!.source, 'unavailable');
});
test('stderr is inspected as explicit text and cannot export bearer tokens blindly', async t => {
  const { options, adapter, directory } = await setup(t, 'stderr-secret'); const prepared = await prepareRun(options); const ended = await startRun({ runDirectory: prepared.run_directory, adapter });
  await setRunOutcome(ended.run_directory, { status: 'failed', terminal_reason: 'failed', missing_deliverables: [], observed_violations: [] }); await sealRun({ runDirectory: ended.run_directory, artifactPaths: [] });
  const result = await exportEvidence({ runDirectory: ended.run_directory, outputDirectory: join(directory, 'exported'), reviewed: true }); const stderr = result.files.find(f => f.id.endsWith('-stderr'))!; assert.doesNotMatch(await readFile(join(directory, 'exported', stderr.path), 'utf8'), /abcdefghijklmnopqrstuvwxyz123456/);
});

test('a symlinked workspace ancestor cannot redirect preparation into the contribution repository', async t => {
  const { options, directory } = await setup(t); const alias = join(directory, 'alias'); await symlink(options.projectDirectory, alias, 'junction'); options.workspaceRoot = join(alias, 'future'); assert.equal((await doctor(options)).ready, false);
});
test('published exclusions reject an otherwise pinned prior-result file', async t => {
  const { options } = await setup(t); await mkdir(join(options.taskDirectory, 'submissions')); await writeFile(join(options.taskDirectory, 'submissions', 'old.md'), 'old'); options.task.instructions.skills.push({ path: 'submissions/old.md', sha256: sha256Bytes('old') }); assert.equal((await doctor(options)).ready, false);
});
test('clock contradictions are detected even if an editable recorder hash chain is recalculated', async t => {
  const { directory } = await setup(t); const id = randomUUID(), recorder = await Recorder.open(directory, id, 'segment-1'); await recorder.append('prepared', {}); await recorder.append('checkpoint', {}); await recorder.close();
  const path = join(directory, 'recorder.ndjson'); const events = (await readFile(path, 'utf8')).trimEnd().split('\n').map(line => JSON.parse(line)); events[1].timestamp = new Date(Date.parse(events[0].timestamp) + 10000).toISOString(); const { event_sha256: ignored, ...body } = events[1]; events[1].event_sha256 = recordDigest(body); await writeFile(path, events.map(event => JSON.stringify(event)).join('\n') + '\n');
  const inspected = await inspectRecorder(path, id); assert.equal(inspected.complete, false); assert.ok(inspected.gaps.includes('clock_discontinuity'));
});
test('local run paths are bound to an immutable identity snapshot', async t => {
  const { options, directory } = await setup(t); const run = await prepareRun(options); const raw = JSON.parse(await readFile(join(run.run_directory, 'run.json'), 'utf8')); raw.workspace = directory; await writeFile(join(run.run_directory, 'run.json'), JSON.stringify(raw)); await assert.rejects(getRun(run.run_directory), /Immutable local run paths/);
});
test('a failing progress callback stops the already launched client rather than leaving inference running', async t => {
  const { options, adapter } = await setup(t, 'hang'); const run = await prepareRun(options); const began = performance.now(); await assert.rejects(startRun({ runDirectory: run.run_directory, adapter, onStarted: () => { throw new Error('UI disconnected'); } })); assert.ok(performance.now() - began < 5000); assert.equal((await getRun(run.run_directory)).lifecycle, 'interrupted');
});
test('safe source bytes remain byte-identical through a reviewed export', async t => {
  const { options, adapter, directory } = await setup(t); const run = await prepareRun(options); await startRun({ runDirectory: run.run_directory, adapter }); await setRunOutcome(run.run_directory, { status: 'failed', terminal_reason: 'failed', missing_deliverables: [], observed_violations: [] }); const sealed = await sealRun({ runDirectory: run.run_directory, artifactPaths: [] }); const result = await exportEvidence({ runDirectory: run.run_directory, outputDirectory: join(directory, 'exported'), reviewed: true });
  for (const exported of result.files.filter(f => f.id !== 'normalized')) assert.equal(exported.sha256, sealed.sealed_files.find(f => f.id === exported.id)!.sha256);
});
test('source pointers cannot reach unrelated private history files or follow generated-output symlinks', async t => {
  const { options, adapter, directory } = await setup(t); const prepared = await prepareRun(options); const ended = await startRun({ runDirectory: prepared.run_directory, adapter }); await setRunOutcome(ended.run_directory, { status: 'failed', terminal_reason: 'failed', missing_deliverables: [], observed_violations: [] });
  await writeFile(join(directory, 'unrelated-secret'), 'private'); await symlink(join(directory, 'unrelated-secret'), join(ended.workspace, 'output.txt')); await assert.rejects(sealRun({ runDirectory: ended.run_directory, artifactPaths: [{ id: 'output', role: 'output', path: 'output.txt' }] }));
});
test('native process invocation uses argument arrays and does not evaluate shell syntax', async t => {
  const { directory } = await setup(t); const payload = '$(touch SHOULD_NOT_EXIST); echo secret'; const events: string[] = [];
  const spec: LaunchSpec = { executable: process.execPath, argv: ['-e', 'process.stdout.write(process.argv[1]);', payload], cwd: directory, stdin_path: null, set_environment: {}, unset_environment: [], selected_configuration: { model: 'fake', effort: null }, native_session_id: null, declaration_sha256: 'a'.repeat(64), metadata: {} };
  const session = await launchProcess(spec, { runDirectory: directory, segmentId: 'literal', recorder: { append: async type => { events.push(type); } }, maxCaptureBytes: 4096, remainingWallTimeMs: null }); const result = await session.finished; assert.equal(await readFile(result.stdout_path, 'utf8'), payload); assert.equal(result.termination_reason, 'unknown'); assert.equal((await readdir(directory)).includes('SHOULD_NOT_EXIST'), false);
});
test('late inherited stdout is collected after root exit within the bounded drain window', async t => {
  const { directory } = await setup(t), fixture = await inheritedPipeFixture(directory, 'late');
  const spec: LaunchSpec = { executable: fixture.executable, argv: fixture.argv, cwd: directory, stdin_path: null, set_environment: {}, unset_environment: [], selected_configuration: { model: 'fake', effort: null }, native_session_id: null, declaration_sha256: 'a'.repeat(64), metadata: {} };
  try {
    const session = await launchProcess(spec, { runDirectory: directory, segmentId: 'late', recorder: { append: async () => undefined }, maxCaptureBytes: 4096, remainingWallTimeMs: null }); const result = await session.finished;
    const facts = await fixture.facts(), diagnostic = JSON.stringify({ facts, stderr: await readFile(result.stderr_path, 'utf8') });
    assert.equal(facts.pipe_valid, true, diagnostic); assert.equal(facts.parent_exited, true, diagnostic); assert.equal(facts.write_succeeded, true, diagnostic);
    assert.equal(result.exit_code, 0, diagnostic); assert.equal(await readFile(result.stdout_path, 'utf8'), 'late-child', diagnostic); assert.equal(result.capture_complete, true);
  } finally { await fixture.cleanup(); }
});
test('partial sealing resumes verified snapshots and refuses changed original selections', async t => {
  const { options, adapter } = await setup(t); const prepared = await prepareRun(options); const run = await startRun({ runDirectory: prepared.run_directory, adapter }); await setRunOutcome(run.run_directory, { status: 'failed', terminal_reason: 'failed', missing_deliverables: [], observed_violations: [] }); await writeFile(join(run.workspace, 'output.txt'), 'original');
  const sealedRoot = join(run.run_directory, 'sealed'); await mkdir(sealedRoot); await writeFile(join(sealedRoot, 'evidence'), 'force a recoverable directory failure');
  const selection = { runDirectory: run.run_directory, artifactPaths: [{ id: 'output', role: 'output', path: 'output.txt' }] }; await assert.rejects(sealRun(selection)); await assert.rejects(resumeRun({ runDirectory: run.run_directory, adapter }));
  await rm(join(sealedRoot, 'evidence')); await writeFile(join(run.workspace, 'output.txt'), 'changed'); await assert.rejects(sealRun(selection), /pending seal selection/); await writeFile(join(run.workspace, 'output.txt'), 'original'); const sealed = await sealRun(selection); await verifyRunSeal(sealed);
});
test('recovery never removes a live owner lock or invents a terminal record', async t => {
  const { options } = await setup(t); const run = await prepareRun(options); await writeFile(join(run.run_directory, '.execution.lock'), JSON.stringify({ pid: process.pid })); await assert.rejects(recoverRun(run.run_directory), /lock owner is active/); assert.equal(JSON.parse(await readFile(join(run.run_directory, '.execution.lock'), 'utf8')).pid, process.pid);
});

test('native hook review blocks before recorder creation or inference and can be retried on the same ready run', async t => {
  const { options, adapter } = await setup(t); const run = await prepareRun(options); let reviewed = false;
  const guarded = adapter as FakeClient & { assertLaunchReady(spec: LaunchSpec): Promise<void> }; guarded.assertLaunchReady = async () => { if (!reviewed) throw new Error('HOOK_REVIEW_REQUIRED'); };
  await assert.rejects(startRun({ runDirectory: run.run_directory, adapter: guarded }), /HOOK_REVIEW_REQUIRED/); const waiting = await getRun(run.run_directory); assert.equal(waiting.lifecycle, 'ready'); assert.equal(waiting.segments.length, 0); assert.equal(adapter.launches, 0); assert.equal((await readdir(run.run_directory)).includes('recorder.ndjson'), false);
  reviewed = true; const ended = await startRun({ runDirectory: run.run_directory, adapter: guarded }); assert.equal(ended.segments.length, 1); assert.equal(adapter.launches, 1);
});
test('resume after hook review reuses the exact continuation and rejects changed saved prompt bytes', async t => {
  for (const tamper of [false, true]) {
    const { options, adapter } = await setup(t); const run = await prepareRun(options); let reviewed = true;
    const guarded = adapter as FakeClient & { assertLaunchReady(spec: LaunchSpec): Promise<void> };
    guarded.assertLaunchReady = async () => { if (!reviewed) throw new Error('HOOK_REVIEW_REQUIRED'); };
    const first = await startRun({ runDirectory: run.run_directory, adapter: guarded }); reviewed = false;
    await assert.rejects(resumeRun({ runDirectory: run.run_directory, adapter: guarded }), /HOOK_REVIEW_REQUIRED/);
    assert.equal((await getRun(run.run_directory)).segments.length, 1); assert.equal(adapter.launches, 1);
    const prompt = join(run.run_directory, 'private/segments/segment-2/continuation.txt'), before = await readFile(prompt);
    if (tamper) { await chmod(prompt, 0o600); await writeFile(prompt, Buffer.alloc(before.length, 120)); }
    reviewed = true;
    if (tamper) { await assert.rejects(resumeRun({ runDirectory: run.run_directory, adapter: guarded }), { code: 'PREPARED_EXECUTION_CHANGED' }); assert.equal(adapter.launches, 1); }
    else { const next = await resumeRun({ runDirectory: run.run_directory, adapter: guarded }); assert.equal(next.segments.length, 2); assert.equal(adapter.launches, 2); assert.equal(next.segments[1]!.native_session_id, first.segments[0]!.native_session_id); assert.deepEqual(await readFile(prompt), before); }
  }
});
test('continuation refuses changed earlier native captures before invoking the client again', async t => {
  const { options } = await setup(t), adapter = new ResumingTranscriptClient();
  const run = await prepareRun({ ...options, adapter }), first = await startRun({ runDirectory: run.run_directory, adapter });
  const inventory = JSON.parse(await readFile(join(run.run_directory, first.segments[0]!.inventory_path!), 'utf8'));
  const source = inventory.sources.find((source: { format: string }) => source.format.endsWith(':transcript'));
  await chmod(source.path, 0o600); await writeFile(source.path, 'changed original native capture\n');
  await assert.rejects(resumeRun({ runDirectory: run.run_directory, adapter }), { code: 'EVIDENCE_SOURCE_CHANGED' });
  assert.equal(adapter.launches, 1); assert.equal((await getRun(run.run_directory)).segments.length, 1);
});
test('creator limits are fixed in the run identity and enforce bounded capture', async t => {
  const { options, adapter } = await setup(t, 'flood'); const defaults = (await import('../../src/contracts/index.js')).DEFAULT_LIMITS; options.limits = { ...defaults, native_export_bytes: 256 };
  const run = await prepareRun(options); const ended = await startRun({ runDirectory: run.run_directory, adapter }); assert.equal(ended.limits.native_export_bytes, 256); assert.equal(ended.segments[0]!.process!.capture_complete, false); assert.ok((await readFile(ended.segments[0]!.process!.stdout_path)).length <= 256);
});
test('wall-time budget includes downtime before a permitted native resume', async t => {
  const { options, adapter } = await setup(t, 'quota'); options.limit = { kind: 'elapsed_wall_time', seconds: 1 }; const run = await prepareRun(options); await startRun({ runDirectory: run.run_directory, adapter }); await new Promise(resolve => setTimeout(resolve, 1100)); await assert.rejects(resumeRun({ runDirectory: run.run_directory, adapter }), /including downtime/); assert.equal(adapter.launches, 1);
});
test('seed presence without a native response cannot certify a complete trial', async t => {
  const { options, adapter } = await setup(t, 'no-response'); const run = await prepareRun(options); const ended = await startRun({ runDirectory: run.run_directory, adapter }); assert.equal(ended.lifecycle, 'interrupted'); assert.equal(ended.segments[0]!.evidence_complete, false);
});
test('caller descendantsSettled cannot waive a missing child transcript', async t => {
  const { options, adapter } = await setup(t, 'missing-child'); const run = await prepareRun(options); await startRun({ runDirectory: run.run_directory, adapter }); await setRunOutcome(run.run_directory, { status: 'failed', terminal_reason: 'failed', missing_deliverables: [], observed_violations: [] }); const sealed = await sealRun({ runDirectory: run.run_directory, artifactPaths: [], descendantsSettled: true }); const normalized = parseRecord('normalized-evidence', await readFile(join(sealed.run_directory, 'sealed', 'normalized.json'))); assert.ok(normalized.gaps.some(g => g.session_id === 'child-1' && g.required)); assert.ok(sealed.blockers.some(b => b.code === 'INCOMPLETE_EVIDENCE'));
});
test('changed sealed bytes and omitted state-index entries cannot pass package verification', async t => {
  const { options, adapter } = await setup(t); const run = await prepareRun(options); await startRun({ runDirectory: run.run_directory, adapter }); await setRunOutcome(run.run_directory, { status: 'failed', terminal_reason: 'failed', missing_deliverables: [], observed_violations: [] }); const sealed = await sealRun({ runDirectory: run.run_directory, artifactPaths: [] });
  const omitted = structuredClone(sealed); omitted.sealed_files.pop(); await assert.rejects(verifyRunSeal(omitted));
  const source = join(sealed.run_directory, sealed.sealed_files[0]!.path); await chmod(source, 0o600); await writeFile(source, 'changed'); await assert.rejects(verifyRunSeal(sealed));
});

test('a proved deliberate limit has a recorder-sourced ending without inventing native completion', async t => {
  const { options, adapter, directory } = await setup(t, 'limit-root'); options.limit = { kind: 'elapsed_wall_time', seconds: 1 }; const prepared = await prepareRun(options); const run = await startRun({ runDirectory: prepared.run_directory, adapter });
  await setRunOutcome(run.run_directory, { status: 'limit_reached', terminal_reason: 'wall_time_limit', missing_deliverables: [{ role: 'output', reason: 'limit_reached' }], observed_violations: [] }); const sealed = await sealRun({ runDirectory: run.run_directory, artifactPaths: [] }); const evidence = parseRecord('normalized-evidence', await readFile(join(sealed.run_directory, 'sealed', 'normalized.json')));
  assert.equal(sealed.lifecycle, 'stopped'); assert.ok(evidence.sources.some(s => s.format === 'kit:recorder')); assert.ok(evidence.events.some(e => e.native_type === 'recorder.process_exited' && e.native_at === null)); assert.ok(evidence.gaps.some(g => g.code === 'native-terminal-absent-recorder-limit' && !g.required)); assert.ok(!evidence.gaps.some(g => g.required));
  const recorder = await inspectRecorder(join(run.run_directory, 'recorder.ndjson'), run.run_id);
  assert.equal(proveRecorderLimit(sealed, evidence, recorder).proved, true);
  for (const mutate of [
    (value: typeof sealed) => { value.segments[0]!.process!.termination_reason = 'process_killed'; },
    (value: typeof sealed) => { value.segments[0]!.process!.termination_reason = 'quota_exhausted'; },
    (value: typeof sealed) => { value.segments[0]!.process!.capture_complete = false; },
    (value: typeof sealed) => { if (value.execution_declaration.limit.kind === 'elapsed_wall_time') value.execution_declaration.limit.seconds = 2; },
    (value: typeof sealed) => { value.execution_declaration_sha256 = 'f'.repeat(64); },
  ]) { const changed = structuredClone(sealed); mutate(changed); assert.equal(proveRecorderLimit(changed, evidence, recorder).proved, false); }
  const brokenRecorder = structuredClone(recorder); brokenRecorder.events.find(event => event.type === 'process_started')!.payload.pid = -1; assert.equal(proveRecorderLimit(sealed, evidence, brokenRecorder).proved, false);
  const exported = await exportEvidence({ runDirectory: run.run_directory, outputDirectory: join(directory, 'exported'), reviewed: true }); assert.equal(exported.admission, 'pending');
});
test('a limit with an unresolved child remains needs_evidence even when the caller declares all children settled', async t => {
  const { options, adapter, directory } = await setup(t, 'limit-child'); options.limit = { kind: 'elapsed_wall_time', seconds: 1 }; const prepared = await prepareRun(options); const run = await startRun({ runDirectory: prepared.run_directory, adapter }); await setRunOutcome(run.run_directory, { status: 'limit_reached', terminal_reason: 'wall_time_limit', missing_deliverables: [], observed_violations: [] });
  const sealed = await sealRun({ runDirectory: run.run_directory, artifactPaths: [], descendantsSettled: true }); const evidence = parseRecord('normalized-evidence', await readFile(join(sealed.run_directory, 'sealed', 'normalized.json'))); assert.ok(!evidence.sources.some(s => s.format === 'kit:recorder')); assert.ok(evidence.gaps.some(g => g.required && g.session_id === 'child-1'));
  const exported = await exportEvidence({ runDirectory: run.run_directory, outputDirectory: join(directory, 'exported'), reviewed: true }); assert.equal(exported.admission, 'needs_evidence');
});

test('recorder inspection bounds its in-memory index without silently claiming a timing proof', async t => {
  const { directory } = await setup(t); const id = randomUUID(); const recorder = await Recorder.open(directory, id, 'segment-1'); await recorder.append('prepared', {}); await recorder.append('native_record', { source: 'stdout', offset: 0, length: 1 }); await recorder.append('checkpoint', {}); await recorder.close(); const result = await inspectRecorder(join(directory, 'recorder.ndjson'), id, { maxIndexedBytes: 1 }); assert.equal(result.complete, true); assert.equal(result.count, 3); assert.equal(result.index_truncated, true); assert.equal(result.events.length, 0);
});

test('slow recorder IO cannot turn an already exited process into a deliberate time-limit ending', async t => {
  const { directory } = await setup(t);
  const spec: LaunchSpec = { executable: process.execPath, argv: ['-e', 'process.exit(0)'], cwd: directory, stdin_path: null, set_environment: {}, unset_environment: [], selected_configuration: { model: 'fake', effort: null }, native_session_id: null, declaration_sha256: 'a'.repeat(64), metadata: {} };
  const session = await launchProcess(spec, { runDirectory: directory, segmentId: 'fast-exit', recorder: { append: async type => { if (type === 'process_started') await new Promise(resolve => setTimeout(resolve, 400)); } }, maxCaptureBytes: 4096, remainingWallTimeMs: 200 });
  const result = await session.finished; assert.equal(result.termination_reason, 'unknown'); assert.ok(Date.parse(result.ended_at) - Date.parse(result.started_at) < 200);
});

test('private inventory rejects traversal, extra and duplicate sources, and mismatched bindings before any seal write', async t => {
  const { options, adapter } = await setup(t); const prepared = await prepareRun(options); const run = await startRun({ runDirectory: prepared.run_directory, adapter }); await setRunOutcome(run.run_directory, { status: 'failed', terminal_reason: 'failed', missing_deliverables: [], observed_violations: [] });
  const path = join(run.run_directory, run.segments[0]!.inventory_path!), original = JSON.parse(await readFile(path, 'utf8')); await chmod(path, 0o600);
  for (const mutate of [
    (value: typeof original) => { value.sources[0].artifact_id = '../../../escape'; },
    (value: typeof original) => { value.sources[0].id = 'mismatched'; },
    (value: typeof original) => { value.sources[0].sha256 = 'a'.repeat(64); },
    (value: typeof original) => { value.sources[0].format = 'other:stream'; },
    (value: typeof original) => { value.sources.push({ ...value.sources[0], id: 'extra' }); },
    (value: typeof original) => { value.sources[1] = value.sources[0]; },
  ]) { const changed = structuredClone(original); mutate(changed); await writeFile(path, JSON.stringify(changed)); await assert.rejects(sealRun({ runDirectory: run.run_directory, artifactPaths: [] }), /inventory|identifier/); assert.equal((await readdir(run.run_directory)).includes('sealed'), false); }
  await writeFile(path, JSON.stringify(original)); await sealRun({ runDirectory: run.run_directory, artifactPaths: [] });
});

test('same-root resumed transcript resolves only a proved historical terminal absence and selects the final response', async t => {
  const { options, directory } = await setup(t); const adapter = new ResumingTranscriptClient(); options.adapter = adapter;
  const prepared = await prepareRun(options); const interrupted = await startRun({ runDirectory: prepared.run_directory, adapter }); assert.equal(interrupted.lifecycle, 'interrupted'); const originalIndex = await readFile(join(interrupted.run_directory, interrupted.segments[0]!.normalized_path!));
  const resumed = await resumeRun({ runDirectory: interrupted.run_directory, adapter }); assert.equal(resumed.lifecycle, 'stopped'); await setRunOutcome(resumed.run_directory, { status: 'failed', terminal_reason: 'failed', missing_deliverables: [], observed_violations: [] }); const sealed = await sealRun({ runDirectory: resumed.run_directory, artifactPaths: [] }); const evidence = parseRecord('normalized-evidence', await readFile(join(sealed.run_directory, 'sealed', 'normalized.json')));
  assert.equal(evidence.gaps.some(gap => gap.required), false); assert.equal(evidence.observations.response?.record_ordinal, 4); assert.equal(evidence.observations.response?.artifact_sha256, evidence.sources.find(source => source.id.startsWith('segment-2-'))!.sha256); assert.equal(evidence.events.length, 10); assert.equal((evidence.extensions!.resumed_root_terminals as JsonObject[]).length, 1); assert.deepEqual(await readFile(join(interrupted.run_directory, interrupted.segments[0]!.normalized_path!)), originalIndex); assert.equal(sealed.blockers.some(blocker => blocker.code === 'INCOMPLETE_EVIDENCE'), false);
  const exported = await exportEvidence({ runDirectory: sealed.run_directory, outputDirectory: join(directory, 'safe-resume-export'), reviewed: true }); assert.equal(exported.admission, 'pending');
  const redacted = await exportEvidence({ runDirectory: sealed.run_directory, outputDirectory: join(directory, 'redacted-resume-export'), reviewed: true, rules: [{ artifact_id: 'segment-1-root-transcript', record_ordinal: 3, json_pointer: '/payload/message', category: 'other' }] }); assert.equal(redacted.admission, 'needs_evidence'); const changed = parseRecord('normalized-evidence', await readFile(join(directory, 'redacted-resume-export', 'normalized', 'normalized.json'))); assert.equal((changed.extensions!.resumed_root_terminals as JsonObject[]).length, 0); assert.equal(changed.gaps.find(gap => gap.code === 'session-not-settled')!.required, true);
});

test('rewritten prior transcript or historical capture/child gaps cannot be repaired by a resumed final answer', async t => {
  for (const condition of ['rewrite', 'capture', 'child'] as const) {
    const { options } = await setup(t); const adapter = new ResumingTranscriptClient(); adapter.rewritePrior = condition === 'rewrite'; adapter.priorGap = condition === 'rewrite' ? 'none' : condition; options.adapter = adapter;
    const prepared = await prepareRun(options); await startRun({ runDirectory: prepared.run_directory, adapter }); const resumed = await resumeRun({ runDirectory: prepared.run_directory, adapter }); await setRunOutcome(resumed.run_directory, { status: 'failed', terminal_reason: 'failed', missing_deliverables: [], observed_violations: [] }); const sealed = await sealRun({ runDirectory: resumed.run_directory, artifactPaths: [] }); const evidence = parseRecord('normalized-evidence', await readFile(join(sealed.run_directory, 'sealed', 'normalized.json')));
    assert.equal(evidence.gaps.find(gap => gap.code === 'session-not-settled')!.required, true); assert.equal(evidence.extensions?.resumed_root_terminals, undefined); assert.ok(sealed.blockers.some(blocker => blocker.code === 'INCOMPLETE_EVIDENCE'));
  }
});
test('a live-stream ending resolves interruption only with an exact preserved transcript and new root response', async t => {
  for (const mode of ['complete', 'rewrite', 'no-append'] as const) {
    const { options } = await setup(t), adapter = new ResumingTranscriptClient(); adapter.streamTerminal = true; adapter.rewritePrior = mode === 'rewrite'; adapter.appendResponse = mode !== 'no-append'; options.adapter = adapter;
    const run = await prepareRun(options); await startRun({ runDirectory: run.run_directory, adapter }); await resumeRun({ runDirectory: run.run_directory, adapter });
    await setRunOutcome(run.run_directory, { status: 'failed', terminal_reason: 'failed', missing_deliverables: [], observed_violations: [] }); await sealRun({ runDirectory: run.run_directory, artifactPaths: [] });
    const evidence = parseRecord('normalized-evidence', await readFile(join(run.run_directory, 'sealed/normalized.json')));
    assert.equal(evidence.gaps.some(gap => gap.required), mode !== 'complete');
    if (mode === 'complete') { const proof = (evidence.extensions!.resumed_root_terminals as JsonObject[])[0]!; const terminal = proof.terminal as JsonObject; assert(evidence.sources.some(source => source.format.endsWith(':stream') && source.sha256 === terminal.artifact_sha256)); }
  }
});
