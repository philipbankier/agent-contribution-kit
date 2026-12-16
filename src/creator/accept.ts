import { mkdir } from 'node:fs/promises';
import { join } from 'node:path';
import { canonicalJson, parseRecord, recordDigest, sha256Bytes } from '../contracts/index.js';
import type { AcceptanceReceipt, ValidationReport } from '../contracts/types.js';
import type { GitHubClient } from '../github/client.js';
import type { Repository, TrustedContext, TrustedPolicy } from '../github/types.js';
import { assertAcceptanceConfiguration, mergeExactHead, prepareTrustedContext, resultPaths } from '../github/trusted.js';
import { hashFile } from '../artifacts/index.js';
import { writeAtomic } from '../shared/io.js';
import { validateSubmission } from '../validation/workflow.js';
import { ensureCanonicalCustody, ensureCreatorAsset, readCanonicalIndex } from '../validation/custody.js';
import { listReceiptReleases, readReleaseRecord, receiptMarker } from '../validation/releases.js';
import { removeValidationDirectory } from '../validation/download.js';
import { object, reject, safeRepository, sameLogin } from '../validation/shared.js';
import type { ValidationBundle } from '../validation/types.js';
import { inspectRun, canonicalArtifact, type InspectedRun } from './inspect.js';

export interface AcceptOptions { policy: TrustedPolicy; prNumber: number; headSha: string; decision: 'accepted_record' | 'approved_candidate'; journalDirectory: string; supersedes?: string }
async function contextForMerged(client: GitHubClient, repository: Repository, prNumber: number, head: string, actor: string): Promise<{ context: TrustedContext; merge: string }> {
  const raw = object(await client.raw('GET', `/repos/${repository.full_name}/pulls/${prNumber}`)), headRecord = object(raw?.head), base = object(raw?.base), user = object(raw?.user);
  if (!raw || raw.number !== prNumber || raw.state !== 'closed' || raw.merged !== true || base?.ref !== repository.default_branch || headRecord?.sha !== head || typeof raw.merge_commit_sha !== 'string' || !/^[a-f0-9]{40}(?:[a-f0-9]{24})?$/.test(raw.merge_commit_sha) || object(base?.repo)?.id !== repository.id || typeof raw.changed_files !== 'number' || typeof user?.login !== 'string' || typeof user.id !== 'number') reject('MERGE_NOT_VERIFIED', 'The current PR does not confirm the requested merged head.');
  const merge = await client.gitCommit(repository.full_name, raw.merge_commit_sha);
  if (merge.sha !== raw.merge_commit_sha || merge.parents.length !== 2 || merge.parents[1] !== head) reject('MERGE_PARENT_MISMATCH', 'The actual merge does not retain the requested exact head.');
  const baseSha = merge.parents[0]!, files = await client.changedFiles(repository.full_name, prNumber, raw.changed_files), result = resultPaths(files);
  if (!result) reject('SUBMISSION_PATHS', 'The merged PR is not exactly one new submission and its optional note.');
  const project = parseRecord('project', await client.readFileAt(repository.full_name, baseSha, 'project.json', 1024 * 1024));
  const bytes = await client.readFileAt(repository.full_name, merge.sha, result.submission_path, project.limits.submission_bytes), atHead = await client.readFileAt(repository.full_name, head, result.submission_path, project.limits.submission_bytes);
  if (!bytes.equals(atHead)) reject('MERGED_MANIFEST_CHANGED', 'The merged submission differs from the exact requested head.');
  const submission = parseRecord('submission', bytes, { limits: project.limits });
  if (submission.run_id !== result.run_id || !sameLogin(submission.contributor, user.login)) reject('CONTRIBUTOR_IDENTITY', 'The merged submission differs from the API author or run path.');
  // After a donor deletes its fork, both merge parents remain reachable in the creator repository.
  // This context reads those canonical Git objects and never claims the deleted fork still exists.
  const context: TrustedContext = { repository, pr: { number: prNumber, state: 'closed', merged: true, merge_commit_sha: merge.sha, user: { id: user.id, login: user.login }, head: { sha: head, ref: typeof headRecord.ref === 'string' ? headRecord.ref : 'deleted-donor-branch', repo: repository }, base: { sha: baseSha, ref: repository.default_branch, repo: repository }, changed_files: raw.changed_files }, head_sha: head, base_sha: baseSha, changed_files: files, project, route: 'submission', reviewer: actor, source_workflow_run_id: null, source_workflow_id: null, submission, submission_bytes: bytes, submission_sha256: sha256Bytes(bytes), creator_records: [] };
  return { context, merge: merge.sha };
}
function sameReportFinding(a: ValidationReport, b: ValidationReport): boolean { const { validated_at: ignoredA, ...left } = a, { validated_at: ignoredB, ...right } = b; return canonicalJson(left) === canonicalJson(right); }
type CustodyProof = Pick<AcceptanceReceipt, 'canonical_artifacts' | 'canonical_baseline_refs' | 'artifact_published_at'>;
async function publishReceipt(client: GitHubClient, repository: Repository, bundle: ValidationBundle, custody: CustodyProof, merge: string, actor: string, options: AcceptOptions): Promise<AcceptanceReceipt> {
  const submissionHash = bundle.report.submission_sha256;
  const existing = (await listReceiptReleases(client, repository, true)).filter(release => receiptMarker(release)?.run_id === bundle.submission.run_id);
  for (const release of existing) {
    const marker = receiptMarker(release)!;
    if (release.tag_name !== `contribute-receipt-${marker.run_id}-${marker.receipt_id}`)
      reject('RECEIPT_BINDING', 'The release tag differs from the receipt marker.');
    if (release.draft) {
      // The journal contains exact pre-upload record bytes, never authority to merge or admit.
      // Recover a crash between creation and either asset upload without creating a second receipt.
      for (const [name, suffix, digest, size] of [['receipt.json', '.json', marker.receipt_sha256, marker.receipt_size], ['report.json', '-report.json', marker.report_sha256, marker.report_size]] as const) {
        const present = (await client.listAssets(repository.full_name, release.id)).some(asset => asset.name === name && asset.state === 'uploaded');
        if (!present) {
          let file; try { file = await hashFile(join(options.journalDirectory, `${marker.receipt_id}${suffix}`), { expectedSha256: digest, expectedSizeBytes: size }); }
          catch { reject('RECEIPT_RECOVERY_REQUIRED', 'An incomplete receipt draft requires its original local journal; it has not been published or counted.'); }
          await ensureCreatorAsset(client, repository, release, name, file, options.journalDirectory, 'application/json');
        }
      }
    }
    const prior = parseRecord('acceptance-receipt', (await readReleaseRecord(client, repository, release, 'receipt.json', marker.receipt_sha256, marker.receipt_size, false)).bytes);
    if (prior.head_sha !== options.headSha || prior.submission_sha256 !== submissionHash || prior.merge_commit !== merge || prior.creator_decision !== options.decision || prior.supersedes !== (options.supersedes ?? null)) continue;
    const priorReport = parseRecord('validation-report', (await readReleaseRecord(client, repository, release, 'report.json', marker.report_sha256, marker.report_size, false)).bytes);
    if (!sameReportFinding(priorReport, bundle.report)) continue;
    if (prior.id !== marker.receipt_id || prior.run_id !== marker.run_id)
      reject('RECEIPT_BINDING', 'The receipt identity differs from the release marker.');
    if (release.draft) await client.publishRelease(repository.full_name, release.id, release.tag_name);
    return (await inspectRun(client, { repository: repository.full_name, runId: bundle.submission.run_id, receiptId: prior.id })).receipt;
  }
  const { validated_at: ignored, ...finding } = bundle.report;
  const id = `receipt-${recordDigest({ submission: submissionHash, head: options.headSha, merge, report: finding, decision: options.decision, supersedes: options.supersedes ?? null }).slice(0, 32)}`;
  const now = new Date().toISOString();
  const receipt: AcceptanceReceipt = { ...(bundle.report.schema_version === 2 ? { schema_version: 2 as const, evidence_policy: bundle.report.evidence_policy, evidence_coverage: bundle.report.evidence_coverage, limitations: bundle.report.limitations } : { schema_version: 1 as const }), id, run_id: bundle.submission.run_id, report_sha256: recordDigest(bundle.report), submission_sha256: submissionHash, repository_id: repository.id, pr_number: options.prNumber, head_sha: options.headSha, merge_commit: merge, validated_base_sha: bundle.report.base_sha, rules_sha256: bundle.report.rules_sha256, task_definition_sha256: bundle.report.task_definition_sha256, actor, accepted_at: now, creator_decision: options.decision, ...custody, merge_verified_at: now, supersedes: options.supersedes ?? null };
  const parsed = parseRecord('acceptance-receipt', canonicalJson(receipt));
  const receiptPath = join(options.journalDirectory, `${id}.json`), reportPath = join(options.journalDirectory, `${id}-report.json`);
  await writeAtomic(receiptPath, canonicalJson(parsed)); await writeAtomic(reportPath, canonicalJson(bundle.report));
  const receiptFile = await hashFile(receiptPath), reportFile = await hashFile(reportPath);
  const body = canonicalJson({ kind: 'contribute-acceptance-receipt', run_id: receipt.run_id, receipt_id: id, receipt_sha256: receiptFile.sha256, receipt_size: receiptFile.size_bytes, report_sha256: reportFile.sha256, report_size: reportFile.size_bytes });
  const tag = `contribute-receipt-${receipt.run_id}-${id}`;
  let release = await client.releaseByTag(repository.full_name, tag);
  if (!release) { try { release = await client.createRelease(repository.full_name, tag, body); } catch (error) { release = await client.releaseByTag(repository.full_name, tag); if (!release) throw error; } }
  if (release.tag_name !== tag || release.body !== body) reject('RECEIPT_RELEASE_COLLISION', 'The receipt release identity belongs to other bytes.');
  await ensureCreatorAsset(client, repository, release, 'receipt.json', receiptFile, options.journalDirectory, 'application/json');
  await ensureCreatorAsset(client, repository, release, 'report.json', reportFile, options.journalDirectory, 'application/json');
  if (release.draft) { try { await client.publishRelease(repository.full_name, release.id, tag); } catch (error) { const current = await client.release(repository.full_name, release.id); if (current.id !== release.id || current.tag_name !== tag || current.body !== body || current.draft || !current.published_at) throw error; } }
  return (await inspectRun(client, { repository: repository.full_name, runId: receipt.run_id, receiptId: id })).receipt;
}
/** Explicit creator decision, fresh exact-head validation, public custody, verified merge, then receipt. */
export async function acceptRun(client: GitHubClient, options: AcceptOptions): Promise<AcceptanceReceipt> {
  if (!Number.isSafeInteger(options.prNumber) || options.prNumber < 1 || !/^[a-f0-9]{40}(?:[a-f0-9]{24})?$/.test(options.headSha) || !['accepted_record', 'approved_candidate'].includes(options.decision)) reject('ACCEPT_OPTIONS', 'Acceptance requires an exact PR head and explicit creator decision.', 2);
  const repository = await client.repository(safeRepository(options.policy.repository)), actor = await client.user();
  if (repository.private || await client.permission(repository.full_name, actor.login) !== 'write') reject('CREATOR_PERMISSION', 'Acceptance requires current creator repository write permission.', 4);
  await assertAcceptanceConfiguration(client, repository, options.policy, options.prNumber); await mkdir(options.journalDirectory, { recursive: true, mode: 0o700 });
  let context: TrustedContext, merged: string | null = null, bundle: ValidationBundle | undefined;
  const pr = object(await client.raw('GET', `/repos/${repository.full_name}/pulls/${options.prNumber}`));
  if (pr?.merged === true) { const recovered = await contextForMerged(client, repository, options.prNumber, options.headSha, actor.login); context = recovered.context; merged = recovered.merge; }
  else context = await prepareTrustedContext(client, options.policy, { kind: 'local', pr_number: options.prNumber, head_sha: options.headSha });
  if (!context.submission || !context.submission_sha256) reject('SUBMISSION_REQUIRED', 'Acceptance requires one submission PR.');
  if (merged && !options.supersedes) {
    const releases = await listReceiptReleases(client, repository);
    if (releases.some(release => receiptMarker(release)?.run_id === context.submission!.run_id)) {
      const accepted = await inspectRun(client, { repository: repository.full_name, runId: context.submission.run_id });
      if (accepted.receipt.head_sha !== options.headSha || accepted.receipt.creator_decision !== options.decision) reject('ACCEPTANCE_CONFLICT', 'This run already has another accepted head or creator decision.');
      return accepted.receipt;
    }
  }
  let correction: InspectedRun | undefined;
  if (options.supersedes) {
    if (!merged) reject('AUDIT_REQUIRES_ACCEPTANCE', 'A correction can only supersede a previously accepted merged trial.');
    correction = await inspectRun(client, { repository: repository.full_name, runId: context.submission.run_id });
    if (correction.receipt.supersedes === options.supersedes && correction.receipt.head_sha === options.headSha && correction.receipt.creator_decision === options.decision) return correction.receipt;
    if (correction.receipt.id !== options.supersedes || correction.receipt.head_sha !== options.headSha || correction.receipt.creator_decision !== options.decision) reject('AUDIT_SUPERSESSION_CHANGED', 'A correction must supersede the current receipt for the same exact head and historical creator decision.');
  }
  try {
    let canonical: Map<string, import('../contracts/types.js').ArtifactV1> | undefined;
    if (correction) canonical = new Map(correction.submission.artifacts.map(artifact => [artifact.id, canonicalArtifact(correction.submission, correction.receipt, artifact.id)]));
    else if (merged) { const prior = await readCanonicalIndex(client, repository, context.submission, context.project, context.submission_sha256); canonical = new Map(prior.index.artifacts.map(artifact => [artifact.id, artifact])); }
    bundle = await validateSubmission(context, client, { workspace: options.journalDirectory, ...(canonical ? { canonicalArtifacts: canonical } : {}), merged: merged !== null });
    if (!correction && bundle.report.admission !== 'eligible') reject('ADMISSION_REQUIRED', 'The independently revalidated submission is not eligible for acceptance.');
    if (options.decision !== (bundle.task.kind === 'benchmark' ? 'accepted_record' : 'approved_candidate')) reject('CREATOR_DECISION_MISMATCH', 'The selected creator decision does not match this task kind.');
    if (!correction && options.decision === 'approved_candidate' && !bundle.report.checks.some(check => check.id === 'candidate-integrity' && check.status === 'pass')) reject('CANDIDATE_INTEGRITY_REQUIRED', 'A candidate cannot be approved without valid exact replacement bytes, scope and baseline hashes.');
    if (correction) {
      const latest = await inspectRun(client, { repository: repository.full_name, runId: context.submission.run_id });
      if (latest.receipt.id !== correction.receipt.id) reject('AUDIT_SUPERSESSION_CHANGED', 'A concurrent correction changed the current receipt.');
      return await publishReceipt(client, repository, bundle, { canonical_artifacts: correction.receipt.canonical_artifacts, canonical_baseline_refs: correction.receipt.canonical_baseline_refs, artifact_published_at: correction.receipt.artifact_published_at }, merged!, actor.login, options);
    }
    const custody = await ensureCanonicalCustody(client, repository, bundle, context.submission_sha256, join(options.journalDirectory, `custody-${context.submission_sha256}`));
    await writeAtomic(join(options.journalDirectory, 'acceptance.json'), canonicalJson({ run_id: bundle.submission.run_id, pr_number: options.prNumber, head_sha: options.headSha, base_sha: context.base_sha, submission_sha256: context.submission_sha256, phase: 'custody-published', artifact_release_id: custody.release.id }));
    if (!merged) {
      const result = await mergeExactHead(client, context, options.policy); merged = result.merge_commit;
      // Re-read actual merge facts even after a reported successful merge. A final-window base race requires new validation.
      const actual = await contextForMerged(client, repository, options.prNumber, options.headSha, actor.login);
      if (actual.merge !== merged) reject('MERGE_CHANGED', 'The merged PR changed before receipt publication.');
      if (!result.verified || actual.context.base_sha !== context.base_sha) {
        const previous = bundle; context = actual.context;
        bundle = await validateSubmission(context, client, { workspace: options.journalDirectory, canonicalArtifacts: new Map(custody.index.artifacts.map(artifact => [artifact.id, artifact])), merged: true });
        await removeValidationDirectory(previous.directory);
        if (bundle.report.admission !== 'eligible') reject('POST_MERGE_REVALIDATION', 'The actual merge used changed rules and did not pass revalidation. No acceptance receipt was issued.');
      }
    }
    return await publishReceipt(client, repository, bundle, { canonical_artifacts: custody.canonical_artifacts, canonical_baseline_refs: custody.canonical_baseline_refs, artifact_published_at: custody.release.published_at! }, merged, actor.login, options);
  } finally { if (bundle) await removeValidationDirectory(bundle.directory); }
}
