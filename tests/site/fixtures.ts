/** Synthetic publication records. They are not live acceptance evidence. */
import {project,task,submission,validationReport,acceptanceReceipt,referenceEntry,SEED,TIME,END} from '../../fixtures/contracts/builders.js';
import {recordDigest,type TaskV1,type Submission} from '../../src/contracts/index.js';
import type {PublicRun,PublicSiteInput,ToolchainPin} from '../../src/site/types.js';
export const pin:ToolchainPin={repository:'creator/contribution-kit',tag:'v0.1.0-dev.1',asset:'agent-contribution-kit-0.1.0-dev.1.zip',sha256:'e7b82d4ac936f0156cab3289d7e04fd218ac7bca91ec436f5d1a96ea2933f5d4'};
export function bindRun(s:Submission,t:TaskV1):PublicRun{
 const taskHash=recordDigest(t);s.execution_declaration.selected_configuration=structuredClone(s.configuration.requested);s.task_id=t.id;s.task_revision=t.revision;s.task_definition_sha256=taskHash;s.seed_sha256=t.seed.sha256;s.condition_id=t.condition.id;s.execution_declaration.task_definition_sha256=taskHash;s.execution_declaration_sha256=recordDigest(s.execution_declaration);s.segments.forEach(segment=>segment.launch_configuration_sha256=s.execution_declaration_sha256);
 const report=validationReport();Object.assign(report,{run_id:s.run_id,submission_sha256:recordDigest(s),task_definition_sha256:taskHash});const receipt=acceptanceReceipt();Object.assign(receipt,{run_id:s.run_id,submission_sha256:recordDigest(s),task_definition_sha256:taskHash,report_sha256:recordDigest(report),canonical_artifacts:s.artifacts.map(a=>({artifact_id:a.id,size_bytes:a.size_bytes,sha256:a.sha256,parts:a.parts.map(p=>({index:p.index,size_bytes:p.size_bytes,sha256:p.sha256,source:{provider:'github',repository_id:p.repository_id,release_id:p.release_id,asset_id:p.asset_id},canonical:{provider:'github',repository_id:10,release_id:20,asset_id:p.asset_id+100},custody_verified_at:'2026-12-05T12:02:00.000Z',anonymous_readback_at:'2026-12-05T12:04:00.000Z'}))}))});
 return{submission:s,task:t,report,receipt,evaluations:[],downloads:s.artifacts.map(a=>({artifact_id:a.id,name:a.name,media_type:a.media_type,size_bytes:a.size_bytes,sha256:a.sha256,availability:'available',parts:a.parts.map(p=>({index:p.index,size_bytes:p.size_bytes,sha256:p.sha256,url:`https://github.com/creator/example/releases/download/canonical/${a.id}.part-${p.index}.bin`}))})),media:[]};
}
export function siteInput():PublicSiteInput{
 const p=project();p.title='The OpenPop Fieldbook';p.description='Give your agent a world to build. Contribute a complete map trial or a carefully crafted character improvement.';p.publication.site_title='OpenPop / Fieldbook';
 const t=task();t.title='Build a place worth playing';const first=bindRun(submission('failed'),t),second=structuredClone(first);second.submission.run_id='f1e755ca-9293-4e68-b7df-f161bec9f6b6';second.submission.configuration.observed.effort={value:null,source:'unavailable',evidence:null};const rebound=bindRun(second.submission,t);
 return{project:p,tasks:[{definition:t,seed:SEED,recommendation:'Bring the strongest supported setup you can spare.'}],toolchain:pin,runs:[first,rebound],references:[referenceEntry()],generated_at:END};
}
/** A synthetic accepted reviewed run with genuinely unavailable native observations. */
export function limitedRun():PublicRun {
 const definition=task();definition.revision='reviewed-v2';definition.condition.id='reviewed-v2';definition.extensions={evidence_policy:'reviewed'};
 const run=bindRun(submission('failed'),definition),limitation='Native transcript is unavailable; the requested model was not observed.';
 run.submission={...run.submission,schema_version:2};
 run.submission.configuration.observed.model={value:null,source:'unavailable',evidence:null};
 run.submission.configuration.observed.effort={value:null,source:'unavailable',evidence:null};
 run.report={...run.report,schema_version:2,validator_version:'2.0.0',evidence_policy:'reviewed',evidence_coverage:'limited',limitations:[limitation],findings:[{code:'transcript-missing',kind:'missing_evidence',message:limitation}],evidence_gaps:[limitation],submission_sha256:recordDigest(run.submission)};
 run.receipt={...run.receipt,schema_version:2,evidence_policy:'reviewed',evidence_coverage:'limited',limitations:[limitation],submission_sha256:recordDigest(run.submission),report_sha256:recordDigest(run.report)};
 return run;
}
