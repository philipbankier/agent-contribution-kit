import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm, readFile, writeFile, mkdir, realpath } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { parseJsonStrict, canonicalJson } from '../../src/contracts/index.js';
import { readNdjson } from '../../src/evidence/ndjson.js';
import { CODEX_WEB_INTERPRETATION, CODEX_WEB_INTERPRETATION_V1, corroborateCodexWeb, decodeCodex164WebRecord, readCodexWebSource } from '../../src/clients/codex-web.js';
import { interpretCapturedCodexInventory, normalizeEvidence } from '../../src/clients/evidence.js';
import { webRecord, webBodies, scalarWebBodies, webFixture, line, ROOT, TURN, EXEC } from './codex-web-fixture.js';
import { NativeClientAdapter } from '../../src/clients/adapter.js';
import { FakeClient } from '../../fixtures/core/fake-client.js';
import { task, SEED } from '../../fixtures/contracts/builders.js';
import { prepareRun, startRun } from '../../src/core/lifecycle.js';
import { inspectRecorder } from '../../src/core/recorder.js';
import type { PrepareRequest, LaunchSpec } from '../../src/core/client.js';

test('lossless native-only grammar retains both id occurrences and leaves the global parser strict', () => {
  for (const complete of [false, true]) {
    const raw = Buffer.from(webRecord(complete)), decoded = decodeCodex164WebRecord(raw, '0.164.0');
    assert.throws(() => parseJsonStrict(raw), /duplicate/);
    assert.equal(decoded.transport_id, 'item_1'); assert.equal(decoded.execution_id, EXEC);
    assert.equal(Object.hasOwn(decoded.value.item as object, 'id'), false);
    for (const occurrence of decoded.id_occurrences) assert.equal(parseJsonStrict(raw.subarray(occurrence.value_offset, occurrence.value_offset + occurrence.value_length)), occurrence.value);
  }
});

test('grammar refuses duplicate tolerance, unknown versions, alternate order, malformed IDs and bounded parser violations', () => {
  const valid = webRecord(true), invalid = [
    valid.replace('"type":"item.completed"', '"type":"item.completed","type":"item.completed"'),
    valid.replace('"action":{', '"action":{"type":"search",'),
    valid.replace('"title":"Synthetic"', '"title":"Synthetic","title":"Synthetic"'),
    valid.replace('"id":"item_1"', '"id":"item_1","id":"item_2"'),
    valid.replace('"id":"item_1"', '"id":"item_01"'),
    valid.replace('"id":"item_1"', `"id":"${EXEC}"`),
    valid.replace(EXEC, 'item_1'), valid.replace(EXEC, EXEC.toUpperCase()),
    valid.replace('"web_search"', '"agent_message"'), valid.replace('"id":"item_1"', '"i\\u0064":"item_1"'),
    valid.replace('"query":"café","action":', '"query":"\\ud800","action":'),
    valid.slice(0, -3), valid + '{}', valid.replace('"snippet":"Synthetic answer."', '"snippet":9007199254740993'),
    valid.replace('"results":[', '"results":[' + '['.repeat(65)).replace('"Synthetic answer."}]', '"Synthetic answer."}]' + ']'.repeat(65)),
    valid.replace('"results":[', '"results":[' + '0,'.repeat(200_001)),
  ];
  for (const value of invalid) assert.throws(() => decodeCodex164WebRecord(Buffer.from(value), '0.164.0'));
  for (const version of [undefined, '0.163.0', '0.164.1']) assert.throws(() => decodeCodex164WebRecord(Buffer.from(valid), version));
  assert.throws(() => decodeCodex164WebRecord(Buffer.from(valid), '0.164.0', 4));
  assert.throws(() => decodeCodex164WebRecord(Buffer.from(valid), '0.164.0', undefined, 'unknown' as typeof CODEX_WEB_INTERPRETATION));
  assert.throws(() => decodeCodex164WebRecord(Buffer.concat([Buffer.from(valid.slice(0, 10)), Buffer.from([0xff]), Buffer.from(valid.slice(10))]), '0.164.0'));
});

test('paired raw records require strict current owner, prompt, turn and content corroboration without rewriting raw', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'codex-web-')); t.after(() => rm(dir, { recursive: true, force: true }));
  const original = await webFixture(dir), before = await readFile(original.sources[0]!.path);
  const strict = []; for await (const record of readNdjson(original.sources[0]!.path)) strict.push(record);
  assert.equal(strict.filter(r => r.kind === 'gap').length, 2);
  const report = await corroborateCodexWeb(original.sources, ROOT, '0.164.0');
  assert.deepEqual(report.rejected, []); assert.equal(report.pairs.length, 1); assert.equal(report.turn_id, TURN);
  const derived = await interpretCapturedCodexInventory(original), normalized = await normalizeEvidence('codex', derived);
  assert.deepEqual(normalized.gaps, []); assert(normalized.sources.every(s => s.complete));
  assert.equal(original.sources[0]!.complete, false); assert.equal(original.gaps.length, 1);
  assert.equal(normalized.events.filter(e => e.native_type.endsWith(':web_search')).length, 2);
  assert.equal(normalized.events.find(e => e.native_type === 'item.completed:web_search')!.kind, 'tool_result');
  assert.deepEqual(await readFile(original.sources[0]!.path), before);
  assert(normalized.extensions?.codex_web_compatibility);
});

test('explicit v1 replay stays frozen; v2 accepts only the scalar-search counterpart and retains both raw IDs', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'codex-scalar-')); t.after(() => rm(dir, { recursive: true, force: true }));
  const inventory = await webFixture(dir, scalarWebBodies()), before = await readFile(inventory.sources[0]!.path);
  const complete = before.toString().split('\n').find(s => s.includes('"item.completed"'))! + '\n';
  assert.throws(() => parseJsonStrict(complete), /duplicate/);
  assert.throws(() => decodeCodex164WebRecord(Buffer.from(complete), '0.164.0', undefined, CODEX_WEB_INTERPRETATION_V1));
  const decoded = decodeCodex164WebRecord(Buffer.from(complete), '0.164.0');
  assert.equal(decoded.id_occurrences.length, 2); assert.equal(Object.hasOwn(decoded.value.item as object, 'id'), false);
  const v1 = await corroborateCodexWeb(inventory.sources, ROOT, '0.164.0', {}, CODEX_WEB_INTERPRETATION_V1);
  assert.equal(v1.interpretation, CODEX_WEB_INTERPRETATION_V1); assert.equal(v1.pairs.length, 0); assert(v1.rejected.includes('non-compatible-stream-gap'));
  const v2 = await corroborateCodexWeb(inventory.sources, ROOT, '0.164.0');
  assert.equal(v2.interpretation, CODEX_WEB_INTERPRETATION); assert.deepEqual(v2.rejected, []); assert.equal(v2.pairs.length, 1);
  const readable = []; for await (const record of readCodexWebSource(inventory.sources[0]!, v2, { includeRaw: true })) readable.push(record);
  assert(readable.every(record => record.kind === 'record')); assert.deepEqual(Buffer.concat(readable.map(record => record.raw!)), before);
  // Relabeling a v2 report cannot make the frozen v1 decoder consume scalar records.
  const replay = []; for await (const record of readCodexWebSource(inventory.sources[0]!, { ...v2, interpretation: CODEX_WEB_INTERPRETATION_V1 })) replay.push(record);
  assert.equal(replay.filter(record => record.kind === 'gap').length, 1);
  const normalized = await normalizeEvidence('codex', await interpretCapturedCodexInventory(inventory));
  assert.deepEqual(normalized.gaps, []); assert.equal(normalized.sessions[0]!.terminal_observed, true);
  assert.deepEqual(await readFile(inventory.sources[0]!.path), before);
  const array = await webFixture(dir, webBodies());
  const oldArray = await corroborateCodexWeb(array.sources, ROOT, '0.164.0', {}, CODEX_WEB_INTERPRETATION_V1), newArray = await corroborateCodexWeb(array.sources, ROOT, '0.164.0');
  assert.deepEqual({ ...newArray, interpretation: CODEX_WEB_INTERPRETATION_V1 }, oldArray); assert.equal(oldArray.pairs.length, 1);
  await assert.rejects(corroborateCodexWeb(inventory.sources, ROOT, '0.164.0', {}, 'unknown' as typeof CODEX_WEB_INTERPRETATION));
});

test('scalar search rejects mixed, both-populated, wrong-null, extra and ambiguous forms even when both sources match', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'codex-scalar-negative-')); t.after(() => rm(dir, { recursive: true, force: true }));
  const replace = (b: Record<string, string>, streamAction: unknown, transcriptAction: unknown) => {
    b.stream = b.stream!.replace('"action":{"type":"search","query":"café"}', `"action":${JSON.stringify(streamAction)}`);
    b.transcript = b.transcript!.replace('"action":{"type":"search","query":"café","queries":null}', `"action":${JSON.stringify(transcriptAction)}`);
  };
  const mutations: [string, (b: Record<string, string>) => void][] = [
    ['both-populated', b => replace(b, { type: 'search', query: 'café', queries: ['café'] }, { type: 'search', query: 'café', queries: ['café'] })],
    ['wrong-null', b => replace(b, { type: 'search', query: null }, { type: 'search', query: null, queries: null })],
    ['omitted-null', b => replace(b, { type: 'search', query: 'café' }, { type: 'search', query: 'café' })],
    ['array-in-query', b => replace(b, { type: 'search', query: ['café'] }, { type: 'search', query: ['café'], queries: null })],
    ['extra-null', b => replace(b, { type: 'search', query: 'café', extra: null }, { type: 'search', query: 'café', queries: null, extra: null })],
    ['stream-null-alternate', b => replace(b, { type: 'search', query: 'café', queries: null }, { type: 'search', query: 'café', queries: null })],
    ['mixed-array-transcript', b => replace(b, { type: 'search', query: 'café' }, { type: 'search', queries: ['café'], query: null })],
    ['mixed-scalar-transcript', b => replace(b, { type: 'search', queries: ['café'] }, { type: 'search', query: 'café', queries: null })],
    ['same-unknown', b => replace(b, { type: 'unknown', query: 'café' }, { type: 'unknown', query: 'café', queries: null })],
    ['altered-query', b => { b.transcript = b.transcript!.replace('"action":{"type":"search","query":"café"', '"action":{"type":"search","query":"different"'); }],
    ['nested-duplicate', b => { b.stream = b.stream!.replace('"action":{"type":"search","query":"café"}', '"action":{"type":"search","query":"café","query":"café"}'); }],
    ['foreign-owner', b => { b.transcript = b.transcript!.replace(`"thread_id":"${ROOT}","turn_id"`, `"thread_id":"${TURN}","turn_id"`); }],
    ['foreign-turn', b => { b.transcript = b.transcript!.replace(`"turn_id":"${TURN}","item"`, `"turn_id":"${ROOT}","item"`); }],
    ['altered-results', b => { b.transcript = b.transcript!.replace('Synthetic answer.', 'Different result.'); }],
  ];
  for (const [name, mutate] of mutations) {
    const bodies = scalarWebBodies(); mutate(bodies); const inventory = await webFixture(dir, bodies), result = await corroborateCodexWeb(inventory.sources, ROOT, '0.164.0');
    assert.equal(result.pairs.length, 0, name); assert(result.rejected.length, name);
    assert.equal((await interpretCapturedCodexInventory(inventory)).sources[0]!.complete, false, name);
  }
  const bodies = scalarWebBodies(), ordered = [{ url: 'https://one.test/', title: 'One' }, { url: 'https://two.test/', title: 'Two' }];
  bodies.stream = bodies.stream!.replace(bodies.stream!.split('\n').find(record => record.includes('"item.completed"'))! + '\n', webRecord(true, 'item_1', EXEC, { type: 'search', query: 'café' }, ordered));
  bodies.transcript = bodies.transcript!.split('\n').filter(Boolean).map(record => { const value = JSON.parse(record); if (value.payload?.type === 'item_completed') value.payload.item.results = ordered; return line(value); }).join('');
  let inventory = await webFixture(dir, bodies); assert.equal((await corroborateCodexWeb(inventory.sources, ROOT, '0.164.0')).pairs.length, 1);
  bodies.transcript = bodies.transcript!.replace(JSON.stringify(ordered), JSON.stringify([...ordered].reverse()));
  inventory = await webFixture(dir, bodies); assert.equal((await corroborateCodexWeb(inventory.sources, ROOT, '0.164.0')).pairs.length, 0);
});

test('openPage conversion is exact; all other content changes and pair/owner ambiguities fail closed', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'codex-web-negative-')); t.after(() => rm(dir, { recursive: true, force: true }));
  const mutations: [string, (b: Record<string, string>) => void][] = [
    ['missing-start', b => { b.stream = b.stream!.replace(webRecord(), ''); }],
    ['missing-end', b => { b.stream = b.stream!.replace(webRecord(true), ''); }],
    ['duplicate-end', b => { b.stream += webRecord(true); }],
    ['swapped', b => { b.stream = b.stream!.replace(webRecord() + webRecord(true), webRecord(true) + webRecord()); }],
    ['reuse', b => { b.stream += line({ type: 'item.completed', item: { id: 'item_1', type: 'agent_message', text: 'reuse' } }); }],
    ['foreign-hook', b => { b.hooks = b.hooks!.replace(ROOT, TURN); }],
    ['foreign-turn', b => { b.transcript = b.transcript!.replace(`"turn_id":"${TURN}","item"`, `"turn_id":"${ROOT}","item"`); }],
    ['foreign-owner', b => { b.transcript = b.transcript!.replace(`"thread_id":"${ROOT}","turn_id"`, `"thread_id":"${TURN}","turn_id"`); }],
    ['wrong-marker', b => { b.transcript = b.transcript!.replace(`"thread_settings_applied","thread_id":"${ROOT}"`, `"thread_settings_applied","thread_id":"${TURN}"`); }],
    ['inherited', b => { b.transcript = b.transcript!.replace('"cli_version":"0.164.0"', `"cli_version":"0.164.0","forked_from_id":"${TURN}"`); }],
    ['missing-prompt', b => { b.hooks = b.hooks!.replace('Synthetic exact web task.', 'other task'); }],
    ['missing-transcript', b => { b.transcript = b.transcript!.split('\n').filter(s => !s.includes('"item_completed"')).join('\n'); }],
    ['duplicate-transcript', b => { b.transcript += b.transcript!.split('\n').find(s => s.includes('"item_completed"'))! + '\n'; }],
    ['altered-url', b => { b.transcript = b.transcript!.replace('https://example.test/', 'https://other.test/'); }],
    ['altered-query', b => { b.transcript = b.transcript!.replace('"query":"café"', '"query":"altered"'); }],
    ['nonnull-query-omission', b => { b.transcript = b.transcript!.replace('"query":null', '"query":"unmatched"'); }],
    ['unknown-conversion', b => { b.transcript = b.transcript!.replace('"type":"search"', '"type":"Search"'); }],
    ['same-unknown-action', b => { b.transcript = b.transcript!.replace('"type":"search"', '"type":"unknown"'); b.stream = b.stream!.replace('"type":"search"', '"type":"unknown"'); }],
    ['openpage-null-omission', b => { b.stream = b.stream!.replace('"type":"search","queries":["café"]', '"type":"open_page","url":"https://example.test/"'); b.transcript = b.transcript!.replace('"type":"search","queries":["café"],"query":null', '"type":"openPage","url":"https://example.test/","query":null'); }],
    ['same-extra-action-key', b => { b.stream = b.stream!.replace('"queries":["café"]', '"queries":["café"],"extra":true'); b.transcript = b.transcript!.replace('"queries":["café"]', '"queries":["café"],"extra":true'); }],
    ['extra-transcript-field', b => { b.transcript = b.transcript!.replace('"kind":"web.search"', '"kind":"web.search","extra":true'); }],
    ['truncated-source', b => { b.stream = b.stream!.trimEnd(); }],
    ['second-turn', b => { b.stream += line({ type: 'turn.started' }); }],
    ['before-turn', b => { b.stream = b.stream!.replace(webRecord() + webRecord(true), '').replace(line({ type: 'turn.started' }), webRecord() + webRecord(true) + line({ type: 'turn.started' })); }],
    ['after-terminal', b => { b.stream = b.stream!.replace(webRecord() + webRecord(true), '') + webRecord() + webRecord(true); }],
    ['duplicate-terminal', b => { b.stream += line({ type: 'turn.completed' }); }],
    ['direct-parent', b => { b.transcript = b.transcript!.replace('"cli_version":"0.164.0"', `"cli_version":"0.164.0","source":{"subagent":{"parent_thread_id":"${TURN}"}}`); }],
  ];
  for (const [name, mutate] of mutations) {
    const bodies = webBodies(); mutate(bodies); const inventory = await webFixture(dir, bodies);
    const report = await corroborateCodexWeb(inventory.sources, ROOT, '0.164.0');
    assert.equal(report.pairs.length, 0, name); assert(report.rejected.length > 0, name);
    const derived = await interpretCapturedCodexInventory(inventory); assert.equal(derived.sources[0]!.complete, false, name);
  }
  const bodies = webBodies(); bodies.stream = bodies.stream!.replace('"type":"search","queries":["café"]', '"type":"open_page","url":"https://example.test/"'); bodies.transcript = bodies.transcript!.replace('"type":"search","queries":["café"],"query":null', '"type":"openPage","url":"https://example.test/"');
  const inventory = await webFixture(dir, bodies), report = await corroborateCodexWeb(inventory.sources, ROOT, '0.164.0'); assert.equal(report.pairs.length, 1);
  const source = inventory.sources[0]!; source.sha256 = '0'.repeat(64);
  assert.equal((await corroborateCodexWeb(inventory.sources, ROOT, '0.164.0')).pairs.length, 0);
  const records = []; for await (const r of readCodexWebSource(source, report)) records.push(r); assert(records.some(r => r.kind === 'gap'));
});

test('real local process capture remains complete; only fully corroborated web evidence refines its unknown ending', async t => {
  for (const scalar of [false, true]) for (const malformed of [false, true]) {
    const directory = await realpath(await mkdtemp(join(tmpdir(), 'codex-web-lifecycle-'))); t.after(() => rm(directory, { recursive: true, force: true }));
    const home = join(directory, 'home'), project = join(directory, 'project'), taskDirectory = join(project, 'task'); await mkdir(taskDirectory, { recursive: true });
    const definition = task();
    assert(process.platform === 'linux' || process.platform === 'darwin' || process.platform === 'win32'); assert(process.arch === 'x64' || process.arch === 'arm64');
    definition.prerequisites.platforms = [{ os: process.platform, arch: process.arch }];
    await writeFile(join(taskDirectory, 'seed.txt'), SEED); await writeFile(join(taskDirectory, 'task.json'), canonicalJson(definition));
    class SyntheticNative extends NativeClientAdapter {
      override probe() { return new FakeClient().probe(); }
      // Test-only readiness seam: the launched executable is Node with a
      // locally authored fixed-output script, never an installed model client.
      override async assertLaunchReady() {}
      override async prepare(request: PrepareRequest): Promise<LaunchSpec> {
        const bodies = scalar ? scalarWebBodies(SEED) : webBodies(SEED), native = join(home, '.codex', 'sessions'), hookDirectory = join(request.runDirectory, 'private', 'hooks', request.segmentId);
        await mkdir(native, { recursive: true }); await mkdir(hookDirectory, { recursive: true });
        const transcript = join(native, `rollout-${ROOT}.jsonl`); await writeFile(transcript, bodies.transcript!);
        const hooks = bodies.hooks!.trimEnd().split('\n').map(s => JSON.parse(s));
        hooks[0].payload.transcript_path = transcript;
        for (const [i, hook] of hooks.entries()) await writeFile(join(hookDirectory, `${String(i).padStart(12, '0')}-11111111-1111-4111-8111-111111111111.json`), line(hook));
        const script = join(request.runDirectory, 'private', 'synthetic.cjs');
        const bytes = malformed ? bodies.stream!.replace('"query":"café"', '"query":"café","query":"café"') : bodies.stream!;
        await writeFile(script, `process.stdout.write(${JSON.stringify(bytes)});`);
        return { executable: process.execPath, argv: [script], cwd: request.workspace, stdin_path: null, set_environment: {}, unset_environment: [], selected_configuration: request.configuration, native_session_id: ROOT, declaration_sha256: request.declarationDigest, metadata: { fixture: true } };
      }
    }
    const adapter = new SyntheticNative('codex', { homeDirectory: home, environment: {} });
    const prepared = await prepareRun({ projectDirectory: project, taskDirectory, task: definition, adapter, configuration: { model: 'example-model', effort: null }, accessMode: 'workspace', runRoot: join(directory, 'runs'), workspaceRoot: join(directory, 'workspaces'), acknowledgedHumanSteps: true });
    const ended = await startRun({ runDirectory: prepared.run_directory, adapter }), segment = ended.segments[0]!;
    assert.equal(segment.process!.capture_complete, true);
    assert.equal(segment.evidence_complete, !malformed); assert.equal(ended.lifecycle, malformed ? 'interrupted' : 'stopped');
    assert.equal(segment.terminal_reason, malformed ? 'unknown' : 'completed');
    const recorder = await inspectRecorder(join(prepared.run_directory, 'recorder.ndjson'), prepared.run_id);
    assert.equal(recorder.events.find(e => e.type === 'process_exited')!.payload.termination_reason, 'unknown');
    assert.equal(recorder.events.find(e => e.type === 'capture_closed')!.payload.complete, true);
    assert.equal(recorder.events.find(e => e.type === 'evidence_collected')!.payload.complete, !malformed);
  }
});
