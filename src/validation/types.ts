import type { ArtifactV1, CheckResult, NormalizedEvidence, ProjectV1, Submission, TaskV1, ValidationReport, EvidenceFinding } from '../contracts/types.js';
import type { FileDigest } from '../artifacts/types.js';
export const VALIDATOR_VERSION = '2.0.0';
export interface TrustedDefinitions { project: ProjectV1; task: TaskV1; task_path: string; seed: Buffer; rules_sha256: string }
export interface VerifiedArtifact extends FileDigest { artifact: ArtifactV1 }
export interface ValidationBundle extends TrustedDefinitions {
  report: ValidationReport;
  submission: Submission;
  directory: string;
  artifacts: VerifiedArtifact[];
  baselines: VerifiedArtifact[];
  evidence: NormalizedEvidence | null;
}
export interface ValidationOptions { workspace?: string }
export interface EvidenceVerdict { evidence: NormalizedEvidence | null; checks: CheckResult[]; gaps: string[]; ineligible: string[]; findings: EvidenceFinding[] }
export type EvidenceSubmission = Pick<Submission, 'run_id' | 'seed_sha256' | 'execution_declaration' | 'execution_declaration_sha256' | 'harness' | 'configuration' | 'segments' | 'outcome' | 'evidence' | 'extensions'> & { schema_version?: 1 | 2 };
export interface LocalEvidenceArtifact extends FileDigest { id: string; role: string; name: string; media_type: string }
export interface EvidenceOptions { task: TaskV1; seed: Buffer; submission: EvidenceSubmission; artifacts: LocalEvidenceArtifact[] }
