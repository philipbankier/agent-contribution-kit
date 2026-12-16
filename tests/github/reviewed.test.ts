import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { chunkFile } from '../../src/artifacts/index.js';
import { ensureFork, stageArtifacts, submitRun, GitHubError } from '../../src/github/index.js';
import { assertAcceptanceConfiguration } from '../../src/github/trusted.js';
import { FixtureClient, submission, RUN_ID, policy } from './fixture.js';
import type { LocalArtifactInput, Method } from '../../src/github/types.js';
import type { JsonValue } from '../../src/contracts/types.js';

test('owner stages and retries a normal branch PR without a second account or fork', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'owner-contribution-')); t.after(() => rm(dir,{ recursive:true, force:true }));
  const c = new FixtureClient(); c.userLogin = 'creator'; c.fork = c.canonical;
  c.pr.user = { id:110, login:'creator' }; c.pr.head.repo = c.canonical; c.pullExists = false;
  assert.equal((await ensureFork(c,c.canonical,{ expectedUserId:110 })).id,c.canonical.id);
  assert.equal(c.rawCalls.filter(call => call.path.endsWith('/forks')).length,0);
  const path = join(dir,'output'); await writeFile(path,'A real owner-path transport fixture.');
  const chunks = await chunkFile(path,join(dir,'parts'),{partSizeBytes:16});
  const artifact:LocalArtifactInput = {id:'output',role:'output',name:'output.txt',media_type:'text/plain',size_bytes:chunks.size_bytes,sha256:chunks.sha256,parts:chunks.parts};
  c.loseUploadResponse = true;
  const options = {canonical:c.canonical,fork:c.canonical,run_id:RUN_ID,artifacts:[artifact],journal_path:join(dir,'uploads.json')};
  const first = await stageArtifacts(c,options), uploads = c.uploads;
  assert.equal(first.repository.id,c.canonical.id);
  assert.equal((await stageArtifacts(c,options)).release.id,first.release.id);
  assert.equal(c.uploads,uploads);
  const record = submission(); record.contributor = 'creator';
  const sent = await submitRun(c,{canonical:c.canonical,fork:c.canonical,submission:record});
  assert.equal(sent.pr.head.repo.id,c.canonical.id); assert.equal(c.pullCreations,1);
  const again = await submitRun(c,{canonical:c.canonical,fork:c.canonical,submission:record});
  assert.equal(again.head_sha,sent.head_sha); assert.equal(c.pullCreations,1);
});

test('non-owner cannot stage into canonical repository or change the reviewed donor identity', async () => {
  const c = new FixtureClient();
  await assert.rejects(ensureFork(c,c.canonical,{expectedUserId:110}),{code:'CONTRIBUTOR_IDENTITY'});
  await assert.rejects(stageArtifacts(c,{canonical:c.canonical,fork:c.canonical,run_id:RUN_ID,artifacts:[]}),{code:'FORK_IDENTITY'});
});

class ReviewedClient extends FixtureClient {
  hasClassic = false; rules: unknown[] = []; mergeableState = 'clean';
  override async raw(method:Method,path:string,body?:JsonValue):Promise<unknown>{
    if(path.endsWith('/protection') && !this.hasClassic)throw new GitHubError(404);
    if(path.includes('/rules/branches/'))return this.rules;
    if(/\/pulls\/\d+$/.test(path))return {...this.pr,mergeable:true,mergeable_state:this.mergeableState};
    return super.raw(method,path,body);
  }
}
test('reviewed acceptance works without branch protection while explicit protected mode still requires it',async()=>{
  const c = new ReviewedClient();
  await assertAcceptanceConfiguration(c,c.canonical,{...policy,acceptance_mode:'reviewed'},1);
  await assert.rejects(assertAcceptanceConfiguration(c,c.canonical,{...policy,acceptance_mode:'protected'},1));
  await assert.rejects(assertAcceptanceConfiguration(c,c.canonical,policy,1));
});
test('reviewed acceptance honors existing classic protections and rulesets without administrator bypass',async()=>{
  for(const classic of [true,false]){
    const c = new ReviewedClient(); c.hasClassic = classic; c.rules = classic?[]:[{type:'pull_request'}];
    c.mergeableState = 'blocked';
    await assert.rejects(assertAcceptanceConfiguration(c,c.canonical,{...policy,acceptance_mode:'reviewed'},1),{code:'EXISTING_PROTECTION'});
    c.mergeableState = 'unknown';
    await assert.rejects(assertAcceptanceConfiguration(c,c.canonical,{...policy,acceptance_mode:'reviewed'},1),{code:'EXISTING_PROTECTION'});
    c.mergeableState = 'clean';
    await assertAcceptanceConfiguration(c,c.canonical,{...policy,acceptance_mode:'reviewed'},1);
  }
});
