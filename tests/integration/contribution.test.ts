import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, realpath, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { spawnSync } from 'node:child_process';
import { project, task, SEED } from '../../fixtures/contracts/builders.js';
import { canonicalJson } from '../../src/contracts/index.js';
import { planProjectInitialization,applyProjectInitialization } from '../../src/creator/init.js';
import { prepareRun,startRun,setRunOutcome,sealRun } from '../../src/core/index.js';
import { packageRun,submitPackage,validateLocalPackage } from '../../src/shared/package.js';
import { prepareTrustedContext } from '../../src/github/trusted.js';
import { validateForWorkflow } from '../../src/validation/workflow.js';
import { acceptRun } from '../../src/creator/accept.js';
import { inspectRun,downloadCanonicalArtifact } from '../../src/creator/inspect.js';
import { publishSite } from '../../src/site/publish.js';
import { policy } from '../github/fixture.js';
import { pin } from '../site/fixtures.js';
import { NativeFixtureClient,IntegratedProvider } from './fixture.js';

async function setup(t:{after(fn:()=>Promise<void>):void},corrupt=false){
 const directory=await mkdtemp(join(await realpath(tmpdir()),'ack-integration-'));t.after(()=>rm(directory,{recursive:true,force:true}));
 const definition=task(),p=project(),local=join(directory,'project');
 // This transport fixture uses host filesystem operations and has no Linux-only tool.
 definition.prerequisites.platforms = [
   { os: 'linux', arch: 'x64' }, { os: 'darwin', arch: 'arm64' },
   { os: 'darwin', arch: 'x64' }, { os: 'win32', arch: 'x64' }
 ];
 const plan=await planProjectInitialization({directory:local,project:p,tasks:[{path:p.tasks[0]!,definition,seed:SEED}],toolchain:pin,policy,readiness:{redistribution_confirmed:true,evaluation_owner:'creator',storage_budget_bytes:p.limits.artifact_total_bytes,resource_readiness:'engineering_allowance',notes:'Synthetic integration fixture; not a live readiness claim.',baseline_custody:'full_source'}});
 assert.equal(plan.conflicts.length,0);await applyProjectInitialization(plan,{expected_plan_sha256:plan.plan_sha256});
 const adapter=new NativeFixtureClient();adapter.corruptSeed=corrupt;
 const run=await prepareRun({projectDirectory:local,taskDirectory:join(local,'tasks/small-trial/v1'),task:definition,adapter,configuration:{model:'example-model',effort:null},accessMode:'workspace',workspaceRoot:join(directory,'workspaces'),acknowledgedHumanSteps:true});
 await startRun({runDirectory:run.run_directory,adapter});await setRunOutcome(run.run_directory,{status:'failed',terminal_reason:'completed',missing_deliverables:[{role:'output',reason:'failed'}],observed_violations:[]});await sealRun({runDirectory:run.run_directory,artifactPaths:[]});
 const packageDirectory=join(directory,'package'),bundle=await packageRun({runDirectory:run.run_directory,outputDirectory:packageDirectory,reviewed:true});
 const client=new IntegratedProvider();client.pr.head.ref=`contributions/${run.run_id}`;client.files=[{filename:`submissions/${run.run_id}/submission.json`,status:'added',previous_filename:null,sha:client.pr.head.sha}];await client.loadProject(local,['project.json','tasks/small-trial/v1/task.json','tasks/small-trial/v1/seed.txt','.github/contribute/toolchain.json']);
 return {directory,local,adapter,run,bundle,client,packageDirectory};
}

test('synthetic complete path initializes, executes, seals, submits, accepts, downloads and publishes a failed trial',async t=>{
 const f=await setup(t),verdict=await validateLocalPackage(f.bundle,'donor');assert.deepEqual(verdict.gaps,[]);assert.deepEqual(verdict.ineligible,[]);
 const command=spawnSync(process.execPath,['dist/src/cli.js','check-package','--package',f.packageDirectory],{encoding:'utf8'});assert.equal(command.status,0,command.stderr+command.stdout);
 const submitted=await submitPackage(f.client,{packageDirectory:f.packageDirectory});assert.equal(f.client.pullCreations,1);assert.equal(f.adapter.launches,1);
 f.client.userLogin='creator';const context=await prepareTrustedContext(f.client,policy,{kind:'local',pr_number:submitted.pr_number,head_sha:submitted.head_sha}),report=await validateForWorkflow(context,f.client);assert.equal(report.admission,'eligible',report.evidence_gaps.join('\n'));
 const receipt=await acceptRun(f.client,{policy,prNumber:submitted.pr_number,headSha:submitted.head_sha,decision:'accepted_record',journalDirectory:join(f.directory,'custody')});assert.equal(receipt.head_sha,submitted.head_sha);
 const staging=new Set(receipt.canonical_artifacts.flatMap(a=>a.parts.map(p=>p.source.release_id)));assert.ok(staging.size>0);for(const id of staging){f.client.releases.delete(id);for(const[assetId,asset]of f.client.assets)if(asset.release===id)f.client.assets.delete(assetId);}assert.ok([...f.client.assets.values()].every(a=>!staging.has(a.release)));
 const inspected=await inspectRun(f.client,{repository:policy.repository,runId:f.run.run_id}),original=f.bundle.artifacts.find(a=>a.id==='normalized')!;
 const downloaded=await downloadCanonicalArtifact(f.client,{accepted:inspected,artifactId:'normalized',destination:join(f.directory,'download.json')});assert.equal(downloaded.sha256,original.sha256);
 const site=await publishSite(f.client,{repository:policy.repository,out_directory:join(f.directory,'site')});const data=JSON.parse(await readFile(site.results_path,'utf8'));assert.equal(data.recorded_trial_count,1);assert.equal(data.eligible_trial_count,1);assert.equal(data.runs[0].submission.outcome.status,'failed');assert.equal(data.runs[0].submission.contributor,'donor');assert.equal(f.adapter.launches,1);
});

test('an altered captured seed cannot reach staging or admission through the same complete path',async t=>{
 const f=await setup(t,true),verdict=await validateLocalPackage(f.bundle,'donor');assert.ok(verdict.gaps.length||verdict.ineligible.length);
 await assert.rejects(submitPackage(f.client,{packageDirectory:f.packageDirectory}),{code:'LOCAL_ADMISSION_FAILED'});assert.equal(f.client.uploads,0);assert.equal(f.client.pullCreations,0);assert.equal(f.adapter.launches,1);
});
