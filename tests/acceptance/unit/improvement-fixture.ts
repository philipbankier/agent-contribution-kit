import { mkdir, writeFile, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { createArchive } from '../../../src/artifacts/index.js';
import { canonicalJson, sha256Bytes, type ChangeManifestV1, type EvaluationV1, type JsonValue } from '../../../src/contracts/index.js';
import { artifact, evaluation } from '../../../fixtures/contracts/builders.js';
import { AcceptedFixture } from '../../site/accepted-fixture.js';
import { H } from '../../github/fixture.js';
import type { Method } from '../../../src/github/types.js';
export const BEFORE=Buffer.from('original skin\r\n'),AFTER=Buffer.from('reviewed better skin\r\n');
export const SOURCE_BASE='1'.repeat(40),SOURCE_HEAD='2'.repeat(40),SOURCE_MERGE='3'.repeat(40);
export class ImprovementFixture extends AcceptedFixture {
 adopted=true; altered=false; sourcePrChanges=1;
 override async raw(method:Method,path:string,body?:JsonValue):Promise<unknown>{
  if(method==='GET'&&path===`/repos/creator/example/commits/${SOURCE_MERGE}/pulls?per_page=100`)return[{number:2,merged_at:this.adopted?'2026-12-05T13:00:00Z':null,merge_commit_sha:SOURCE_MERGE}];
  if(method==='GET'&&path==='/repos/creator/example/pulls/2')return{number:2,merged:this.adopted,merge_commit_sha:SOURCE_MERGE,head:{sha:SOURCE_HEAD},base:{ref:'main',repo:{id:10}},changed_files:this.sourcePrChanges};
  return super.raw(method,path,body);
 }
 override async changedFiles(_repo?:string,pr?:number,_expected?:number){if(pr===2)return[{filename:'assets/skin.txt',status:'modified',previous_filename:null,sha:H},...(this.sourcePrChanges===2?[{filename:'secret.js',status:'added',previous_filename:null,sha:H}]:[])];return super.changedFiles();}
 override async readFileAt(repo:string,commit:string,path:string,max:number){if(path==='assets/skin.txt'&&[SOURCE_BASE,SOURCE_MERGE].includes(commit))return Buffer.from(commit===SOURCE_BASE?BEFORE:this.altered?Buffer.from('unreviewed'):AFTER);return super.readFileAt(repo,commit,path,max);}
}
export async function improvementFixture(directory:string):Promise<{client:ImprovementFixture;manifest:ChangeManifestV1;evaluation:EvaluationV1}> {
 const client=new ImprovementFixture();const task=client.inputTask,baseline=sha256Bytes('baseline archive');task.kind='improvement';task.inputs=[{id:'baseline',filename:'baseline.zip',locator:{provider:'local',path:'baseline.zip'},size_bytes:16,sha256:baseline,extraction_root:null,required:true}];task.prerequisites.input_download_bytes=16;
 task.improvement={target_id:'skin',baseline_input_id:'baseline',baseline_revision:'original',baseline_sha256:baseline,allowed_paths:['skin.txt'],baseline_files:[{path:'skin.txt',sha256:sha256Bytes(BEFORE)}],approved_reference_roles:[],before_after:{required:false,views:[],capture_condition_sha256:null},adoption:{repository:'creator/example',base_branch:'main',target_root:'assets'}};
 const manifest:ChangeManifestV1={schema_version:1,target_id:'skin',baseline_sha256:baseline,operations:[{path:'skin.txt',operation:'replace',before_sha256:sha256Bytes(BEFORE),after_sha256:sha256Bytes(AFTER),candidate_file:'files/skin.txt'}]};
 const root=join(directory,'candidate');await mkdir(join(root,'files'),{recursive:true});await writeFile(join(root,'files/skin.txt'),AFTER);const archive=await createArchive(root,join(directory,'candidate.zip'));
 for(const [id,role,bytes,media]of [['changes','change-manifest',Buffer.from(canonicalJson(manifest)),'application/json'],['candidate','candidate',await readFile(archive.path),'application/zip']]as const){const a=artifact(id,role);a.media_type=media;a.size_bytes=bytes.length;a.sha256=sha256Bytes(bytes);a.parts[0]!.sha256=a.sha256;a.parts[0]!.size_bytes=bytes.length;client.run.submission.artifacts.push(a);client.bodyByArtifact.set(id,bytes);}
 client.run.submission.inputs=[{id:'baseline',sha256:baseline,eligibility:'eligible'}];client.run.submission.improvement={target_id:'skin',baseline_sha256:baseline,change_manifest_artifact_id:'changes',before_artifact_ids:[],after_artifact_ids:[],summary:'Synthetic exact improvement'};client.rebind();client.run.receipt.creator_decision='approved_candidate';client.syncReceipt();
 client.commits.set(SOURCE_MERGE,{sha:SOURCE_MERGE,tree_sha:H,parents:[SOURCE_BASE,SOURCE_HEAD]});client.commits.set(SOURCE_BASE,{sha:SOURCE_BASE,tree_sha:H,parents:[]});client.commits.set(SOURCE_HEAD,{sha:SOURCE_HEAD,tree_sha:H,parents:[SOURCE_BASE]});
 const record=evaluation();record.reviewer='creator';record.artifact_sha256=client.run.submission.artifacts.find(a=>a.id==='candidate')!.sha256;record.findings=[];record.creator_decision='adopted';record.adoption={repository:'creator/example',source_revision:SOURCE_BASE,commit:SOURCE_MERGE};return{client,manifest,evaluation:record};
}
