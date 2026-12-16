import { canonicalJson, parseRecord, sha256Bytes, assessEvidence } from '../contracts/index.js';
import type { CheckResult, ValidationReport, ValidationReportV1, ValidationReportV2, TaskV1, EvidenceFinding } from '../contracts/types.js';
import { GitHubError } from '../github/errors.js';
import { assertFreshContext } from '../github/trusted.js';
import type { GitHubClient } from '../github/client.js';
import type { TrustedContext } from '../github/types.js';
import { loadDefinitions } from './definitions.js';
import { validateConditions, deliveryChecks, deliveryFindings } from './conditions.js';
import { downloadArtifacts, validationDirectory, removeValidationDirectory } from './download.js';
import { verifyNativeEvidence } from './evidence.js';
import { check, reject } from './shared.js';
import { VALIDATOR_VERSION, type ValidationBundle, type ValidationOptions, type VerifiedArtifact } from './types.js';
import { readBounded } from '../shared/io.js';
import { extractArchive } from '../artifacts/index.js';
import { join } from 'node:path';
import { validateCandidateFiles } from './improvement.js';

function report(context: TrustedContext, task: TaskV1, rules: string, checks: CheckResult[], gaps: string[], ineligible: string[], findings: EvidenceFinding[]): ValidationReport {
  if (!context.submission || !context.submission_sha256) reject('SUBMISSION_REQUIRED', 'This route has no benchmark or improvement submission.');
  const record: ValidationReportV1 = { schema_version: 1, id: `report-${context.submission_sha256.slice(0, 16)}-${context.base_sha.slice(0, 12)}`, run_id: context.submission.run_id, repository_id: context.repository.id, pr_number: context.pr.number, head_sha: context.head_sha, base_sha: context.base_sha, rules_sha256: rules, submission_sha256: context.submission_sha256, task_definition_sha256: context.submission.task_definition_sha256, validator_version: VALIDATOR_VERSION, validated_at: new Date().toISOString(), admission: ineligible.length ? 'ineligible' : gaps.length ? 'needs_evidence' : 'eligible', checks: checks.map(item => ({ ...item, message: item.message.slice(0, 4096) })), evidence_gaps: [...new Set([...ineligible, ...gaps])].slice(0, 1000).map(message => message.slice(0, 4096)), route: 'submission', reviewer: context.reviewer };
  if (context.submission.schema_version === 2 || task.extensions?.evidence_policy !== undefined) {
    const assessment = assessEvidence(task, findings);
    const v2: ValidationReportV2 = { ...record, schema_version: 2, ...assessment, evidence_gaps: [...new Set(assessment.findings.filter(f => f.kind !== 'task_outcome').map(f => f.message))] };
    return parseRecord('validation-report', canonicalJson(v2), { task });
  }
  return parseRecord('validation-report', canonicalJson(record));
}
export interface InternalValidationOptions extends ValidationOptions {
  /** Creator-owned verified custody may replace deleted donor locators, but never bytes or part boundaries. */
  canonicalArtifacts?: Map<string, import('../contracts/types.js').ArtifactV1>;
  merged?: boolean;
}
export async function validateSubmission(context: TrustedContext, client: GitHubClient, options: InternalValidationOptions = {}): Promise<ValidationBundle> {
  if (context.route !== 'submission' || !context.submission || !context.submission_bytes || !context.submission_sha256 || sha256Bytes(context.submission_bytes) !== context.submission_sha256) reject('SUBMISSION_REQUIRED', 'Validation requires the exact API-bound submission bytes.');
  if (!options.merged) await assertFreshContext(client, context);
  const submission = parseRecord('submission', context.submission_bytes, { limits: context.project.limits });
  if (canonicalJson(submission) !== canonicalJson(context.submission)) reject('SUBMISSION_CHANGED', 'Parsed submission differs from the trusted context.');
  const definitions = await loadDefinitions(client, context.repository.full_name, context.base_sha, submission);
  if (canonicalJson(definitions.project) !== canonicalJson(context.project)) reject('TRUSTED_PROJECT_CHANGED', 'The creator project differs from the pinned trusted base.');
  const condition = validateConditions(submission, definitions.task), checks = [...condition.checks, ...deliveryChecks(submission, definitions.task)], gaps = [...condition.gaps], ineligible = [...condition.ineligible], findings = [...condition.findings, ...deliveryFindings(submission, definitions.task)];
  if (definitions.task.extensions?.participation) {
    for (const item of checks) if (item.id.startsWith('delivery-') && item.status === 'fail')
      gaps.push('Delivery does not agree with the declared outcome: ' + item.id + '.');
  }
  for (const descriptor of definitions.task.checks.filter(item => item.stage === 'admission')) if (!['native-evidence-v1', 'initial-conditions-v1', 'artifact-integrity-v1', 'schema-v1'].includes(descriptor.implementation_id)) { checks.push(check(descriptor.id, 'inconclusive', 'No executable or donor-provided fallback is permitted.')); }
  for (const deliverable of definitions.task.deliverables) if (deliverable.required_for_success && !submission.artifacts.some(artifact => artifact.role === deliverable.role) && !submission.outcome.missing_deliverables.some(absence => absence.role === deliverable.role && deliverable.allowed_absence_reasons.includes(absence.reason))) gaps.push(`Required delivery role is missing without a permitted observed-absence reason: ${deliverable.role}.`);
  const directory = await validationDirectory(options.workspace), baselineRefs = submission.rebuild?.mode === 'baseline_delta' ? submission.rebuild.baseline_refs : [];
  const replacements = (original: import('../contracts/types.js').ArtifactV1) => {
    const replacement = options.canonicalArtifacts?.get(original.id);
    if (!replacement) return original;
    if (replacement.id !== original.id || replacement.sha256 !== original.sha256 || replacement.size_bytes !== original.size_bytes || replacement.parts.length !== original.parts.length || replacement.parts.some((part, index) => part.index !== original.parts[index]!.index || part.sha256 !== original.parts[index]!.sha256 || part.size_bytes !== original.parts[index]!.size_bytes || part.repository_id !== context.repository.id)) reject('CUSTODY_MISMATCH', 'Canonical custody changes submitted bytes or part boundaries.');
    return replacement;
  };
  let artifacts: VerifiedArtifact[] = [], baselines: VerifiedArtifact[] = [], evidence = null;
  try {
    const retained = [...submission.artifacts, ...baselineRefs.map(reference => reference.artifact)];
    const retainedBytes = retained.reduce((sum, artifact) => sum + artifact.size_bytes, 0);
    if (!Number.isSafeInteger(retainedBytes) || retainedBytes > definitions.project.limits.artifact_total_bytes || retained.reduce((sum, artifact) => sum + artifact.parts.length, 0) > definitions.project.limits.part_count) reject('RETAINED_SOURCE_BUDGET', 'Submitted artifacts plus required canonical baselines exceed the trusted retained-source budget.', 8);
    artifacts = await downloadArtifacts(client, submission.artifacts.map(replacements), directory, definitions.project.limits);
    artifacts = artifacts.map(file => ({ ...file, artifact: submission.artifacts.find(artifact => artifact.id === file.artifact.id)! }));
    checks.push(check('artifact-integrity', 'pass', 'All ordered part and whole-file hashes were independently verified using public numeric GitHub locators.'));
    for (const reference of baselineRefs) {
      const input = definitions.task.inputs.find(value => value.id === reference.input_id);
      if (!input || input.sha256 !== reference.artifact.sha256 || reference.artifact.parts.some(part => part.repository_id !== context.repository.id)) reject('BASELINE_CUSTODY', 'An editable-source baseline is not retained in the creator repository with the published input digest.');
    }
    if (baselineRefs.length) baselines = await downloadArtifacts(client, baselineRefs.map(reference => reference.artifact), await validationDirectory(directory), definitions.project.limits);
    const verdict = await verifyNativeEvidence({ task: definitions.task, seed: definitions.seed, submission, artifacts: artifacts.map(file => ({ ...file, id: file.artifact.id, role: file.artifact.role, name: file.artifact.name, media_type: file.artifact.media_type })) });
    evidence = verdict.evidence; checks.push(...verdict.checks); gaps.push(...verdict.gaps); ineligible.push(...verdict.ineligible); findings.push(...verdict.findings);
    if (definitions.task.kind === 'improvement') {
      try {
        const manifest = artifacts.find(file => file.artifact.id === submission.improvement?.change_manifest_artifact_id), candidates = artifacts.filter(file => file.artifact.role === 'candidate');
        if (!manifest || candidates.length !== 1 || candidates[0]!.artifact.media_type !== 'application/zip') reject('CANDIDATE_ARCHIVE_REQUIRED', 'An improvement candidate requires one exact ZIP and its change manifest.');
        const changes = parseRecord('change-manifest', await readBounded(manifest.path, 4 * 1024 * 1024)), destination = join(directory, 'candidate-data');
        await extractArchive(candidates[0]!.path, destination, { maxArchiveBytes: definitions.project.limits.artifact_total_bytes, maxExpandedBytes: definitions.project.limits.expanded_bytes, maxEntries: definitions.project.limits.archive_entries });
        await validateCandidateFiles(definitions.task, changes, destination);
        checks.push(check('candidate-integrity', 'pass', 'Candidate bytes, target allowlist and published before-hashes match; runtime and quality remain separate checks.'));
      } catch (error) { const message = error instanceof Error ? error.message : 'Candidate validation failed.'; checks.push(check('candidate-integrity', 'fail', message)); findings.push({ code: 'candidate-integrity', kind: 'integrity_violation', message }); }
    }
  } catch (error) {
    if (error instanceof GitHubError && error.code === 'GITHUB_RATE_LIMIT') {
      await removeValidationDirectory(directory);
      throw error;
    }
    gaps.push(`Artifact or evidence verification could not finish: ${error instanceof Error ? error.message : 'unknown verification failure'}`);
    checks.push(check('artifact-verification', 'inconclusive', gaps.at(-1)!));
    findings.push({ code: 'artifact-verification-incomplete', kind: 'integrity_violation', message: gaps.at(-1)! });
  }
  try {
    if (!options.merged) await assertFreshContext(client, context);
    return { ...definitions, submission, directory, artifacts, baselines, evidence, report: report(context, definitions.task, definitions.rules_sha256, checks, gaps, ineligible, findings) };
  } catch (error) { await removeValidationDirectory(directory); throw error; }
}
/** The workflow owns identity/freshness; this callback independently validates data, never submitted code. */
export async function validateForWorkflow(context: TrustedContext, client: GitHubClient): Promise<ValidationReport> {
  let bundle: ValidationBundle | undefined;
  try { bundle = await validateSubmission(context, client); return bundle.report; }
  finally { if (bundle) await removeValidationDirectory(bundle.directory); }
}
