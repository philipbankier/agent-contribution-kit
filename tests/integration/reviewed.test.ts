/** Synthetic transport/lifecycle regression; not a real-client certification. */
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readFile, realpath, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { task, project, SEED } from '../../fixtures/contracts/builders.js';
import { canonicalJson, assessEvidence } from '../../src/contracts/index.js';
import { prepareRun, startRun, setRunOutcome, sealRun } from '../../src/core/index.js';
import { packageRun, readLocalPackage, reviewLocalPackage, previewSubmission, submitPackage, validateLocalPackage } from '../../src/shared/package.js';
import { acceptRun } from '../../src/creator/accept.js';
import { inspectRun } from '../../src/creator/inspect.js';
import { publishSite } from '../../src/site/publish.js';
import { NativeFixtureClient, IntegratedProvider } from './fixture.js';
import { policy } from '../github/fixture.js';
import { pin } from '../site/fixtures.js';
class UnrecordedClient extends NativeFixtureClient {
  override async collect(): Promise<never> { throw Object.assign(new Error('No native transcript available'),{code:'ENOENT'}); }
}
test('missing native collection preserves local work and reaches reviewed PR acceptance with limited labels',async t=>{
  const root = await realpath(await mkdtemp(join(tmpdir(),'reviewed-integration-')));t.after(()=>rm(root,{recursive:true,force:true}));
  const p=project(),definition=task(),local=join(root,'project'),taskDirectory=join(local,'tasks/small-trial/v1');
  definition.extensions={evidence_policy:'reviewed'};
  definition.prerequisites.platforms=[{os:process.platform as 'linux'|'darwin'|'win32',arch:process.arch as 'x64'|'arm64'}];
  await mkdir(taskDirectory,{recursive:true});await mkdir(join(local,'.github/contribute'),{recursive:true});
  await writeFile(join(local,'project.json'),canonicalJson(p));await writeFile(join(taskDirectory,'task.json'),canonicalJson(definition));await writeFile(join(taskDirectory,'seed.txt'),SEED);await writeFile(join(local,'.github/contribute/toolchain.json'),canonicalJson(pin));
  const adapter=new UnrecordedClient();
  const run=await prepareRun({projectDirectory:local,taskDirectory,task:definition,adapter,configuration:{model:'example-model',effort:null},accessMode:'workspace',workspaceRoot:join(root,'workspaces'),acknowledgedHumanSteps:true});
  await startRun({runDirectory:run.run_directory,adapter});
  await setRunOutcome(run.run_directory,{status:'failed',terminal_reason:'completed',missing_deliverables:[{role:'output',reason:'failed'}],observed_violations:[]});
  await sealRun({runDirectory:run.run_directory,artifactPaths:[]});
  const packageDirectory=join(root,'package');
  const bundle=await packageRun({runDirectory:run.run_directory,outputDirectory:packageDirectory,reviewed:false});
  assert.equal(bundle.normalized.schema_version,2);assert.equal(bundle.normalized.root_session_id,null);assert.deepEqual(bundle.normalized.observations.model,[]);
  const reviewed=await reviewLocalPackage(packageDirectory);assert.equal(reviewed.admission,'eligible');assert.equal(reviewed.evidence_coverage,'limited');
  const verdict=await validateLocalPackage(await readLocalPackage(packageDirectory),'donor');
  assert.equal(assessEvidence({...definition,extensions:{evidence_policy:'strict'}},verdict.findings).admission,'needs_evidence');
  const c=new IntegratedProvider();c.anonymousMetadataDenied=true;c.pr.head.ref=`contributions/${run.run_id}`;c.files=[{filename:`submissions/${run.run_id}/submission.json`,status:'added',previous_filename:null,sha:c.pr.head.sha}];
  await c.loadProject(local,['project.json','tasks/small-trial/v1/task.json','tasks/small-trial/v1/seed.txt','.github/contribute/toolchain.json']);
  await assert.rejects(submitPackage(c,{packageDirectory}),{code:'PUBLIC_REVIEW_REQUIRED'});
  assert.equal(c.uploads,0);
  const preview=await previewSubmission(c,{packageDirectory});assert.equal(preview.evidence_coverage,'limited');assert.equal(preview.manifest_fields_before_staging.configuration.observed.model.value,null);
  const sent=await submitPackage(c,{packageDirectory,reviewSha256:preview.review_sha256});assert.equal(adapter.launches,1);
  const sentAgain=await submitPackage(c,{packageDirectory,reviewSha256:preview.review_sha256});assert.equal(sentAgain.head_sha,sent.head_sha);assert.equal(adapter.launches,1);
  c.userLogin='creator';
  const receipt=await acceptRun(c,{policy,prNumber:sent.pr_number,headSha:sent.head_sha,decision:'accepted_record',journalDirectory:join(root,'custody')});
  const receiptCount=[...c.releases.values()].filter(release=>release.tag_name.startsWith('contribute-receipt-')).length;
  const retried=await acceptRun(c,{policy,prNumber:sent.pr_number,headSha:sent.head_sha,decision:'accepted_record',journalDirectory:join(root,'custody')});
  assert.equal(retried.id,receipt.id);assert.equal([...c.releases.values()].filter(release=>release.tag_name.startsWith('contribute-receipt-')).length,receiptCount);
  assert.equal(receipt.schema_version,2);if(receipt.schema_version!==2)assert.fail('v2 receipt required');assert.equal(receipt.evidence_coverage,'limited');
  const accepted=await inspectRun(c,{repository:policy.repository,runId:run.run_id});assert.equal(accepted.submission.configuration.observed.model.source,'unavailable');
  const site=await publishSite(c,{repository:policy.repository,out_directory:join(root,'site')});
  assert.match(await readFile(site.index_path,'utf8'),/Accepted · limited evidence/);
  const json=JSON.parse(await readFile(site.results_path,'utf8'));assert.equal(json.runs[0].receipt.evidence_coverage,'limited');assert.equal(adapter.launches,1);
});
