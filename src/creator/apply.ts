import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { mkdir, mkdtemp, lstat, realpath, rm, unlink } from 'node:fs/promises';
import { basename, dirname, join, resolve, relative, isAbsolute, sep } from 'node:path';
import { tmpdir } from 'node:os';
import type { GitHubClient } from '../github/client.js';
import { inspectRun, downloadCanonicalArtifact } from './inspect.js';
import { parseRecord, canonicalJson } from '../contracts/index.js';
import { readBounded, resolveWithin } from '../shared/io.js';
import { extractArchive, hashFile, snapshotFile } from '../artifacts/index.js';
import { validateCandidateFiles } from '../validation/improvement.js';
import { reject } from '../validation/shared.js';
const execute = promisify(execFile);
const gitIdentityAndAuthentication = new Set([
  'GIT_AUTHOR_NAME', 'GIT_AUTHOR_EMAIL', 'GIT_AUTHOR_DATE',
  'GIT_COMMITTER_NAME', 'GIT_COMMITTER_EMAIL', 'GIT_COMMITTER_DATE',
  'GIT_ASKPASS', 'GIT_SSH', 'GIT_SSH_COMMAND', 'GIT_SSH_VARIANT',
  'GIT_SSL_CAINFO', 'GIT_SSL_CAPATH',
]);
/** Drop repository/config/pathspec/trace overrides, retaining normal user identity and transport authentication. */
function gitEnvironment(): NodeJS.ProcessEnv {
  const environment: NodeJS.ProcessEnv = {};
  for (const [name, value] of Object.entries(process.env)) if (!name.toUpperCase().startsWith('GIT_') || gitIdentityAndAuthentication.has(name.toUpperCase())) environment[name] = value;
  environment.GIT_TERMINAL_PROMPT = '0';
  return environment;
}
/** Resolve existing parent symlinks before judging whether a new destination is outside the source. */
async function newDestination(path: string): Promise<string> {
  let parent = dirname(resolve(path)); const names = [basename(resolve(path))];
  for (;;) {
    try { return join(await realpath(parent), ...names); }
    catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT' || dirname(parent) === parent) throw error;
      names.unshift(basename(parent)); parent = dirname(parent);
    }
  }
}
export interface ApplyOptions { repository: string; runId: string; sourceDirectory: string; outputDirectory: string; publish?: boolean }
export interface ApplyResult { run_id: string; worktree: string; branch: string; base_commit: string; head_sha: string; repository: string; changed_paths: string[]; pr_number: number | null; adopted: false }
/** Stage exact approved bytes in a separate worktree. Publication creates a reviewable source PR, never merges it. */
export async function applyImprovement(client: GitHubClient, options: ApplyOptions): Promise<ApplyResult> {
  const accepted = await inspectRun(client, { repository: options.repository, runId: options.runId }), policy = accepted.task.improvement;
  if (accepted.report.admission !== 'eligible' || accepted.receipt.creator_decision !== 'approved_candidate' || !policy || !accepted.submission.improvement) reject('APPROVED_CANDIDATE_REQUIRED', 'Apply requires an eligible creator-approved improvement candidate.');
  const actor = await client.user(); if (await client.permission(policy.adoption.repository, actor.login) !== 'write') reject('ADOPTION_PERMISSION', 'The current actor lacks write permission on the source repository.', 4);
  const source = await realpath(options.sourceDirectory), destination = await newDestination(options.outputDirectory);
  const inside = relative(source, destination); if (!inside || inside !== '..' && !inside.startsWith(`..${sep}`) && !isAbsolute(inside)) reject('WORKTREE_LOCATION', 'The adoption worktree must be outside the original checkout.', 7);
  try { await lstat(destination); reject('WORKTREE_EXISTS', 'Use a new path for the isolated adoption worktree.', 7); } catch (error) { if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error; }
  const temporary = await mkdtemp(join(tmpdir(), 'contribute-apply-')), hooks = join(temporary, 'empty-hooks'); await mkdir(hooks);
  const environment = gitEnvironment();
  const overrides = ['--literal-pathspecs', '-c', `core.hooksPath=${hooks}`, '-c', 'core.fsmonitor=false', '-c', 'submodule.recurse=false', '-c', 'core.autocrlf=false'];
  const git = async (cwd: string, args: string[]) => {
    try { return (await execute('git', [...overrides, ...args], { cwd, encoding: 'utf8', timeout: 120_000, maxBuffer: 4 * 1024 * 1024, env: environment })).stdout.trim(); }
    catch { reject('ADOPTION_GIT_FAILED', 'A bounded Git operation failed; the source checkout was not overwritten. Inspect the separate worktree before retrying.', 7); }
  };
  try {
    if (await realpath(await git(source, ['rev-parse', '--show-toplevel'])) !== source) reject('SOURCE_ROOT_REQUIRED', 'The source path must name the repository root.', 2);
    const originalGitDirectory = await realpath(await git(source, ['rev-parse', '--absolute-git-dir']));
    const filters = await execute('git', [...overrides, 'config', '--name-only', '--get-regexp', '^filter\\..*\\.(process|smudge|clean|required)$'], { cwd: source, encoding: 'utf8', timeout: 10_000, maxBuffer: 1024 * 1024, env: environment }).then(result => result.stdout.split(/\r?\n/).filter(Boolean)).catch(error => { if (error.code === 1) return [] as string[]; throw error; });
    for (const filter of filters) { if (!/^filter\.[A-Za-z0-9_.-]+\.(process|smudge|clean|required)$/.test(filter)) reject('GIT_FILTER_UNSAFE', 'A source filter configuration cannot be safely disabled.'); overrides.push('-c', `${filter}=${filter.endsWith('.required') ? 'false' : ''}`); }
    const head = await git(source, ['rev-parse', 'HEAD']), expectedBase = await client.branchHead(policy.adoption.repository, policy.adoption.base_branch);
    if (head !== expectedBase) reject('SOURCE_BASE_CHANGED', 'The local source HEAD differs from the current published adoption branch.', 7);
    const manifestFile = join(temporary, 'changes.json'); await downloadCanonicalArtifact(client, { accepted, artifactId: accepted.submission.improvement.change_manifest_artifact_id, destination: manifestFile });
    const manifest = parseRecord('change-manifest', await readBounded(manifestFile, 4 * 1024 * 1024));
    const candidates = accepted.submission.artifacts.filter(artifact => artifact.role === 'candidate'); if (candidates.length !== 1 || candidates[0]!.media_type !== 'application/zip') reject('CANDIDATE_ARCHIVE_REQUIRED', 'The approved improvement needs exactly one bounded candidate ZIP.');
    const archive = join(temporary, 'candidate.zip'); await downloadCanonicalArtifact(client, { accepted, artifactId: candidates[0]!.id, destination: archive });
    const candidateRoot = join(temporary, 'candidate'); await extractArchive(archive, candidateRoot, { maxArchiveBytes: accepted.project.limits.artifact_total_bytes, maxExpandedBytes: accepted.project.limits.expanded_bytes, maxEntries: accepted.project.limits.archive_entries });
    const sourceRoot = await resolveWithin(source, policy.adoption.target_root);
    for (const file of policy.baseline_files) await hashFile(await resolveWithin(sourceRoot, file.path), { expectedSha256: file.sha256 });
    await validateCandidateFiles(accepted.task, manifest, candidateRoot, sourceRoot);
    const character = accepted.task.checks.find(check => check.implementation_id === 'openpop-character-v1');
    if (character) {
      const { inspectCharacterProposal } = await import('../profiles/openpop/character.js');
      await inspectCharacterProposal({ bundleRoot: candidateRoot, baselineRoot: sourceRoot, targetId: policy.target_id, baselineDigest: policy.baseline_sha256, manifest, allowedPaths: policy.allowed_paths, baselineFiles: policy.baseline_files, destination: join(temporary, 'character-inspection'), policy: character.parameters.policy as unknown as import('../profiles/openpop/character.js').CharacterPolicy });
    }
    const branch = `contribute/apply-${accepted.submission.run_id}-${accepted.receipt.id.slice(-12)}`;
    await mkdir(dirname(destination), { recursive: true }); await git(source, ['worktree', 'add', '-b', branch, destination, head]);
    if (await realpath(await git(destination, ['rev-parse', '--show-toplevel'])) !== await realpath(destination) || await realpath(await git(destination, ['rev-parse', '--absolute-git-dir'])) === originalGitDirectory || await git(destination, ['rev-parse', 'HEAD']) !== head) reject('WORKTREE_IDENTITY', 'Git did not create an isolated worktree at the requested base.', 7);
    const targetRoot = await resolveWithin(destination, policy.adoption.target_root);
    await validateCandidateFiles(accepted.task, manifest, candidateRoot, targetRoot);
    const paths: string[] = [];
    for (const operation of manifest.operations) {
      const target = await resolveWithin(targetRoot, operation.path, operation.operation === 'add');
      if (operation.operation !== 'add') await unlink(target);
      if (operation.operation !== 'delete') { await mkdir(dirname(target), { recursive: true }); await snapshotFile(await resolveWithin(candidateRoot, operation.candidate_file), target, { expectedSha256: operation.after_sha256 }); }
      paths.push(`${policy.adoption.target_root}/${operation.path}`);
    }
    // Stage exact bytes directly: .gitattributes clean filters or line-ending rules must not rewrite them.
    for (const [index, operation] of manifest.operations.entries()) {
      const path = paths[index]!;
      if (operation.operation === 'delete') await git(destination, ['update-index', '--force-remove', '--', path]);
      else {
        const mode = operation.operation === 'replace' ? (await git(destination, ['ls-files', '--stage', '--', path])).slice(0, 6) : '100644';
        if (!['100644', '100755'].includes(mode)) reject('ADOPTION_MODE', 'The target index is not a regular file.');
        const blob = await git(destination, ['hash-object', '-w', '--no-filters', '--', path]);
        await git(destination, ['update-index', '--add', '--cacheinfo', `${mode},${blob},${path}`]);
      }
    }
    const staged = (await git(destination, ['diff', '--cached', '--name-only', '-z'])).split('\0').filter(Boolean).sort();
    if (canonicalJson(staged) !== canonicalJson([...paths].sort())) reject('ADOPTION_INDEX_CHANGED', 'The staged source change includes unexpected paths.', 7);
    await git(destination, ['commit', '-m', `Apply approved contribution ${accepted.submission.run_id}`]);
    const commit = await git(destination, ['rev-parse', 'HEAD']); let prNumber: number | null = null;
    if (options.publish) {
      if (await client.branchHead(policy.adoption.repository, policy.adoption.base_branch) !== head) reject('SOURCE_BASE_CHANGED', 'The adoption branch changed before source PR publication.', 7);
      await git(destination, ['push', `https://github.com/${policy.adoption.repository}.git`, `HEAD:refs/heads/${branch}`]);
      const repository = await client.repository(policy.adoption.repository), existing = await client.listPulls(repository.full_name, repository.owner.login, branch, policy.adoption.base_branch);
      if (existing.length > 1) reject('ADOPTION_PR_AMBIGUOUS', 'Multiple source PRs claim this exact adoption branch.', 7);
      const pr = existing[0] ?? await client.createPull(repository.full_name, `${repository.owner.login}:${branch}`, policy.adoption.base_branch, `Apply approved contribution ${accepted.submission.run_id}`, `Applies the exact creator-approved candidate from run ${accepted.submission.run_id}.\n\nBaseline and replacement hashes were checked. Adoption remains pending until this source PR is merged and evaluated.`);
      if (pr.head.sha !== commit) reject('ADOPTION_PR_CHANGED', 'The source PR does not contain the reviewed worktree commit.', 7); prNumber = pr.number;
    }
    const result: ApplyResult = { run_id: accepted.submission.run_id, worktree: destination, branch, base_commit: head, head_sha: commit, repository: policy.adoption.repository, changed_paths: paths, pr_number: prNumber, adopted: false };
    return result;
  } finally { await rm(temporary, { recursive: true, force: true }); }
}
