import { mkdtemp, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { canonicalJson, parseRecord, recordDigest, sha256Bytes } from '../contracts/index.js';
import type { EvaluationV1 } from '../contracts/types.js';
import { GitHubError } from '../github/errors.js';
import type { GitHubClient } from '../github/client.js';
import { readBounded } from '../shared/io.js';
import { extractArchive } from '../artifacts/index.js';
import { validateCandidateFiles } from '../validation/improvement.js';
import { object, reject, sameLogin } from '../validation/shared.js';
import { inspectRun, downloadCanonicalArtifact, type InspectedRun } from './inspect.js';

export interface EvaluateOptions { repository: string; runId: string; evaluation: EvaluationV1; publish?: boolean }
export interface EvaluateResult { evaluation: EvaluationV1; pr_number: number | null; head_sha: string | null }
/** Adoption means these exact approved bytes were merged in the published source project. */
async function verifyAdoption(client: GitHubClient, accepted: InspectedRun, evaluation: EvaluationV1): Promise<void> {
  const adoption = evaluation.adoption, policy = accepted.task.improvement;
  if (!adoption || !policy || accepted.receipt.creator_decision !== 'approved_candidate' || accepted.report.admission !== 'eligible' || !accepted.submission.improvement || adoption.repository !== policy.adoption.repository) reject('ADOPTION_NOT_APPROVED', 'Adoption requires the current eligible approved candidate and its published source repository.');
  const repository = await client.repository(adoption.repository), commit = await client.gitCommit(repository.full_name, adoption.commit);
  if (commit.parents.length !== 2 || adoption.source_revision !== commit.parents[0]) reject('ADOPTION_MERGE_REQUIRED', 'Adoption requires an actual two-parent source merge and its exact prior base SHA.');
  const related = await client.raw('GET', `/repos/${repository.full_name}/commits/${adoption.commit}/pulls?per_page=100`);
  if (!Array.isArray(related) || related.length >= 100) reject('ADOPTION_PR_AMBIGUOUS', 'The source merge has no bounded unique PR association.');
  const candidates = related.map(object).filter(pr => pr?.merged_at && pr.merge_commit_sha === adoption.commit);
  if (candidates.length !== 1 || !Number.isSafeInteger(candidates[0]!.number)) reject('ADOPTION_PR_REQUIRED', 'The source commit is not associated with one actually merged source PR.');
  const pr = object(await client.raw('GET', `/repos/${repository.full_name}/pulls/${candidates[0]!.number}`));
  if (!pr || pr.merged !== true || pr.merge_commit_sha !== commit.sha || object(pr.head)?.sha !== commit.parents[1] || object(pr.base)?.ref !== policy.adoption.base_branch || object(object(pr.base)?.repo)?.id !== repository.id || typeof pr.changed_files !== 'number') reject('ADOPTION_PR_CHANGED', 'The source PR does not confirm the exact target merge.');
  const temporary = await mkdtemp(join(tmpdir(), 'contribute-evaluation-'));
  try {
    const manifestPath = join(temporary, 'changes.json'); await downloadCanonicalArtifact(client, { accepted, artifactId: accepted.submission.improvement.change_manifest_artifact_id, destination: manifestPath });
    const manifest = parseRecord('change-manifest', await readBounded(manifestPath, 4 * 1024 * 1024));
    const candidate = accepted.submission.artifacts.filter(artifact => artifact.role === 'candidate');
    if (candidate.length !== 1 || candidate[0]!.media_type !== 'application/zip') reject('CANDIDATE_ARCHIVE_REQUIRED', 'The approved candidate needs one exact bounded ZIP.');
    const archive = join(temporary, 'candidate.zip'); await downloadCanonicalArtifact(client, { accepted, artifactId: candidate[0]!.id, destination: archive });
    const directory = join(temporary, 'candidate'); await extractArchive(archive, directory, { maxArchiveBytes: accepted.project.limits.artifact_total_bytes, maxEntries: accepted.project.limits.archive_entries, maxExpandedBytes: accepted.project.limits.expanded_bytes });
    await validateCandidateFiles(accepted.task, manifest, directory);
    const changed = await client.changedFiles(repository.full_name, Number(pr.number), pr.changed_files);
    const paths = manifest.operations.map(operation => `${policy.adoption.target_root}/${operation.path}`);
    if (changed.length !== paths.length || changed.some(file => !paths.includes(file.filename) || file.previous_filename !== null)) reject('ADOPTION_SCOPE', 'The source merge changes paths beyond the exact reviewed candidate.');
    const maxFile = Math.min(accepted.project.limits.expanded_bytes, 16 * 1024 * 1024);
    async function bytesAt(revision: string, path: string): Promise<Buffer | null> { try { return await client.readFileAt(repository.full_name, revision, path, maxFile); } catch (error) { if (error instanceof GitHubError && error.status === 404) return null; throw error; } }
    for (const operation of manifest.operations) {
      const path = `${policy.adoption.target_root}/${operation.path}`, before = await bytesAt(commit.parents[0]!, path), after = await bytesAt(commit.sha, path);
      if (operation.operation === 'add' ? before !== null : before === null || sha256Bytes(before) !== operation.before_sha256) reject('ADOPTION_BASELINE_CHANGED', 'The actual source merge did not start from the reviewed before-hashes.');
      if (operation.operation === 'delete' ? after !== null : after === null || sha256Bytes(after) !== operation.after_sha256) reject('ADOPTION_BYTES_CHANGED', 'The actual source merge differs from the exact approved replacement bytes.');
    }
  } finally { await rm(temporary, { recursive: true, force: true }); }
}
/** Reusable publication/workflow proof. Creator-data author authorization remains the caller's separate responsibility. */
export async function verifyEvaluation(client: GitHubClient, options: { repository: string; runId: string; evaluation: EvaluationV1 }): Promise<EvaluationV1> {
  const evaluation = parseRecord('evaluation', canonicalJson(options.evaluation));
  const accepted = await inspectRun(client, { repository: options.repository, runId: options.runId });
  if (evaluation.run_id !== accepted.submission.run_id || !accepted.submission.artifacts.some(artifact => artifact.sha256 === evaluation.artifact_sha256) || evaluation.findings.some(finding => finding.artifact_sha256 !== null && !accepted.submission.artifacts.some(artifact => artifact.sha256 === finding.artifact_sha256))) reject('EVALUATION_ARTIFACT', 'The evaluation must reference the exact accepted artifact bytes.');
  if (Date.parse(evaluation.evaluated_at) > Date.now() + 60_000) reject('EVALUATION_TIME', 'An evaluation cannot claim a future review.');
  if (accepted.task.kind === 'benchmark' && ['approved_candidate', 'adopted'].includes(evaluation.creator_decision)) reject('EVALUATION_DECISION', 'A benchmark evaluation cannot claim source adoption.');
  if (evaluation.creator_decision === 'adopted') await verifyAdoption(client, accepted, evaluation);
  return evaluation;
}
/** Validate an independent quality decision; publication opens a creator-data PR and never auto-merges it. */
export async function evaluateRun(client: GitHubClient, options: EvaluateOptions): Promise<EvaluateResult> {
  const accepted = await inspectRun(client, { repository: options.repository, runId: options.runId }), actor = await client.user();
  if (await client.permission(accepted.repository.full_name, actor.login) !== 'write' || !sameLogin(actor.login, options.evaluation.reviewer)) reject('EVALUATOR_PERMISSION', 'The named evaluator must have current creator repository write permission.', 4);
  const evaluation = await verifyEvaluation(client, options);
  if (!options.publish) return { evaluation, pr_number: null, head_sha: null };
  const repository = accepted.repository, base = await client.branchHead(repository.full_name, repository.default_branch), path = `evaluations/${evaluation.id}.json`, bytes = Buffer.from(canonicalJson(evaluation));
  try { const existing = await client.readFileAt(repository.full_name, base, path, 1024 * 1024); if (!existing.equals(bytes)) reject('EVALUATION_ID_EXISTS', 'An existing evaluation ID has different bytes; publish a new record ID.'); return { evaluation, pr_number: null, head_sha: base }; }
  catch (error) { if (!(error instanceof GitHubError) || error.status !== 404) throw error; }
  const branch = `contribute/evaluation-${evaluation.id}-${recordDigest(evaluation).slice(0, 16)}`;
  let head = await client.getRef(repository.full_name, branch);
  if (head) {
    const old = await client.readFileAt(repository.full_name, head, path, 1024 * 1024), commit = await client.gitCommit(repository.full_name, head);
    if (!old.equals(bytes) || commit.parents.length !== 1 || commit.parents[0] !== base) reject('EVALUATION_BRANCH_CHANGED', 'The existing evaluation branch differs or its base changed; review it before retrying.');
  } else {
    const parent = await client.gitCommit(repository.full_name, base), blob = await client.createBlob(repository.full_name, bytes), tree = await client.createTree(repository.full_name, parent.tree_sha, [{ path, sha: blob }]);
    head = await client.createCommit(repository.full_name, tree, [base], `Record evaluation ${evaluation.id}`);
    if (await client.branchHead(repository.full_name, repository.default_branch) !== base) reject('EVALUATION_BASE_CHANGED', 'The creator branch changed before publication; retry against the current base.');
    try { await client.createRef(repository.full_name, branch, head); } catch (error) { if (await client.getRef(repository.full_name, branch) !== head) throw error; }
  }
  const pulls = await client.listPulls(repository.full_name, repository.owner.login, branch, repository.default_branch);
  if (pulls.length > 1) reject('EVALUATION_PR_AMBIGUOUS', 'Multiple PRs claim the same evaluation branch.');
  const pr = pulls[0] ?? await client.createPull(repository.full_name, `${repository.owner.login}:${branch}`, repository.default_branch, `Record evaluation ${evaluation.id}`, `Independent evaluation for run ${evaluation.run_id}.\n\nThis creator data record does not alter trial admission. Source adoption is reported only when the exact source merge was verified.`);
  if (pr.head.sha !== head) reject('EVALUATION_PR_CHANGED', 'The evaluation PR head changed.');
  return { evaluation, pr_number: pr.number, head_sha: head };
}
