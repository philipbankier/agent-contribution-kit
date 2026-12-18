import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { chunkFile, type FileDigest } from '../../src/artifacts/index.js';
import { GitHubClient } from '../../src/github/client.js';
import { GitHubError } from '../../src/github/errors.js';
import { stageArtifacts, packageIdentity } from '../../src/github/staging.js';
import { FixtureClient, RUN_ID, clone } from './fixture.js';

/** GitHub's tag endpoint hides drafts, including drafts owned by the caller. */
class DraftClient extends FixtureClient {
  failUpload = 0; attempts = 0;
  override async releaseByTag(repo: string, tag: string) { const release = await super.releaseByTag(repo, tag); return release?.draft ? null : release; }
  override async uploadAsset(repo: string, release: number, name: string, file: FileDigest, media?: string) {
    this.attempts++;
    if (this.attempts === this.failUpload) throw new GitHubError(400, 'GITHUB_REQUEST_FAILED');
    assert.ok(file.size_bytes > 0, 'GitHub refuses zero-byte assets');
    return super.uploadAsset(repo, release, name, file, media);
  }
}
async function setup(t: test.TestContext) {
  const directory = await mkdtemp(join(tmpdir(), 'draft-retry-')); t.after(() => rm(directory, { recursive: true, force: true }));
  const source = join(directory, 'source'); await writeFile(source, 'twelve-bytes');
  const chunks = await chunkFile(source, join(directory, 'chunks'), { partSizeBytes: 4 });
  const artifact = { id: 'evidence', role: 'native-evidence', name: 'evidence.bin', media_type: 'application/octet-stream', ...chunks };
  const client = new DraftClient();
  return { directory, client, options: { canonical: client.canonical, fork: client.fork, run_id: RUN_ID, artifacts: [artifact], journal_path: join(directory, 'journal.json') } };
}

test('failed second upload resumes its journaled draft and verified first part, despite a duplicate draft', async t => {
  const { client, options } = await setup(t); client.failUpload = 2;
  await assert.rejects(stageArtifacts(client, options), { code: 'GITHUB_REQUEST_FAILED' });
  const saved = JSON.parse(await readFile(options.journal_path, 'utf8')), first = [...client.assets.keys()][0]!;
  const original = client.releases.get(saved.release_id)!;
  const duplicate = await client.createRelease(client.fork.full_name, original.tag_name, original.body);
  const result = await stageArtifacts(client, options);
  assert.equal(result.release.id, saved.release_id); assert.equal(client.releases.size, 2);
  assert.equal(result.artifacts[0]!.parts[0]!.asset_id, first);
  assert.equal(client.uploads, options.artifacts[0]!.parts.length + 1);
  assert.deepEqual(client.releases.get(duplicate.id), duplicate); assert.deepEqual(client.deletions, []);
});

test('first upload failure without a journal reuses the unique draft by tag and marker', async t => {
  const { client, options } = await setup(t); client.failUpload = 1;
  await assert.rejects(stageArtifacts(client, options));
  await assert.rejects(readFile(options.journal_path), { code: 'ENOENT' });
  const draft = [...client.releases.values()][0]!;
  assert.equal(draft.body, `contribute-stage-v1:${RUN_ID}:${packageIdentity(RUN_ID, options.artifacts)}`);
  assert.equal((await stageArtifacts(client, options)).release.id, draft.id); assert.equal(client.releases.size, 1);
});

test('lost draft-create response recovers the unique tag and marker through authenticated listing', async t => {
  const { client, options } = await setup(t); client.loseCreateResponse = true;
  const result = await stageArtifacts(client, options); assert.equal(client.releases.size, 1); assert.equal(result.release.draft, false);
});

test('retry without a journal finds its unpublished draft rather than creating another', async t => {
  const { client, options: { journal_path: ignored, ...options } } = await setup(t); client.failUpload = 2;
  await assert.rejects(stageArtifacts(client, options)); const original = [...client.releases.keys()][0];
  assert.equal((await stageArtifacts(client, options)).release.id, original); assert.equal(client.releases.size, 1);
});

test('ambiguous drafts without a journal are rejected without uploads, creation or deletion', async t => {
  const { client, options: { journal_path: ignored, ...options } } = await setup(t); client.failUpload = 1;
  await assert.rejects(stageArtifacts(client, options)); const original = [...client.releases.values()][0]!;
  await client.createRelease(client.fork.full_name, original.tag_name, original.body);
  await assert.rejects(stageArtifacts(client, options), { code: 'RELEASE_COLLISION' });
  assert.equal(client.releases.size, 2); assert.equal(client.uploads, 0); assert.deepEqual(client.deletions, []);
});

for (const field of ['run_id', 'package_sha256', 'repository_id', 'release_id'] as const) test(`mismatched journal ${field} cannot create a replacement release`, async t => {
  const { client, options } = await setup(t); client.failUpload = 2; await assert.rejects(stageArtifacts(client, options));
  const saved = JSON.parse(await readFile(options.journal_path, 'utf8'));
  saved[field] = field === 'repository_id' ? 999 : field === 'release_id' ? 0 : 'wrong';
  await writeFile(options.journal_path, JSON.stringify(saved));
  await assert.rejects(stageArtifacts(client, options), { code: 'JOURNAL_IDENTITY' }); assert.equal(client.releases.size, 1); assert.equal(client.uploads, 1);
});

for (const field of ['tag_name', 'body', 'id'] as const) test(`journal lookup rechecks the release ${field}`, async t => {
  const { client, options } = await setup(t); client.failUpload = 2; await assert.rejects(stageArtifacts(client, options));
  const release = [...client.releases.values()][0]!;
  if (field === 'id') release.id++; else release[field] = 'different';
  await assert.rejects(stageArtifacts(client, options), { code: field === 'id' ? 'JOURNAL_IDENTITY' : 'RELEASE_COLLISION' });
  assert.equal(client.releases.size, 1); assert.equal(client.uploads, 1);
});

test('a deleted journaled release fails rather than creating another draft', async t => {
  const { client, options } = await setup(t); client.failUpload = 2; await assert.rejects(stageArtifacts(client, options));
  client.releases.clear(); await assert.rejects(stageArtifacts(client, options), { status: 404 }); assert.equal(client.releases.size, 0);
});

test('authenticated release listing includes page-two drafts and refuses a truncated inventory', async () => {
  const fixture = new FixtureClient(), draft = await fixture.createRelease('donor/example', 'tag', 'marker');
  const pages: number[] = [];
  const client = new GitHubClient({
    json: async (_method, path, _body, options) => {
      assert.notEqual(options?.anonymous, true); const page = Number(new URL('https://api.github.com' + path).searchParams.get('page')); pages.push(page);
      return page === 1 ? Array.from({ length: 100 }, (_, id) => ({ ...draft, id: id + 1, tag_name: 'other-' + id })) : page === 2 ? [draft] : [];
    }, upload: async () => { throw new Error('no upload'); }, download: async () => { throw new Error('no download'); }
  });
  assert.equal((await client.listReleases('donor/example')).at(-1)!.tag_name, 'tag'); assert.deepEqual(pages, [1, 2]);
  client.api.json = async () => Array.from({ length: 100 }, () => clone(draft));
  await assert.rejects(client.listReleases('donor/example'), { code: 'RELEASE_LIMIT' });
});
