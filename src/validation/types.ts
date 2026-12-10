import type { ArtifactV1, CheckResult, NormalizedEvidenceV1, ProjectV1, SubmissionV1, TaskV1, ValidationReportV1 } from '../contracts/types.js';
import type { FileDigest } from '../artifacts/types.js';
export const VALIDATOR_VERSION = '1.1.0';
export interface TrustedDefinitions { project: ProjectV1; task: TaskV1; task_path: string; seed: Buffer; rules_sha256: string }
export interface VerifiedArtifact extends FileDigest { artifact: ArtifactV1 }
export interface ValidationBundle extends TrustedDefinitions {
  report: ValidationReportV1;
  submission: SubmissionV1;
  directory: string;
  artifacts: VerifiedArtifact[];
  baselines: VerifiedArtifact[];
  evidence: NormalizedEvidenceV1 | null;
}
export interface ValidationOptions { workspace?: string }
export interface EvidenceVerdict { evidence: NormalizedEvidenceV1 | null; checks: CheckResult[]; gaps: string[]; ineligible: string[] }
export type EvidenceSubmission = Pick<SubmissionV1, 'run_id' | 'seed_sha256' | 'execution_declaration' | 'execution_declaration_sha256' | 'harness' | 'configuration' | 'segments' | 'outcome' | 'evidence' | 'extensions'>;
export interface LocalEvidenceArtifact extends FileDigest { id: string; role: string; name: string; media_type: string }
export interface EvidenceOptions { task: TaskV1; seed: Buffer; submission: EvidenceSubmission; artifacts: LocalEvidenceArtifact[] }
