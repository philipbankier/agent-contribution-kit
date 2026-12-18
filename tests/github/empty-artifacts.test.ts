import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { chunkFile, reassembleParts, verifyParts, type FileDigest } from '../../src/artifacts/index.js';
import { assertRecord, DEFAULT_LIMITS, sha256Bytes } from '../../src/contracts/index.js';
import { stageArtifacts, packageIdentity } from '../../src/github/staging.js';
import { downloadArtifact } from '../../src/validation/download.js';
import { publicationPreview } from '../../src/shared/submit-preview.js';
import { FixtureClient, RUN_ID, submission } from './fixture.js';
const EMPTY = sha256Bytes('');
async function temp(t: test.TestContext) { const p = await mkdtemp(join(tmpdir(), 'empty-artifact-')); t.after(() => rm(p, { recursive: true, force: true })); return p; }
class RejectEmptyUpload extends FixtureClient {
  override async uploadAsset(repo: string, release: number, name: string, file: FileDigest, media?: string) {
    assert.ok(file.size_bytes > 0, 'zero-byte asset upload attempted'); return super.uploadAsset(repo, release, name, file, media);
  }
}
test('legacy local empty chunk preserves package identity but stages and downloads with no remote parts', async t => {
  const dir = await temp(t), source = join(dir, 'empty'); await writeFile(source, '');
  const chunked = await chunkFile(source, join(dir, 'parts'));
  assert.equal(chunked.parts.length, 1); // Keep dev.11 local packages/journals compatible.
  const artifact = { ...chunked, id: 'stderr', role: 'native-evidence', name: 'stderr.bin', media_type: 'application/octet-stream' };
  const client = new RejectEmptyUpload(), identity = packageIdentity(RUN_ID, [artifact]);
  const { artifacts: ignored, ...header } = submission();
  const preview = publicationPreview(client.canonical, 120, header, [artifact]);
  assert.equal(preview.package_sha256, identity); assert.deepEqual(preview.artifacts[0]!.parts, []);
  const options = { canonical: client.canonical, fork: client.fork, run_id: RUN_ID, artifacts: [artifact], journal_path: join(dir, 'journal.json') };
  // Simulate a dev.11 journal left by a failed zero-byte upload, with its original tag and marker.
  const draft = await client.createRelease(client.fork.full_name, `contribute-${RUN_ID}-${identity.slice(0, 16)}`, `contribute-stage-v1:${RUN_ID}:${identity}`);
  await writeFile(options.journal_path, JSON.stringify({ schema_version: 1, run_id: RUN_ID, package_sha256: identity, repository_id: client.fork.id, release_id: draft.id, completed_parts: [], cleanup_events: [] }));
  client.releaseByTag = async () => null;
  const result = await stageArtifacts(client, options);
  assert.equal(result.release.id, draft.id); assert.equal(result.package_sha256, identity); assert.equal(client.releases.size, 1);
  const remote = result.artifacts[0]!; assert.deepEqual(remote.parts, []); assert.equal(remote.size_bytes, 0); assert.equal(remote.sha256, EMPTY);
  assert.deepEqual([...client.assets.values()].map(a => a.metadata.name), ['artifact-index.json']);
  const before = client.downloads.length, downloaded = await downloadArtifact(client, remote, join(dir, 'download'), DEFAULT_LIMITS);
  assert.equal(client.downloads.length, before); assert.equal(downloaded.sha256, EMPTY); assert.equal((await readFile(downloaded.path)).length, 0);
  const again = await stageArtifacts(client, options); assert.equal(again.release.id, draft.id); assert.equal(client.uploads, 1);
});

for (const bad of [{ size_bytes: 1, sha256: sha256Bytes('x') }, { size_bytes: 0, sha256: sha256Bytes('wrong') }]) test(`partless size=${bad.size_bytes} with contradictory hash/content is rejected before staging and download`, async t => {
  const dir = await temp(t), artifact = { schema_version: 1 as const, id: 'bad', role: 'native-evidence', name: 'bad.bin', media_type: 'application/octet-stream', ...bad, parts: [] };
  const client = new RejectEmptyUpload();
  assert.throws(() => assertRecord('artifact', artifact));
  await assert.rejects(stageArtifacts(client, { canonical: client.canonical, fork: client.fork, run_id: RUN_ID, artifacts: [artifact] }));
  assert.equal(client.releases.size, 0); assert.equal(client.uploads, 0);
  await assert.rejects(downloadArtifact(client, artifact, join(dir, 'download'), DEFAULT_LIMITS));
  await assert.rejects(reassembleParts(artifact, join(dir, 'restored')));
  await assert.rejects(verifyParts([], { expectedSizeBytes: bad.size_bytes, expectedSha256: bad.sha256 }));
});

test('partless reconstruction requires an explicit valid empty identity and never overwrites', async t => {
  const dir = await temp(t); await verifyParts([], { expectedSizeBytes: 0, expectedSha256: EMPTY });
  await assert.rejects(verifyParts([]), { code: 'INTEGRITY_MISMATCH' });
  const artifact = { size_bytes: 0, sha256: EMPTY, parts: [] }, destination = join(dir, 'empty');
  assert.equal((await reassembleParts(artifact, destination)).sha256, EMPTY);
  await assert.rejects(reassembleParts(artifact, destination), { code: 'DESTINATION_EXISTS' });
});

for (const content of ['', 'nonempty']) test(`multipart artifacts with an empty chunk are rejected before upload (${content || 'all empty'})`, async t => {
  const dir = await temp(t), source = join(dir, 'empty'); await writeFile(source, '');
  const first = await chunkFile(source, join(dir, 'first'));
  await writeFile(source, content); const second = await chunkFile(source, join(dir, 'second'));
  const artifact = { id: 'malformed', role: 'native-evidence', name: 'malformed.bin', media_type: 'application/octet-stream', size_bytes: content.length, sha256: sha256Bytes(content), parts: [first.parts[0]!, { ...second.parts[0]!, index: 1 }] };
  const client = new RejectEmptyUpload();
  await assert.rejects(stageArtifacts(client, { canonical: client.canonical, fork: client.fork, run_id: RUN_ID, artifacts: [artifact] }), { code: 'EMPTY_PART' });
  assert.equal(client.uploads, 0); assert.equal(client.releases.size, 0);
});
