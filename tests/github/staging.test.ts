import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,rm,writeFile,readFile,symlink,chmod} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {chunkFile} from '../../src/artifacts/index.js';
import {stageArtifacts,submitRun,ensureFork,saveProviderJournal} from '../../src/github/index.js';
import type {LocalArtifactInput} from '../../src/github/types.js';
import {FixtureClient,submission,RUN_ID,H,hash} from './fixture.js';
async function local(t:{after:(f:()=>Promise<void>)=>void}){const dir=await mkdtemp(join(tmpdir(),'contribute-stage-test-'));t.after(()=>rm(dir,{recursive:true,force:true}));const path=join(dir,'artifact');await writeFile(path,'synthetic contents, not benchmark evidence');const parts=await chunkFile(path,join(dir,'parts'),{partSizeBytes:16});const artifact:LocalArtifactInput={id:'native',role:'native',name:'native.ndjson',media_type:'application/x-ndjson',size_bytes:parts.size_bytes,sha256:parts.sha256,parts:parts.parts};return{dir,artifact};}
test('staging resumes a lost response, rechecks bytes anonymously and reuses one immutable package',async t=>{
 const {dir,artifact}=await local(t),c=new FixtureClient();c.loseUploadResponse=true;c.loseCreateResponse=true;const options={canonical:c.canonical,fork:c.fork,run_id:RUN_ID,artifacts:[artifact],journal_path:join(dir,'journal.json')};
 const first=await stageArtifacts(c,options);assert.equal(first.release.draft,false);assert.equal(first.artifacts[0]!.sha256,artifact.sha256);assert.equal(c.releases.size,1);assert.equal(c.uploads,artifact.parts.length+1);assert.ok(c.downloads.filter(x=>x.anonymous).length>=artifact.parts.length+1);
 const uploads=c.uploads,second=await stageArtifacts(c,options);assert.equal(second.release.id,first.release.id);assert.equal(c.uploads,uploads);assert.equal(second.index_asset_id,first.index_asset_id);const journal=JSON.parse(await readFile(options.journal_path,'utf8'));assert.equal(journal.published,true);assert.equal(journal.repository_id,20);assert.ok(!JSON.stringify(journal).includes(dir));
});
test('staging accepts the complete portable artifact identifier contract',async t=>{
 const {artifact}=await local(t),c=new FixtureClient();artifact.id='source_bundle_'+('a'.repeat(114));assert.equal(artifact.id.length,128);
 const result=await stageArtifacts(c,{canonical:c.canonical,fork:c.fork,run_id:RUN_ID,artifacts:[artifact]});assert.equal(result.artifacts[0]!.id,artifact.id);
});
test('staging rejects remote corruption on resume instead of silently replacing it',async t=>{
 const {artifact}=await local(t),c=new FixtureClient(),options={canonical:c.canonical,fork:c.fork,run_id:RUN_ID,artifacts:[artifact]};const first=await stageArtifacts(c,options);const part=c.assets.get(first.artifacts[0]!.parts[0]!.asset_id)!;part.bytes=Buffer.alloc(part.bytes.length,0);await assert.rejects(stageArtifacts(c,options));assert.equal(c.uploads,artifact.parts.length+1);
});
test('staging rejects unrelated assets and missing assets in a published package',async t=>{
 const {artifact}=await local(t);for(const corruption of ['extra','missing'] as const){const c=new FixtureClient(),options={canonical:c.canonical,fork:c.fork,run_id:RUN_ID,artifacts:[artifact]};const first=await stageArtifacts(c,options);if(corruption==='extra')c.assets.set(999,{metadata:{id:999,name:'malicious.exe',size:0,state:'uploaded',digest:null,content_type:'application/octet-stream'},bytes:Buffer.alloc(0),release:first.release.id});else c.assets.delete(first.artifacts[0]!.parts[0]!.asset_id);await assert.rejects(stageArtifacts(c,options),{code:corruption==='extra'?'ASSET_COLLISION':'PUBLISHED_PACKAGE_INCOMPLETE'});}
});
test('staging cannot finish on private/unreadable assets or a wrong fork',async t=>{
 const {artifact}=await local(t),c=new FixtureClient(),options={canonical:c.canonical,fork:c.fork,run_id:RUN_ID,artifacts:[artifact]};c.anonymousDenied=true;await assert.rejects(stageArtifacts(c,options),{status:404});c.anonymousDenied=false;c.fork.parent_id=100;await assert.rejects(stageArtifacts(c,options),{code:'FORK_IDENTITY'});
});
test('staging rejects changed local snapshot and duplicate artifact IDs before uploads',async t=>{
 const {artifact}=await local(t),c=new FixtureClient(),options={canonical:c.canonical,fork:c.fork,run_id:RUN_ID,artifacts:[artifact,artifact]};await assert.rejects(stageArtifacts(c,options),{code:'ARTIFACT_IDENTITY'});assert.equal(c.uploads,0);await chmod(artifact.parts[0]!.path,0o600);await writeFile(artifact.parts[0]!.path,'tampered');await assert.rejects(stageArtifacts(c,{...options,artifacts:[artifact]}));assert.equal(c.uploads,0);
});
test('existing fork must have the authenticated owner and canonical parent',async()=>{
 const c=new FixtureClient();assert.equal((await ensureFork(c,c.canonical)).id,20);c.fork.parent_id=999;await assert.rejects(ensureFork(c,c.canonical),{code:'FORK_IDENTITY'});
});
test('submission creates small Git data and exactly one PR across retries',async()=>{
 const c=new FixtureClient();c.pullExists=false;const options={canonical:c.canonical,fork:c.fork,submission:submission(),note:'One full synthetic trial.'};const first=await submitRun(c,options),second=await submitRun(c,options);
 assert.equal(first.head_sha,second.head_sha);assert.equal(c.pullCreations,1);assert.equal(c.commitCreations,1);assert.equal(second.reused,true);assert.deepEqual([...c.commitFiles.get(first.head_sha)!.keys()].sort(),[`submissions/${RUN_ID}/note.txt`,`submissions/${RUN_ID}/submission.json`]);assert.ok([...c.blobs.values()].every(b=>b.length<1024*1024));
});
test('retry after creation response loss finds the existing PR and never duplicates it',async()=>{
 class LostResponse extends FixtureClient{override async createPull():Promise<import('../../src/github/types.js').PullRequest>{const p=await super.createPull();throw Object.assign(new Error('lost'),{status:503,p});}}
 const c=new LostResponse();c.pullExists=false;const result=await submitRun(c,{canonical:c.canonical,fork:c.fork,submission:submission()});assert.equal(result.pr.number,1);assert.equal(c.pullCreations,1);
});
test('submission refuses unrelated branch files, contributor mismatch and oversized note',async()=>{
 const c=new FixtureClient();c.branch=H;c.compare=[{filename:'src/evil.ts',status:'added',previous_filename:null,sha:H}];const options={canonical:c.canonical,fork:c.fork,submission:submission()};await assert.rejects(submitRun(c,options),{code:'BRANCH_COLLISION'});c.compare=[];options.submission.contributor='creator';await assert.rejects(submitRun(c,options),{code:'CONTRIBUTOR_IDENTITY'});options.submission.contributor='donor';await assert.rejects(submitRun(c,{...options,note:'x'.repeat(70000)}),{code:'NOTE_LIMIT'});assert.equal(c.pullCreations,0);
});
test('closed unmerged results cannot be reopened implicitly; accepted identical bytes remain reusable',async()=>{
 const c=new FixtureClient();c.pr.state='closed';const options={canonical:c.canonical,fork:c.fork,submission:submission()};await assert.rejects(submitRun(c,options),{code:'RUN_ALREADY_CLOSED'});c.pr.merged=true;assert.equal((await submitRun(c,options)).reused,true);options.submission.workspace.details='changed';await assert.rejects(submitRun(c,options),{code:'RUN_ALREADY_CLOSED'});
});
test('journal writes canonical small data atomically and rejects a symlink destination',async t=>{
 const {dir}=await local(t),path=join(dir,'journal');await saveProviderJournal(path,{z:2,a:1});assert.equal(await readFile(path,'utf8'),'{\n  "a": 1,\n  "z": 2\n}\n');await symlink(path,join(dir,'link'));await assert.rejects(saveProviderJournal(join(dir,'link'),{a:2}),{code:'JOURNAL_PATH'});assert.equal(hash(await readFile(path)),hash('{\n  "a": 1,\n  "z": 2\n}\n'));
});

test('numeric download locators bind public repository, release membership, size and content',async t=>{
 const {downloadArtifactPart}=await import('../../src/github/index.js');const {dir,artifact}=await local(t),c=new FixtureClient();const result=await stageArtifacts(c,{canonical:c.canonical,fork:c.fork,run_id:RUN_ID,artifacts:[artifact]});const part=result.artifacts[0]!.parts[0]!;assert.equal((await downloadArtifactPart(c,part,join(dir,'retrieved'))).sha256,part.sha256);
 await assert.rejects(downloadArtifactPart(c,{...part,asset_id:999},join(dir,'wrong')),{code:'ASSET_MEMBERSHIP'});await assert.rejects(downloadArtifactPart(c,{...part,sha256:'0'.repeat(64)},join(dir,'corrupt')),{code:'ASSET_INTEGRITY'});c.releases.get(result.release.id)!.draft=true;await assert.rejects(downloadArtifactPart(c,part,join(dir,'draft')),{code:'ASSET_RELEASE'});c.fork.private=true;await assert.rejects(downloadArtifactPart(c,part,join(dir,'private')),{code:'ASSET_REPOSITORY'});
});

test('retry removes only unfinished empty starter assets in its own draft release',async t=>{
 const {artifact}=await local(t);class Interrupted extends FixtureClient{failed=false;override async uploadAsset(repo:string,release:number,name:string,file:import('../../src/artifacts/index.js').FileDigest,media?:string){if(!this.failed){this.failed=true;this.assets.set(800,{metadata:{id:800,name,size:0,state:'starter',digest:null,content_type:'application/octet-stream'},bytes:Buffer.alloc(0),release});throw new Error('connection interrupted');}return super.uploadAsset(repo,release,name,file,media);}}
 const c=new Interrupted(),options={canonical:c.canonical,fork:c.fork,run_id:RUN_ID,artifacts:[artifact]};await assert.rejects(stageArtifacts(c,options),{code:'ASSET_INTEGRITY'});assert.equal(c.releases.size,1);assert.equal([...c.releases.values()][0]!.draft,true);const resumed=await stageArtifacts(c,options);assert.equal(resumed.release.draft,false);assert.equal(c.assets.has(800),false);assert.equal(c.releases.size,1);
});

test('resubmission incorporates a newer base without dropping an omitted existing note',async()=>{
 const c=new FixtureClient();c.pullExists=false;const options={canonical:c.canonical,fork:c.fork,submission:submission()};const first=await submitRun(c,{...options,note:'Preserve this note.'});c.base='f'.repeat(40);c.pr.base.sha=c.base;c.commits.set(c.base,{sha:c.base,tree_sha:'e'.repeat(40),parents:[]});const next=await submitRun(c,options);assert.notEqual(next.head_sha,first.head_sha);assert.equal(c.commitFiles.get(next.head_sha)!.get(`submissions/${RUN_ID}/note.txt`)!.toString(),'Preserve this note.');assert.deepEqual(c.commits.get(next.head_sha)!.parents,[first.head_sha,c.base]);assert.equal(c.pullCreations,1);
});
