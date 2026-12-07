import type { NormalizedEvidenceV1, ReportedOutcome, SubmissionV1, TaskV1, Limits } from '../contracts/types.js';
import type { CodexWebCompatibility } from '../clients/codex-web.js';
import type { LocalArtifactInput } from '../github/types.js';
import type { EvidenceExport } from '../evidence/export.js';
import type { DeliveryMetadata } from '../shared/package.js';
import type { ProjectV1 } from '../contracts/types.js';
export const DERIVED_KIND = 'codex-web-reanalysis-v1';
export const PROOF_ID = 'derived-analysis', HISTORY_ID = 'historical-normalized';
export interface DerivedFile { id: string; role: string; name: string; path: string; sha256: string; size_bytes: number; media_type: string }
export interface DerivedProof {
  schema_version: 1; kind: typeof DERIVED_KIND; interpretation: string;
  analysis_implementation: { id: typeof DERIVED_KIND; sha256: string };
  run_id: string; segment_id: string;
  historical: { client: 'codex'; client_version: '0.164.0'; adapter_version: '1.0.0'; outcome: null;
    task_sha256: string; seed_sha256: string; declaration_sha256: string; private_inventory_sha256: string; inventory_assurance: 'private-source-binding-only';
    recorder_sha256: string; normalized_sha256: string; collection_seq: number; collection_event_sha256: string };
  compatibility: CodexWebCompatibility;
  reported_outcome: ReportedOutcome;
  derived_normalized_sha256: string;
  selected_outputs: Omit<DerivedFile, 'path'>[];
}
/** No RunState, process/controller identity, lifecycle state, or launch methods. */
export interface VerifiedDerivedEvidenceView {
  schema_version: 1; kind: 'verified-derived-evidence-view'; analysis_directory: string; source_run_directory: string;
  run_id: string; task: TaskV1; limits: Limits; seed_path: string;
  original_files: { path: string; sha256: string; size_bytes: number }[];
  selected_paths: { id: string; role: string; path: string }[];
  historical_outcome: null; reported_outcome: ReportedOutcome;
  header: Omit<SubmissionV1, 'artifacts'>;
  proof: DerivedProof; normalized: NormalizedEvidenceV1; files: DerivedFile[];
}
export interface DerivedEvidenceExport extends EvidenceExport { kind: 'derived-evidence-export'; analysis_sha256: string }
export interface DerivedLocalPackage {
  schema_version: 1; kind: 'derived-local-package'; run_id: string; analysis_directory: string; analysis_sha256: string;
  export_directory: string; project: ProjectV1; metadata: DeliveryMetadata; artifacts: LocalArtifactInput[];
  normalized: NormalizedEvidenceV1; admission: 'pending';
}
