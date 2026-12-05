import test from 'node:test';
import assert from 'node:assert/strict';
import {prepareTrustedContext,assertProtectedBranch,mergeExactHead,runValidationJob,publishValidationStatus,triggerFromEvent} from '../../src/github/index.js';
import {canonicalJson} from '../../src/contracts/index.js';
import {evaluation,referenceEntry} from '../../fixtures/contracts/builders.js';
import {FixtureClient,policy,identity,H,B,M,RUN_ID,hash,validationReport,clone} from './fixture.js';
const trigger={kind:'workflow_run' as const,run_id:21};
const fails=(code:string)=>({code});
async function decision(client:FixtureClient,admission:'eligible'|'needs_evidence'|'ineligible'|'pending'='eligible'){
 return runValidationJob(client,policy,trigger,identity,async context=>({...validationReport(),admission,submission_sha256:context.submission_sha256!}));
}
async function publish(client:FixtureClient,d:Awaited<ReturnType<typeof decision>>){return publishValidationStatus(client,policy,identity,{decision_bytes:d.bytes,decision_sha256:d.sha256,report_sha256:d.decision.report_sha256,artifact_id:500});}

test('API-bound advisory routes a complete failed model result without evaluating quality',async()=>{
 const c=new FixtureClient();c.runs.get(21)!.conclusion='failure';const ctx=await prepareTrustedContext(c,policy,trigger);
 assert.equal(ctx.route,'submission');assert.equal(ctx.submission?.outcome.status,'failed');assert.equal(ctx.submission_sha256,hash(c.fileBytes.get(`submissions/${RUN_ID}/submission.json`)!));assert.equal(ctx.source_workflow_id,11);
});
for(const [name,change,code]of [
 ['wrong repository',(c:FixtureClient)=>{c.runs.get(21)!.repository_id=40;},'WORKFLOW_IDENTITY'],
 ['wrong workflow',(c:FixtureClient)=>{c.runs.get(21)!.workflow_id=12;},'WORKFLOW_IDENTITY'],
 ['wrong event',(c:FixtureClient)=>{c.runs.get(21)!.event='push';},'WORKFLOW_IDENTITY'],
 ['unfinished advisory',(c:FixtureClient)=>{c.runs.get(21)!.status='in_progress';},'WORKFLOW_IDENTITY'],
 ['no PR association',(c:FixtureClient)=>{c.runs.get(21)!.pull_requests=[];},'PR_ASSOCIATION'],
 ['ambiguous association',(c:FixtureClient)=>{c.runs.get(21)!.pull_requests.push(clone(c.runs.get(21)!.pull_requests[0]!));},'PR_ASSOCIATION'],
 ['different fork',(c:FixtureClient)=>{c.runs.get(21)!.pull_requests[0]!.head_repository_id=55;},'PR_ASSOCIATION'],
 ['stale head',(c:FixtureClient)=>{c.pr.head.sha='d'.repeat(40);},'STALE_PR'],
 ['stale base',(c:FixtureClient)=>{c.base='d'.repeat(40);},'STALE_PR'],
 ['closed PR',(c:FixtureClient)=>{c.pr.state='closed';},'STALE_PR'],
 ['workflow injection',(c:FixtureClient)=>{c.files.push({filename:'.github/workflows/hack.yml',status:'added',previous_filename:null,sha:H});},'SUBMISSION_PATHS'],
 ['editing an accepted result',(c:FixtureClient)=>{c.files[0]!.status='modified';},'SUBMISSION_PATHS'],
 ['renaming a result',(c:FixtureClient)=>{c.files[0]!.previous_filename='other.json';},'SUBMISSION_PATHS'],
 ['second run',(c:FixtureClient)=>{c.files.push({...c.files[0]!,filename:'submissions/8e603967-9d27-43fa-86f3-519a2e89926b/submission.json'});},'SUBMISSION_PATHS'],
 ['self-asserted contributor',(c:FixtureClient)=>{const p=`submissions/${RUN_ID}/submission.json`;c.fileBytes.set(p,Buffer.from(c.fileBytes.get(p)!.toString().replace('"contributor": "donor"','"contributor": "creator"')));},'CONTRIBUTOR_IDENTITY'],
] as const)test(`trusted routing rejects ${name}`,async()=>{const c=new FixtureClient();change(c);await assert.rejects(prepareTrustedContext(c,policy,trigger),fails(code));});

test('late head/base/default-branch changes fail the final freshness check',async()=>{
 for(const kind of ['head','base','branch'] as const){class Race extends FixtureClient{override async changedFiles(){const f=await super.changedFiles();if(kind==='head')this.pr.head.sha=M;if(kind==='base')this.base=M;if(kind==='branch')this.canonical.default_branch='other';return f;}}const c=new Race();await assert.rejects(prepareTrustedContext(c,policy,trigger),fails('STALE_PR'));}
});
test('maintainer fallback binds both actors, current base and exact requested head',async()=>{
 const c=new FixtureClient();Object.assign(c.runs.get(22)!,{event:'workflow_dispatch',actor:{id:110,login:'creator'},triggering_actor:{id:110,login:'creator'}});
 const t={kind:'workflow_dispatch' as const,run_id:22,pr_number:1,head_sha:H,base_sha:B,review_maintenance:false};
 assert.equal((await prepareTrustedContext(c,policy,t)).reviewer,'creator');
 c.runs.get(22)!.triggering_actor.login='donor';await assert.rejects(prepareTrustedContext(c,policy,t),fails('CREATOR_PERMISSION'));
 c.runs.get(22)!.triggering_actor.login='creator';await assert.rejects(prepareTrustedContext(c,policy,{...t,base_sha:M}),fails('STALE_RULES'));
});
test('creator data allows a separately named evaluator but requires authorized publishing author',async()=>{
 const c=new FixtureClient();c.files=[{filename:'evaluations/evaluation-1.json',status:'added',previous_filename:null,sha:H}];c.fileBytes.set(c.files[0]!.filename,Buffer.from(canonicalJson(evaluation())));
 await assert.rejects(prepareTrustedContext(c,policy,trigger),fails('CREATOR_PERMISSION'));c.permissions.set('donor','write');
 const ctx=await prepareTrustedContext(c,policy,trigger);assert.equal(ctx.route,'creator_data');assert.equal(ctx.submission,null);
 c.files[0]!.filename='references/reference-1.json';c.fileBytes.set(c.files[0]!.filename,Buffer.from(canonicalJson(referenceEntry())));await assert.rejects(prepareTrustedContext(c,policy,trigger),fails('CREATOR_IDENTITY'));
});
test('creator data supports underscore IDs and binds filename to record identity',async()=>{
 const c=new FixtureClient();c.permissions.set('donor','write');const record=evaluation();record.id='evaluation_one';c.files=[{filename:'evaluations/evaluation_one.json',status:'added',previous_filename:null,sha:H}];c.fileBytes.set(c.files[0]!.filename,Buffer.from(canonicalJson(record)));
 assert.equal((await prepareTrustedContext(c,policy,trigger)).route,'creator_data');record.id='different';c.fileBytes.set(c.files[0]!.filename,Buffer.from(canonicalJson(record)));await assert.rejects(prepareTrustedContext(c,policy,trigger),fails('CREATOR_RECORD_IDENTITY'));
});
test('maintenance requires explicit reviewed head and real ordinary workflow identity',async()=>{
 const c=new FixtureClient();c.userLogin='creator';c.files=[{filename:'project.json',status:'modified',previous_filename:null,sha:H}];
 await assert.rejects(prepareTrustedContext(c,policy,{kind:'local',pr_number:1,head_sha:H}),fails('MAINTENANCE_REVIEW'));
 const t={kind:'local' as const,pr_number:1,head_sha:H,review_maintenance:true};assert.equal((await prepareTrustedContext(c,policy,t)).route,'maintenance');
 c.runs.get(23)!.workflow_id=999;await assert.rejects(prepareTrustedContext(c,policy,t),fails('MAINTENANCE_CHECKS'));
 c.runs.get(23)!.workflow_id=13;c.checks={total_count:1,check_runs:[{name:'ordinary-ci',app:{id:999}}]};await assert.rejects(prepareTrustedContext(c,policy,t),fails('MAINTENANCE_CHECKS'));
});
test('branch protection enforces strict required app-bound status and cannot bypass admins',async()=>{
 const c=new FixtureClient();await assertProtectedBranch(c,c.canonical,policy);
 for(const mutation of [(p:Record<string,unknown>)=>{p.enforce_admins={enabled:false};},(p:Record<string,unknown>)=>{p.allow_force_pushes={enabled:true};},(p:Record<string,unknown>)=>{(p.required_status_checks as {strict:boolean}).strict=false;},(p:Record<string,unknown>)=>{(p.required_status_checks as {checks:unknown}).checks=[{context:policy.required_status_context,app_id:9}];},(p:Record<string,unknown>)=>{p.required_pull_request_reviews={required_approving_review_count:1,dismiss_stale_reviews:true,bypass_pull_request_allowances:{users:[{login:'creator'}],teams:[],apps:[]}};}]){const bad=new FixtureClient();mutation(bad.protected);await assert.rejects(assertProtectedBranch(bad,bad.canonical,policy),fails('BRANCH_PROTECTION'));}
});
test('merge sends exact head, rechecks real merge parents and reports changed base without receipt',async()=>{
 for(const changedBase of [false,true]){const c=new FixtureClient();c.userLogin='creator';const ctx=await prepareTrustedContext(c,policy,trigger);if(changedBase)c.mergeParents=[M,H];const result=await mergeExactHead(c,ctx,policy);assert.equal(result.verified,!changedBase);assert.equal(result.merge_commit,M);assert.deepEqual(c.rawCalls.find(x=>x.path.endsWith('/merge'))?.body,{sha:H,merge_method:'merge',commit_title:'Accept contribution PR #1'});}
});
test('merge permission and exact-head conflicts never claim success',async()=>{
 const c=new FixtureClient(),ctx=await prepareTrustedContext(c,policy,trigger);await assert.rejects(mergeExactHead(c,ctx,policy),fails('CREATOR_PERMISSION'));c.userLogin='creator';c.mergeError=409;await assert.rejects(mergeExactHead(c,ctx,policy),{status:409});
});
for(const [admission,state]of [['eligible','success'],['needs_evidence','failure'],['ineligible','failure'],['pending','error']] as const)test(`trusted report ${admission} derives ${state} for exact head`,async()=>{
 const c=new FixtureClient(),d=await decision(c,admission);assert.equal(await publish(c,d),state);assert.equal((c.statuses[0] as {state:string}).state,state);assert.equal(c.rawCalls.at(-1)!.path,`/repos/creator/example/statuses/${H}`);
});
test('validator failure and a mismatched returned report produce error, never success',async()=>{
 for(const admit of [async()=>{throw new Error('secret diagnostic');},async()=>({...validationReport(),head_sha:M})]){const c=new FixtureClient();const d=await runValidationJob(c,policy,trigger,identity,admit);assert.equal(d.decision.failure_code,'VALIDATION_UNAVAILABLE');assert.equal(d.decision.report,null);assert.ok(!d.bytes.includes('secret'));assert.equal(await publish(c,d),'error');}
});
test('status rejects donor artifact, tampered bytes, report digest or workflow attempt',async()=>{
 const c=new FixtureClient(),d=await decision(c);
 await assert.rejects(publishValidationStatus(c,policy,identity,{decision_bytes:Buffer.from('{}'),decision_sha256:d.sha256,report_sha256:d.decision.report_sha256,artifact_id:500}),fails('REPORT_DIGEST'));
 await assert.rejects(publishValidationStatus(c,policy,identity,{decision_bytes:d.bytes,decision_sha256:d.sha256,report_sha256:'0'.repeat(64),artifact_id:500}),fails('REPORT_BINDING'));
 await assert.rejects(publishValidationStatus(c,policy,{...identity,run_attempt:2},{decision_bytes:d.bytes,decision_sha256:d.sha256,report_sha256:d.decision.report_sha256,artifact_id:500}),fails('REPORT_BINDING'));
 (c.actionArtifact as {workflow_run:{id:number}}).workflow_run.id=21;await assert.rejects(publish(c,d),fails('REPORT_ARTIFACT_IDENTITY'));assert.equal(c.statuses.length,0);
});
test('status refuses a changed report even if envelope SHA is recomputed',async()=>{
 const c=new FixtureClient(),d=await decision(c,'ineligible');d.decision.report!.admission='eligible';d.bytes=Buffer.from(canonicalJson(d.decision));d.sha256=hash(d.bytes);await assert.rejects(publish(c,d),fails('REPORT_DIGEST'));assert.equal(c.statuses.length,0);
});
test('status rechecks head and permissions immediately before publishing',async()=>{
 const c=new FixtureClient(),d=await decision(c);c.pr.head.sha=M;await assert.rejects(publish(c,d),fails('STALE_PR'));assert.equal(c.statuses.length,0);
});
test('current trusted code revision and run identity are mandatory',async()=>{
 const c=new FixtureClient();c.runs.get(22)!.head_sha=H;await assert.rejects(decision(c),fails('VALIDATOR_JOB_IDENTITY'));c.runs.get(22)!.head_sha=B;await assert.rejects(runValidationJob(c,policy,trigger,{...identity,trusted_code_sha:H},async()=>validationReport()),fails('TRUSTED_CODE_REVISION'));
});
test('event input parsing never permits choosing a status conclusion',()=>{
 assert.deepEqual(triggerFromEvent('workflow_run',Buffer.from('{"workflow_run":{"id":21},"conclusion":"success"}'),identity),trigger);
 assert.throws(()=>triggerFromEvent('pull_request',Buffer.from('{}'),identity),fails('WORKFLOW_EVENT'));
 const i={...identity,event_name:'workflow_dispatch' as const};assert.deepEqual(triggerFromEvent(i.event_name,Buffer.from(JSON.stringify({inputs:{pr_number:'1',head_sha:H,base_sha:B,review_maintenance:'false'}})),i),{kind:'workflow_dispatch',run_id:22,pr_number:1,head_sha:H,base_sha:B,review_maintenance:false});
});

test('creator-data status is distinct from benchmark admission and rechecks author permission',async()=>{
 const c=new FixtureClient();c.permissions.set('donor','write');c.files=[{filename:'evaluations/evaluation-1.json',status:'added',previous_filename:null,sha:H}];c.fileBytes.set(c.files[0]!.filename,Buffer.from(canonicalJson(evaluation())));
 let calls=0;const d=await runValidationJob(c,policy,trigger,identity,async()=>{calls++;return validationReport();});assert.equal(calls,0);assert.equal(d.decision.report,null);assert.equal(d.decision.submission_sha256,null);assert.equal(await publish(c,d),'success');assert.ok((c.statuses[0] as {description:string}).description.includes('Creator data'));
 c.permissions.set('donor','read');await assert.rejects(publish(c,d),{code:'CREATOR_PERMISSION'});assert.equal(c.statuses.length,1);
});
test('maintenance status requires authenticated dispatch review and never calls admission',async()=>{
 const c=new FixtureClient();Object.assign(c.runs.get(22)!,{event:'workflow_dispatch',actor:{id:110,login:'creator'},triggering_actor:{id:110,login:'creator'}});c.files=[{filename:'src/game.cs',status:'modified',previous_filename:null,sha:H}];
 const i={...identity,event_name:'workflow_dispatch' as const};const t={kind:'workflow_dispatch' as const,run_id:22,pr_number:1,head_sha:H,base_sha:B,review_maintenance:true};
 const d=await runValidationJob(c,policy,t,i,async()=>{throw new Error('Must not call benchmark validator');});assert.equal(d.decision.route,'maintenance');assert.equal(d.decision.failure_code,null);assert.equal(d.decision.report,null);
 const publish=()=>publishValidationStatus(c,policy,i,{decision_bytes:d.bytes,decision_sha256:d.sha256,report_sha256:d.decision.report_sha256,artifact_id:500});assert.equal(await publish(),'success');assert.ok((c.statuses[0] as {description:string}).description.includes('maintenance'));
 c.runs.get(23)!.conclusion='failure';await assert.rejects(publish(),{code:'MAINTENANCE_CHECKS'});assert.equal(c.statuses.length,1);
});
