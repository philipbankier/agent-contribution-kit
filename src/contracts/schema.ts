import type { RecordKind } from './types.js';

export type Schema = Record<string, unknown>;
const str = (maxLength = 4096, minLength = 1): Schema => ({ type: 'string', minLength, maxLength });
const en = (...values: string[]): Schema => ({ type: 'string', enum: values });
const num = (minimum = 0): Schema => ({ type: 'integer', minimum, maximum: Number.MAX_SAFE_INTEGER });
const bool: Schema = { type: 'boolean' };
const nullable = (schema: Schema): Schema => ({ anyOf: [schema, { type: 'null' }] });
const arr = (items: Schema, maxItems = 1000, minItems = 0): Schema => ({ type: 'array', items, minItems, maxItems });
const obj = (properties: Record<string, Schema>, optional: string[] = []): Schema => ({ type: 'object', properties, required: Object.keys(properties).filter(k => !optional.includes(k)), additionalProperties: false });
const ref = (id: string): Schema => ({ $ref: `#/$defs/${id}` });
const slug: Schema = { ...str(128), pattern: '^[a-z0-9]+(?:[-_][a-z0-9]+)*$' };
const hash: Schema = { type: 'string', pattern: '^[a-f0-9]{64}$' };
const commit: Schema = { type: 'string', pattern: '^(?:[a-f0-9]{40}|[a-f0-9]{64})$' };
const utc: Schema = { type: 'string', format: 'utc-timestamp' };
const uuid: Schema = { type: 'string', format: 'uuid-v4' };
const path: Schema = { ...str(4096), format: 'safe-path' };
const pattern: Schema = { ...str(4096), format: 'safe-pattern' };
const basename: Schema = { ...str(255), format: 'safe-basename' };
const repository: Schema = { ...str(200), pattern: '^[A-Za-z0-9](?:[A-Za-z0-9-]{0,38})/[A-Za-z0-9._-]{1,100}$' };
const login: Schema = { ...str(39), pattern: '^[A-Za-z0-9](?:[A-Za-z0-9-]{0,37}[A-Za-z0-9])?$' };
const media: Schema = { ...str(128), pattern: '^[a-zA-Z0-9!#$&^_.+-]+/[a-zA-Z0-9!#$&^_.+-]+$' };
const version: Schema = { ...str(128), pattern: '^[0-9]+\\.[0-9]+\\.[0-9]+(?:[-+][A-Za-z0-9.-]+)?$' };
const client = en('claude-code', 'codex', 'antigravity-cli');
const surface = en('cli', 'ide', 'desktop', 'cloud');
const assurance = en('enforced', 'evidenced', 'declared');
const continuation = en('forbidden', 'same_session');
const modelSwitch = en('forbidden', 'disclosed');
const terminal = en('completed', 'failed', 'refused', 'wall_time_limit', 'quota_exhausted', 'user_stopped', 'process_killed', 'recorder_failed', 'permission_denied', 'unknown');
const outcome = en('produced', 'failed', 'refused', 'limit_reached', 'interrupted');
const creatorDecision = en('pending', 'accepted_record', 'approved_candidate', 'declined', 'adopted');
const jsonObject: Schema = { type: 'object', maxProperties: 32, propertyNames: { type: 'string', maxLength: 128, not: { enum: ['__proto__', 'constructor', 'prototype'] } }, additionalProperties: ref('jsonValue') };
const root = (properties: Record<string, Schema>, optional: string[] = []): Schema => obj({ schema_version: { const: 1, type: 'integer' }, ...properties, extensions: jsonObject }, [...optional, 'extensions']);

const defs: Record<string, Schema> = {
  jsonValue: { anyOf: [str(8192, 0), { type: 'number', minimum: -Number.MAX_SAFE_INTEGER, maximum: Number.MAX_SAFE_INTEGER }, bool, { type: 'null' }, arr(ref('jsonValue'), 128), jsonObject] },
  selectedConfiguration: obj({ model: str(256), effort: nullable(str(128)) }),
  limits: obj(Object.fromEntries(['submission_bytes', 'contributor_note_bytes', 'artifact_count', 'part_count', 'part_size_bytes', 'artifact_total_bytes', 'native_export_bytes', 'ndjson_line_bytes', 'archive_entries', 'expanded_bytes'].map(k => [k, num(1)]))),
  hashedPath: obj({ path, sha256: hash }),
  githubLocator: obj({ provider: { const: 'github', type: 'string' }, repository_id: num(1), release_id: num(1), asset_id: num(1) }),
  inputLocator: { oneOf: [ref('githubLocator'), obj({ provider: { const: 'google_drive', type: 'string' }, file_id: { ...str(256), pattern: '^[A-Za-z0-9_-]+$' } }), obj({ provider: { const: 'local', type: 'string' }, path })] },
  taskInput: obj({ id: slug, filename: basename, locator: ref('inputLocator'), size_bytes: num(), sha256: hash, extraction_root: nullable(path), required: bool }),
  boundary: obj({ id: slug, description: str(), assurance }),
  condition: obj({ id: slug, hardware: arr(str(), 64), allowed_surfaces: arr(surface, 4, 1), allowed_tools: arr(str(256), 128), allowed_access: arr(str(256), 128), required_capabilities: arr(slug, 128), settings: en('fixed', 'contributor_selected'), fixed_configuration: ref('selectedConfiguration'), boundaries: arr(ref('boundary'), 128) }, ['fixed_configuration']),
  prerequisites: obj({ platforms: arr(obj({ os: en('linux', 'darwin', 'win32'), arch: en('x64', 'arm64') }), 6, 1), commands: arr(obj({ id: slug, executable: str(256), version_range: str(256) }), 64), input_download_bytes: num(), disk_reserve_bytes: num(), disk_measurement: en('measured', 'engineering_allowance'), human_steps: arr(str(), 64), hardware_checks: arr(obj({ id: slug, implementation_id: slug, parameters: jsonObject }), 64) }),
  instructions: obj({ skills: arr(ref('hashedPath'), 128), scoped_files: arr(ref('hashedPath'), 128), allowed_stock_references: arr(path, 1000), excluded_previous_submissions: arr(pattern, 1000), harness_settings: arr(obj({ name: str(128), value: ref('jsonValue'), source: en('observed', 'declared') }), 128) }),
  executionPolicy: obj({ allowed_terminal_reasons: arr(terminal, 10, 1), limit: obj({ donor_selectable: bool, min_seconds: nullable(num(1)), max_seconds: nullable(num(1)) }), continuation_policy: continuation, allowed_human_assistance: arr(str(), 64), model_switch_policy: modelSwitch, subagents: bool }),
  deliverable: obj({ role: slug, path: pattern, media_type: media, size_ceiling_bytes: num(1), required_for_success: bool, allowed_absence_reasons: arr(str(), 64) }),
  taskCheck: obj({ id: slug, implementation_id: slug, stage: en('admission', 'artifact', 'device', 'human', 'adoption'), severity: en('error', 'warning', 'info'), parameters: jsonObject, timeout_seconds: num(1) }),
  improvementPolicy: obj({ target_id: slug, baseline_input_id: slug, baseline_revision: slug, baseline_sha256: hash, allowed_paths: arr(pattern, 10000, 1), baseline_files: arr(ref('hashedPath'), 100000, 1), approved_reference_roles: arr(slug, 64), before_after: obj({ required: bool, views: arr(slug, 64), capture_condition_sha256: nullable(hash) }), adoption: obj({ repository, base_branch: str(256), target_root: path }) }),
  artifactPart: obj({ index: num(), size_bytes: num(), sha256: hash, repository_id: num(1), release_id: num(1), asset_id: num(1) }),
  sourceReference: obj({ artifact_sha256: hash, record_ordinal: num(), json_pointer: { type: 'string', maxLength: 4096, pattern: '^(?:/(?:[^~]|~[01])*)*$' } }),
  observation: obj({ value: nullable(str(256)), source: en('native', 'launch', 'declared', 'unavailable'), evidence: nullable(ref('sourceReference')) }),
  configuration: obj({ requested: ref('selectedConfiguration'), observed: obj({ model: ref('observation'), effort: ref('observation') }) }),
  authentication: obj({ client, provider: nullable(str(256)), account_mode: en('subscription', 'api', 'unknown'), source: en('native', 'recorder', 'declared', 'unavailable'), included_plan_declared: bool, evidence: nullable(ref('sourceReference')) }),
  segment: obj({ id: slug, native_session_id: str(256), parent_session_id: nullable(str(256)), started_at: utc, ended_at: utc, launch_configuration_sha256: hash, recorder_seq_start: num(), recorder_seq_end: num(), termination_reason: terminal }),
  reportedOutcome: obj({ status: outcome, terminal_reason: terminal, missing_deliverables: arr(obj({ role: slug, reason: str() }), 128), observed_violations: arr(str(), 256) }),
  evidenceReferences: obj({ native_streams: arr(slug, 1000), transcripts: arr(obj({ session_id: str(256), artifact_id: slug }), 1000), recorder: slug, normalized: slug, redaction_manifest: nullable(slug), interventions: nullable(slug) }),
  baselineReference: obj({ input_id: slug, revision: slug, artifact: ref('artifact') }),
  rebuild: { oneOf: [obj({ mode: { const: 'full_source', type: 'string' }, source_artifact_ids: arr(slug, 128, 1), instructions_artifact_id: slug, external_prerequisites: arr(str(), 64) }), obj({ mode: { const: 'baseline_delta', type: 'string' }, baseline_refs: arr(ref('baselineReference'), 128, 1), preparation: arr(obj({ id: slug, revision: slug, artifact_id: slug, sha256: hash }), 128), change_manifest_artifact_id: slug, instructions_artifact_id: slug, external_prerequisites: arr(str(), 64) })] },
  improvementResult: obj({ target_id: slug, baseline_sha256: hash, change_manifest_artifact_id: slug, before_artifact_ids: arr(slug, 64), after_artifact_ids: arr(slug, 64), summary: str(16384) }),
  changeOperation: { oneOf: [obj({ path, operation: { const: 'add', type: 'string' }, after_sha256: hash, candidate_file: path }), obj({ path, operation: { const: 'replace', type: 'string' }, before_sha256: hash, after_sha256: hash, candidate_file: path }), obj({ path, operation: { const: 'delete', type: 'string' }, before_sha256: hash })] },
  normalizedEvent: obj({ run_id: uuid, segment_id: slug, source_id: slug, ordinal: num(), received_at: utc, native_at: nullable(utc), actor_id: nullable(str(256)), parent_id: nullable(str(256)), native_type: str(256), kind: en('session_start', 'user_input', 'assistant_output', 'tool_call', 'tool_result', 'agent_spawn', 'agent_message', 'model_observation', 'context_change', 'permission_event', 'terminal_observation', 'capture_gap', 'unknown'), reference: ref('sourceReference'), model: nullable(str(256)), effort: nullable(str(128)), related_session_id: nullable(str(256)) }),
  checkResult: obj({ id: slug, status: en('not_run', 'pass', 'fail', 'inconclusive', 'not_applicable'), actor: str(256), revision: str(256), evidence: arr(ref('sourceReference'), 1000), artifact_sha256: nullable(hash), message: str(16384, 0) }),
  canonicalArtifact: obj({ artifact_id: slug, size_bytes: num(), sha256: hash, parts: arr(obj({ index: num(), size_bytes: num(), sha256: hash, source: ref('githubLocator'), canonical: ref('githubLocator'), custody_verified_at: utc, anonymous_readback_at: utc }), 10000) }),
};
const records: Record<RecordKind, Schema> = {
  project: root({ id: slug, title: str(256), description: str(65536), repository, kit_version: version, tasks: arr(path, 1000, 1), maintainers: arr(login, 100, 1), publication: obj({ site_title: str(256), blinding_policy: en('assisted_blind', 'unblinded') }), limits: ref('limits') }),
  task: root({ id: slug, revision: slug, kind: en('benchmark', 'improvement'), title: str(256), seed: ref('hashedPath'), inputs: arr(ref('taskInput'), 128), condition: ref('condition'), prerequisites: ref('prerequisites'), instructions: ref('instructions'), execution: ref('executionPolicy'), deliverables: arr(ref('deliverable'), 128), checks: arr(ref('taskCheck'), 256), improvement: ref('improvementPolicy') }, ['improvement']),
  'execution-declaration': root({ sealed_at: utc, task_definition_sha256: hash, limit: { oneOf: [obj({ kind: { const: 'none', type: 'string' } }), obj({ kind: { const: 'elapsed_wall_time', type: 'string' }, seconds: num(1) })] }, continuation_policy: continuation, model_switch_policy: modelSwitch, selected_configuration: ref('selectedConfiguration') }),
  artifact: root({ id: slug, role: slug, name: basename, media_type: media, size_bytes: num(), sha256: hash, parts: arr(ref('artifactPart'), 10000) }),
  submission: root({ run_id: uuid, project_id: slug, task_id: slug, task_revision: slug, task_definition_sha256: hash, condition_id: slug, contributor: login, started_at: utc, seed_sha256: hash, inputs: arr(obj({ id: slug, sha256: hash, eligibility: en('eligible', 'ineligible', 'unavailable') }), 128), workspace: obj({ fresh_start_method: en('new_directory', 'clean_snapshot'), excluded_prior_work: bool, details: str(4096, 0) }), execution_declaration: ref('execution-declaration'), execution_declaration_sha256: hash, harness: obj({ client, client_version: str(128), adapter_version: version, surface, capabilities: arr(obj({ id: slug, available: bool, assurance }), 128) }), configuration: ref('configuration'), authentication: ref('authentication'), segments: arr(ref('segment'), 1000, 1), outcome: ref('reportedOutcome'), evidence: ref('evidenceReferences'), artifacts: arr(ref('artifact'), 4096), rebuild: nullable(ref('rebuild')), improvement: ref('improvementResult') }, ['improvement']),
  'change-manifest': root({ baseline_sha256: hash, target_id: slug, operations: arr(ref('changeOperation'), 100000, 1) }),
  'normalized-evidence': root({ run_id: uuid, root_session_id: str(256), sessions: arr(obj({ id: str(256), parent_id: nullable(str(256)), source_ids: arr(slug, 1000), terminal_observed: bool }), 10000, 1), sources: arr(obj({ id: slug, artifact_id: slug, sha256: hash, format: str(128), record_count: num(), complete: bool }), 10000), events: arr(ref('normalizedEvent'), 1000000), gaps: arr(obj({ code: slug, description: str(), session_id: nullable(str(256)), source_id: nullable(slug), required: bool }), 10000), observations: obj({ model: arr(ref('observation'), 10000), effort: arr(ref('observation'), 10000), seed: nullable(ref('sourceReference')), response: nullable(ref('sourceReference')), terminal: nullable(ref('sourceReference')) }) }),
  'validation-report': root({ id: slug, run_id: uuid, repository_id: num(1), pr_number: num(1), head_sha: commit, base_sha: commit, rules_sha256: hash, submission_sha256: hash, task_definition_sha256: hash, validator_version: version, validated_at: utc, admission: en('pending', 'needs_evidence', 'eligible', 'ineligible'), checks: arr(ref('checkResult'), 1000), evidence_gaps: arr(str(), 1000), route: en('submission', 'creator_data', 'maintenance'), reviewer: nullable(login) }),
  'acceptance-receipt': root({ id: slug, run_id: uuid, report_sha256: hash, submission_sha256: hash, repository_id: num(1), pr_number: num(1), head_sha: commit, merge_commit: commit, validated_base_sha: commit, rules_sha256: hash, task_definition_sha256: hash, actor: login, accepted_at: utc, creator_decision: en('accepted_record', 'approved_candidate'), canonical_artifacts: arr(ref('canonicalArtifact'), 4096), canonical_baseline_refs: arr(ref('baselineReference'), 128), artifact_published_at: utc, merge_verified_at: utc, supersedes: nullable(slug) }),
  evaluation: root({ id: slug, run_id: uuid, artifact_sha256: hash, rubric_revision: str(256), reviewer: login, evaluated_at: utc, blindness: en('assisted_blind', 'unblinded', 'not_applicable'), findings: arr(ref('checkResult'), 1000), creator_decision: creatorDecision, adoption: nullable(obj({ repository, source_revision: str(256), commit })) }),
  'reference-entry': root({ id: slug, kind: { const: 'legacy_reference', type: 'string' }, task_label: str(256), source_description: str(16384), artifact_refs: arr(ref('artifact'), 128), known_configuration: obj({ model: nullable(str(256)), effort: nullable(str(128)), client: nullable(str(256)) }), evidence_limits: arr(str(), 128, 1), imported_by: login, imported_at: utc }),
};
for (const [id, record] of Object.entries(records)) defs[id] = record;
export const recordSchemas: Record<RecordKind, Schema> = { ...records };
for (const id of Object.keys(records) as RecordKind[]) recordSchemas[id] = {
  $schema: 'https://json-schema.org/draft/2020-12/schema', $id: `urn:agent-contribution-kit:v1:${id}`, ...records[id], $defs: defs,
};

/** V2 changes only the four records with new evidence semantics; both versions support empty artifacts. */
export const V2_RECORD_KINDS = ['submission', 'normalized-evidence', 'validation-report', 'acceptance-receipt'] as const;
export type V2RecordKind = typeof V2_RECORD_KINDS[number];
const v2Defs = structuredClone(defs);
v2Defs.segment = obj({ ...((defs.segment!.properties) as Record<string, Schema>), native_session_id: nullable(str(256)), recorder_seq_start: nullable(num()), recorder_seq_end: nullable(num()) });
v2Defs.evidenceReferences = obj({ ...((defs.evidenceReferences!.properties) as Record<string, Schema>), transcripts: arr(obj({ session_id: nullable(str(256)), artifact_id: slug }), 1000), recorder: nullable(slug), normalized: nullable(slug) });
v2Defs.evidenceFinding = obj({ code: slug, kind: en('missing_evidence', 'integrity_violation', 'condition_violation', 'task_outcome'), message: str() });
const assessment = { evidence_policy: en('reviewed', 'strict'), evidence_coverage: en('complete', 'limited'), limitations: arr(str(), 1000), findings: arr(ref('evidenceFinding'), 1000) };
const v2 = (kind: V2RecordKind, changes: Record<string, Schema>) => {
  const original = records[kind], properties = original.properties as Record<string, Schema>;
  const optional = Object.keys(properties).filter(key => !(original.required as string[]).includes(key));
  return obj({ ...properties, schema_version: { const: 2, type: 'integer' }, ...changes }, optional);
};
const v2Records: Record<V2RecordKind, Schema> = {
  submission: v2('submission', {}),
  'normalized-evidence': v2('normalized-evidence', { root_session_id: nullable(str(256)), sessions: arr(obj({ id: str(256), parent_id: nullable(str(256)), source_ids: arr(slug, 1000), terminal_observed: bool }), 10000) }),
  'validation-report': v2('validation-report', assessment),
  'acceptance-receipt': v2('acceptance-receipt', { evidence_policy: assessment.evidence_policy, evidence_coverage: assessment.evidence_coverage, limitations: assessment.limitations }),
};
for (const [id, record] of Object.entries(v2Records)) v2Defs[id] = record;
export const recordSchemasV2 = Object.fromEntries(V2_RECORD_KINDS.map(id => [id, {
  $schema: 'https://json-schema.org/draft/2020-12/schema', $id: `urn:agent-contribution-kit:v2:${id}`, ...v2Records[id], $defs: v2Defs,
}])) as unknown as Record<V2RecordKind, Schema>;
