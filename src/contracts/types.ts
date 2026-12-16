/** Wire records. Native/provider observations are evidence, not attestation. */
export type JsonPrimitive = string | number | boolean | null;
export type JsonValue = JsonPrimitive | JsonValue[] | { [key: string]: JsonValue };
export type JsonObject = { [key: string]: JsonValue };
export interface Versioned { schema_version: 1; extensions?: JsonObject }
export type ClientId = 'claude-code' | 'codex' | 'antigravity-cli';
export type Surface = 'cli' | 'ide' | 'desktop' | 'cloud';
export type Admission = 'pending' | 'needs_evidence' | 'eligible' | 'ineligible';
export type Outcome = 'unknown' | 'produced' | 'failed' | 'refused' | 'limit_reached' | 'interrupted';
export type CheckStatus = 'not_run' | 'pass' | 'fail' | 'inconclusive' | 'not_applicable';
export type CreatorDecision = 'pending' | 'accepted_record' | 'approved_candidate' | 'declined' | 'adopted';
export type Lifecycle = 'preparing' | 'ready' | 'running' | 'stopped' | 'packaged' | 'submitted' | 'blocked' | 'interrupted';
export type ContinuationPolicy = 'forbidden' | 'same_session';
export type ModelSwitchPolicy = 'forbidden' | 'disclosed';
export type TerminationReason = 'completed' | 'failed' | 'refused' | 'wall_time_limit' | 'quota_exhausted' | 'user_stopped' | 'process_killed' | 'recorder_failed' | 'permission_denied' | 'unknown';
export interface SelectedConfiguration { model: string; effort: string | null }
export interface Limits {
  submission_bytes: number; contributor_note_bytes: number; artifact_count: number;
  part_count: number; part_size_bytes: number; artifact_total_bytes: number;
  native_export_bytes: number; ndjson_line_bytes: number; archive_entries: number; expanded_bytes: number;
}
export interface ProjectV1 extends Versioned {
  id: string; title: string; description: string; repository: string; kit_version: string;
  tasks: string[]; maintainers: string[];
  publication: { site_title: string; blinding_policy: 'assisted_blind' | 'unblinded' };
  limits: Limits;
}
export interface HashedPath { path: string; sha256: string }
export interface GithubLocator { provider: 'github'; repository_id: number; release_id: number; asset_id: number }
export type InputLocator = GithubLocator | { provider: 'google_drive'; file_id: string } | { provider: 'local'; path: string };
export interface TaskInput {
  id: string; filename: string; locator: InputLocator; size_bytes: number; sha256: string;
  extraction_root: string | null; required: boolean;
}
export interface Boundary { id: string; description: string; assurance: 'enforced' | 'evidenced' | 'declared' }
export interface TaskCondition {
  id: string; hardware: string[]; allowed_surfaces: Surface[]; allowed_tools: string[];
  allowed_access: string[]; required_capabilities: string[];
  settings: 'fixed' | 'contributor_selected'; fixed_configuration?: SelectedConfiguration;
  boundaries: Boundary[];
}
export interface Prerequisites {
  platforms: { os: 'linux' | 'darwin' | 'win32'; arch: 'x64' | 'arm64' }[];
  commands: { id: string; executable: string; version_range: string }[];
  input_download_bytes: number; disk_reserve_bytes: number; disk_measurement: 'measured' | 'engineering_allowance';
  human_steps: string[]; hardware_checks: { id: string; implementation_id: string; parameters: JsonObject }[];
}
export interface Instructions {
  skills: HashedPath[]; scoped_files: HashedPath[]; allowed_stock_references: string[];
  excluded_previous_submissions: string[]; harness_settings: { name: string; value: JsonValue; source: 'observed' | 'declared' }[];
}
export interface ExecutionPolicy {
  allowed_terminal_reasons: TerminationReason[];
  limit: { donor_selectable: boolean; min_seconds: number | null; max_seconds: number | null };
  continuation_policy: ContinuationPolicy; allowed_human_assistance: string[];
  model_switch_policy: ModelSwitchPolicy; subagents: boolean;
}
export interface Deliverable {
  role: string; path: string; media_type: string; size_ceiling_bytes: number;
  required_for_success: boolean; allowed_absence_reasons: string[];
}
export interface TaskCheck {
  id: string; implementation_id: string; stage: 'admission' | 'artifact' | 'device' | 'human' | 'adoption';
  severity: 'error' | 'warning' | 'info'; parameters: JsonObject; timeout_seconds: number;
}
export interface ImprovementPolicy {
  target_id: string; baseline_input_id: string; baseline_revision: string; baseline_sha256: string;
  allowed_paths: string[]; baseline_files: HashedPath[]; approved_reference_roles: string[];
  before_after: { required: boolean; views: string[]; capture_condition_sha256: string | null };
  adoption: { repository: string; base_branch: string; target_root: string };
}
export interface TaskV1 extends Versioned {
  id: string; revision: string; kind: 'benchmark' | 'improvement'; title: string;
  seed: HashedPath; inputs: TaskInput[]; condition: TaskCondition; prerequisites: Prerequisites;
  instructions: Instructions; execution: ExecutionPolicy; deliverables: Deliverable[]; checks: TaskCheck[];
  improvement?: ImprovementPolicy;
}
export interface ExecutionDeclarationV1 extends Versioned {
  sealed_at: string; task_definition_sha256: string;
  limit: { kind: 'none' } | { kind: 'elapsed_wall_time'; seconds: number };
  continuation_policy: ContinuationPolicy; model_switch_policy: ModelSwitchPolicy;
  selected_configuration: SelectedConfiguration;
}
export interface ArtifactPart {
  index: number; size_bytes: number; sha256: string; repository_id: number; release_id: number; asset_id: number;
}
export interface ArtifactV1 extends Versioned {
  id: string; role: string; name: string; media_type: string; size_bytes: number; sha256: string; parts: ArtifactPart[];
}
export interface SourceReference { artifact_sha256: string; record_ordinal: number; json_pointer: string }
export interface Observation {
  value: string | null; source: 'native' | 'launch' | 'declared' | 'unavailable'; evidence: SourceReference | null;
}
export interface Configuration { requested: SelectedConfiguration; observed: { model: Observation; effort: Observation } }
export interface Authentication {
  client: ClientId; provider: string | null; account_mode: 'subscription' | 'api' | 'unknown';
  source: 'native' | 'recorder' | 'declared' | 'unavailable'; included_plan_declared: boolean;
  evidence: SourceReference | null;
}
export interface Segment {
  id: string; native_session_id: string; parent_session_id: string | null; started_at: string; ended_at: string;
  launch_configuration_sha256: string; recorder_seq_start: number; recorder_seq_end: number;
  termination_reason: TerminationReason;
}
export interface ReportedOutcome {
  status: Exclude<Outcome, 'unknown'>; terminal_reason: TerminationReason;
  missing_deliverables: { role: string; reason: string }[]; observed_violations: string[];
}
export interface EvidenceReferences {
  native_streams: string[]; transcripts: { session_id: string; artifact_id: string }[];
  recorder: string; normalized: string; redaction_manifest: string | null; interventions: string | null;
}
export interface BaselineReference { input_id: string; revision: string; artifact: ArtifactV1 }
export type Rebuild =
  | { mode: 'full_source'; source_artifact_ids: string[]; instructions_artifact_id: string; external_prerequisites: string[] }
  | { mode: 'baseline_delta'; baseline_refs: BaselineReference[]; preparation: { id: string; revision: string; artifact_id: string; sha256: string }[]; change_manifest_artifact_id: string; instructions_artifact_id: string; external_prerequisites: string[] };
export interface SubmissionV1 extends Versioned {
  run_id: string; project_id: string; task_id: string; task_revision: string; task_definition_sha256: string;
  condition_id: string; contributor: string; started_at: string; seed_sha256: string;
  inputs: { id: string; sha256: string; eligibility: 'eligible' | 'ineligible' | 'unavailable' }[];
  workspace: { fresh_start_method: 'new_directory' | 'clean_snapshot'; excluded_prior_work: boolean; details: string };
  execution_declaration: ExecutionDeclarationV1; execution_declaration_sha256: string;
  harness: { client: ClientId; client_version: string; adapter_version: string; surface: Surface; capabilities: { id: string; available: boolean; assurance: 'enforced' | 'evidenced' | 'declared' }[] };
  configuration: Configuration; authentication: Authentication; segments: Segment[]; outcome: ReportedOutcome;
  evidence: EvidenceReferences; artifacts: ArtifactV1[]; rebuild: Rebuild | null;
  improvement?: { target_id: string; baseline_sha256: string; change_manifest_artifact_id: string; before_artifact_ids: string[]; after_artifact_ids: string[]; summary: string };
}
/** V2 records keep absence explicit rather than manufacturing native identities. */
export type EvidencePolicy = 'reviewed' | 'strict';
export type EvidenceCoverage = 'complete' | 'limited';
export type EvidenceFindingKind = 'missing_evidence' | 'integrity_violation' | 'condition_violation' | 'task_outcome';
export interface EvidenceFinding { code: string; kind: EvidenceFindingKind; message: string }
export interface EvidenceAssessment {
  admission: Admission; evidence_policy: EvidencePolicy; evidence_coverage: EvidenceCoverage;
  limitations: string[]; findings: EvidenceFinding[];
}
export interface SegmentV2 extends Omit<Segment, 'native_session_id' | 'recorder_seq_start' | 'recorder_seq_end'> {
  native_session_id: string | null; recorder_seq_start: number | null; recorder_seq_end: number | null;
}
export interface EvidenceReferencesV2 extends Omit<EvidenceReferences, 'transcripts' | 'recorder' | 'normalized'> {
  transcripts: { session_id: string | null; artifact_id: string }[];
  recorder: string | null; normalized: string | null;
}
export interface SubmissionV2 extends Omit<SubmissionV1, 'schema_version' | 'segments' | 'evidence'> {
  schema_version: 2; segments: SegmentV2[]; evidence: EvidenceReferencesV2;
}
export type Submission = SubmissionV1 | SubmissionV2;
export type ChangeOperation =
  | { path: string; operation: 'add'; after_sha256: string; candidate_file: string }
  | { path: string; operation: 'replace'; before_sha256: string; after_sha256: string; candidate_file: string }
  | { path: string; operation: 'delete'; before_sha256: string };
export interface ChangeManifestV1 extends Versioned { baseline_sha256: string; target_id: string; operations: ChangeOperation[] }
export type CommonEventKind = 'session_start' | 'user_input' | 'assistant_output' | 'tool_call' | 'tool_result' | 'agent_spawn' | 'agent_message' | 'model_observation' | 'context_change' | 'permission_event' | 'terminal_observation' | 'capture_gap' | 'unknown';
export interface NormalizedEvent {
  run_id: string; segment_id: string; source_id: string; ordinal: number;
  received_at: string; native_at: string | null; actor_id: string | null; parent_id: string | null;
  native_type: string; kind: CommonEventKind; reference: SourceReference;
  model: string | null; effort: string | null; related_session_id: string | null;
}
export interface NormalizedEvidenceV1 extends Versioned {
  run_id: string; root_session_id: string;
  sessions: { id: string; parent_id: string | null; source_ids: string[]; terminal_observed: boolean }[];
  sources: { id: string; artifact_id: string; sha256: string; format: string; record_count: number; complete: boolean }[];
  events: NormalizedEvent[];
  gaps: { code: string; description: string; session_id: string | null; source_id: string | null; required: boolean }[];
  observations: { model: Observation[]; effort: Observation[]; seed: SourceReference | null; response: SourceReference | null; terminal: SourceReference | null };
}
export interface NormalizedEvidenceV2 extends Omit<NormalizedEvidenceV1, 'schema_version' | 'root_session_id'> {
  schema_version: 2; root_session_id: string | null;
}
export type NormalizedEvidence = NormalizedEvidenceV1 | NormalizedEvidenceV2;
export interface CheckResult {
  id: string; status: CheckStatus; actor: string; revision: string;
  evidence: SourceReference[]; artifact_sha256: string | null; message: string;
}
export interface ValidationReportV1 extends Versioned {
  id: string; run_id: string; repository_id: number; pr_number: number; head_sha: string; base_sha: string;
  rules_sha256: string; submission_sha256: string; task_definition_sha256: string; validator_version: string;
  validated_at: string; admission: Admission; checks: CheckResult[]; evidence_gaps: string[];
  route: 'submission' | 'creator_data' | 'maintenance'; reviewer: string | null;
}
export interface ValidationReportV2 extends Omit<ValidationReportV1, 'schema_version'>, EvidenceAssessment { schema_version: 2 }
export type ValidationReport = ValidationReportV1 | ValidationReportV2;
export interface CanonicalArtifact {
  artifact_id: string; size_bytes: number; sha256: string;
  parts: { index: number; size_bytes: number; sha256: string; source: GithubLocator; canonical: GithubLocator; custody_verified_at: string; anonymous_readback_at: string }[];
}
export interface AcceptanceReceiptV1 extends Versioned {
  id: string; run_id: string; report_sha256: string; submission_sha256: string;
  repository_id: number; pr_number: number; head_sha: string; merge_commit: string; validated_base_sha: string;
  rules_sha256: string; task_definition_sha256: string; actor: string; accepted_at: string;
  creator_decision: 'accepted_record' | 'approved_candidate'; canonical_artifacts: CanonicalArtifact[];
  canonical_baseline_refs: BaselineReference[]; artifact_published_at: string; merge_verified_at: string;
  supersedes: string | null;
}
export interface AcceptanceReceiptV2 extends Omit<AcceptanceReceiptV1, 'schema_version'> {
  schema_version: 2; evidence_policy: EvidencePolicy; evidence_coverage: EvidenceCoverage; limitations: string[];
}
export type AcceptanceReceipt = AcceptanceReceiptV1 | AcceptanceReceiptV2;
export interface EvaluationV1 extends Versioned {
  id: string; run_id: string; artifact_sha256: string; rubric_revision: string; reviewer: string; evaluated_at: string;
  blindness: 'assisted_blind' | 'unblinded' | 'not_applicable'; findings: CheckResult[];
  creator_decision: CreatorDecision; adoption: { repository: string; source_revision: string; commit: string } | null;
}
export interface ReferenceEntryV1 extends Versioned {
  id: string; kind: 'legacy_reference'; task_label: string; source_description: string; artifact_refs: ArtifactV1[];
  known_configuration: { model: string | null; effort: string | null; client: string | null };
  evidence_limits: string[]; imported_by: string; imported_at: string;
}
export interface RecordMap {
  project: ProjectV1; task: TaskV1; submission: Submission; 'execution-declaration': ExecutionDeclarationV1;
  artifact: ArtifactV1; 'change-manifest': ChangeManifestV1; 'normalized-evidence': NormalizedEvidence;
  'validation-report': ValidationReport; 'acceptance-receipt': AcceptanceReceipt; evaluation: EvaluationV1;
  'reference-entry': ReferenceEntryV1;
}
export type RecordKind = keyof RecordMap;
