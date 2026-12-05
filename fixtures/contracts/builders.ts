/** Deterministic synthetic records for tests; none is evidence of a real provider run. */
import { DEFAULT_LIMITS, recordDigest, sha256Bytes } from '../../src/contracts/index.js';
import type { ArtifactV1, ProjectV1, TaskV1, SubmissionV1, NormalizedEvidenceV1, ValidationReportV1, AcceptanceReceiptV1, EvaluationV1, ChangeManifestV1, ReferenceEntryV1 } from '../../src/contracts/types.js';
export const RUN_ID = '8e603967-9d27-43fa-86f3-519a2e89926a';
export const TIME = '2026-12-05T12:00:00.000Z';
export const END = '2026-12-05T12:01:00.000Z';
export const COMMIT = 'a'.repeat(40);
export const SEED = 'Create one small text artifact using the available tools.\n';
export function artifactBytes(id: string): Buffer { return Buffer.from(`Synthetic fixture contents: ${id}\n`); }
export function artifact(id = 'native', role = id): ArtifactV1 {
  const bytes = artifactBytes(id), sha256 = sha256Bytes(bytes);
  const asset_id = Number.parseInt(sha256.slice(0, 10), 16) + 1;
  return { schema_version: 1, id, role, name: `${id}.ndjson`, media_type: 'application/x-ndjson', size_bytes: bytes.length, sha256, parts: [{ index: 0, size_bytes: bytes.length, sha256, repository_id: 1, release_id: 2, asset_id }] };
}
export function project(): ProjectV1 {
  return { schema_version: 1, id: 'example', title: 'Example contribution project', description: 'Synthetic project used to test contribution records.', repository: 'creator/example', kit_version: '0.1.0-dev.1', tasks: ['tasks/small-trial/v1/task.json'], maintainers: ['creator'], publication: { site_title: 'Example trials', blinding_policy: 'assisted_blind' }, limits: { ...DEFAULT_LIMITS } };
}
export function task(): TaskV1 {
  return {
    schema_version: 1, id: 'small-trial', revision: 'v1', kind: 'benchmark', title: 'Small recorded trial',
    seed: { path: 'seed.txt', sha256: sha256Bytes(SEED) }, inputs: [],
    condition: { id: 'local-no-hardware', hardware: [], allowed_surfaces: ['cli'], allowed_tools: ['filesystem'], allowed_access: ['workspace'], required_capabilities: ['native-evidence'], settings: 'contributor_selected', boundaries: [{ id: 'fresh-workspace', description: 'A new task directory and native root session.', assurance: 'evidenced' }] },
    prerequisites: { platforms: [{ os: 'linux', arch: 'x64' }], commands: [], input_download_bytes: 0, disk_reserve_bytes: 1024 * 1024, disk_measurement: 'engineering_allowance', human_steps: ['Sign in with your existing agent subscription.'], hardware_checks: [] },
    instructions: { skills: [], scoped_files: [], allowed_stock_references: [], excluded_previous_submissions: ['submissions/**'], harness_settings: [] },
    execution: { allowed_terminal_reasons: ['completed', 'failed', 'refused', 'wall_time_limit'], limit: { donor_selectable: true, min_seconds: 1, max_seconds: 3600 }, continuation_policy: 'same_session', allowed_human_assistance: ['setup'], model_switch_policy: 'forbidden', subagents: true },
    deliverables: [{ role: 'output', path: 'output.txt', media_type: 'text/plain', size_ceiling_bytes: 1024 * 1024, required_for_success: true, allowed_absence_reasons: ['failed', 'refused', 'limit_reached'] }], checks: [{ id: 'native-trial', implementation_id: 'native-evidence-v1', stage: 'admission', severity: 'error', parameters: {}, timeout_seconds: 30 }],
  };
}
export function submission(status: 'failed' | 'refused' | 'produced' = 'failed'): SubmissionV1 {
  const definition = task(), digest = recordDigest(definition);
  const artifacts = [artifact('native'), artifact('recorder'), artifact('normalized')];
  if (status === 'produced') artifacts.push(artifact('output'));
  const declaration: SubmissionV1['execution_declaration'] = { schema_version: 1, sealed_at: TIME, task_definition_sha256: digest, limit: { kind: 'none' }, continuation_policy: 'same_session', model_switch_policy: 'forbidden', selected_configuration: { model: 'example-model', effort: null } };
  const declarationHash = recordDigest(declaration);
  const terminal = status === 'produced' ? 'completed' : status;
  return {
    schema_version: 1, run_id: RUN_ID, project_id: 'example', task_id: definition.id, task_revision: definition.revision, task_definition_sha256: digest, condition_id: definition.condition.id, contributor: 'donor', started_at: TIME, seed_sha256: definition.seed.sha256, inputs: [],
    workspace: { fresh_start_method: 'new_directory', excluded_prior_work: true, details: 'Synthetic fixture, not a real trial.' },
    execution_declaration: declaration, execution_declaration_sha256: declarationHash,
    harness: { client: 'codex', client_version: '0.164.0', adapter_version: '0.1.0', surface: 'cli', capabilities: [{ id: 'native-evidence', available: true, assurance: 'evidenced' }] },
    configuration: { requested: { model: 'example-model', effort: null }, observed: { model: { value: 'example-model', source: 'native', evidence: { artifact_sha256: artifacts[0]!.sha256, record_ordinal: 0, json_pointer: '/model' } }, effort: { value: null, source: 'unavailable', evidence: null } } },
    authentication: { client: 'codex', provider: 'openai', account_mode: 'subscription', source: 'declared', included_plan_declared: true, evidence: null },
    segments: [{ id: 'segment-1', native_session_id: 'native-root-1', parent_session_id: null, started_at: TIME, ended_at: END, launch_configuration_sha256: declarationHash, recorder_seq_start: 0, recorder_seq_end: 5, termination_reason: terminal }],
    outcome: { status, terminal_reason: terminal, missing_deliverables: status === 'produced' ? [] : [{ role: 'output', reason: status }], observed_violations: [] },
    evidence: { native_streams: ['native'], transcripts: [{ session_id: 'native-root-1', artifact_id: 'native' }], recorder: 'recorder', normalized: 'normalized', redaction_manifest: null, interventions: null },
    artifacts, rebuild: null,
  };
}
export function normalizedEvidence(): NormalizedEvidenceV1 {
  const source = artifact('native');
  const reference = (ordinal: number) => ({ artifact_sha256: source.sha256, record_ordinal: ordinal, json_pointer: '' });
  return { schema_version: 1, run_id: RUN_ID, root_session_id: 'native-root-1', sessions: [{ id: 'native-root-1', parent_id: null, source_ids: ['native-source'], terminal_observed: true }], sources: [{ id: 'native-source', artifact_id: 'native', sha256: source.sha256, format: 'synthetic-ndjson', record_count: 3, complete: true }], events: ['user_input', 'assistant_output', 'terminal_observation'].map((kind, ordinal) => ({ run_id: RUN_ID, segment_id: 'segment-1', source_id: 'native-source', ordinal, received_at: ordinal < 2 ? TIME : END, native_at: null, actor_id: 'native-root-1', parent_id: null, native_type: kind, kind: kind as 'user_input' | 'assistant_output' | 'terminal_observation', reference: reference(ordinal), model: null, effort: null, related_session_id: null })), gaps: [], observations: { model: [{ value: 'example-model', source: 'native', evidence: reference(0) }], effort: [{ value: null, source: 'unavailable', evidence: null }], seed: reference(0), response: reference(1), terminal: reference(2) } };
}
export function validationReport(): ValidationReportV1 {
  return { schema_version: 1, id: 'validation-1', run_id: RUN_ID, repository_id: 10, pr_number: 1, head_sha: COMMIT, base_sha: 'b'.repeat(40), rules_sha256: sha256Bytes('trusted fixture rules'), submission_sha256: recordDigest(submission()), task_definition_sha256: recordDigest(task()), validator_version: '0.1.0', validated_at: END, admission: 'eligible', checks: [{ id: 'native-trial', status: 'pass', actor: 'fixture-validator', revision: 'v1', evidence: [], artifact_sha256: null, message: 'Synthetic fixture validation only.' }], evidence_gaps: [], route: 'submission', reviewer: null };
}
export function acceptanceReceipt(): AcceptanceReceiptV1 {
  const report = validationReport();
  return { schema_version: 1, id: 'acceptance-1', run_id: RUN_ID, report_sha256: recordDigest(report), submission_sha256: report.submission_sha256, repository_id: report.repository_id, pr_number: report.pr_number, head_sha: report.head_sha, merge_commit: 'c'.repeat(40), validated_base_sha: report.base_sha, rules_sha256: report.rules_sha256, task_definition_sha256: report.task_definition_sha256, actor: 'creator', accepted_at: '2026-12-05T12:06:00.000Z', creator_decision: 'accepted_record', canonical_artifacts: submission().artifacts.map(a => ({ artifact_id: a.id, size_bytes: a.size_bytes, sha256: a.sha256, parts: a.parts.map(p => ({ index: p.index, size_bytes: p.size_bytes, sha256: p.sha256, source: { provider: 'github', repository_id: p.repository_id, release_id: p.release_id, asset_id: p.asset_id }, canonical: { provider: 'github', repository_id: 10, release_id: 20, asset_id: p.asset_id + 100 }, custody_verified_at: '2026-12-05T12:02:00.000Z', anonymous_readback_at: '2026-12-05T12:04:00.000Z' })) })), canonical_baseline_refs: [], artifact_published_at: '2026-12-05T12:03:00.000Z', merge_verified_at: '2026-12-05T12:05:00.000Z', supersedes: null };
}
export function evaluation(): EvaluationV1 {
  return { schema_version: 1, id: 'evaluation-1', run_id: RUN_ID, artifact_sha256: artifact('output').sha256, rubric_revision: 'v1', reviewer: 'reviewer', evaluated_at: END, blindness: 'not_applicable', findings: [{ id: 'output-quality', status: 'fail', actor: 'reviewer', revision: 'v1', evidence: [], artifact_sha256: artifact('output').sha256, message: 'Synthetic quality failure.' }], creator_decision: 'accepted_record', adoption: null };
}
export function changeManifest(): ChangeManifestV1 { return { schema_version: 1, baseline_sha256: sha256Bytes('baseline'), target_id: 'character-1', operations: [{ path: 'Appearance/character-1.png', operation: 'replace', before_sha256: sha256Bytes('before'), after_sha256: sha256Bytes('after'), candidate_file: 'files/character-1.png' }] }; }
export function referenceEntry(): ReferenceEntryV1 { return { schema_version: 1, id: 'reference-1', kind: 'legacy_reference', task_label: 'Older example', source_description: 'Synthetic fixture representing an old result.', artifact_refs: [artifact('legacy')], known_configuration: { model: null, effort: null, client: null }, evidence_limits: ['No native trace available.'], imported_by: 'creator', imported_at: TIME }; }
