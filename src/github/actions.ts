import { createHash } from 'node:crypto';
import { canonicalJson,parseJsonStrict,assertRecord,type ValidationReportV1 } from '../contracts/index.js';
import { GitHubClient } from './client.js';
import { array,num,object,reject,route,sha,str } from './errors.js';
import { assertFreshContext,creatorDataPaths,maintenanceChecks,prepareTrustedContext,resultPaths } from './trusted.js';
import type { AdmissionHandler,TrustedContext,TrustedPolicy,ValidationTrigger } from './types.js';
export interface JobIdentity {repository:string;run_id:number;run_attempt:number;trusted_code_sha:string;event_name:'workflow_run'|'workflow_dispatch'}
export interface JobDecision {
 schema_version:1;repository_id:number;pr_number:number;head_sha:string;base_sha:string;
 validator_run_id:number;validator_attempt:number;route:'submission'|'creator_data'|'maintenance';reviewer:string|null;
 changed_files_sha256:string;submission_sha256:string|null;failure_code:string|null;report:ValidationReportV1|null;report_sha256:string;
}
const hash=(value:string|Uint8Array)=>createHash('sha256').update(value).digest('hex');
function metadataProof(decision:Omit<JobDecision,'report_sha256'>):string{return canonicalJson({route:decision.route,head_sha:decision.head_sha,base_sha:decision.base_sha,changed_files_sha256:decision.changed_files_sha256,reviewer:decision.reviewer,failure_code:decision.failure_code});}
async function assertJob(client:GitHubClient,policy:TrustedPolicy,identity:JobIdentity,base:string):Promise<void>{
 if(identity.repository.toLowerCase()!==policy.repository.toLowerCase()||sha(identity.trusted_code_sha)!==base)reject('TRUSTED_CODE_REVISION','The job is not executing the current trusted default-branch revision.',7);
 const repository=await client.repository(policy.repository);const [workflow,run]=await Promise.all([client.workflow(policy.repository,policy.validator_workflow_path),client.workflowRun(policy.repository,num(identity.run_id))]);
 if(workflow.path!==policy.validator_workflow_path||workflow.state!=='active'||run.workflow_id!==workflow.id||run.repository_id!==repository.id||run.head_repository_id!==repository.id||!['in_progress','completed'].includes(run.status)||run.head_sha!==base||run.run_attempt!==identity.run_attempt||run.event!==identity.event_name)reject('VALIDATOR_JOB_IDENTITY','The status job is not the expected trusted workflow attempt.');
 if(identity.event_name==='workflow_dispatch'&&(await client.permission(policy.repository,run.actor.login)!=='write'||await client.permission(policy.repository,run.triggering_actor.login)!=='write'))reject('CREATOR_PERMISSION','Dispatch requires current repository write permission.',4);
}
export function triggerFromEvent(eventName:string,eventBytes:Uint8Array,identity:JobIdentity):ValidationTrigger{
 const event=object(parseJsonStrict(eventBytes,{maxBytes:1024*1024}));if(eventName!==identity.event_name)reject('WORKFLOW_EVENT','The workflow event name is inconsistent.');
 if(eventName==='workflow_run')return{kind:'workflow_run',run_id:num(object(event.workflow_run).id)};
 if(eventName==='workflow_dispatch'){
  const inputs=object(event.inputs);const number=Number(str(inputs.pr_number,20));num(number);
  if(!['true','false'].includes(str(inputs.review_maintenance,5)))reject('WORKFLOW_INPUT','The maintainer review input is invalid.');
  return{kind:'workflow_dispatch',run_id:identity.run_id,pr_number:number,head_sha:sha(inputs.head_sha),base_sha:sha(inputs.base_sha),review_maintenance:inputs.review_maintenance==='true'};
 }
 reject('WORKFLOW_EVENT','Only trusted workflow_run or workflow_dispatch events are supported.');
}
/** Runs with read-only GitHub permissions. Outputs only bounded canonical data, never commands. */
export async function runValidationJob(client:GitHubClient,policy:TrustedPolicy,trigger:ValidationTrigger,identity:JobIdentity,admit:AdmissionHandler):Promise<{decision:JobDecision;bytes:Buffer;sha256:string}>{
 const context=await prepareTrustedContext(client,policy,trigger);await assertJob(client,policy,identity,context.base_sha);
 let report:ValidationReportV1|null=null,failure:string|null=null;
 if(context.route==='submission'){
  try{
   report=await admit(context,client);assertRecord('validation-report',report);
   if(report.route!=='submission'||report.run_id!==context.submission!.run_id||report.repository_id!==context.repository.id||report.pr_number!==context.pr.number||report.head_sha!==context.head_sha||report.base_sha!==context.base_sha||report.submission_sha256!==context.submission_sha256||report.task_definition_sha256!==context.submission!.task_definition_sha256)reject('REPORT_BINDING','The validator report does not match this exact context.');
  }catch{report=null;failure='VALIDATION_UNAVAILABLE';}
 }
 await assertFreshContext(client,context);
 const partial:Omit<JobDecision,'report_sha256'>={schema_version:1,repository_id:context.repository.id,pr_number:context.pr.number,head_sha:context.head_sha,base_sha:context.base_sha,validator_run_id:identity.run_id,validator_attempt:identity.run_attempt,route:context.route,reviewer:context.reviewer,changed_files_sha256:hash(canonicalJson(context.changed_files)),submission_sha256:context.submission_sha256,failure_code:failure,report};
 const decision:JobDecision={...partial,report_sha256:hash(report?canonicalJson(report):metadataProof(partial))};const bytes=Buffer.from(canonicalJson(decision));if(bytes.length>1024*1024)reject('REPORT_LIMIT','The trusted validation decision exceeds its byte ceiling.');return{decision,bytes,sha256:hash(bytes)};
}
function parseDecision(bytes:Uint8Array):JobDecision{
 const value=object(parseJsonStrict(bytes,{maxBytes:1024*1024}));const fields=['schema_version','repository_id','pr_number','head_sha','base_sha','validator_run_id','validator_attempt','route','reviewer','changed_files_sha256','submission_sha256','failure_code','report','report_sha256'];
 if(Object.keys(value).length!==fields.length||fields.some(k=>!Object.hasOwn(value,k))||value.schema_version!==1)reject('REPORT_SCHEMA','The trusted job decision has an invalid shape.');
 for(const k of ['repository_id','pr_number','validator_run_id','validator_attempt'])num(value[k]);sha(value.head_sha);sha(value.base_sha);
 for(const k of ['changed_files_sha256','report_sha256'])if(!/^[a-f0-9]{64}$/.test(str(value[k],64)))reject('REPORT_SCHEMA','The trusted decision has an invalid digest.');
 if(value.submission_sha256!==null&&!/^[a-f0-9]{64}$/.test(str(value.submission_sha256,64)))reject('REPORT_SCHEMA','The submission digest is invalid.');
 if(!['submission','creator_data','maintenance'].includes(str(value.route,32)))reject('REPORT_SCHEMA','The trusted decision route is invalid.');
 if(value.reviewer!==null)str(value.reviewer,100);if(value.failure_code!==null&&value.failure_code!=='VALIDATION_UNAVAILABLE')reject('REPORT_SCHEMA','The trusted failure code is invalid.');
 if(value.report!==null)assertRecord('validation-report',value.report);return value as unknown as JobDecision;
}
/** The artifact is produced by this validator run, never the triggering donor workflow. */
export async function publishValidationStatus(client:GitHubClient,policy:TrustedPolicy,identity:JobIdentity,options:{decision_bytes:Uint8Array;decision_sha256:string;report_sha256:string;artifact_id:number}):Promise<'success'|'failure'|'error'>{
 if(hash(options.decision_bytes)!==options.decision_sha256)reject('REPORT_DIGEST','The trusted decision bytes do not match the read-only job output.');
 const decision=parseDecision(options.decision_bytes);if(decision.validator_run_id!==identity.run_id||decision.validator_attempt!==identity.run_attempt||decision.report_sha256!==options.report_sha256)reject('REPORT_BINDING','The decision belongs to another workflow attempt or report.');
 await assertJob(client,policy,identity,decision.base_sha);const repo=await client.repository(policy.repository);if(repo.id!==decision.repository_id)reject('REPORT_BINDING','The trusted report belongs to another repository.');
 const artifact=object(await client.raw('GET',`${route(policy.repository)}/actions/artifacts/${num(options.artifact_id)}`));const artifactRun=object(artifact.workflow_run);
 if(num(artifact.id)!==options.artifact_id||artifact.name!==`contribution-validation-${identity.run_attempt}`||artifact.expired!==false||num(artifact.size_in_bytes,0)>2*1024*1024||num(artifactRun.id)!==identity.run_id||num(artifactRun.repository_id)!==repo.id||num(artifactRun.head_repository_id)!==repo.id||sha(artifactRun.head_sha)!==decision.base_sha)reject('REPORT_ARTIFACT_IDENTITY','The report artifact is not from this trusted validator attempt.');
 const pr=await client.pull(policy.repository,decision.pr_number);const context={repository:repo,pr,head_sha:decision.head_sha,base_sha:decision.base_sha};await assertFreshContext(client,context);
 const files=await client.changedFiles(policy.repository,pr.number,pr.changed_files,policy.max_changed_files??300);if(hash(canonicalJson(files))!==decision.changed_files_sha256)reject('REPORT_BINDING','The report file inventory differs from the current pull request.');
 let state:'success'|'failure'|'error';
 if(decision.route==='submission'){
  const paths=resultPaths(files);if(!paths)reject('REPORT_ROUTE','The current pull request is not a result submission.');
  if(decision.failure_code){if(decision.report!==null)reject('REPORT_SCHEMA','Failed validation cannot also carry a successful report.');state='error';}
  else{
   const report=decision.report;if(!report||report.route!=='submission'||report.run_id!==paths.run_id||report.repository_id!==repo.id||report.pr_number!==pr.number||report.head_sha!==decision.head_sha||report.base_sha!==decision.base_sha||report.submission_sha256!==decision.submission_sha256)reject('REPORT_BINDING','The authoritative report is not bound to this pull request.');
   state=report.admission==='eligible'?'success':report.admission==='pending'?'error':'failure';
  }
 }else{
  if(decision.report!==null||decision.failure_code!==null||decision.submission_sha256!==null)reject('REPORT_ROUTE','A maintenance decision cannot carry benchmark admission.');
  if(decision.route==='creator_data'){if(!creatorDataPaths(files)||await client.permission(policy.repository,pr.user.login)!=='write')reject('CREATOR_PERMISSION','Creator data requires a currently authorized author.',4);}
  else{if(files.some(f=>f.filename.startsWith('submissions/'))||!decision.reviewer||await client.permission(policy.repository,decision.reviewer)!=='write')reject('MAINTENANCE_REVIEW','Maintenance review authority is missing.',4);await maintenanceChecks(client,repo,decision.head_sha,policy);}
  state='success';
 }
 const computed=hash(decision.report?canonicalJson(decision.report):metadataProof(decision));if(computed!==decision.report_sha256)reject('REPORT_DIGEST','The authoritative report digest differs from its validated bytes.');
 await assertFreshContext(client,context);
 const descriptions={submission:state==='success'?'Evidence eligible; creator review required':state==='failure'?'Submission needs evidence or is ineligible':'Validation unavailable; retry required',creator_data:'Creator data schema and authority checked',maintenance:'Exact-head maintenance review and code checks passed'};
 await client.raw('POST',`${route(policy.repository)}/statuses/${decision.head_sha}`,{state,context:policy.required_status_context,description:descriptions[decision.route],target_url:`https://github.com/${policy.repository}/actions/runs/${identity.run_id}`});return state;
}
