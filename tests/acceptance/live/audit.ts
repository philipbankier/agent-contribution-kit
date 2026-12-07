/** Read-only evidence audit. Completeness is not independent product certification. */
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { hashFile, reassembleParts } from '../../../src/artifacts/index.js';
import { downloadArtifactPart } from '../../../src/github/download.js';
import { assertSafeRelativePath, parseRecord, parseJsonStrict, sha256Bytes, type EvaluationV1 } from '../../../src/contracts/index.js';
import { readBounded, resolveWithin } from '../../../src/shared/io.js';
import { inspectRun, downloadCanonicalArtifact, type InspectedRun } from '../../../src/creator/inspect.js';
import { verifyEvaluation } from '../../../src/creator/evaluate.js';
import { ORIGINAL_CHARACTERS } from '../../../src/profiles/openpop/constants.js';
import type { GitHubClient } from '../../../src/github/client.js';
import { handVideoArtifacts, isRequiredHand, isRequiredOpenPopMap, REQUIRED_HAND, validHandVideoSelection, validPlaybackReview, validProbeReport, verifyMp4Container, wholeHandDelivery, type HandVideoFinding, type HandVideoSelection } from './hand.js';
export { REQUIRED_HAND } from './hand.js';

export const REQUIRED_OBSERVATIONS = {
 D1:['independent_creator','configuration_only','own_accounts','accepted_credit_visible'],
 D2:['real_native_whole_attempt','original_outputs','trusted_acceptance','public_result','hand_source_tool_reference_provenance'],
 D3:['both_original_seeds','distinct_no_headset_revisions','no_shared_code_edit','real_map_pilot'],
 D4:['real_failed_trial_admitted','missing_recorder_rejected','outcome_not_inferred_from_exit'],
 D5:['real_original_character','technical_checks','creator_prefers_candidate','actual_source_adoption'],
 D6:['nontechnical_benchmark','nontechnical_improvement','no_maintainer_rescue','time_and_friction_recorded'],
 D7:['claude_code','codex','antigravity_cli','subscription_only','exact_versions_and_limits'],
 D8:['prerequisite_stops_before_inference','quota_or_process_interruption','exact_session_recovery','upload_resume_without_inference'],
 D9:['checker_tampering_rejected','stale_head_and_base_rejected','exact_apk_device_playtest','blind_packet_identity_check','actual_worker_canary'],
 D10:['donor_staging_removed','upstream_baseline_unavailable','anonymous_canonical_download','editable_source_reconstructed','documented_rebuild'],
 H1:['video_format_and_playback_review','scored_hand_or_delivery_control_labeled'],
} as const;
export type CriterionId = keyof typeof REQUIRED_OBSERVATIONS;
export const CLIENT_SCENARIOS = ['fresh_root_child','nested_or_reawakened_child','interruption_exact_session_resume','subscription_mode'] as const;
interface EvidenceFile {id:string;path:string;sha256:string;size_bytes:number;source:'live';description:string}
interface Participant {id:string;github_login:string;own_accounts:true;independent_creator:boolean;nontechnical:boolean;attestation_file:string}
interface RunReference {id:string;repository:string;run_id:string;receipt_id:string;submission_sha256:string;task_sha256:string;evaluation_file:string|null;artifact_checks:{artifact_id:string;sha256:string}[]}
interface Criterion {observations:Record<string,{evidence:string[];reviewed_by:string}>;runs:string[]}
interface HumanSession {participant:string;kind:'benchmark'|'improvement'|'creator_setup';run:string;rescue_count:number;time_to_first_work_seconds:number;upload_retries:number;review_minutes:number;confusing_steps:string[];evidence:string}
interface ClientCase {client:'claude-code'|'codex'|'antigravity-cli';version:string;os:string;arch:string;run:string;scenarios:Record<string,string[]>}
export interface LiveEvidenceManifest {
 schema_version:2;implementation_commit:string;review:{reviewed_by:string;reviewed_at:string;evidence:string};
 files:EvidenceFile[];participants:Participant[];runs:RunReference[];criteria:Record<CriterionId,Criterion>;
 human_sessions:HumanSession[];clients:ClientCase[];max_download_bytes:number;hand_video:HandVideoSelection|null;
}
export interface LiveEvidenceAudit {
 schema_version:2;status:'incomplete'|'complete_for_independent_review';complete_for_review:boolean;certified:false;
 implementation_commit:string|null;criteria:{id:CriterionId;complete:boolean;missing:string[]}[];
 problems:string[];verified_files:number;verified_runs:number;verified_artifacts:number;limitations:string[];hand_video:HandVideoFinding;
}
export interface LiveAuditOptions {evidenceDirectory:string;client?:GitHubClient;expectedImplementationCommit?:string;now?:()=>Date}
const object=(v:unknown):v is Record<string,unknown>=>v!==null&&typeof v==='object'&&!Array.isArray(v);
const text=(v:unknown,max=500):v is string=>typeof v==='string'&&v.trim().length>0&&v.length<=max;
const sha=(v:unknown,length=64):v is string=>typeof v==='string'&&new RegExp(`^[a-f0-9]{${length}}$`).test(v)&&!/^([a-f0-9])\1+$/.test(v);
const bounded=(v:unknown,max:number):v is number=>Number.isSafeInteger(v)&&Number(v)>=0&&Number(v)<=max;
const list=(v:unknown,max=1000):v is unknown[]=>Array.isArray(v)&&v.length<=max;
const exact=(v:Record<string,unknown>,keys:string[])=>Object.keys(v).sort().join('|')===keys.sort().join('|');
function validManifest(v:unknown):v is LiveEvidenceManifest {
 if(!object(v)||!exact(v,['schema_version','implementation_commit','review','files','participants','runs','criteria','human_sessions','clients','max_download_bytes','hand_video'])||v.schema_version!==2||!validHandVideoSelection(v.hand_video)||!sha(v.implementation_commit,40)||!bounded(v.max_download_bytes,1024**4)||!object(v.review)||!exact(v.review,['reviewed_by','reviewed_at','evidence'])||!text(v.review.reviewed_by)||!text(v.review.evidence)||!text(v.review.reviewed_at)||!Number.isFinite(Date.parse(v.review.reviewed_at)))return false;
 if(!list(v.files)||!list(v.participants,100)||!list(v.runs,100)||!list(v.human_sessions,100)||!list(v.clients,30)||!object(v.criteria)||!exact(v.criteria,Object.keys(REQUIRED_OBSERVATIONS)))return false;
 if(!v.files.every(f=>object(f)&&exact(f,['id','path','sha256','size_bytes','source','description'])&&text(f.id,128)&&text(f.path,4096)&&sha(f.sha256)&&bounded(f.size_bytes,20*1024**3)&&f.source==='live'&&text(f.description,2000)))return false;
 if(!v.participants.every(p=>object(p)&&exact(p,['id','github_login','own_accounts','independent_creator','nontechnical','attestation_file'])&&text(p.id,128)&&text(p.github_login,100)&&p.own_accounts===true&&typeof p.independent_creator==='boolean'&&typeof p.nontechnical==='boolean'&&text(p.attestation_file,128)))return false;
 if(!v.runs.every(r=>object(r)&&exact(r,['id','repository','run_id','receipt_id','submission_sha256','task_sha256','evaluation_file','artifact_checks'])&&text(r.id,128)&&text(r.repository,250)&&text(r.run_id,128)&&text(r.receipt_id,128)&&sha(r.submission_sha256)&&sha(r.task_sha256)&&(r.evaluation_file===null||text(r.evaluation_file,128))&&list(r.artifact_checks,128)&&r.artifact_checks.every(a=>object(a)&&exact(a,['artifact_id','sha256'])&&text(a.artifact_id,128)&&sha(a.sha256))))return false;
 if(!Object.values(v.criteria).every(c=>object(c)&&exact(c,['observations','runs'])&&object(c.observations)&&Object.values(c.observations).every(o=>object(o)&&exact(o,['evidence','reviewed_by'])&&text(o.reviewed_by,128)&&list(o.evidence,100)&&o.evidence.every(e=>text(e,128)))&&list(c.runs,100)&&c.runs.every(r=>text(r,128))))return false;
 if(!v.human_sessions.every(s=>object(s)&&exact(s,['participant','kind','run','rescue_count','time_to_first_work_seconds','upload_retries','review_minutes','confusing_steps','evidence'])&&text(s.participant,128)&&['benchmark','improvement','creator_setup'].includes(String(s.kind))&&text(s.run,128)&&bounded(s.rescue_count,1000)&&bounded(s.time_to_first_work_seconds,86400*30)&&bounded(s.upload_retries,10000)&&bounded(s.review_minutes,60*24*30)&&list(s.confusing_steps,100)&&s.confusing_steps.every(x=>text(x,2000))&&text(s.evidence,128)))return false;
 return v.clients.every(c=>object(c)&&exact(c,['client','version','os','arch','run','scenarios'])&&['claude-code','codex','antigravity-cli'].includes(String(c.client))&&text(c.version,128)&&text(c.os,32)&&text(c.arch,32)&&text(c.run,128)&&object(c.scenarios)&&exact(c.scenarios,[...CLIENT_SCENARIOS])&&Object.values(c.scenarios).every(s=>list(s,100)&&s.every(x=>text(x,128))));
}

/** Reads reviewed evidence and, when explicitly provided, GitHub objects and canonical bytes. Never launches a model or publishes. */
export async function auditLiveEvidence(input:unknown,options:LiveAuditOptions):Promise<LiveEvidenceAudit>{
 const result:LiveEvidenceAudit={schema_version:2,status:'incomplete',complete_for_review:false,certified:false,implementation_commit:null,criteria:Object.keys(REQUIRED_OBSERVATIONS).map(id=>({id:id as CriterionId,complete:false,missing:[]})),problems:[],verified_files:0,verified_runs:0,verified_artifacts:0,hand_video:{source:'none',verified:false,run:null,artifact_id:null,sha256:null,scored_hand_produced:false},limitations:['Reviewed attestations are human evidence, not cryptographic proof of usability, independence or account mode.','Native traces are editable local evidence, not provider attestation.','MP4 structure/digest checks do not decode media or establish anatomy, quality or playback; reviewed probe/player evidence and human findings remain necessary. A delivery control is never a scored hand result.','A complete audit requires a separate independent human release decision; it never certifies the product or publishes it.']};
 const problem=(message:string)=>result.problems.push(message);
 if(!validManifest(input)){problem('A schema-version 2 manifest with D1–D10, expanded hand observations, H1 and explicit hand_video is required; version 1 cannot satisfy the expanded release scope. Check required fields/types and live reviewed evidence.');for(const criterion of result.criteria)criterion.missing.push('A complete strict schema-version 2 live-evidence manifest is required.');return result;}
 const manifest=input;result.implementation_commit=manifest.implementation_commit;
 if(options.expectedImplementationCommit!==undefined&&manifest.implementation_commit!==options.expectedImplementationCommit)problem('Evidence was reviewed for another implementation commit.');
 if(Date.parse(manifest.review.reviewed_at)>(options.now?.()??new Date()).getTime()+60_000)problem('The review timestamp is in the future.');
 const files=new Map<string,EvidenceFile>(),participants=new Map(manifest.participants.map(p=>[p.id,p])),refs=new Map(manifest.runs.map(r=>[r.id,r])),verified=new Map<string,InspectedRun>();
 if(participants.size!==manifest.participants.length||new Set(manifest.participants.map(p=>p.github_login.toLowerCase())).size!==manifest.participants.length||refs.size!==manifest.runs.length||new Set(manifest.runs.map(r=>`${r.repository}/${r.run_id}`)).size!==manifest.runs.length)problem('Participant or run identities are duplicated.');
 for(const file of manifest.files){if(files.has(file.id)){problem(`Duplicate evidence ID: ${file.id}`);continue;}try{assertSafeRelativePath(file.path);await hashFile(await resolveWithin(options.evidenceDirectory,file.path),{expectedSha256:file.sha256,expectedSizeBytes:file.size_bytes,maxBytes:20*1024**3});files.set(file.id,file);result.verified_files++;}catch{problem(`Evidence file is missing, unsafe, changed or over limit: ${file.id}`);}}
 const evidence=(ids:string[])=>ids.length>0&&ids.every(id=>files.has(id));
 for(const participant of manifest.participants)if(!files.has(participant.attestation_file))problem(`Participant attestation is unavailable: ${participant.id}`);
 if(!participants.has(manifest.review.reviewed_by)||!files.has(manifest.review.evidence))problem('The release evidence review lacks its named participant or reviewed evidence file.');
 if(result.problems.length){for(const criterion of result.criteria)criterion.missing.push('Local reviewed evidence must pass before remote verification.');return result;}
 let downloaded=0;const checkedArtifacts=new Map<string,Set<string>>(),checkedMp4=new Map<string,Set<string>>(),evaluations=new Map<string,EvaluationV1>();
 if(!options.client)problem('Remote receipt/artifact verification was not requested; supply the explicit read-only GitHub verifier.');
 else for(const reference of manifest.runs){
  try{
   const accepted=await inspectRun(options.client,{repository:reference.repository,runId:reference.run_id,receiptId:reference.receipt_id});
   const current=await inspectRun(options.client,{repository:reference.repository,runId:reference.run_id});
   if(current.receipt.id!==accepted.receipt.id||accepted.report.admission!=='eligible'||accepted.receipt.submission_sha256!==reference.submission_sha256||accepted.receipt.task_definition_sha256!==reference.task_sha256)throw new Error('Exact current evidence binding differs');
   verified.set(reference.id,accepted);result.verified_runs++;
   if(reference.evaluation_file!==null){const file=files.get(reference.evaluation_file);if(!file)throw new Error('Missing reviewed evaluation');const value=parseRecord('evaluation',await readBounded(await resolveWithin(options.evidenceDirectory,file.path),1024*1024));evaluations.set(reference.id,await verifyEvaluation(options.client,{repository:reference.repository,runId:reference.run_id,evaluation:value}));}
   const ids=new Set<string>();checkedArtifacts.set(reference.id,ids);
   for(const check of reference.artifact_checks){const artifact=accepted.submission.artifacts.find(a=>a.id===check.artifact_id);if(!artifact||artifact.sha256!==check.sha256||ids.has(check.artifact_id))throw new Error('Artifact identity differs');downloaded+=artifact.size_bytes;if(downloaded>manifest.max_download_bytes)throw new Error('Declared audit transfer ceiling exceeded');
    const temporary=await mkdtemp(join(tmpdir(),'ack-live-audit-'));try{const path=join(temporary,'artifact');await downloadCanonicalArtifact(options.client,{accepted,artifactId:artifact.id,destination:path});ids.add(artifact.id);result.verified_artifacts++;
     if(isRequiredHand(accepted)&&handVideoArtifacts(accepted).some(a=>a.id===artifact.id))try{await verifyMp4Container(path,artifact);const checked=checkedMp4.get(reference.id)??new Set<string>();checked.add(artifact.id);checkedMp4.set(reference.id,checked);}catch{/* Preserve the accepted trial; H1 reports missing format proof. */}
    }finally{await rm(temporary,{recursive:true,force:true});}
   }
   if(manifest.criteria.D10.runs.includes(reference.id))for(const baseline of accepted.receipt.canonical_baseline_refs){downloaded+=baseline.artifact.size_bytes;if(downloaded>manifest.max_download_bytes)throw new Error('Declared audit transfer ceiling exceeded');const temporary=await mkdtemp(join(tmpdir(),'ack-live-baseline-'));try{const parts=[];for(const part of baseline.artifact.parts){const bytes=await downloadArtifactPart(options.client,part,join(temporary,`part-${part.index}`),{anonymous:true});parts.push({...bytes,index:part.index,name:`part-${part.index}`});}await reassembleParts({sha256:baseline.artifact.sha256,size_bytes:baseline.artifact.size_bytes,parts},join(temporary,'baseline'),{expectedSha256:baseline.artifact.sha256,expectedSizeBytes:baseline.artifact.size_bytes,maxBytes:baseline.artifact.size_bytes});result.verified_artifacts++;}finally{await rm(temporary,{recursive:true,force:true});}}
  }catch{problem(`Canonical receipt/artifact verification did not pass: ${reference.id}`);verified.delete(reference.id);}
 }
 for(const criterion of result.criteria){const recorded=manifest.criteria[criterion.id],required=REQUIRED_OBSERVATIONS[criterion.id] as readonly string[];
  if(Object.keys(recorded.observations).some(key=>!required.includes(key)))criterion.missing.push('Unknown observation cannot replace a required check.');
  for(const name of required){const observed=recorded.observations[name];if(!observed||!participants.has(observed.reviewed_by)||!evidence(observed.evidence))criterion.missing.push(`Reviewed live observation required: ${name}`);}
  if(!recorded.runs.length||recorded.runs.some(id=>!verified.has(id)))criterion.missing.push('Exact current accepted run bindings are unavailable.');
 }
 const add=(id:CriterionId,message:string)=>result.criteria.find(c=>c.id===id)!.missing.push(message);
 const hasSession=(kind:HumanSession['kind'],predicate:(participant:Participant)=>boolean,criterion:CriterionId)=>manifest.human_sessions.some(session=>{const run=verified.get(session.run),participant=participants.get(session.participant);return session.kind===kind&&session.rescue_count===0&&files.has(session.evidence)&&run&&manifest.criteria[criterion].runs.includes(session.run)&&participant&&predicate(participant)&&(kind==='creator_setup'?run.project.maintainers.some(login=>login.toLowerCase()===participant.github_login.toLowerCase()):run.task.kind===kind&&run.submission.contributor.toLowerCase()===participant.github_login.toLowerCase());});
 if(!hasSession('creator_setup',p=>p.independent_creator,'D1'))add('D1','A reviewed independent creator session without rescue is required.');
 if(!manifest.participants.some(person=>person.nontechnical&&(['benchmark','improvement'] as const).every(kind=>hasSession(kind,p=>p.id===person.id,'D6'))))add('D6','The same nontechnical donor must complete both submission types without rescue.');
 for(const name of ['claude-code','codex','antigravity-cli'] as const){const cases=manifest.clients.filter(c=>c.client===name);if(!cases.some(c=>{const run=verified.get(c.run);return run&&manifest.criteria.D7.runs.includes(c.run)&&run.submission.harness.client===c.client&&run.submission.harness.client_version===c.version&&run.submission.authentication.account_mode==='subscription'&&run.submission.authentication.included_plan_declared&&run.task.prerequisites.platforms.some(p=>p.os===c.os&&p.arch===c.arch)&&CLIENT_SCENARIOS.every(s=>evidence(c.scenarios[s]!));}))add('D7',`No fully bound live subscription/client scenario evidence: ${name}`);}
 if(!manifest.criteria.D4.runs.some(id=>['failed','refused','limit_reached'].includes(verified.get(id)?.submission.outcome.status??'')))add('D4','The accepted evidence lacks an actual failed/refused/allowed-limit trial.');
 const handRuns=manifest.criteria.D2.runs.filter(id=>{const run=verified.get(id);return run&&isRequiredHand(run);});
 if(!handRuns.length)add('D2',`An accepted hand trial must match the required exact task/revision/condition/seed and task digest ${REQUIRED_HAND.task_sha256}; a starter or other revision cannot substitute.`);
 for(const id of handRuns){const run=verified.get(id)!;
  if(!wholeHandDelivery(run))add('D2',`The required hand trial lacks a whole allowed ending or claims produced without hand-demo.mp4; a failed trial needs its explicit permitted video absence: ${id}`);
  if(run.submission.outcome.status==='produced'&&!handVideoArtifacts(run).some(artifact=>checkedMp4.get(id)?.has(artifact.id)))add('D2',`A produced hand requires an anonymously retrieved, hash-checked MP4 container; a separate delivery control cannot replace its missing or invalid bytes: ${id}`);
 }
 if(!manifest.criteria.D2.runs.some(id=>{const run=verified.get(id);return run&&isRequiredOpenPopMap(run)&&manifest.criteria.D3.runs.includes(id);}))add('D2','An accepted OpenPop map pilot must be designated in both D2 and D3 alongside the exact hand trial.');
 if(!manifest.criteria.D5.runs.some(id=>{const run=verified.get(id);return run?.task.kind==='improvement'&&ORIGINAL_CHARACTERS.some(character=>character.id===run.task.improvement?.target_id)&&evaluations.get(id)?.creator_decision==='adopted';}))add('D5','An accepted original OpenPop character improvement with verified exact source adoption is required.');
 if(!manifest.criteria.D3.runs.some(id=>{const run=verified.get(id);return run&&isRequiredOpenPopMap(run);}))add('D3','An accepted OpenPop map must match a reviewed exact task/revision/condition/seed/digest alongside the reviewed definitions; a renamed starter cannot substitute.');
 if(!manifest.criteria.D9.runs.some(id=>{const run=verified.get(id),evaluation=evaluations.get(id);return run&&evaluation&&run.submission.artifacts.some(a=>a.sha256===evaluation.artifact_sha256&&a.media_type==='application/vnd.android.package-archive')&&evaluation.findings.some(f=>f.artifact_sha256===evaluation.artifact_sha256&&run.task.checks.some(c=>c.id===f.id&&(c.stage==='device'||c.stage==='human')));}))add('D9','An independently bound exact-APK device/human evaluation is required.');
 for(const id of manifest.criteria.D10.runs){const run=verified.get(id),checks=checkedArtifacts.get(id);if(!run||!checks||run.submission.artifacts.some(a=>!checks.has(a.id)))add('D10',`Every accepted artifact must be anonymously reassembled and hash-checked: ${id}`);}
 if(!manifest.criteria.D10.runs.some(id=>verified.get(id)?.submission.rebuild))add('D10','At least one designated trial must include reconstructible editable-source delivery metadata.');
 const eligibleHands=handRuns.filter(id=>wholeHandDelivery(verified.get(id)!));
 if(!eligibleHands.some(id=>manifest.criteria.H1.runs.includes(id)))add('H1','H1 must reference the same exact whole hand trial required by D2, even when its video is a separate delivery control.');
 const selection=manifest.hand_video;
 if(!selection)add('H1','A reviewed canonical scored-hand MP4 or explicitly separate delivery-control MP4 is required; truthful failure alone does not prove video delivery.');
 else try{
  let videoSha:string,scoredProduced=false;
  if(selection.source==='scored_hand'){
   const run=verified.get(selection.run),artifact=run&&handVideoArtifacts(run).find(a=>a.id===selection.artifact_id);
   if(!run||!eligibleHands.includes(selection.run)||!manifest.criteria.H1.runs.includes(selection.run)||!artifact||!checkedArtifacts.get(selection.run)?.has(artifact.id)||!checkedMp4.get(selection.run)?.has(artifact.id))throw new Error('Exact canonical hand MP4 was not verified');
   videoSha=artifact.sha256;scoredProduced=run.submission.outcome.status==='produced';
  }else{
   const file=files.get(selection.file);if(!file||file.size_bytes>1024**3)throw new Error('Delivery control is unavailable or too large');
   await verifyMp4Container(await resolveWithin(options.evidenceDirectory,file.path),file);videoSha=file.sha256;
  }
  const reviewFile=files.get(selection.review_file);if(!reviewFile)throw new Error('Video review is missing');
  const reviewBytes=await readBounded(await resolveWithin(options.evidenceDirectory,reviewFile.path),1024*1024);
  if(reviewBytes.length!==reviewFile.size_bytes||sha256Bytes(reviewBytes)!==reviewFile.sha256)throw new Error('Video review changed after initial verification');
  const review=parseJsonStrict(reviewBytes);
  const hasProof=(ids:string[])=>evidence(ids)&&ids.every(id=>id!==selection.review_file&&(selection.source!=='delivery_control'||id!==selection.file));
  if(!validPlaybackReview(review,selection.source,videoSha,hasProof,id=>participants.has(id)))throw new Error('Playback/probe review differs');
  const probeFile=files.get(review.probe_evidence[0]!)!,probeBytes=await readBounded(await resolveWithin(options.evidenceDirectory,probeFile.path),1024*1024);
  if(probeBytes.length!==probeFile.size_bytes||sha256Bytes(probeBytes)!==probeFile.sha256||!validProbeReport(parseJsonStrict(probeBytes),review))throw new Error('Retained probe does not establish the reviewed video stream/duration/frame count');
  result.hand_video={source:selection.source,verified:true,run:selection.source==='scored_hand'?selection.run:null,artifact_id:selection.source==='scored_hand'?selection.artifact_id:null,sha256:videoSha,scored_hand_produced:scoredProduced};
 }catch{add('H1','The selected video lacks exact MP4 format, digest, reviewed probe/playback or seven-task evidence. File names, MIME types and self-declared success alone do not pass.');}
 for(const criterion of result.criteria)criterion.complete=criterion.missing.length===0&&result.problems.length===0;
 result.verified_runs=verified.size;
 result.complete_for_review=result.problems.length===0&&result.criteria.every(c=>c.complete);result.status=result.complete_for_review?'complete_for_independent_review':'incomplete';return result;
}
