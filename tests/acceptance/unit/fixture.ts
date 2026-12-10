/** Synthetic native-shaped evidence and API storage; no real model calls or network traffic. */
import { writeFile, mkdir } from 'node:fs/promises';
import { join } from 'node:path';
import { canonicalJson, parseRecord, recordDigest, sha256Bytes } from '../../../src/contracts/index.js';
import type { ArtifactV1, JsonValue, SubmissionV1, NormalizedEvidenceV1 } from '../../../src/contracts/types.js';
import { task, project, submission, RUN_ID, SEED, TIME, END } from '../../../fixtures/contracts/builders.js';
import { normalizeEvidence } from '../../../src/clients/evidence.js';
// This historical transcript predates mandatory Codex cli_version evidence.
const ADAPTER_VERSION = '1.4.0';
import { mergeEvidence } from '../../../src/core/seal.js';
import type { EvidenceInventory } from '../../../src/core/client.js';
import type { RecorderEvent } from '../../../src/core/recorder.js';
import type { LocalEvidenceArtifact } from '../../../src/validation/types.js';
import { FixtureClient, clone } from '../../github/fixture.js';
import { GitHubError } from '../../../src/github/index.js';
import type { Method, Release } from '../../../src/github/types.js';
export const ROOT = '11111111-1111-4111-8111-111111111111';
export interface TrialFixture { directory:string; task:ReturnType<typeof task>; project:ReturnType<typeof project>; submission:SubmissionV1; normalized:NormalizedEvidenceV1; artifacts:LocalEvidenceArtifact[]; bodies:Map<string,Buffer>; recorder:RecorderEvent[]; rewrite(id:string,bytes:Buffer):Promise<void>; sync():Promise<void> }
export async function trialFixture(directory:string, options:{terminal?:boolean;limit?:boolean;seed?:string;model?:string;hiddenGap?:boolean}={}):Promise<TrialFixture> {
 await mkdir(directory,{recursive:true}); const definition=task(), record=submission('failed'); record.harness.adapter_version=ADAPTER_VERSION; record.segments[0]!.native_session_id=ROOT;record.segments[0]!.termination_reason=options.limit?'wall_time_limit':'completed';record.outcome.terminal_reason=record.segments[0]!.termination_reason;
 if(options.limit){record.execution_declaration.limit={kind:'elapsed_wall_time',seconds:60};record.outcome={status:'limit_reached',terminal_reason:'wall_time_limit',missing_deliverables:[{role:'output',reason:'limit_reached'}],observed_violations:[]};}
 record.execution_declaration_sha256=recordDigest(record.execution_declaration);record.segments[0]!.launch_configuration_sha256=record.execution_declaration_sha256;
 const terminal=options.terminal??!options.limit;
 const lines=(values:unknown[])=>Buffer.from(values.map(value=>JSON.stringify(value)+'\n').join(''));
 const stream=lines([{type:'thread.started',thread_id:ROOT},...(terminal?[{type:'turn.completed',usage:{input_tokens:10,output_tokens:2}}]:[])]);
 const transcript=lines([{type:'session_meta',payload:{id:ROOT}}, {type:'turn_context',payload:{model:options.model??'example-model'}}, {type:'event_msg',payload:{type:'user_message',message:options.seed??SEED}}, {type:'event_msg',payload:{type:'agent_message',message:'I could not make the requested artifact.'}}, ...(terminal?[{type:'event_msg',payload:{type:'task_complete'}}]:[])]);
 const hooks=lines([{sequence:0,received_at:TIME,payload:{hook_event_name:'SessionStart',session_id:ROOT,transcript_path:`/fixture/${ROOT}.jsonl`}}]);
 const bodies=new Map<string,Buffer>([['segment-1-stream',stream],['segment-1-hooks',hooks],['segment-1-transcript',transcript],['segment-1-stderr',Buffer.alloc(0)]]);
 const sources=[];for(const [id,bytes]of bodies){const path=join(directory,id);await writeFile(path,bytes);sources.push({id:id.slice(10),artifact_id:id.slice(10),path,sha256:sha256Bytes(bytes),format:`codex:${id.slice(10)}`,complete:true});}
 const inventory:EvidenceInventory={runId:RUN_ID,segmentId:'segment-1',rootSessionId:ROOT,sources,sessions:[{id:ROOT,parent_id:null,source_ids:sources.map(s=>s.id),terminal_observed:terminal}],gaps:terminal?[]:[{code:'session-not-settled',description:'Synthetic interrupted root.',session_id:ROOT,source_id:null,required:true}]};
 const normalized=mergeEvidence([{segmentId:'segment-1',evidence:await normalizeEvidence('codex',inventory)}]);
 const events:{type:string;ms:number;payload:Record<string,JsonValue>}[]=[
 {type:'prepared',ms:0,payload:{declaration_sha256:record.execution_declaration_sha256,task_sha256:record.task_definition_sha256,seed_sha256:record.seed_sha256,continuation:false}},
 {type:'process_started',ms:0,payload:{declaration_sha256:record.execution_declaration_sha256,pid:123,started_at:TIME,started_monotonic_ms:0}},
 {type:'native_record',ms:1,payload:{source:'private/captures/segment-1/stdout.ndjson',offset:0,length:stream.length}},
 {type:'process_exited',ms:60000,payload:{pid:123,ended_at:END,ended_monotonic_ms:60000,termination_reason:options.limit?'wall_time_limit':'unknown',exit_code:options.limit?null:0,signal:options.limit?'SIGTERM':null}},
 {type:'capture_closed',ms:60000,payload:{complete:true}},
 {type:'evidence_collected',ms:60000,payload:{root_session_id:ROOT,complete:terminal&&!options.hiddenGap,required_gaps:options.hiddenGap?1:terminal?0:1}}];
 const recorder:RecorderEvent[]=[];
 for(const [seq,event]of events.entries()){const body={schema_version:1 as const,run_id:RUN_ID,segment_id:'segment-1',seq,timestamp:new Date(Date.parse(TIME)+event.ms).toISOString(),monotonic_ms:event.ms,clock_id:'fixture-clock',type:event.type,payload:event.payload,previous_sha256:recorder.at(-1)?.event_sha256??null};recorder.push({...body,event_sha256:recordDigest(body)});}
 record.segments[0]!.recorder_seq_end=recorder.length-1; record.evidence={native_streams:['segment-1-stream','segment-1-hooks','segment-1-stderr'],transcripts:[{session_id:ROOT,artifact_id:'segment-1-transcript'}],recorder:'recorder',normalized:'normalized',redaction_manifest:null,interventions:null};
 record.configuration.observed.model=normalized.observations.model.find(model=>model.value!==null)!;
 const artifacts:LocalEvidenceArtifact[]=[];
 const result:TrialFixture={directory,task:definition,project:project(),submission:record,normalized,artifacts,bodies,recorder,async rewrite(id,bytes){bodies.set(id,bytes);const path=join(directory,id);await writeFile(path,bytes);const prior=artifacts.find(a=>a.id===id);const item={id,role:id.startsWith('segment-')?'native-evidence':id,name:`${id}.json`,media_type:id.startsWith('segment-')?'application/x-ndjson':'application/json',path,size_bytes:bytes.length,sha256:sha256Bytes(bytes)};if(prior)Object.assign(prior,item);else artifacts.push(item);},async sync(){
 await this.rewrite('normalized',Buffer.from(canonicalJson(normalized)));await this.rewrite('recorder',lines(recorder));
 record.artifacts=artifacts.map((file,i):ArtifactV1=>({schema_version:1,id:file.id,role:file.role,name:file.name,media_type:file.media_type,size_bytes:file.size_bytes,sha256:file.sha256,parts:[{index:0,size_bytes:file.size_bytes,sha256:file.sha256,repository_id:20,release_id:30,asset_id:100+i}]}));parseRecord('submission',canonicalJson(record));
 }};
 for(const [id,bytes]of bodies)await result.rewrite(id,bytes);await result.sync();return result;
}
export class AcceptanceClient extends FixtureClient {
 failAfterMerge=false;failReceiptUpload=false;failAfterReceiptPublish=false;events:string[]=[]; deletedDonor=false;
 constructor(readonly trial:TrialFixture){super();this.userLogin='creator';this.releases.set(30,{id:30,tag_name:'donor-staging',draft:false,immutable:false,published_at:TIME,body:'synthetic',assets:[]});this.sync();}
 sync(){this.fileBytes.set('project.json',Buffer.from(canonicalJson(this.trial.project)));this.fileBytes.set('tasks/small-trial/v1/task.json',Buffer.from(canonicalJson(this.trial.task)));this.fileBytes.set('tasks/small-trial/v1/seed.txt',Buffer.from(SEED));this.fileBytes.set(`submissions/${RUN_ID}/submission.json`,Buffer.from(canonicalJson(this.trial.submission)));for(const artifact of this.trial.submission.artifacts){const part=artifact.parts[0]!,bytes=this.trial.bodies.get(artifact.id)!;this.assets.set(part.asset_id,{release:30,bytes,metadata:{id:part.asset_id,name:artifact.name,size:bytes.length,state:'uploaded',digest:`sha256:${part.sha256}`,content_type:artifact.media_type}});}}
 override async repository(value:string|number){if(this.deletedDonor&&(value===20||value===this.fork.full_name))throw new GitHubError(404);return super.repository(value);}
 override async raw(method:Method,path:string,body?:JsonValue):Promise<unknown>{
  if(method==='GET'&&path.includes('/releases?'))return [...this.releases.values()];
  if(method==='GET'&&/^\/repos\/creator\/example\/releases\/\d+$/.test(path))return{...this.releases.get(Number(path.split('/').at(-1))),author:{login:'creator'}};
  if(method==='GET'&&path==='/repos/creator/example/pulls/1')return clone(this.pr);
  if(method==='PATCH'&&/^\/repos\/creator\/example\/releases\/\d+$/.test(path)){const release=this.releases.get(Number(path.split('/').at(-1)))!;release.body=(body as {body:string}).body;return clone(release);}
  if(path.endsWith('/merge')){this.events.push('merge');const result=await super.raw(method,path,body);if(this.failAfterMerge){this.failAfterMerge=false;throw new GitHubError(503);}return result;}
  return super.raw(method,path,body);
 }
 override async uploadAsset(...args:Parameters<FixtureClient['uploadAsset']>){if(this.failReceiptUpload&&args[2]==='receipt.json'){this.failReceiptUpload=false;throw new GitHubError(503);}return super.uploadAsset(...args);}
 override async publishRelease(repo:string,id:number):Promise<Release>{const result=await super.publishRelease(repo,id);this.events.push(result.tag_name.startsWith('contribute-receipt-')?'receipt-published':'artifacts-published');if(this.failAfterReceiptPublish&&result.tag_name.startsWith('contribute-receipt-')){this.failAfterReceiptPublish=false;throw new GitHubError(503);}return result;}
}
