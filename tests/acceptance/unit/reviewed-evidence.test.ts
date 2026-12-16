import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { trialFixture } from './fixture.js';
import { verifyNativeEvidence } from '../../../src/validation/evidence.js';
import { validateConditions, deliveryFindings } from '../../../src/validation/conditions.js';
import { assessEvidence, canonicalJson, recordDigest, sha256Bytes } from '../../../src/contracts/index.js';
import type { NormalizedEvidenceV2, SubmissionV2 } from '../../../src/contracts/types.js';
import { SEED } from '../../../fixtures/contracts/builders.js';
const unavailable = () => ({ value: null, source: 'unavailable' as const, evidence: null });
async function fixture(t: { after(fn: () => Promise<void>): void }, options: Parameters<typeof trialFixture>[1] = {}) {
  const directory = await mkdtemp(join(tmpdir(), 'reviewed-evidence-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  return trialFixture(directory, options);
}
const task = (f: Awaited<ReturnType<typeof fixture>>) => ({ ...f.task, extensions: { ...f.task.extensions, evidence_policy: 'reviewed' } });
const verify = (f: Awaited<ReturnType<typeof fixture>>, submission: SubmissionV2) => verifyNativeEvidence({ task: task(f), seed: Buffer.from(SEED), submission, artifacts: f.artifacts });
const v2 = (f: Awaited<ReturnType<typeof fixture>>): SubmissionV2 => ({ ...f.submission, schema_version: 2 });

test('genuinely absent recorder is limited for reviewed and blocks strict acceptance without changing the package', async t => {
  const f = await fixture(t), submission = v2(f);
  submission.evidence = { ...submission.evidence, recorder: null };
  f.artifacts.splice(f.artifacts.findIndex(file => file.id === 'recorder'), 1);
  const verdict = await verify(f, submission);
  assert(verdict.findings.some(finding => finding.code === 'recorder-unavailable' && finding.kind === 'missing_evidence'));
  assert.equal(assessEvidence(task(f), verdict.findings).admission, 'eligible', JSON.stringify(verdict.findings));
  assert.equal(assessEvidence(f.task, verdict.findings).admission, 'needs_evidence');
});

test('an ordinary failed attempt with no native identities or observations is honestly representable', async t => {
  const f = await fixture(t), submission = v2(f);
  submission.segments = submission.segments.map(segment => ({ ...segment, native_session_id: null, recorder_seq_start: null, recorder_seq_end: null }));
  submission.configuration.observed = { model: unavailable(), effort: unavailable() };
  submission.evidence = { native_streams: [], transcripts: [], recorder: null, normalized: 'normalized', redaction_manifest: null, interventions: null };
  const evidence: NormalizedEvidenceV2 = { schema_version: 2, run_id: submission.run_id, root_session_id: null, sessions: [], sources: [], events: [], gaps: [], observations: { model: [unavailable()], effort: [unavailable()], seed: null, response: null, terminal: null } };
  f.artifacts.splice(0);
  await f.rewrite('normalized', Buffer.from(canonicalJson(evidence)));
  const verdict = await verify(f, submission), assessed = assessEvidence(task(f), verdict.findings);
  assert.equal(assessed.admission, 'eligible', JSON.stringify(verdict.findings));
  assert.equal(assessed.evidence_coverage, 'limited');
  assert.equal(verdict.evidence?.root_session_id, null);
  assert.deepEqual(verdict.evidence?.sessions, []);
  assert.equal(submission.configuration.observed.model.value, null);
  assert.equal(assessEvidence(f.task, verdict.findings).admission, 'needs_evidence');
  submission.configuration.observed.model = { value: submission.configuration.requested.model, source: 'native', evidence: { artifact_sha256: f.artifacts[0]!.sha256, record_ordinal: 0, json_pointer: '/model' } };
  assert.equal(assessEvidence(task(f), (await verify(f, submission)).findings).admission, 'ineligible');
});

test('missing hooks are coverage, while wrong seed and wrong model remain blockers', async t => {
  const f = await fixture(t), submission = v2(f);
  submission.evidence = { ...submission.evidence, native_streams: submission.evidence.native_streams.filter(id => id !== 'segment-1-hooks') };
  f.artifacts.splice(f.artifacts.findIndex(file => file.id === 'segment-1-hooks'), 1);
  f.normalized.sources = f.normalized.sources.filter(source => source.artifact_id !== 'segment-1-hooks');
  f.normalized.events = f.normalized.events.filter(event => event.source_id !== 'segment-1-hooks');
  for (const session of f.normalized.sessions) session.source_ids = session.source_ids.filter(id => id !== 'segment-1-hooks');
  await f.rewrite('normalized', Buffer.from(canonicalJson(f.normalized)));
  const verdict = await verify(f, submission);
  assert.equal(assessEvidence(task(f), verdict.findings).admission, 'eligible', JSON.stringify(verdict.findings));
  assert.equal(assessEvidence(task(f), verdict.findings).evidence_coverage, 'limited');
  for (const options of [{ seed: 'different seed' }, { model: 'different-model' }]) {
    const bad = await fixture(t, options), result = await verify(bad, v2(bad));
    assert.equal(assessEvidence(task(bad), result.findings).admission, 'ineligible', JSON.stringify(result.findings));
  }
});

test('corrupted bytes, forged indexes, fabricated observations and contradictory identities are never coverage warnings', async t => {
  for (const change of ['bytes', 'root', 'model', 'session', 'events'] as const) {
    const f = await fixture(t), submission = v2(f);
    if (change === 'bytes') await writeFile(f.artifacts.find(file => file.id === 'normalized')!.path, 'corrupted bytes');
    else {
      if (change === 'root') f.normalized.root_session_id = 'contradictory-native-root';
      if (change === 'model') f.normalized.observations.model[0]!.value = 'invented-model';
      if (change === 'session') f.normalized.sessions[0]!.parent_id = 'unknown-parent';
      if (change === 'events') f.normalized.events[0]!.native_type = 'fabricated-native-event';
      await f.rewrite('normalized', Buffer.from(canonicalJson(f.normalized)));
    }
    const verdict = await verify(f, submission);
    assert(verdict.findings.some(finding => finding.kind === 'integrity_violation'), change + ': ' + JSON.stringify(verdict.findings));
    assert.equal(assessEvidence(task(f), verdict.findings).admission, 'ineligible');
  }
});

test('an omitted normalized record cannot turn fabricated native claims into limited evidence', async t => {
  const f = await fixture(t), submission = v2(f);
  submission.evidence = { ...submission.evidence, normalized: null };
  const verdict = await verify(f, submission);
  assert.equal(assessEvidence(task(f), verdict.findings).admission, 'ineligible');
});

test('bad task outcomes remain distinct from explicit condition and delivery violations', async t => {
  const f = await fixture(t), definition = task(f), submission = v2(f);
  submission.task_definition_sha256 = recordDigest(definition);
  submission.execution_declaration = { ...submission.execution_declaration, task_definition_sha256: submission.task_definition_sha256 };
  submission.execution_declaration_sha256 = recordDigest(submission.execution_declaration);
  for (const segment of submission.segments) segment.launch_configuration_sha256 = submission.execution_declaration_sha256;
  const result = validateConditions(submission, definition);
  assert(result.findings.some(finding => finding.kind === 'task_outcome'));
  assert.equal(assessEvidence(definition, [...result.findings, ...deliveryFindings(submission, definition)]).admission, 'eligible');
  submission.seed_sha256 = sha256Bytes('different initial seed');
  assert.equal(assessEvidence(definition, validateConditions(submission, definition).findings).admission, 'ineligible');
  submission.outcome = { ...submission.outcome, status: 'produced', missing_deliverables: [] };
  assert.equal(assessEvidence(definition, deliveryFindings(submission, definition)).admission, 'ineligible');
});

async function bindReviewedTask(f: Awaited<ReturnType<typeof fixture>>, evidencePolicy: 'reviewed' | 'strict' = 'reviewed') {
  f.task.extensions = { ...f.task.extensions, evidence_policy: evidencePolicy };
  const taskHash = recordDigest(f.task);
  f.submission.task_definition_sha256 = taskHash;
  f.submission.execution_declaration.task_definition_sha256 = taskHash;
  const declarationHash = recordDigest(f.submission.execution_declaration);
  f.submission.execution_declaration_sha256 = declarationHash;
  for (const segment of f.submission.segments) segment.launch_configuration_sha256 = declarationHash;
  let previous: string | null = null;
  for (const event of f.recorder) {
    if (event.type === 'prepared') { event.payload.task_sha256 = taskHash; event.payload.declaration_sha256 = declarationHash; }
    if (event.type === 'process_started') event.payload.declaration_sha256 = declarationHash;
    event.previous_sha256 = previous;
    const { event_sha256: _old, ...body } = event;
    event.event_sha256 = recordDigest(body); previous = event.event_sha256;
  }
  await f.sync();
}

test('trusted validation and acceptance apply reviewed and strict policies to the same limited evidence', async t => {
  const { AcceptanceClient } = await import('./fixture.js');
  const { policy, H } = await import('../../github/fixture.js');
  const { prepareTrustedContext } = await import('../../../src/github/trusted.js');
  const { validateForWorkflow } = await import('../../../src/validation/workflow.js');
  const { acceptRun } = await import('../../../src/creator/accept.js');
  for (const evidencePolicy of ['reviewed', 'strict'] as const) {
    const f = await fixture(t);
    f.submission.evidence.native_streams = f.submission.evidence.native_streams.filter(id => id !== 'segment-1-hooks');
    f.artifacts.splice(f.artifacts.findIndex(file => file.id === 'segment-1-hooks'), 1);
    f.normalized.sources = f.normalized.sources.filter(source => source.artifact_id !== 'segment-1-hooks');
    f.normalized.events = f.normalized.events.filter(event => event.source_id !== 'segment-1-hooks');
    for (const session of f.normalized.sessions) session.source_ids = session.source_ids.filter(id => id !== 'segment-1-hooks');
    await bindReviewedTask(f, evidencePolicy);
    const client = new AcceptanceClient(f);
    const context = await prepareTrustedContext(client, policy, { kind: 'local', pr_number: 1, head_sha: H });
    assert.equal(context.submission?.schema_version, 1);
    const report = await validateForWorkflow(context, client);
    assert.equal(report.schema_version, 2);
    if (report.schema_version !== 2) throw new Error('Expected policy-aware v2 report');
    assert.equal(report.evidence_policy, evidencePolicy);
    assert.equal(report.admission, evidencePolicy === 'reviewed' ? 'eligible' : 'needs_evidence', report.evidence_gaps.join('\n'));
    assert.equal(report.evidence_coverage, 'limited');
    assert(report.limitations.some(message => message.includes('hooks-not-observed')));
    if (evidencePolicy === 'strict') {
      await assert.rejects(acceptRun(client, { policy, prNumber: 1, headSha: H, decision: 'accepted_record', journalDirectory: join(f.directory, 'acceptance') }), { code: 'ADMISSION_REQUIRED' });
      assert.equal(client.uploads, 0);
      assert.equal(client.pr.merged, false);
      assert(!client.events.includes('receipt-published'));
    }
    const part = f.submission.artifacts.find(artifact => artifact.id === 'segment-1-transcript')!.parts[0]!;
    const stored = client.assets.get(part.asset_id)!;
    stored.bytes = Buffer.alloc(stored.bytes.length);
    const corrupted = await validateForWorkflow(context, client);
    assert.equal(corrupted.admission, 'ineligible');
    assert(corrupted.schema_version === 2 && corrupted.findings.some(finding => finding.kind === 'integrity_violation'));
  }
});

test('unknown trusted admission checks and fake normalized v1 claims cannot bypass reviewed validation', async t => {
  const { AcceptanceClient } = await import('./fixture.js');
  const { policy, H } = await import('../../github/fixture.js');
  const { prepareTrustedContext } = await import('../../../src/github/trusted.js');
  const { validateForWorkflow } = await import('../../../src/validation/workflow.js');
  for (const kind of ['unknown-check', 'false-model'] as const) {
    const f = await fixture(t);
    if (kind === 'unknown-check') f.task.checks.push({ id: 'required-special', implementation_id: 'unimplemented-check-v1', stage: 'admission', severity: 'error', parameters: {}, timeout_seconds: 60 });
    else f.normalized.observations.model[0]!.value = 'fabricated-model';
    await bindReviewedTask(f);
    const client = new AcceptanceClient(f), context = await prepareTrustedContext(client, policy, { kind: 'local', pr_number: 1, head_sha: H });
    const report = await validateForWorkflow(context, client);
    assert.equal(report.schema_version, 2);
    assert.equal(report.admission, 'ineligible', kind + ': ' + report.evidence_gaps.join('\n'));
  }
});


test('unknown coverage codes fail closed rather than becoming reviewed warnings', async t => {
  const f = await fixture(t);
  f.normalized.gaps.push({ code: 'new-unclassified-validation-error', description: 'Unclassified error.', session_id: null, source_id: null, required: true });
  await f.rewrite('normalized', Buffer.from(canonicalJson(f.normalized)));
  const verdict = await verify(f, v2(f));
  assert.equal(assessEvidence(task(f), verdict.findings).admission, 'ineligible');
  assert(verdict.findings.some(finding => finding.code === 'new-unclassified-validation-error' && finding.kind === 'integrity_violation'));
});


test('unavailable account observations remain unknown with an explicit subscription declaration', async t => {
  const f = await fixture(t); await bindReviewedTask(f);
  const submission = v2(f);
  submission.authentication = { ...submission.authentication, account_mode: 'unknown', source: 'unavailable', provider: null, evidence: null, included_plan_declared: true };
  const unknown = validateConditions(submission, f.task);
  assert.equal(assessEvidence(f.task, unknown.findings).admission, 'eligible');
  assert.equal(assessEvidence(f.task, unknown.findings).evidence_coverage, 'limited');
  assert.equal(submission.authentication.account_mode, 'unknown');
  submission.authentication.account_mode = 'api'; submission.authentication.source = 'declared';
  assert.equal(assessEvidence(f.task, validateConditions(submission, f.task).findings).admission, 'ineligible');
});


test('null root cannot hide a retained owning transcript with a wrong seed and model', async t => {
  const f = await fixture(t, { seed: 'wrong seed', model: 'wrong-model' }), submission = v2(f);
  const transcript = f.artifacts.find(file => file.id === 'segment-1-transcript')!;
  const normalized: NormalizedEvidenceV2 = { schema_version: 2, run_id: submission.run_id, root_session_id: null, sessions: [], sources: f.normalized.sources.filter(source => source.format === 'codex:transcript'), events: [], gaps: [], observations: { model: [], effort: [], seed: null, response: null, terminal: null } };
  submission.segments = submission.segments.map(segment => ({ ...segment, native_session_id: null, recorder_seq_start: null, recorder_seq_end: null }));
  submission.configuration.observed = { model: unavailable(), effort: unavailable() };
  submission.evidence = { ...submission.evidence, native_streams: [], recorder: null };
  f.artifacts.splice(0, f.artifacts.length, transcript);
  await f.rewrite('normalized', Buffer.from(canonicalJson(normalized)));
  const verdict = await verify(f, submission);
  assert.equal(assessEvidence(task(f), verdict.findings).admission, 'ineligible');
  assert(verdict.findings.some(finding => finding.code === 'native-root-omitted' && finding.kind === 'integrity_violation'));
});


test('retained recorder contradictions block despite incomplete, missing or truncated capture', async t => {
  for (const mode of ['incomplete', 'missing', 'truncated'] as const) {
    const f = await fixture(t);
    f.recorder.find(event => event.type === 'prepared')!.payload.seed_sha256 = '0'.repeat(64);
    if (mode === 'incomplete') f.recorder.find(event => event.type === 'capture_closed')!.payload.complete = false;
    if (mode === 'missing') f.recorder.splice(f.recorder.findIndex(event => event.type === 'process_exited'), 1);
    let previous: string | null = null;
    for (const [index, event] of f.recorder.entries()) { event.seq = index; event.previous_sha256 = previous; const { event_sha256: _old, ...body } = event; event.event_sha256 = recordDigest(body); previous = event.event_sha256; }
    f.submission.segments[0]!.recorder_seq_end = f.recorder.length - 1;
    await f.sync();
    if (mode === 'truncated') await f.rewrite('recorder', Buffer.concat([f.bodies.get('recorder')!, Buffer.from('{"partial":')]));
    const verdict = await verify(f, v2(f));
    assert.equal(assessEvidence(task(f), verdict.findings).admission, 'ineligible', mode + ': ' + JSON.stringify(verdict.findings));
    assert(verdict.findings.some(finding => finding.code === 'retained-recorder-contradiction'), mode);
  }
});

test('missing elapsed-limit coverage remains limited while explicit task violations block', async t => {
  const f = await fixture(t, { limit: true });
  f.submission.evidence.native_streams = f.submission.evidence.native_streams.filter(id => id !== 'segment-1-hooks');
  f.artifacts.splice(f.artifacts.findIndex(file => file.id === 'segment-1-hooks'), 1);
  f.normalized.sources = f.normalized.sources.filter(source => source.artifact_id !== 'segment-1-hooks');
  f.normalized.events = f.normalized.events.filter(event => event.source_id !== 'segment-1-hooks');
  for (const session of f.normalized.sessions) session.source_ids = session.source_ids.filter(id => id !== 'segment-1-hooks');
  await f.sync();
  const verdict = await verify(f, v2(f));
  assert.equal(assessEvidence(task(f), verdict.findings).admission, 'eligible', JSON.stringify(verdict.findings));
  assert(verdict.findings.some(finding => finding.code === 'elapsed-limit-unproved' && finding.kind === 'missing_evidence'));
  for (const definition of [f.task, task(f)]) {
    const submission = v2(f);
    submission.outcome = { ...submission.outcome, observed_violations: ['Used forbidden network access and previous submissions.'] };
    const conditions = validateConditions(submission, definition);
    assert(conditions.findings.some(finding => finding.code === 'reported-task-violation' && finding.kind === 'condition_violation'));
    assert.equal(assessEvidence(definition, conditions.findings).admission, 'ineligible');
  }
});


test('redaction markers require bound privacy declarations, even without a recorder', async t => {
  const f = await fixture(t, { model: '[REDACTED:secret]' }), submission = v2(f);
  const unbound = await verify(f, submission);
  assert.equal(assessEvidence(task(f), unbound.findings).admission, 'ineligible');
  const model = f.normalized.observations.model[0]!, reference = model.evidence!, source = f.artifacts.find(file => file.sha256 === reference.artifact_sha256)!;
  const manifest = { schema_version: 1, run_id: submission.run_id, required_evidence_redacted: true, files: [{ artifact_id: source.id, sha256: source.sha256, size_bytes: source.size_bytes, changes: [{ record_ordinal: reference.record_ordinal, json_pointer: reference.json_pointer, category: 'secret', affects_required_evidence: true }] }] };
  f.normalized.observations.model = [unavailable()];
  for (const event of f.normalized.events) if (event.reference.artifact_sha256 === source.sha256 && event.ordinal === reference.record_ordinal) event.model = null;
  submission.configuration.observed.model = unavailable();
  submission.evidence = { ...submission.evidence, recorder: null, redaction_manifest: 'redactions' };
  f.artifacts.splice(f.artifacts.findIndex(file => file.id === 'recorder'), 1);
  await f.rewrite('normalized', Buffer.from(canonicalJson(f.normalized)));
  await f.rewrite('redactions', Buffer.from(canonicalJson(manifest)));
  f.artifacts.find(file => file.id === 'redactions')!.role = 'redaction-manifest';
  const bound = await verify(f, submission);
  assert.equal(assessEvidence(task(f), bound.findings).admission, 'eligible', JSON.stringify(bound.findings));
  assert(bound.findings.some(finding => finding.code === 'model-redacted' && finding.kind === 'missing_evidence'));
  manifest.files[0]!.sha256 = '0'.repeat(64);
  await f.rewrite('redactions', Buffer.from(canonicalJson(manifest)));
  f.artifacts.find(file => file.id === 'redactions')!.role = 'redaction-manifest';
  const corrupted = await verify(f, submission);
  assert.equal(assessEvidence(task(f), corrupted.findings).admission, 'ineligible');
  assert(corrupted.findings.some(finding => finding.code === 'redaction-source-unbound'));
});
