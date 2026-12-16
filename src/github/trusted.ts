import { createHash } from 'node:crypto';
import { parseRecord, assertSafeRelativePath } from '../contracts/index.js';
import { GitHubClient } from './client.js';
import { GitHubError } from './errors.js';
import { array,bool,login,num,object,reject,route,sameLogin,sha,str } from './errors.js';
import type { ChangedFile,MergeResult,PullRequest,Repository,TrustedContext,TrustedPolicy,ValidationTrigger,WorkflowRun } from './types.js';

export function parseTrustedPolicy(value:unknown):TrustedPolicy{
 const p=object(value);const required=['repository','advisory_workflow_path','validator_workflow_path','required_status_context','required_status_app_id','maintenance_checks'];
 if(required.some(key=>!Object.hasOwn(p,key))||Object.keys(p).some(key=>![...required,'max_changed_files','acceptance_mode'].includes(key)))reject('TRUSTED_POLICY','The trusted policy has unexpected or missing fields.');
 if(p.acceptance_mode!==undefined&&!['reviewed','protected'].includes(String(p.acceptance_mode)))reject('TRUSTED_POLICY','Acceptance mode must be reviewed or protected.');
 route(str(p.repository,250));
 for(const key of ['advisory_workflow_path','validator_workflow_path'])if(!/^\.github\/workflows\/[a-zA-Z0-9_.-]+\.ya?ml$/.test(str(p[key],255)))reject('TRUSTED_POLICY','Workflow identities must name a trusted workflow file.');
 if(p.advisory_workflow_path===p.validator_workflow_path)reject('TRUSTED_POLICY','Advisory and privileged validator workflows must differ.');
 if(!/^[a-zA-Z0-9_. /-]{1,100}$/.test(str(p.required_status_context,100)))reject('TRUSTED_POLICY','The required status context is invalid.');num(p.required_status_app_id);
 const seen=new Set<string>();for(const item of array(p.maintenance_checks,20)){const check=object(item);if(Object.keys(check).length!==3||!['name','app_id','workflow_id'].every(key=>Object.hasOwn(check,key)))reject('TRUSTED_POLICY','An ordinary check identity is invalid.');const name=str(check.name,100);num(check.app_id);num(check.workflow_id);if(!name||seen.has(name))reject('TRUSTED_POLICY','Ordinary check names must be unique.');seen.add(name);}
 if(p.max_changed_files!==undefined&&num(p.max_changed_files)>300)reject('TRUSTED_POLICY','The changed-file ceiling must be between one and 300.');
 return p as unknown as TrustedPolicy;
}
async function authorized(client:GitHubClient,repository:Repository,actor:string):Promise<void>{if(await client.permission(repository.full_name,actor)!=='write')reject('CREATOR_PERMISSION','The actor does not have current repository write permission.',4);}
function boundRun(run:WorkflowRun,repository:Repository,workflowId:number,event:string):void{
 if(run.repository_id!==repository.id||run.workflow_id!==workflowId||run.event!==event||run.status!=='completed'&&event!=='workflow_dispatch')reject('WORKFLOW_IDENTITY','The workflow run does not match the trusted numeric repository and workflow identities.');
}
export function resultPaths(files:ChangedFile[]):{run_id:string;submission_path:string}|null{
 const manifest=files.filter(f=>/^submissions\/[a-f0-9-]+\/submission\.json$/.test(f.filename));if(manifest.length!==1)return null;
 const path=manifest[0]!.filename;const run=path.split('/')[1]!;
 if(!/^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/.test(run))return null;
 if(files.some(f=>f.status!=='added'||f.previous_filename!==null||!([path,`submissions/${run}/note.txt`].includes(f.filename))))return null;
 return{run_id:run,submission_path:path};
}
export function creatorDataPaths(files:ChangedFile[]):boolean{return files.every(f=>(f.status==='added')&&f.previous_filename===null&&/^(evaluations|references)\/[a-z0-9]+(?:[-_][a-z0-9]+)*\.json$/.test(f.filename));}
export async function assertFreshContext(client:GitHubClient,context:Pick<TrustedContext,'repository'|'pr'|'head_sha'|'base_sha'>):Promise<void>{
 const [pr,base,currentRepo]=await Promise.all([client.pull(context.repository.full_name,context.pr.number),client.branchHead(context.repository.full_name,context.repository.default_branch),client.repository(context.repository.id)]);
 if(currentRepo.id!==context.repository.id||currentRepo.default_branch!==context.repository.default_branch||currentRepo.private||pr.state!=='open'||pr.merged||pr.head.sha!==context.head_sha||pr.head.repo.id!==context.pr.head.repo.id||pr.base.repo.id!==context.repository.id||pr.base.ref!==context.repository.default_branch||base!==context.base_sha||pr.base.sha!==context.base_sha)reject('STALE_PR','The pull request head or trusted base changed.',7);
}
export async function maintenanceChecks(client:GitHubClient,repository:Repository,head:string,policy:TrustedPolicy):Promise<void>{
 if(!policy.maintenance_checks.length)reject('MAINTENANCE_CHECKS','Maintenance review requires configured ordinary code checks.');
 const checks=object(await client.raw('GET',`${route(repository.full_name)}/commits/${head}/check-runs?per_page=100`));
 const rows=array(checks.check_runs,100);if(num(checks.total_count,0)>100)reject('MAINTENANCE_CHECKS','Code check inventory is ambiguous or too large.');
 for(const required of policy.maintenance_checks){
  const matches=rows.map(object).filter(c=>c.name===required.name&&num(object(c.app).id)===required.app_id);
  if(matches.length!==1)reject('MAINTENANCE_CHECKS','A required code check is missing or ambiguous.');const c=matches[0]!;
  if(c.status!=='completed'||c.conclusion!=='success'||sha(c.head_sha)!==head)reject('MAINTENANCE_CHECKS','A required code check has not passed for this head.');
  const url=new URL(str(c.details_url,2048));const expected=`/${repository.full_name}/actions/runs/`;if(url.origin!=='https://github.com'||!url.pathname.startsWith(expected))reject('MAINTENANCE_CHECKS','A code check is not bound to the expected repository workflow.');
  const runId=Number(url.pathname.slice(expected.length).split('/')[0]);num(runId);const run=await client.workflowRun(repository.full_name,runId);
  if(run.repository_id!==repository.id||run.workflow_id!==required.workflow_id||run.head_sha!==head||run.status!=='completed'||run.conclusion!=='success'||!['pull_request','push'].includes(run.event))reject('MAINTENANCE_CHECKS','A code check workflow identity does not match.');
 }
}
/** Caller derives trigger.kind from the trusted job event name, never donor input or artifacts. */
export async function prepareTrustedContext(client:GitHubClient,policy:TrustedPolicy,trigger:ValidationTrigger):Promise<TrustedContext>{
 parseTrustedPolicy(policy);const repository=await client.repository(policy.repository);if(repository.private)reject('PUBLIC_PROJECT_REQUIRED','This V1 contribution project must be public.');
 const base=await client.branchHead(repository.full_name,repository.default_branch);
 let number:number,expectedHead:string,reviewer:string|null=null,run:WorkflowRun|null=null;let maintenanceApproved=false;
 if(trigger.kind==='workflow_run'){
  const workflow=await client.workflow(repository.full_name,policy.advisory_workflow_path);if(workflow.path!==policy.advisory_workflow_path||workflow.state!=='active')reject('WORKFLOW_IDENTITY','The advisory workflow is not active at the configured path.');
  run=await client.workflowRun(repository.full_name,num(trigger.run_id));boundRun(run,repository,workflow.id,'pull_request');
  if (run.id !== trigger.run_id || run.pull_requests.length > 1)
   reject('PR_ASSOCIATION','The notification does not identify one unambiguous source run and PR.',7);
  const association = run.pull_requests[0];
  if (association) {
   if(association.base_repository_id!==repository.id||association.head_sha!==run.head_sha||association.head_repository_id!==run.head_repository_id)reject('PR_ASSOCIATION','The workflow pull-request identities disagree.');
   number=association.number;
  } else {
   // GitHub can leave pull_requests empty on fork notifications. Query PR history
   // using GitHub's own fork/branch identity, then independently re-read the PR.
   if (!run.head_repository_id || !run.head_branch || run.conclusion !== 'success')
    reject('PR_ASSOCIATION','The notification lacks a successful source run and exact fork branch; use maintainer dispatch.',7);
   const fork = await client.repository(run.head_repository_id);
   if(fork.id!==run.head_repository_id || !fork.fork || fork.parent_id!==repository.id || fork.private)
    reject('PR_ASSOCIATION','The notification does not identify a public direct fork of this project.',7);
   const matches = await client.listPulls(repository.full_name, fork.owner.login, run.head_branch, repository.default_branch, 2);
   if(matches.length!==1)reject('PR_ASSOCIATION','The fork branch has missing or ambiguous PR history; use maintainer dispatch.',7);
   const candidate = matches[0]!;
   if(candidate.state!=='open' || candidate.head.sha!==run.head_sha || candidate.head.ref!==run.head_branch ||
      candidate.head.repo.id!==fork.id || candidate.base.repo.id!==repository.id ||
      candidate.base.ref!==repository.default_branch || candidate.base.sha!==base)
    reject('PR_ASSOCIATION','The associated PR is closed or differs from the notification head or current project base.',7);
   number=candidate.number;
  }
  expectedHead=run.head_sha;
 }else if(trigger.kind==='workflow_dispatch'){
  const workflow=await client.workflow(repository.full_name,policy.validator_workflow_path);if(workflow.path!==policy.validator_workflow_path||workflow.state!=='active')reject('WORKFLOW_IDENTITY','The validator workflow identity is invalid.');
  run=await client.workflowRun(repository.full_name,num(trigger.run_id));boundRun(run,repository,workflow.id,'workflow_dispatch');
  await authorized(client,repository,run.actor.login);await authorized(client,repository,run.triggering_actor.login);
  if(run.head_sha!==base||sha(trigger.base_sha)!==base)reject('STALE_RULES','Maintainer dispatch is not running the current trusted default branch.',7);
  number=num(trigger.pr_number);expectedHead=sha(trigger.head_sha);reviewer=run.triggering_actor.login;maintenanceApproved=trigger.review_maintenance;
 }else{
  const user=await client.user();await authorized(client,repository,user.login);number=num(trigger.pr_number);expectedHead=sha(trigger.head_sha);reviewer=user.login;maintenanceApproved=trigger.review_maintenance??false;
 }
 const pr=await client.pull(repository.full_name,number);
 if(pr.number!==number||pr.base.repo.id!==repository.id||pr.base.ref!==repository.default_branch||pr.base.sha!==base||pr.head.sha!==expectedHead||pr.state!=='open'||pr.merged)reject('STALE_PR','The requested pull request is not at the expected open head and trusted base.',7);
 if(run&&trigger.kind==='workflow_run'&&(run.head_repository_id!==pr.head.repo.id || (run.head_branch && run.head_branch!==pr.head.ref)))reject('PR_ASSOCIATION','The workflow and current pull request identify different fork branches or repositories.');
 const project=parseRecord('project',await client.readFileAt(repository.full_name,base,'project.json',1024*1024));
 if(project.repository.toLowerCase()!==repository.full_name.toLowerCase())reject('PROJECT_REPOSITORY','The trusted project names another repository.');
 const files=await client.changedFiles(repository.full_name,pr.number,pr.changed_files,policy.max_changed_files??300);
 const result=resultPaths(files);
 const context:TrustedContext={repository,pr,head_sha:pr.head.sha,base_sha:base,changed_files:files,project,route:'maintenance',reviewer,source_workflow_run_id:run?.id??null,source_workflow_id:run?.workflow_id??null,submission:null,submission_bytes:null,submission_sha256:null,creator_records:[]};
 if(result){
  const bytes=await client.readFileAt(pr.head.repo.full_name,pr.head.sha,result.submission_path,project.limits.submission_bytes);
  const submission=parseRecord('submission',bytes,{limits:project.limits});
  if(submission.run_id!==result.run_id||submission.project_id!==project.id||!sameLogin(submission.contributor,pr.user.login))reject('CONTRIBUTOR_IDENTITY','The submission is not bound to the API pull-request author and run path.');
  for(const f of files)if(f.filename.endsWith('/note.txt'))await client.readFileAt(pr.head.repo.full_name,pr.head.sha,f.filename,project.limits.contributor_note_bytes);
  context.route='submission';context.submission=submission;context.submission_bytes=bytes;context.submission_sha256=createHash('sha256').update(bytes).digest('hex');
 }else if(creatorDataPaths(files)){
  await authorized(client,repository,pr.user.login);context.route='creator_data';
  for(const file of files){const bytes=await client.readFileAt(pr.head.repo.full_name,pr.head.sha,file.filename,1024*1024);const record=file.filename.startsWith('evaluations/')?parseRecord('evaluation',bytes):parseRecord('reference-entry',bytes);
   if(file.filename.split('/')[1]!==`${record.id}.json`)reject('CREATOR_RECORD_IDENTITY','A creator record filename must match its immutable ID.');
   if('imported_by'in record&&!sameLogin(record.imported_by,pr.user.login))reject('CREATOR_IDENTITY','A reference import claims another importing actor.');context.creator_records.push({path:file.filename,bytes});}
 }else{
  // Any attempt to modify rules/workflows alongside a result cannot route around result admission.
  if(files.some(f=>f.filename.startsWith('submissions/')))reject('SUBMISSION_PATHS','A result PR must contain exactly one new run and its optional plain-text note.');
  if(!maintenanceApproved||!reviewer)reject('MAINTENANCE_REVIEW','Maintenance requires explicit creator review of this exact head and base.',6);
  await authorized(client,repository,reviewer);await maintenanceChecks(client,repository,pr.head.sha,policy);context.route='maintenance';
 }
 await assertFreshContext(client,context);return context;
}
export async function assertProtectedBranch(client:GitHubClient,repository:Repository,policy:TrustedPolicy):Promise<void>{
 if(!repository.allow_merge_commit)reject('MERGE_CONFIGURATION','Merge commits are required for exact parent verification.');
 const p=object(await client.raw('GET',`${route(repository.full_name)}/branches/${encodeURIComponent(repository.default_branch)}/protection`));
 const statuses=object(p.required_status_checks);if(statuses.strict!==true||object(p.enforce_admins).enabled!==true||object(p.allow_force_pushes).enabled!==false||object(p.allow_deletions).enabled!==false)reject('BRANCH_PROTECTION','The default branch must enforce strict checks, administrators, and no force pushes or deletions.');
 const matching=array(statuses.checks,100).map(object).filter(c=>c.context===policy.required_status_context&&c.app_id===policy.required_status_app_id);if(matching.length!==1)reject('BRANCH_PROTECTION','The required trusted status is missing or not bound to its app.');
 if(p.required_pull_request_reviews){const reviews=object(p.required_pull_request_reviews);if(num(reviews.required_approving_review_count,0)>0&&reviews.dismiss_stale_reviews!==true)reject('BRANCH_PROTECTION','Configured review approvals must be dismissed after updates.');
  if(reviews.bypass_pull_request_allowances){const bypass=object(reviews.bypass_pull_request_allowances);for(const key of ['users','teams','apps'])if(array(bypass[key]??[],100).length)reject('BRANCH_PROTECTION','Pull-request review bypass allowances are not supported.');}
 }
}
/** Reviewed acceptance needs no new branch rules, but never uses administrator bypass. */
export async function assertAcceptanceConfiguration(client:GitHubClient,repository:Repository,policy:TrustedPolicy,prNumber?:number):Promise<void>{
 if(policy.acceptance_mode!=='reviewed')return assertProtectedBranch(client,repository,policy);
 if(!repository.allow_merge_commit)reject('MERGE_CONFIGURATION','Enable merge commits to retain exact contribution parents.');
 let protectedBranch=false;
 try{await client.raw('GET',`${route(repository.full_name)}/branches/${encodeURIComponent(repository.default_branch)}/protection`);protectedBranch=true;}
 catch(error){if(!(error instanceof GitHubError&&error.status===404))throw error;}
 const rules=await client.raw('GET',`${route(repository.full_name)}/rules/branches/${encodeURIComponent(repository.default_branch)}`);
 if(!Array.isArray(rules))reject('BRANCH_RULES','GitHub did not return the applied branch rules.');
 protectedBranch ||= rules.length>0;
 if(protectedBranch&&prNumber!==undefined){
  const pr=object(await client.raw('GET',`${route(repository.full_name)}/pulls/${prNumber}`));
  if(pr.merged!==true&&(pr.mergeable!==true||pr.mergeable_state!=='clean'))reject('EXISTING_PROTECTION','Existing repository protections are not satisfied. Wait for the required checks and reviews; acceptance will not bypass them.',7);
 }
}
/** Caller has already obtained the explicit creator decision and canonical artifact custody. */
export async function mergeExactHead(client:GitHubClient,context:TrustedContext,policy:TrustedPolicy):Promise<MergeResult>{
 const user=await client.user();await authorized(client,context.repository,user.login);await assertAcceptanceConfiguration(client,context.repository,policy,context.pr.number);await assertFreshContext(client,context);
 const reply=object(await client.raw('PUT',`${route(context.repository.full_name)}/pulls/${context.pr.number}/merge`,{sha:context.head_sha,merge_method:'merge',commit_title:`Accept contribution PR #${context.pr.number}`}));
 if(reply.merged!==true)reject('MERGE_REFUSED','GitHub refused the protected exact-head merge.',7);const commit=sha(reply.sha);
 const [merged,pr]=await Promise.all([client.gitCommit(context.repository.full_name,commit),client.pull(context.repository.full_name,context.pr.number)]);
 const verified=merged.sha===commit&&merged.parents.length===2&&merged.parents[0]===context.base_sha&&merged.parents[1]===context.head_sha&&pr.merged&&pr.head.sha===context.head_sha&&pr.merge_commit_sha===commit;
 return{merged:true,verified,merge_commit:commit,head_sha:context.head_sha,base_sha:context.base_sha,reason:verified?null:'The actual merge differs from validated parents; revalidate before issuing a receipt.'};
}
