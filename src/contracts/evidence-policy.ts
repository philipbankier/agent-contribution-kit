import { ContributeError } from '../shared/errors.js';
import type { EvidenceAssessment, EvidenceFinding, EvidencePolicy, TaskV1 } from './types.js';

/** Published tasks predating the setting retain their original strict contract. */
export function evidencePolicy(task: Pick<TaskV1, 'extensions'>): EvidencePolicy {
  const policy = task.extensions?.evidence_policy;
  if (policy === undefined) return 'strict';
  if (policy === 'reviewed' || policy === 'strict') return policy;
  throw new ContributeError('EVIDENCE_POLICY_INVALID', 'The task evidence policy must be reviewed or strict.', 2,
    'Publish a new task revision with a supported evidence policy.');
}

/** Shared by local preview, trusted PR validation and creator acceptance.
 * Only explicitly classified missing evidence can relax admission. */
export function assessEvidence(task: Pick<TaskV1, 'extensions'>, input: readonly EvidenceFinding[]): EvidenceAssessment {
  const policy = evidencePolicy(task);
  const seen = new Set<string>();
  const findings = input.filter(finding => { const key = JSON.stringify([finding.kind, finding.code, finding.message]); if (seen.has(key)) return false; seen.add(key); return true; });
  const limitations = [...new Set(findings.filter(finding => finding.kind === 'missing_evidence').map(finding => finding.message))];
  const blocking = findings.some(finding => finding.kind === 'integrity_violation' || finding.kind === 'condition_violation');
  return { admission: blocking ? 'ineligible' : limitations.length && policy === 'strict' ? 'needs_evidence' : 'eligible',
    evidence_policy: policy, evidence_coverage: limitations.length ? 'limited' : 'complete', limitations, findings };
}
