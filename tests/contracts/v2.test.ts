import test from 'node:test';
import assert from 'node:assert/strict';
import { assessEvidence, evidencePolicy, validateRecord } from '../../src/contracts/index.js';
import type { SubmissionV2, NormalizedEvidenceV2, ValidationReportV2, AcceptanceReceiptV2, EvidenceFinding } from '../../src/contracts/types.js';
import * as f from '../../fixtures/contracts/builders.js';
const unavailable = () => ({ value: null, source: 'unavailable' as const, evidence: null });
const limited: EvidenceFinding[] = [{ code: 'native-session-unavailable', kind: 'missing_evidence', message: 'Native session identity is unavailable.' }];
const reviewed = () => ({ ...f.task(), extensions: { evidence_policy: 'reviewed' } });
function submission(): SubmissionV2 {
  const old = f.submission('failed');
  return { ...old, schema_version: 2, segments: old.segments.map(segment => ({ ...segment, native_session_id: null, recorder_seq_start: null, recorder_seq_end: null })),
    configuration: { requested: old.configuration.requested, observed: { model: unavailable(), effort: unavailable() } },
    evidence: { native_streams: [], transcripts: [], recorder: null, normalized: null, redaction_manifest: null, interventions: null }, artifacts: [] };
}
test('v2 submissions represent genuinely absent evidence and reject contradictory native claims', () => {
  const record = submission();
  assert.equal(validateRecord('submission', record).valid, true);
  assert.equal(validateRecord('submission', { ...record, schema_version: 1 }).valid, false);
  record.configuration.observed.model = { value: 'requested-model', source: 'unavailable', evidence: null };
  assert.equal(validateRecord('submission', record).valid, false);
  record.configuration.observed.model = { value: record.configuration.requested.model, source: 'declared', evidence: null };
  assert.equal(validateRecord('submission', record).valid, false);
  record.configuration.observed.model = unavailable(); record.segments[0]!.recorder_seq_end = 1;
  assert.equal(validateRecord('submission', record).valid, false);
});
test('v2 normalized evidence contains no replacement root ID or invented sessions', () => {
  const record: NormalizedEvidenceV2 = { schema_version: 2, run_id: f.RUN_ID, root_session_id: null, sessions: [], sources: [], events: [], gaps: [{ code: 'root-session-unavailable', description: 'No native identity was captured.', session_id: null, source_id: null, required: true }], observations: { model: [unavailable()], effort: [unavailable()], seed: null, response: null, terminal: null } };
  assert.equal(validateRecord('normalized-evidence', record).valid, true);
  assert.equal(validateRecord('normalized-evidence', { ...record, schema_version: 1 }).valid, false);
  record.sessions.push({ id: 'invented-id', parent_id: null, source_ids: [], terminal_observed: false });
  assert.equal(validateRecord('normalized-evidence', record).valid, false);
});
test('one assessment allows reviewed limited coverage and refuses strict acceptance', () => {
  assert.equal(evidencePolicy(f.task()), 'strict');
  assert.equal(evidencePolicy(reviewed()), 'reviewed');
  assert.throws(() => evidencePolicy({ extensions: { evidence_policy: 'anything' } }));
  for (const evidence_policy of ['anything', ['reviewed'], null, 1]) assert.equal(validateRecord('task', { ...f.task(), extensions: { evidence_policy } }).valid, false);
  assert.deepEqual(assessEvidence(reviewed(), limited), { admission: 'eligible', evidence_policy: 'reviewed', evidence_coverage: 'limited', limitations: [limited[0]!.message], findings: limited });
  assert.equal(assessEvidence(f.task(), limited).admission, 'needs_evidence');
  for (const kind of ['integrity_violation', 'condition_violation'] as const) for (const task of [reviewed(), f.task()]) assert.equal(assessEvidence(task, [...limited, { code: 'contradiction', kind, message: 'Contradictory identity.' }]).admission, 'ineligible');
  assert.equal(assessEvidence(reviewed(), [{ code: 'poor-output', kind: 'task_outcome', message: 'The model failed its task.' }]).admission, 'eligible');
});
test('v2 reports must agree with classification and cannot hide limited evidence', () => {
  const assessment = assessEvidence(reviewed(), limited);
  const record: ValidationReportV2 = { ...f.validationReport(), schema_version: 2, ...assessment, evidence_gaps: assessment.limitations };
  assert.equal(validateRecord('validation-report', record).valid, true);
  for (const changed of [{ ...record, evidence_coverage: 'complete' }, { ...record, limitations: [] }, { ...record, evidence_gaps: [] }, { ...record, evidence_policy: 'strict' }]) assert.equal(validateRecord('validation-report', changed).valid, false);
});
test('v2 accepted receipts preserve policy and limitations; historical receipts remain unchanged', () => {
  assert.equal(validateRecord('acceptance-receipt', f.acceptanceReceipt()).valid, true);
  const record: AcceptanceReceiptV2 = { ...f.acceptanceReceipt(), schema_version: 2, evidence_policy: 'reviewed', evidence_coverage: 'limited', limitations: ['Native transcript was unavailable.'] };
  assert.equal(validateRecord('acceptance-receipt', record).valid, true);
  assert.equal(validateRecord('acceptance-receipt', { ...record, evidence_policy: 'strict' }).valid, false);
  assert.equal(validateRecord('acceptance-receipt', { ...record, limitations: [] }).valid, false);
  assert.equal(validateRecord('acceptance-receipt', { ...record, evidence_coverage: 'complete' }).valid, false);
});
