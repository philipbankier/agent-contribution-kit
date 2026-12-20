import test from 'node:test';
import assert from 'node:assert/strict';
import { GitHubClient } from '../../src/github/client.js';
import { noReplyIdentity } from '../../src/github/identity.js';
import type { GitHubApi, Method } from '../../src/github/types.js';
import type { JsonValue } from '../../src/contracts/index.js';
import { publicationPreview } from '../../src/shared/submit-preview.js';
import { FixtureClient, H, submission } from './fixture.js';

class CommitApi implements GitHubApi {
  user: unknown = { id: 42, login: 'signed-in-user', name: 'Private Real Name', email: 'private@example.invalid' };
  commits: JsonValue[] = [];
  async json(method: Method, path: string, body?: JsonValue): Promise<unknown> {
    if (method === 'GET' && path === '/user') return this.user;
    assert.equal(method, 'POST'); assert.match(path, /\/git\/commits$/);
    this.commits.push(body!); return { sha: H };
  }
  async upload(): Promise<never> { throw new Error('Unexpected upload'); }
  async download(): Promise<never> { throw new Error('Unexpected download'); }
}
for (const message of ['Record contribution run', 'Record evaluation review']) test(`${message}: both Git identities use the current authenticated account`, async () => {
  const api = new CommitApi(); await new GitHubClient(api).createCommit('other-owner/project', H, [H], message);
  assert.deepEqual(api.commits, [{ tree: H, parents: [H], message,
    author: { name: 'signed-in-user', email: '42+signed-in-user@users.noreply.github.com' },
    committer: { name: 'signed-in-user', email: '42+signed-in-user@users.noreply.github.com' } }]);
  assert.doesNotMatch(JSON.stringify(api.commits), /private@example|Private Real/);
});
test('identity is resolved afresh instead of retaining a stale login or account', async () => {
  const api = new CommitApi(), client = new GitHubClient(api);
  await client.createCommit('owner/repo', H, [H], 'one'); api.user = { id: 72, login: 'second' };
  await client.createCommit('owner/repo', H, [H], 'two');
  assert.match(JSON.stringify(api.commits[1]), /72\+second@users.noreply.github.com/);
  assert.doesNotMatch(JSON.stringify(api.commits[1]), /signed-in-user/);
});
for (const user of [{ id: 0, login: 'donor' }, { id: 1, login: '../donor' }, { id: 1.5, login: 'donor' }, { login: 'donor' }]) test(`invalid identity never falls back to GitHub's email default: ${JSON.stringify(user)}`, async () => {
  const api = new CommitApi(); api.user = user;
  await assert.rejects(new GitHubClient(api).createCommit('owner/repo', H, [H], 'message'));
  assert.equal(api.commits.length, 0);
});
test('publication preview shows both no-reply identities and binds the address to approval', () => {
  const fixture = new FixtureClient(), { artifacts: ignored, ...header } = submission();
  const preview = publicationPreview(fixture.canonical, 120, header, []);
  const identity = noReplyIdentity({ id: 120, login: header.contributor });
  assert.deepEqual(preview.commit_identity, { author: identity, committer: identity });
  assert.notEqual(publicationPreview(fixture.canonical, 121, header, []).review_sha256, preview.review_sha256);
  assert.notEqual(publicationPreview(fixture.canonical, 120, { ...header, contributor: 'renamed' }, []).review_sha256, preview.review_sha256);
});
