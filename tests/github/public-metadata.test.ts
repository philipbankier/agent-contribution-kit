import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { GitHubClient, GitHubRestApi, downloadPublicArtifactPart, optionalGithubCliSessionToken } from '../../src/github/index.js';
import { ContributeError } from '../../src/shared/errors.js';
import type { WireRequest, WireResponse } from '../../src/github/types.js';
import { readReleaseRecord } from '../../src/validation/releases.js';
import { hashFile } from '../../src/artifacts/index.js';
import { hash } from './fixture.js';
import { PublicReads } from '../../src/github/public-reads.js';

function response(status: number, value: unknown, headers: Record<string,string> = {}): WireResponse {
  const bytes = Buffer.isBuffer(value) ? value : Buffer.from(JSON.stringify(value));
  return { status, headers, body: (async function*() { yield bytes; })(), cancel() {} };
}
async function setup(t: { after(fn: () => Promise<void>): void }, signedIn = true) {
  const directory = await mkdtemp(join(tmpdir(), 'public-metadata-test-')); t.after(() => rm(directory, { recursive: true, force: true }));
  const bytes = Buffer.from('Public immutable artifact bytes.\n'), part = { index: 0, repository_id: 10, release_id: 20, asset_id: 30, size_bytes: bytes.length, sha256: hash(bytes) };
  const repository = { id: 10, full_name: 'creator/example', name: 'example', owner: { login: 'creator', id: 1 }, default_branch: 'main', private: false, fork: false };
  const release = { id: 20, tag_name: 'v1', draft: false, published_at: '2026-12-16T20:00:00Z', body: 'Exact release marker.', assets: [] };
  const asset = { id: 30, name: 'part.bin', size: bytes.length, digest: `sha256:${part.sha256}`, state: 'uploaded', content_type: 'application/octet-stream', browser_download_url: 'https://github.com/creator/example/releases/download/v1/part.bin' };
  const calls: WireRequest[] = []; let tokenCalls = 0, assets = [asset], anonymousApiDenied = signedIn, redirectBackToApi = false; let storedBytes: Buffer = bytes;
  const api = new GitHubRestApi({ maxAttempts: 1, ...(signedIn ? { token: async () => { tokenCalls++; return 'fixture-token'; } } : {}), driver: async request => {
    calls.push(request);
    if (request.url.hostname === 'uploads.github.com') return response(201, { id: 31 });
    if (request.url.hostname === 'api.github.com') {
      if (anonymousApiDenied && !request.headers.authorization) return response(403, {}, { 'x-ratelimit-remaining': '0', 'x-ratelimit-reset': String(Math.floor(Date.now()/1000)+3600) });
      const path = request.url.pathname;
      if (path === '/repositories/10' || path.toLowerCase() === '/repos/creator/example') return response(200, repository);
      if (path === '/repos/creator/example/releases/20' || path === '/repos/creator/example/releases/tags/v1') return response(200, release);
      if (path === '/repos/creator/example/releases/20/assets') return response(200, assets);
      if (path.endsWith('/protection') || path.endsWith('/pulls/1') || path.endsWith('/check-runs')) return response(200, { request: calls.length });
      if (request.method !== 'GET') return response(200, {});
      throw new Error(`Unexpected API path ${path}`);
    }
    assert.equal(request.headers.authorization, undefined);
    if (request.url.hostname === 'github.com') return response(302, {}, { location: 'https://release-assets.githubusercontent.com/exact-public-bytes' });
    if (redirectBackToApi) return response(302, {}, { location: 'https://api.github.com/repos/creator/example/releases/assets/30' });
    return response(200, storedBytes, { 'content-length': String(storedBytes.length) });
  } });
  return { directory, bytes, part, repository, release, asset, calls, api, client: new GitHubClient(api), tokenCalls: () => tokenCalls,
    setAssets: (value: typeof assets) => { assets = value; }, setBytes: (value: Buffer) => { storedBytes = value; }, setAnonymousApiDenied: (value: boolean) => { anonymousApiDenied = value; }, redirectBackToApi: () => { redirectBackToApi = true; } };
}

test('existing auth bypasses exhausted anonymous metadata quota while every public byte remains credential-free', async t => {
  const f = await setup(t);
  const file = await downloadPublicArtifactPart(f.client, f.part, join(f.directory, 'artifact'));
  assert.deepEqual(await readFile(file.path), f.bytes);
  assert(f.calls.filter(call => call.url.hostname === 'api.github.com').every(call => call.headers.authorization === 'Bearer fixture-token'));
  assert(f.calls.some(call => call.url.hostname === 'github.com')); assert(f.calls.some(call => call.url.hostname === 'release-assets.githubusercontent.com'));
  const beforeTokens = f.tokenCalls(), beforeCalls = f.calls.length;
  await f.api.download('/repos/creator/example/releases/assets/30', join(f.directory, 'second-read'), f.part, { anonymous: true, publicAsset: true });
  assert.equal(f.tokenCalls(), beforeTokens); assert.equal(f.calls.length, beforeCalls + 2);
  assert(f.calls.slice(beforeCalls).every(call => call.headers.authorization === undefined));
  assert(!JSON.stringify(f.calls.map(call => ({ url: call.url.href, body: call.body }))).includes('fixture-token'));
});

test('unsigned readers need no gh account and still verify public metadata and fresh bytes', async t => {
  const f = await setup(t, false);
  assert.equal((await downloadPublicArtifactPart(f.client, f.part, join(f.directory, 'artifact'))).sha256, f.part.sha256);
  assert(f.calls.every(call => call.headers.authorization === undefined)); assert.equal(f.tokenCalls(), 0);
});

test('public downloads resolve GitHub canonical repository casing before binding the browser URL', async t => {
  const f = await setup(t);
  const file = await f.client.downloadPublicAsset('CREATOR/EXAMPLE', 20, 30, join(f.directory, 'artifact'), f.part);
  assert.equal(file.sha256, f.part.sha256);
  assert(f.calls.some(call => call.url.href === f.asset.browser_download_url));
});

test('explicit anonymous JSON never consumes auth or reuses authenticated metadata cache', async t => {
  const f = await setup(t); await f.client.publicRepository(10); const tokenCalls = f.tokenCalls();
  await assert.rejects(f.api.json('GET', '/repositories/10', undefined, { anonymous: true }), { code: 'GITHUB_RATE_LIMIT' });
  assert.equal(f.tokenCalls(), tokenCalls); assert.equal(f.calls.at(-1)!.headers.authorization, undefined);
  await assert.rejects(f.api.json('GET', '/repositories/10', undefined, { anonymous: true, publicMetadata: true }), { code: 'INVALID_PUBLIC_READ' });
});

test('public byte redirects back to the API origin still cannot regain credentials', async t => {
  const f = await setup(t); await f.client.publicAssets('creator/example', 20); f.redirectBackToApi();
  const tokenCalls = f.tokenCalls(), priorRequests = f.calls.length;
  await assert.rejects(f.api.download('/repos/creator/example/releases/assets/30', join(f.directory, 'artifact'), f.part, { anonymous: true, publicAsset: true }), { code: 'GITHUB_RATE_LIMIT' });
  assert.equal(f.tokenCalls(), tokenCalls);
  assert(f.calls.slice(priorRequests).every(call => call.headers.authorization === undefined));
  assert.equal(f.calls.at(-1)!.url.hostname, 'api.github.com');
});

test('tag lookup receipt records also register numeric release membership before anonymous browser download', async t => {
  const f = await setup(t), repository = await f.client.repository(10), release = await f.client.releaseByTag(repository.full_name, 'v1');
  assert(release);
  const result = await readReleaseRecord(f.client, repository, release, f.asset.name, f.part.sha256, f.part.size_bytes);
  assert.deepEqual(result.bytes, f.bytes); assert.equal(result.asset_id, 30);
  assert(f.calls.some(call => call.url.pathname === '/repos/creator/example/releases/20'));
  assert(f.calls.some(call => call.url.hostname === 'github.com'));
});

for (const control of ['private', 'repository-id', 'release-id', 'draft', 'unpublished', 'missing', 'duplicate', 'size', 'digest', 'state', 'foreign-url', 'wrong-tag', 'query-url', 'dot-name'] as const) {
  test(`public metadata cannot admit ${control} assets`, async t => {
    const f = await setup(t);
    if (control === 'private') f.repository.private = true;
    if (control === 'repository-id') f.repository.id = 11;
    if (control === 'release-id') f.release.id = 21;
    if (control === 'draft') f.release.draft = true;
    if (control === 'unpublished') (f.release as { published_at: string | null }).published_at = null;
    if (control === 'missing') f.setAssets([]);
    if (control === 'duplicate') f.setAssets([f.asset, { ...f.asset }]);
    if (control === 'size') f.asset.size++;
    if (control === 'digest') f.asset.digest = `sha256:${'0'.repeat(64)}`;
    if (control === 'state') f.asset.state = 'starter';
    if (control === 'foreign-url') f.asset.browser_download_url = 'https://evil.test/content';
    if (control === 'wrong-tag') f.asset.browser_download_url = 'https://github.com/creator/example/releases/download/another/part.bin';
    if (control === 'query-url') f.asset.browser_download_url += '?private-token=secret';
    if (control === 'dot-name') { f.asset.name = '..'; f.asset.browser_download_url = 'https://github.com/creator/example/releases/download/v1/..'; }
    await assert.rejects(downloadPublicArtifactPart(f.client, f.part, join(f.directory, 'artifact')));
    assert(f.calls.every(call => call.url.hostname === 'api.github.com'));
  });
}

test('metadata caches are isolated, invalidate after writes and never cache protected mutable reads or asset bytes', async t => {
  const f = await setup(t); await downloadPublicArtifactPart(f.client, f.part, join(f.directory, 'first'));
  const before = f.calls.filter(call => call.url.hostname === 'api.github.com').length;
  await downloadPublicArtifactPart(f.client, f.part, join(f.directory, 'cached-metadata'));
  assert.equal(f.calls.filter(call => call.url.hostname === 'api.github.com').length, before);
  for (const path of ['/repos/creator/example/branches/main/protection', '/repos/creator/example/pulls/1', '/repos/creator/example/commits/main/check-runs']) {
    const first = await f.api.json('GET', path, undefined, { publicMetadata: true }), second = await f.api.json('GET', path, undefined, { publicMetadata: true });
    assert.notDeepEqual(first, second);
  }
  await f.api.json('PATCH', '/repos/creator/example/releases/20', { body: 'updated' });
  await assert.rejects(f.api.download('/repos/creator/example/releases/assets/30', join(f.directory, 'stale'), f.part, { anonymous: true, publicAsset: true }), { code: 'PUBLIC_ASSET_URL_UNVERIFIED' });
  const afterMutation = f.calls.length;
  await downloadPublicArtifactPart(f.client, f.part, join(f.directory, 'fresh'));
  assert(f.calls.slice(afterMutation).some(call => call.url.pathname === '/repositories/10'));
  f.setBytes(Buffer.alloc(f.bytes.length, 42));
  await assert.rejects(downloadPublicArtifactPart(f.client, f.part, join(f.directory, 'corrupted-bytes')));
  const upload = join(f.directory, 'upload'); await writeFile(upload, f.bytes);
  await f.api.upload('/repos/creator/example/releases/20/assets?name=part.bin', await hashFile(upload), 'application/octet-stream');
  await assert.rejects(f.api.download('/repos/creator/example/releases/assets/30', join(f.directory, 'stale-after-upload'), f.part, { anonymous: true, publicAsset: true }), { code: 'PUBLIC_ASSET_URL_UNVERIFIED' });
});

test('an in-flight metadata read cannot repopulate a cache invalidated by a write', async () => {
  let releaseRead!: () => void, started!: () => void, requests = 0;
  const waiting = new Promise<void>(resolve => { releaseRead = resolve; }), entered = new Promise<void>(resolve => { started = resolve; });
  const repository = { id: 10, full_name: 'creator/example', name: 'example', owner: { login: 'creator', id: 1 }, default_branch: 'main', private: false, fork: false };
  const api = new GitHubRestApi({ token: async () => 'fixture-token', driver: async request => {
    if (request.method !== 'GET') return response(200, {});
    requests++;
    if (requests === 1) { started(); await waiting; return response(200, repository); }
    return response(200, { ...repository, private: true });
  } });
  const client = new GitHubClient(api), pending = client.publicRepository(10);
  await entered; await api.json('PATCH', '/repos/creator/example', { private: true }); releaseRead(); await pending;
  await assert.rejects(client.publicRepository(10), { code: 'ASSET_REPOSITORY' });
  assert.equal(requests, 2);
});

test('metadata read during a pending write is also invalidated when that write finishes', async () => {
  let finishWrite!: () => void, started!: () => void, requests = 0, changed = false;
  const waiting = new Promise<void>(resolve => { finishWrite = resolve; }), entered = new Promise<void>(resolve => { started = resolve; });
  const repository = { id: 10, full_name: 'creator/example', name: 'example', owner: { login: 'creator', id: 1 }, default_branch: 'main', private: false, fork: false };
  const api = new GitHubRestApi({ token: async () => 'fixture-token', driver: async request => {
    if (request.method !== 'GET') { started(); await waiting; changed = true; return response(200, {}); }
    requests++; return response(200, { ...repository, private: changed });
  } });
  const client = new GitHubClient(api), mutation = api.json('PATCH', '/repos/creator/example', { private: true });
  await entered; await client.publicRepository(10); finishWrite(); await mutation;
  await assert.rejects(client.publicRepository(10), { code: 'ASSET_REPOSITORY' });
  assert.equal(requests, 2);
});

test('optional gh credentials memoize existing login or absent login without swallowing unrelated failures', async () => {
  let calls = 0;
  const present = optionalGithubCliSessionToken(async () => { calls++; return 'fixture-token'; });
  assert.equal(await present(), 'fixture-token'); assert.equal(await present(), 'fixture-token'); assert.equal(calls, 1);
  const absent = optionalGithubCliSessionToken(async () => { calls++; throw new ContributeError('GITHUB_AUTH', 'not signed in', 4, 'Use public access.'); });
  assert.equal(await absent(), undefined); assert.equal(await absent(), undefined); assert.equal(calls, 2);
  const broken = optionalGithubCliSessionToken(async () => { throw new Error('Unexpected credential subsystem failure'); });
  await assert.rejects(broken(), /Unexpected credential subsystem failure/);
});

test('bounded URL eviction can relearn from unexpired public inventory without extending its lifetime', t => {
  let now = 1_000_000; t.mock.method(Date, 'now', () => now);
  const reads = new PublicReads(), repo = { id: 10, full_name: 'creator/example', private: false };
  reads.remember('/repositories/10', repo, 100);
  for (const releaseId of [20, 21, 22]) {
    reads.remember(`/repos/creator/example/releases/${releaseId}`, { id: releaseId, draft: false, published_at: '2026-12-16T20:00:00Z', tag_name: `v${releaseId}` }, 100);
    for (let page = 1; page <= 10; page++) {
      const assets = Array.from({ length: 100 }, (_, index) => {
        const id = releaseId * 1000 + (page - 1) * 100 + index;
        return { id, name: `${id}.bin`, state: 'uploaded', browser_download_url: `https://github.com/creator/example/releases/download/v${releaseId}/${id}.bin` };
      });
      reads.remember(`/repos/creator/example/releases/${releaseId}/assets?per_page=100&page=${page}`, assets, 10000);
    }
  }
  assert.equal(reads.assetURL('/repos/creator/example/releases/assets/20000'), undefined);
  now += 4 * 60_000;
  assert(reads.get('/repos/creator/example/releases/20/assets?per_page=100&page=1', 20000));
  assert.equal(reads.assetURL('/repos/creator/example/releases/assets/20000')?.href, 'https://github.com/creator/example/releases/download/v20/20000.bin');
  now += 60_001; assert.equal(reads.assetURL('/repos/creator/example/releases/assets/20000'), undefined);
  reads.clear(); assert.equal(reads.assetURL('/repos/creator/example/releases/assets/20000'), undefined);
});
