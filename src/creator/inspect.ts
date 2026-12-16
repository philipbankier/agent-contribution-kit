import type { AcceptanceReceipt, ArtifactV1, GithubLocator, ProjectV1, Submission, TaskV1, ValidationReport } from '../contracts/types.js';
import type { Repository } from '../github/types.js';
/** Created only after the creator receipt, acceptance-time rules and actual merged bytes are verified. */
export interface InspectedRun {
  verified: true;
  repository: Repository;
  project: ProjectV1;
  task: TaskV1;
  submission: Submission;
  receipt: AcceptanceReceipt;
  report: ValidationReport;
  receipt_locator: GithubLocator;
}
export interface InspectOptions { repository: string; runId: string; receiptId?: string }
export interface CanonicalDownloadOptions { accepted: InspectedRun; artifactId: string; destination: string }

import { mkdir, mkdtemp, rm, rmdir, unlink } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { canonicalJson, parseRecord, recordDigest, sha256Bytes, evidencePolicy, assessEvidence } from '../contracts/index.js';
import type { GitHubClient } from '../github/client.js';
import type { Release } from '../github/types.js';
import { ContributeError } from '../shared/errors.js';
import { snapshotFile, type FileDigest } from '../artifacts/index.js';
import { assertRunId, object, reject, sameLogin, safeRepository } from '../validation/shared.js';
import { VALIDATOR_VERSION } from '../validation/types.js';
import { loadDefinitions } from '../validation/definitions.js';
import { downloadArtifact, downloadArtifacts } from '../validation/download.js';
import { listReceiptReleases, readReleaseRecord, receiptMarker } from '../validation/releases.js';

export function canonicalArtifact(submission: Submission, receipt: AcceptanceReceipt, artifactId: string): ArtifactV1 {
  const original = submission.artifacts.find(artifact => artifact.id === artifactId), mapping = receipt.canonical_artifacts.find(artifact => artifact.artifact_id === artifactId);
  if (!original || !mapping || mapping.sha256 !== original.sha256 || mapping.size_bytes !== original.size_bytes || mapping.parts.length !== original.parts.length) reject('CANONICAL_ARTIFACT_MISSING', 'The accepted artifact does not have a complete canonical mapping.');
  const parts = original.parts.map((source, index) => {
    const mapped = mapping.parts[index]!;
    if (mapped.index !== index || mapped.sha256 !== source.sha256 || mapped.size_bytes !== source.size_bytes || mapped.source.repository_id !== source.repository_id || mapped.source.release_id !== source.release_id || mapped.source.asset_id !== source.asset_id || mapped.canonical.repository_id !== receipt.repository_id) reject('CANONICAL_MAPPING_CHANGED', 'The receipt changes a source part, ordering or creator custody identity.');
    return { index, size_bytes: source.size_bytes, sha256: source.sha256, repository_id: mapped.canonical.repository_id, release_id: mapped.canonical.release_id, asset_id: mapped.canonical.asset_id };
  });
  return { ...original, parts };
}
async function inspectRelease(client: GitHubClient, repository: Repository, release: Release): Promise<InspectedRun> {
  const marker = receiptMarker(release); if (!marker) reject('RECEIPT_INVALID', 'The release is not a creator acceptance receipt.');
  const raw = await readReleaseRecord(client, repository, release, 'receipt.json', marker.receipt_sha256, marker.receipt_size);
  const receipt = parseRecord('acceptance-receipt', raw.bytes);
  if (receipt.id !== marker.receipt_id || receipt.run_id !== marker.run_id || receipt.repository_id !== repository.id || recordDigest(receipt) !== marker.receipt_sha256 || release.tag_name !== `contribute-receipt-${receipt.run_id}-${receipt.id}`) reject('RECEIPT_BINDING', 'The receipt does not match its creator release identity.');
  const source = object(await client.raw('GET', `/repos/${safeRepository(repository.full_name)}/releases/${release.id}`));
  if (!sameLogin(String(object(source?.author)?.login ?? ''), receipt.actor)) reject('RECEIPT_AUTHOR', 'The receipt actor differs from the creator release author.');
  const report = parseRecord('validation-report', (await readReleaseRecord(client, repository, release, 'report.json', marker.report_sha256, marker.report_size)).bytes);
  if (recordDigest(report) !== receipt.report_sha256 || marker.report_sha256 !== receipt.report_sha256 || (receipt.supersedes === null ? report.admission !== 'eligible' : report.admission === 'pending') || report.run_id !== receipt.run_id || report.repository_id !== receipt.repository_id || report.pr_number !== receipt.pr_number || report.head_sha !== receipt.head_sha || report.base_sha !== receipt.validated_base_sha || report.submission_sha256 !== receipt.submission_sha256 || report.rules_sha256 !== receipt.rules_sha256 || report.task_definition_sha256 !== receipt.task_definition_sha256) reject('ACCEPTANCE_REPORT_MISMATCH', 'The receipt does not bind an eligible initial report or an explicit final audit correction.');
  if (receipt.schema_version === 2 && (report.schema_version !== 2 || receipt.evidence_policy !== report.evidence_policy || receipt.evidence_coverage !== report.evidence_coverage || canonicalJson(receipt.limitations) !== canonicalJson(report.limitations))) reject('ACCEPTANCE_EVIDENCE_MISMATCH', 'Receipt evidence labels differ from the bound validation report.');
  if (receipt.schema_version === 1 && report.schema_version !== 1) reject('ACCEPTANCE_EVIDENCE_MISMATCH', 'A v2 report requires a v2 receipt.');
  const commit = await client.gitCommit(repository.full_name, receipt.merge_commit);
  if (commit.parents.length !== 2 || commit.parents[0] !== receipt.validated_base_sha || commit.parents[1] !== receipt.head_sha) reject('MERGE_PARENT_MISMATCH', 'The actual merge parents differ from the acceptance-time head and base.');
  const pr = object(await client.raw('GET', `/repos/${repository.full_name}/pulls/${receipt.pr_number}`));
  if (!pr || pr.merged !== true || pr.merge_commit_sha !== receipt.merge_commit || object(pr.head)?.sha !== receipt.head_sha || object(object(pr.base)?.repo)?.id !== repository.id) reject('MERGE_NOT_VERIFIED', 'The API pull request does not confirm this exact accepted merge.');
  const path = `submissions/${receipt.run_id}/submission.json`;
  const mergedBytes = await client.readFileAt(repository.full_name, receipt.merge_commit, path, 1024 * 1024), headBytes = await client.readFileAt(repository.full_name, receipt.head_sha, path, 1024 * 1024);
  if (sha256Bytes(mergedBytes) !== receipt.submission_sha256 || !mergedBytes.equals(headBytes)) reject('MERGED_MANIFEST_CHANGED', 'The merged manifest is not the exact accepted submission.');
  const submission = parseRecord('submission', mergedBytes), definitions = await loadDefinitions(client, repository.full_name, receipt.validated_base_sha, submission);
  if (report.schema_version === 2) {
    const expected = assessEvidence(definitions.task, report.findings);
    if (report.evidence_policy !== evidencePolicy(definitions.task) || report.evidence_coverage !== expected.evidence_coverage || report.admission !== expected.admission || canonicalJson(report.limitations) !== canonicalJson(expected.limitations)) reject('ACCEPTANCE_EVIDENCE_MISMATCH', 'The report evidence classification differs from the acceptance-time task policy and findings.');
  }
  // The receipt and public release marker already bind this exact report.
  // Recreate its historical rules digest from the trusted acceptance-time tree.
  const acceptedRules = report.validator_version === '1.0.0' && !definitions.task.extensions?.participation
    ? recordDigest({ validator_version: '1.0.0', project: definitions.project, task: definitions.task })
    : report.validator_version === '1.1.0' ? recordDigest({ validator_version: '1.1.0', project: definitions.project, task: definitions.task })
    : report.validator_version === VALIDATOR_VERSION ? definitions.rules_sha256 : null;
  if (acceptedRules !== receipt.rules_sha256 || recordDigest(definitions.task) !== receipt.task_definition_sha256 || submission.run_id !== receipt.run_id || receipt.canonical_artifacts.length !== submission.artifacts.length || receipt.creator_decision !== (definitions.task.kind === 'benchmark' ? 'accepted_record' : 'approved_candidate')) reject('HISTORICAL_RULES_MISMATCH', 'The receipt differs from its acceptance-time creator rules or artifact inventory.');
  for (const artifact of submission.artifacts) canonicalArtifact(submission, receipt, artifact.id);
  const originalBaselines = submission.rebuild?.mode === 'baseline_delta' ? submission.rebuild.baseline_refs : [];
  if (originalBaselines.length !== receipt.canonical_baseline_refs.length || originalBaselines.some(original => !receipt.canonical_baseline_refs.some(retained => retained.input_id === original.input_id && retained.revision === original.revision && retained.artifact.sha256 === original.artifact.sha256 && retained.artifact.size_bytes === original.artifact.size_bytes && retained.artifact.parts.every(part => part.repository_id === repository.id)))) reject('BASELINE_CUSTODY_MISSING', 'The accepted source delta lacks its creator-retained baseline.');
  return { verified: true, repository, project: definitions.project, task: definitions.task, submission, receipt, report, receipt_locator: { provider: 'github', repository_id: repository.id, release_id: release.id, asset_id: raw.asset_id } };
}
async function chooseReceipt(client: GitHubClient, repository: Repository, options: InspectOptions, all: Release[]): Promise<InspectedRun> {
  const releases = all.filter(release => receiptMarker(release)?.run_id === options.runId);
  const inspected: InspectedRun[] = []; for (const release of releases) inspected.push(await inspectRelease(client, repository, release));
  if (new Set(inspected.map(run => run.receipt.id)).size !== inspected.length) reject('RECEIPT_AMBIGUOUS', 'Multiple published releases reuse a receipt identity.');
  const superseded = new Set(inspected.flatMap(run => run.receipt.supersedes ? [run.receipt.supersedes] : []));
  for (const run of inspected) if (run.receipt.supersedes) {
    const prior = inspected.find(prior => prior.receipt.id === run.receipt.supersedes && prior.receipt.run_id === run.receipt.run_id && Date.parse(prior.receipt.accepted_at) < Date.parse(run.receipt.accepted_at));
    if (!prior || prior.receipt.head_sha !== run.receipt.head_sha || prior.receipt.submission_sha256 !== run.receipt.submission_sha256 || prior.receipt.merge_commit !== run.receipt.merge_commit || prior.receipt.creator_decision !== run.receipt.creator_decision || canonicalJson(prior.receipt.canonical_artifacts) !== canonicalJson(run.receipt.canonical_artifacts) || canonicalJson(prior.receipt.canonical_baseline_refs) !== canonicalJson(run.receipt.canonical_baseline_refs)) reject('SUPERSESSION_INVALID', 'A correction must preserve the earlier exact trial, creator decision and historical canonical custody.');
  }
  if (options.receiptId) { const exact = inspected.filter(run => run.receipt.id === options.receiptId); if (exact.length !== 1) reject('RECEIPT_NOT_FOUND', 'The exact receipt is missing or ambiguous.'); return exact[0]!; }
  const current = inspected.filter(run => !superseded.has(run.receipt.id)); if (current.length !== 1) reject('ACCEPTANCE_NOT_FOUND', 'The run has no unique published and verified acceptance receipt.'); return current[0]!;
}
export async function inspectRun(client: GitHubClient, options: InspectOptions): Promise<InspectedRun> {
  assertRunId(options.runId); const repository = await client.publicRepository(safeRepository(options.repository)); if (repository.private) reject('PUBLIC_PROJECT_REQUIRED', 'Accepted records must be publicly readable.');
  return chooseReceipt(client, repository, options, await listReceiptReleases(client, repository, false, options.runId));
}
export async function listAcceptedRuns(client: GitHubClient, options: { repository: string }): Promise<InspectedRun[]> {
  const repository = await client.publicRepository(safeRepository(options.repository)); if (repository.private) reject('PUBLIC_PROJECT_REQUIRED', 'Accepted records must be publicly readable.');
  const all = await listReceiptReleases(client, repository), ids = [...new Set(all.map(release => receiptMarker(release)!.run_id))].sort(), result: InspectedRun[] = [];
  for (const runId of ids) { assertRunId(runId); result.push(await chooseReceipt(client, repository, { repository: repository.full_name, runId }, all)); }
  return result;
}
async function downloadOne(client: GitHubClient, accepted: InspectedRun, artifactId: string, destination: string): Promise<FileDigest> {
  const artifact = canonicalArtifact(accepted.submission, accepted.receipt, artifactId);
  const directory = await mkdtemp(join(tmpdir(), 'contribute-inspect-'));
  try {
    const downloaded = await downloadArtifact(client, artifact, directory, accepted.project.limits);
    return await snapshotFile(downloaded.path, destination, { expectedSha256: artifact.sha256, expectedSizeBytes: artifact.size_bytes, maxBytes: accepted.project.limits.artifact_total_bytes });
  } finally { await rm(directory, { recursive: true, force: true }); }
}

export async function downloadCanonicalArtifact(client: GitHubClient, options: CanonicalDownloadOptions): Promise<FileDigest> {
  const accepted = await inspectRun(client, { repository: options.accepted.repository.full_name, runId: options.accepted.submission.run_id, receiptId: options.accepted.receipt.id });
  return downloadOne(client, accepted, options.artifactId, options.destination);
}

/** Resolve the current receipt once, including corrections, then verify every selected byte against it. */
export async function downloadAcceptedRun(client: GitHubClient, options: InspectOptions & { destination: string; artifactId?: string }): Promise<FileDigest | { receipt_id: string; artifacts: (FileDigest & { id: string })[] }> {
  const accepted = await inspectRun(client, options);
  if (options.artifactId !== undefined) return downloadOne(client, accepted, options.artifactId, options.destination);

  const artifacts = accepted.submission.artifacts.map(({ id }) => canonicalArtifact(accepted.submission, accepted.receipt, id));
  const temporary = await mkdtemp(join(tmpdir(), 'contribute-bundle-'));
  const outputs: (FileDigest & { id: string })[] = [];
  const directories: string[] = [];
  try {
    const files = await downloadArtifacts(client, artifacts, temporary, accepted.project.limits);
    // Publish only after all public transfers have verified. Reserve a new destination exclusively.
    await mkdir(options.destination, { mode: 0o700 }).catch((error: NodeJS.ErrnoException) => {
      if (error.code === 'EEXIST') throw new ContributeError('DESTINATION_EXISTS', 'The selected download directory already exists.', 7, 'Choose a new output directory.');
      throw error;
    });
    directories.push(options.destination);
    for (const { artifact, path } of files) {
      const directory = join(options.destination, artifact.id);
      await mkdir(directory, { mode: 0o700 });
      directories.push(directory);
      const file = await snapshotFile(path, join(directory, artifact.name), { expectedSha256: artifact.sha256, expectedSizeBytes: artifact.size_bytes, maxBytes: accepted.project.limits.artifact_total_bytes });
      outputs.push({ id: artifact.id, ...file });
    }
    return { receipt_id: accepted.receipt.id, artifacts: outputs };
  } catch (error) {
    for (const file of outputs) await unlink(file.path).catch(() => undefined);
    for (const directory of directories.reverse()) await rmdir(directory).catch(() => undefined);
    throw error;
  } finally { await rm(temporary, { recursive: true, force: true }); }
}
