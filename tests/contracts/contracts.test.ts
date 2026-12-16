import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile, readdir } from 'node:fs/promises';
import { ContributeError } from '../../src/shared/errors.js';
import { assertRecord, assertDeliveryComponent, validateRecord, parseRecord, parseJsonStrict, canonicalJson, recordDigest, sha256Bytes, assertSafeRelativePath, assertSafeRelativePattern, assertUniquePaths, DEFAULT_LIMITS, recordSchemas, recordSchemasV2 } from '../../src/contracts/index.js';
import type { RecordKind, RecordMap, SubmissionV1, TaskV1 } from '../../src/contracts/index.js';
import * as f from '../../fixtures/contracts/builders.js';

const examples: { [K in RecordKind]: () => RecordMap[K] } = {
  project: f.project, task: f.task, artifact: f.artifact, submission: f.submission,
  'execution-declaration': () => f.submission().execution_declaration, 'change-manifest': f.changeManifest,
  'normalized-evidence': f.normalizedEvidence, 'validation-report': f.validationReport,
  'acceptance-receipt': f.acceptanceReceipt, evaluation: f.evaluation, 'reference-entry': f.referenceEntry,
};
const valid = <K extends RecordKind>(kind: K, record: RecordMap[K]) => {
  const result = validateRecord(kind, record); assert.equal(result.valid, true, JSON.stringify(result));
};
const invalid = <K extends RecordKind>(kind: K, record: unknown, code?: string) => {
  const result = validateRecord(kind, record); assert.equal(result.valid, false, `Expected ${kind} to fail`);
  if (!result.valid && code) assert.ok(result.issues.some(i => i.code === code), JSON.stringify(result.issues));
};
const throwsCode = (fn: () => unknown, code: string) => assert.throws(fn, (e: unknown) => e instanceof ContributeError && e.code === code);
test('delivery metadata is structurally checked before any provider locators exist', () => {
  const rebuild = { mode: 'full_source', source_artifact_ids: ['source'], instructions_artifact_id: 'handoff', external_prerequisites: [] };
  assert.doesNotThrow(() => assertDeliveryComponent('rebuild', rebuild));
  assert.throws(() => assertDeliveryComponent('rebuild', { ...rebuild, undocumented: true }));
  assert.throws(() => assertDeliveryComponent('rebuild', { ...rebuild, source_artifact_ids: [] }));
  assert.throws(() => assertDeliveryComponent('improvementResult', { target_id: 'skin' }));
});

for (const kind of Object.keys(examples) as RecordKind[]) {
  test(`${kind} valid record round-trips, rejects unknown fields and version drift`, () => {
    const record = examples[kind](); valid(kind, record);
    assert.equal(canonicalJson(parseRecord(kind, canonicalJson(record))), canonicalJson(record));
    invalid(kind, { ...record, untrusted_override: true }, 'SCHEMA_INVALID');
    invalid(kind, { ...record, schema_version: 3 }, 'SCHEMA_INVALID');
  });
}

test('failure and refusal with complete indices and no output remain representable', () => {
  for (const status of ['failed', 'refused'] as const) {
    const record = f.submission(status); assert.ok(!record.artifacts.some(a => a.role === 'output'));
    assertRecord('submission', record, { task: f.task(), expectedContributor: 'donor' });
    assert.equal(record.outcome.status, status);
  }
  const missing = f.submission(); missing.artifacts = missing.artifacts.filter(a => a.id !== 'recorder');
  invalid('submission', missing, 'MISSING_ARTIFACT_REFERENCE');
  const omitted = { ...f.submission(), seed_sha256: undefined }; invalid('submission', omitted);
});
test('requested and observed mismatches are preserved rather than overwritten', () => {
  const record = f.submission(); record.configuration.observed.model.value = 'different-model';
  valid('submission', record); assert.equal(record.configuration.requested.model, 'example-model');
  assert.equal(record.configuration.observed.effort.value, null);
  record.configuration.observed.effort.source = 'native'; invalid('submission', record, 'OBSERVATION_CONTRADICTION');
});
test('duplicate JSON keys are rejected including escaped and nested duplicates', () => {
  assert.equal((parseJsonStrict('{"a":1,"b":2}') as { a: number }).a, 1);
  for (const raw of ['{"a":1,"a":2}', '{"a":1,"\\u0061":2}', '{"x":{"a":1,"a":2}}']) throwsCode(() => parseJsonStrict(raw), 'DUPLICATE_JSON_KEY');
});
test('JSON parser rejects malformed syntax, UTF8, numbers and bounded complexity', () => {
  for (const raw of ['', 'NaN', 'true false', '[1,]', '{"a":1,}', '01', '-01', '"unterminated', '{"a" 1}', '[1 2]', '"\\x00"']) throwsCode(() => parseJsonStrict(raw), 'INVALID_JSON');
  for (const raw of ['1e400', '9007199254740992', '-9007199254740992']) throwsCode(() => parseJsonStrict(raw), 'UNSAFE_JSON_NUMBER');
  throwsCode(() => parseJsonStrict(Buffer.from([0xff])), 'INVALID_UTF8');
  throwsCode(() => parseJsonStrict('"\\ud800"'), 'INVALID_UNICODE');
  throwsCode(() => parseJsonStrict('"😀"', { maxBytes: 5 }), 'RECORD_TOO_LARGE');
  throwsCode(() => parseJsonStrict('[[[1]]]', { maxDepth: 2 }), 'JSON_COMPLEXITY');
  throwsCode(() => parseJsonStrict('[1,2]', { maxNodes: 2 }), 'JSON_COMPLEXITY');
  assert.deepEqual(JSON.parse(canonicalJson(parseJsonStrict('{"text":"😀\\n\\\"","n":-1.25e2,"v":[true,false,null]}'))), { text: '😀\n"', n: -125, v: [true, false, null] });
});
test('prototype-looking JSON keys stay inert data, canonical keys sort numerically-looking names lexically', () => {
  const value = parseJsonStrict('{"__proto__":{"polluted":true},"10":1,"2":2}');
  assert.equal(Object.getPrototypeOf(value), null); assert.equal(({} as { polluted?: boolean }).polluted, undefined);
  const canonical = canonicalJson(value); assert.ok(canonical.indexOf('"10"') < canonical.indexOf('"2"')); assert.match(canonical, /"__proto__"/);
  const record = f.project(); record.extensions = JSON.parse('{"__proto__":true}') as { [key: string]: boolean }; invalid('project', record, 'SCHEMA_INVALID');
});
test('canonical JSON rejects non-JSON, getters, sparse arrays, extra array keys and symbols without invoking getters', () => {
  let calls = 0;
  const getter = Object.defineProperty({}, 'x', { enumerable: true, get() { calls++; return 1; } });
  const arrayGetter = Object.defineProperty([1], '0', { enumerable: true, get() { calls++; return 1; } });
  const balancedHole: number[] & { x?: number } = new Array(1); balancedHole.x = 1;
  const sparse = [1, , 3];
  const extra = [1]; Object.defineProperty(extra, 'hidden', { value: 2 });
  const cycle: { self?: object } = {}; cycle.self = cycle;
  for (const value of [undefined, () => 1, new Date(), Number.NaN, Infinity, 1n, getter, arrayGetter, balancedHole, sparse, extra, cycle, { [Symbol('x')]: 1 }]) assert.throws(() => canonicalJson(value));
  assert.equal(calls, 0);
  assert.equal(canonicalJson({ b: [2, 1], a: {} }), '{\n  "a": {},\n  "b": [\n    2,\n    1\n  ]\n}\n');
});
test('portable paths and case collisions are checked with positive controls', () => {
  for (const path of ['Assets/Appearance/skin.png', 'textures/é.png', 'player card.txt']) assertSafeRelativePath(path);
  for (const path of ['../x', '/tmp/a', 'a/../b', './a', 'a//b', 'a\\b', 'C:/x', 'CON.txt', 'x/NUL', 'a.', 'x ', 'a\0b', 'a/COM1.png', 'e\u0301.png']) throwsCode(() => assertSafeRelativePath(path), 'UNSAFE_PATH');
  assertUniquePaths(['a/A.png', 'b/a.png']); throwsCode(() => assertUniquePaths(['a/A.png', 'a/a.png']), 'PATH_COLLISION');
  assertSafeRelativePattern('Appearance/**/*.png'); throwsCode(() => assertSafeRelativePattern('../**'), 'UNSAFE_PATH');
});
test('safe integers, UTC timestamps and UUIDv4 are enforced', () => {
  const record = f.submission(); record.run_id = record.run_id.replace('-43fa-', '-13fa-'); invalid('submission', record);
  for (const started_at of ['2026-12-05T12:00:00+00:00', '2026-02-30T12:00:00Z', '2026-12-05T25:00:00Z']) invalid('submission', { ...f.submission(), started_at });
  invalid('artifact', { ...f.artifact(), size_bytes: Number.MAX_SAFE_INTEGER + 1 });
});
test('artifact ordering, total size and unchunked digest must agree', () => {
  const a = f.artifact(); a.parts[0]!.index = 1; invalid('artifact', a, 'PART_ORDER');
  const b = f.artifact(); b.parts[0]!.size_bytes--; invalid('artifact', b, 'ARTIFACT_SIZE_MISMATCH');
  const c = f.artifact(); c.sha256 = '0'.repeat(64); invalid('artifact', c, 'ARTIFACT_HASH_MISMATCH');
  const d = f.artifact(); d.parts.push({ ...d.parts[0]!, index: 1 }); d.size_bytes *= 2; invalid('artifact', d, 'DUPLICATE_ID');
  const e = f.artifact(); const smallLimits = { ...DEFAULT_LIMITS, part_size_bytes: 1 };
  assert.equal(validateRecord('artifact', e, { limits: smallLimits }).valid, false);
});
test('declaration is bound before execution and cannot retroactively change limits', () => {
  const record = f.submission(); record.execution_declaration.limit = { kind: 'elapsed_wall_time', seconds: 60 }; invalid('submission', record, 'DECLARATION_DIGEST_MISMATCH');
  const late = f.submission(); late.execution_declaration.sealed_at = f.END; late.execution_declaration_sha256 = recordDigest(late.execution_declaration); late.segments[0]!.launch_configuration_sha256 = late.execution_declaration_sha256; invalid('submission', late, 'RETROACTIVE_DECLARATION');
  const limit = f.submission(); limit.execution_declaration.limit = { kind: 'elapsed_wall_time', seconds: 60 }; limit.execution_declaration_sha256 = recordDigest(limit.execution_declaration); limit.segments[0]!.launch_configuration_sha256 = limit.execution_declaration_sha256; limit.segments[0]!.termination_reason = 'wall_time_limit'; limit.outcome = { status: 'limit_reached', terminal_reason: 'wall_time_limit', missing_deliverables: [{ role: 'output', reason: 'limit_reached' }], observed_violations: [] }; valid('submission', limit);
  limit.segments[0]!.ended_at = '2026-12-05T12:00:30.000Z'; invalid('submission', limit, 'EARLY_LIMIT');
  const quota = f.submission(); quota.segments[0]!.termination_reason = 'quota_exhausted'; quota.outcome.terminal_reason = 'quota_exhausted'; invalid('submission', quota, 'QUOTA_OUTCOME'); quota.outcome.status = 'interrupted'; valid('submission', quota);
});
test('resume requires ordered records and exact native root ID', () => {
  const record = f.submission(); record.segments.push({ ...record.segments[0]!, id: 'segment-2', started_at: f.END, ended_at: '2026-12-05T12:02:00Z', recorder_seq_start: 6, recorder_seq_end: 10 }); valid('submission', record);
  record.segments[1]!.native_session_id = 'another-run'; invalid('submission', record, 'RESUME_SESSION_MISMATCH');
});
test('trusted task and PR author binding catches changed seed, input and configuration', () => {
  const record = f.submission(); assertRecord('submission', record, { task: f.task(), expectedContributor: 'Donor' });
  assert.equal(validateRecord('submission', record, { task: f.task(), expectedContributor: 'impostor' }).valid, false);
  record.seed_sha256 = '0'.repeat(64); assert.equal(validateRecord('submission', record, { task: f.task() }).valid, false);
  const withInput = f.task(); withInput.inputs = [{ id: 'source', filename: 'source.zip', locator: { provider: 'local', path: 'inputs/source.zip' }, size_bytes: 1, sha256: sha256Bytes('x'), extraction_root: 'source', required: true }]; withInput.prerequisites.input_download_bytes = 1; valid('task', withInput);
  assert.equal(validateRecord('submission', f.submission(), { task: withInput }).valid, false);
});
test('improvement task and operation invariants bind target and baseline', () => {
  const task: TaskV1 = f.task(); task.kind = 'improvement'; invalid('task', task, 'MISSING_IMPROVEMENT_POLICY');
  const manifest = f.changeManifest(); manifest.operations.push({ ...manifest.operations[0]!, path: 'Appearance/CHARACTER-1.png' }); invalid('change-manifest', manifest, 'PATH_COLLISION');
  invalid('change-manifest', { ...f.changeManifest(), operations: [{ path: 'a.txt', operation: 'delete', before_sha256: sha256Bytes('x'), candidate_file: 'extra.txt' }] });
});
test('session graph rejects cycles, undeclared descendants and undisclosed missing sources', () => {
  const graph = f.normalizedEvidence(); graph.sessions.push({ id: 'child', parent_id: 'native-root-1', source_ids: [], terminal_observed: false }); graph.gaps.push({ code: 'missing-child-log', description: 'Native child log was not captured.', session_id: 'child', source_id: null, required: true }); valid('normalized-evidence', graph);
  graph.sessions[1]!.parent_id = 'child'; invalid('normalized-evidence', graph, 'SESSION_CYCLE');
  const missing = f.normalizedEvidence(); missing.sources[0]!.complete = false; invalid('normalized-evidence', missing, 'UNDISCLOSED_EVIDENCE_GAP');
  missing.gaps.push({ code: 'truncated', description: 'Source capture is incomplete.', session_id: 'native-root-1', source_id: 'native-source', required: true }); valid('normalized-evidence', missing);
  const spawn = f.normalizedEvidence(); spawn.events[0]!.related_session_id = 'missing-child'; invalid('normalized-evidence', spawn, 'MISSING_DESCENDANT');
});
test('source event ordinals and evidence observations bind exported source digests', () => {
  const record = f.normalizedEvidence(); record.events[1]!.reference.artifact_sha256 = '0'.repeat(64); invalid('normalized-evidence', record, 'SOURCE_REFERENCE_RANGE');
  const observation = f.normalizedEvidence(); observation.observations.terminal!.record_ordinal = 3; invalid('normalized-evidence', observation, 'SOURCE_REFERENCE_RANGE');
});
test('maintenance routes and legacy references cannot grant submission admission', () => {
  const report = f.validationReport(); report.route = 'maintenance'; report.reviewer = 'creator'; invalid('validation-report', report, 'INVALID_ADMISSION');
  report.admission = 'pending'; valid('validation-report', report);
  const missing = f.validationReport(); missing.evidence_gaps = ['No seed evidence']; invalid('validation-report', missing, 'INVALID_ADMISSION');
  invalid('reference-entry', { ...f.referenceEntry(), admission: 'eligible' });
});
test('receipt chronology and creator custody reject pre-merge or pre-publication certification', () => {
  const receipt = f.acceptanceReceipt(); valid('acceptance-receipt', receipt);
  receipt.canonical_artifacts[0]!.parts[0]!.anonymous_readback_at = f.TIME; invalid('acceptance-receipt', receipt, 'CUSTODY_ORDER');
  const foreign = f.acceptanceReceipt(); foreign.canonical_artifacts[0]!.parts[0]!.canonical.repository_id = 1; invalid('acceptance-receipt', foreign, 'CANONICAL_MAPPING');
  const early = f.acceptanceReceipt(); early.accepted_at = f.TIME; invalid('acceptance-receipt', early, 'CUSTODY_ORDER');
});
test('adoption requires a source integration commit, approval alone never implies adoption', () => {
  const evaluation = f.evaluation(); evaluation.creator_decision = 'approved_candidate'; valid('evaluation', evaluation);
  evaluation.creator_decision = 'adopted'; invalid('evaluation', evaluation, 'ADOPTION_COMMIT_REQUIRED');
  evaluation.adoption = { repository: 'creator/source', source_revision: 'main', commit: f.COMMIT }; valid('evaluation', evaluation);
});
test('extensions and aggregate storage bounds cannot be overridden by donor records', () => {
  const record = f.project(); record.extensions = { text: 'x'.repeat(8192) }; invalid('project', record, 'EXTENSION_TOO_LARGE');
  const s = f.submission(); s.artifacts.push(...Array.from({ length: 126 }, (_, n) => f.artifact(`extra-${n}`))); invalid('submission', s, 'SUBMISSION_LIMIT');
  invalid('submission', { ...f.submission(), limits: { artifact_count: 9999 } }, 'SCHEMA_INVALID');
});
test('schema exports are local-only and pinned JSON files match executable schema definitions', async () => {
  const files = await readdir('schemas/v1'); assert.equal(files.filter(n => n.endsWith('.json')).length, Object.keys(recordSchemas).length);
  for (const [id, schema] of Object.entries(recordSchemas)) {
    const serialized = canonicalJson(schema);
    assert.equal(await readFile(`schemas/v1/${id}.schema.json`, 'utf8'), serialized);
    const refs = [...serialized.matchAll(/"\$ref": "([^"]+)"/g)]; assert.ok(refs.every(match => match[1]!.startsWith('#/$defs/')));
  }
});

test('native export limits and empty artifact hashes are enforced', () => {
  const s = f.submission(); const limits = { ...DEFAULT_LIMITS, native_export_bytes: 1 };
  const result = validateRecord('submission', s, { limits }); assert.equal(result.valid, false);
  if (!result.valid) assert.ok(result.issues.some(i => i.code === 'NATIVE_EXPORT_LIMIT'));
  const empty = f.artifact(); empty.size_bytes = 0; empty.parts[0]!.size_bytes = 0;
  invalid('artifact', empty, 'ARTIFACT_HASH_MISMATCH'); empty.sha256 = sha256Bytes(''); empty.parts[0]!.sha256 = empty.sha256; valid('artifact', empty);
});
test('trusted options still require valid complete policy shapes', () => {
  const result = validateRecord('submission', f.submission(), { limits: {} as typeof DEFAULT_LIMITS }); assert.equal(result.valid, false);
  const task = f.task(); task.condition.settings = 'fixed';
  const result2 = validateRecord('submission', f.submission(), { task }); assert.equal(result2.valid, false);
  if (!result2.valid) assert.equal(result2.issues[0]!.code, 'TRUSTED_TASK_INVALID');
});
test('OpenPop native target identifiers remain compatible with strict identifiers', () => {
  const record = f.changeManifest(); record.target_id = 'cinder_scout'; valid('change-manifest', record);
});
test('same-session continuation retains multiple raw transcript captures with unique artifact ownership', () => {
  const record = f.submission(), later = f.artifact('later-transcript', 'native-evidence');
  record.artifacts.push(later); record.evidence.transcripts.push({ session_id: record.segments[0]!.native_session_id, artifact_id: later.id });
  record.segments.push({ ...record.segments[0]!, id: 'segment-2', started_at: '2026-12-05T12:02:00.000Z', ended_at: '2026-12-05T12:03:00.000Z', recorder_seq_start: 6, recorder_seq_end: 10 });
  valid('submission', record);
  record.evidence.transcripts.push({ session_id: 'different-child', artifact_id: later.id }); invalid('submission', record, 'DUPLICATE_ID');
});

test('v2 schema exports are separate from immutable v1 schemas', async () => {
  for (const [id, schema] of Object.entries(recordSchemasV2)) assert.equal(await readFile(`schemas/v2/${id}.schema.json`, 'utf8'), canonicalJson(schema));
});
