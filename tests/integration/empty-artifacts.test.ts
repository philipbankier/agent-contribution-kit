/** Synthetic files and in-memory GitHub only: no agent inference or real contribution. */
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, realpath, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { spawnSync } from 'node:child_process';
import { project, task, SEED } from '../../fixtures/contracts/builders.js';
import { assertRecord, canonicalJson, sha256Bytes } from '../../src/contracts/index.js';
import { planProjectInitialization, applyProjectInitialization } from '../../src/creator/init.js';
import { prepareRun, startRun, setRunOutcome, sealRun } from '../../src/core/index.js';
import { packageRun, submitPackage, validateLocalPackage, previewSubmission } from '../../src/shared/package.js';
import { prepareTrustedContext } from '../../src/github/trusted.js';
import { validateForWorkflow } from '../../src/validation/workflow.js';
import { downloadArtifact } from '../../src/validation/download.js';
import { acceptRun } from '../../src/creator/accept.js';
import { inspectRun, downloadCanonicalArtifact } from '../../src/creator/inspect.js';
import { publishSite } from '../../src/site/publish.js';
import { GitHubError } from '../../src/github/errors.js';
import type { FileDigest } from '../../src/artifacts/index.js';
import { policy } from '../github/fixture.js';
import { pin } from '../site/fixtures.js';
import { NativeFixtureClient, IntegratedProvider } from './fixture.js';
const EMPTY = sha256Bytes('');
class GitHubDraftProvider extends IntegratedProvider {
  failUpload = 0; uploadAttempts = 0;
  override async releaseByTag(repo: string, tag: string) { const r = await super.releaseByTag(repo, tag); return r?.draft ? null : r; }
  override async uploadAsset(repo: string, release: number, name: string, file: FileDigest, media?: string) {
    assert.ok(file.size_bytes > 0, 'GitHub refuses empty asset uploads in staging and creator custody');
    if (++this.uploadAttempts === this.failUpload) throw new GitHubError(400, 'GITHUB_REQUEST_FAILED');
    return super.uploadAsset(repo, release, name, file, media);
  }
}
async function setup(t: test.TestContext, reviewed: boolean) {
  const directory = await mkdtemp(join(await realpath(tmpdir()), 'empty-lifecycle-')); t.after(() => rm(directory, { recursive: true, force: true }));
  const definition = task(), p = project(), local = join(directory, 'project');
  if (reviewed) definition.extensions = { evidence_policy: 'reviewed' };
  definition.prerequisites.platforms = [{ os: process.platform as 'linux' | 'darwin' | 'win32', arch: process.arch as 'x64' | 'arm64' }];
  const plan = await planProjectInitialization({ directory: local, project: p, tasks: [{ path: p.tasks[0]!, definition, seed: SEED }], toolchain: pin, policy, readiness: { redistribution_confirmed: true, evaluation_owner: 'creator', storage_budget_bytes: p.limits.artifact_total_bytes, resource_readiness: 'engineering_allowance', notes: 'Synthetic zero-byte regression only.', baseline_custody: 'full_source' } });
  await applyProjectInitialization(plan, { expected_plan_sha256: plan.plan_sha256 });
  const adapter = new NativeFixtureClient();
  const run = await prepareRun({ projectDirectory: local, taskDirectory: join(local, 'tasks/small-trial/v1'), task: definition, adapter, configuration: { model: 'example-model', effort: null }, accessMode: 'workspace', workspaceRoot: join(directory, 'workspaces'), acknowledgedHumanSteps: true });
  await startRun({ runDirectory: run.run_directory, adapter });
  await setRunOutcome(run.run_directory, { status: 'failed', terminal_reason: 'completed', missing_deliverables: [{ role: 'output', reason: 'failed' }], observed_violations: [] });
  await sealRun({ runDirectory: run.run_directory, artifactPaths: [] });
  const packageDirectory = join(directory, 'package'), bundle = await packageRun({ runDirectory: run.run_directory, outputDirectory: packageDirectory, reviewed: true });
  const empty = bundle.artifacts.find(a => a.size_bytes === 0 && a.role === 'native-evidence'); assert.ok(empty, 'fixture must contain the native empty stderr artifact');
  const client = new GitHubDraftProvider(); client.pr.head.ref = `contributions/${run.run_id}`;
  client.files = [{ filename: `submissions/${run.run_id}/submission.json`, status: 'added', previous_filename: null, sha: client.pr.head.sha }];
  await client.loadProject(local, ['project.json', 'tasks/small-trial/v1/task.json', 'tasks/small-trial/v1/seed.txt', '.github/contribute/toolchain.json']);
  return { directory, bundle, client, run, packageDirectory, empty, adapter };
}
for (const reviewed of [false, true]) {
  const version = reviewed ? 2 : 1;
  test(`v${version} empty native evidence survives check, failed-submit retry, validation, acceptance and canonical download`, async t => {
    const f = await setup(t, reviewed), verdict = await validateLocalPackage(f.bundle, 'donor');
    assert.deepEqual(verdict.gaps, []); assert.deepEqual(verdict.ineligible, []);
    const command = spawnSync(process.execPath, ['dist/src/cli.js', 'check-package', '--package', f.packageDirectory], { encoding: 'utf8' });
    assert.equal(command.status, 0, command.stderr + command.stdout);
    const preview = await previewSubmission(f.client, { packageDirectory: f.packageDirectory });
    assert.deepEqual(preview.artifacts.find(a => a.id === f.empty.id)!.parts, []);
    f.client.failUpload = 2;
    await assert.rejects(submitPackage(f.client, { packageDirectory: f.packageDirectory, reviewSha256: preview.review_sha256 }), { code: 'GITHUB_REQUEST_FAILED' });
    const releaseId = [...f.client.releases.keys()][0]!; assert.equal(f.client.releases.size, 1);
    const submitted = await submitPackage(f.client, { packageDirectory: f.packageDirectory, reviewSha256: preview.review_sha256 });
    assert.equal(f.client.releases.size, 1); assert.equal([...f.client.releases.keys()][0], releaseId); assert.equal(f.client.pullCreations, 1);
    f.client.userLogin = 'creator';
    const context = await prepareTrustedContext(f.client, policy, { kind: 'local', pr_number: submitted.pr_number, head_sha: submitted.head_sha });
    assert.equal(context.submission!.schema_version, version);
    const remote = context.submission!.artifacts.find(a => a.id === f.empty.id)!;
    assert.deepEqual(remote.parts, []); assert.equal(remote.size_bytes, 0); assert.equal(remote.sha256, EMPTY);
    assert.equal((await validateForWorkflow(context, f.client)).admission, 'eligible');
    const receipt = await acceptRun(f.client, { policy, prNumber: submitted.pr_number, headSha: submitted.head_sha, decision: 'accepted_record', journalDirectory: join(f.directory, 'custody') });
    assert.equal(receipt.schema_version, version); assert.deepEqual(receipt.canonical_artifacts.find(a => a.artifact_id === f.empty.id)!.parts, []);
    const accepted = await inspectRun(f.client, { repository: policy.repository, runId: f.run.run_id });
    const result = await downloadCanonicalArtifact(f.client, { accepted, artifactId: f.empty.id, destination: join(f.directory, 'restored-empty.bin') });
    assert.equal(result.sha256, EMPTY); assert.equal(result.size_bytes, 0); assert.equal((await readFile(result.path)).length, 0);
    const site = await publishSite(f.client, { repository: policy.repository, out_directory: join(f.directory, 'site') });
    const data = JSON.parse(await readFile(site.results_path, 'utf8'));
    assert.deepEqual(data.runs[0].receipt.canonical_artifacts.find((a: { artifact_id: string }) => a.artifact_id === f.empty.id).parts, []);
    assert.ok([...f.client.assets.values()].every(a => a.bytes.length > 0)); assert.equal(f.adapter.launches, 1);
    for (const bad of [{ size_bytes: 1, sha256: sha256Bytes('x') }, { size_bytes: 0, sha256: sha256Bytes('wrong') }]) {
      const forged = structuredClone(receipt), mapping = forged.canonical_artifacts.find(a => a.artifact_id === f.empty.id)!;
      Object.assign(mapping, bad); assert.throws(() => assertRecord('acceptance-receipt', forged));
    }
  });
  for (const bad of [{ size_bytes: 1, sha256: sha256Bytes('x') }, { size_bytes: 0, sha256: sha256Bytes('wrong') }]) test(`v${version} partless size=${bad.size_bytes} malformed evidence cannot pass local check, validation, acceptance or download`, async t => {
    const f = await setup(t, reviewed), corrupted = structuredClone(f.bundle);
    Object.assign(corrupted.artifacts.find(a => a.id === f.empty.id)!, bad, { parts: [] });
    await assert.rejects(validateLocalPackage(corrupted, 'donor'));
    await writeFile(join(f.packageDirectory, 'package.json'), canonicalJson(corrupted));
    const check = spawnSync(process.execPath, ['dist/src/cli.js', 'check-package', '--package', f.packageDirectory], { encoding: 'utf8' });
    assert.notEqual(check.status, 0); assert.match(check.stdout + check.stderr, /An artifact differs from the reviewed export/);
    await writeFile(join(f.packageDirectory, 'package.json'), canonicalJson(f.bundle));
    const preview = await previewSubmission(f.client, { packageDirectory: f.packageDirectory });
    const submitted = await submitPackage(f.client, { packageDirectory: f.packageDirectory, reviewSha256: preview.review_sha256 }); f.client.userLogin = 'creator';
    const context = await prepareTrustedContext(f.client, policy, { kind: 'local', pr_number: submitted.pr_number, head_sha: submitted.head_sha });
    const forged = structuredClone(context.submission!), artifact = forged.artifacts.find(a => a.id === f.empty.id)!;
    Object.assign(artifact, bad); assert.deepEqual(artifact.parts, []);
    const bytes = Buffer.from(canonicalJson(forged));
    f.client.commitFiles.get(submitted.head_sha)!.set(`submissions/${f.run.run_id}/submission.json`, bytes);
    const forgedContext = { ...context, submission: forged, submission_bytes: bytes, submission_sha256: sha256Bytes(bytes) };
    const releases = f.client.releases.size, uploads = f.client.uploads;
    await assert.rejects(validateForWorkflow(forgedContext, f.client));
    await assert.rejects(acceptRun(f.client, { policy, prNumber: submitted.pr_number, headSha: submitted.head_sha, decision: 'accepted_record', journalDirectory: join(f.directory, 'custody') }));
    await assert.rejects(downloadArtifact(f.client, artifact, join(f.directory, 'invalid-download'), f.bundle.project.limits));
    assert.equal(f.client.pr.merged, false); assert.equal(f.client.releases.size, releases); assert.equal(f.client.uploads, uploads);
  });
}
