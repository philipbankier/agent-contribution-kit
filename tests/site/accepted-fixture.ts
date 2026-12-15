/** Synthetic GitHub acceptance history that must pass the real W08 inspector. */
import {FixtureClient,H,B,M,hash} from '../github/fixture.js';
import {project,task,submission,artifact,artifactBytes,referenceEntry,SEED} from '../../fixtures/contracts/builders.js';
import {canonicalJson,recordDigest,type JsonValue,type EvaluationV1,type ReferenceEntryV1} from '../../src/contracts/index.js';
import {rulesDigest} from '../../src/validation/definitions.js';
import {VALIDATOR_VERSION} from '../../src/validation/types.js';
import type {Method,GitTreeEntry} from '../../src/github/types.js';
import {bindRun,pin} from './fixtures.js';
export const APK_BYTES=Buffer.from('PK\u0003\u0004synthetic APK bytes for integrity testing only');
export const PNG_BYTES=Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aK1cAAAAASUVORK5CYII=','base64');
export class AcceptedFixture extends FixtureClient{
 inputProject=project();inputTask=task();run=bindRun(submission('produced'),this.inputTask);evaluations:EvaluationV1[]=[];references:ReferenceEntryV1[]=[];
 receiptReleaseId=200;receiptAssetId=201;reportAssetId=202;bodyByArtifact=new Map<string,Buffer>();
 constructor(options:{apk?:boolean;preview?:boolean}={}){super();this.userLogin='creator';this.pr.merged=true;this.pr.state='closed';this.pr.merge_commit_sha=M;this.commits.set(M,{sha:M,tree_sha:'e'.repeat(40),parents:[B,H]});
  for(const a of this.run.submission.artifacts)this.bodyByArtifact.set(a.id,artifactBytes(a.id));
  if(options.apk){const output=this.run.submission.artifacts.find(a=>a.id==='output')!;output.media_type='application/vnd.android.package-archive';output.name='identifying-model-output.apk';output.size_bytes=APK_BYTES.length;output.sha256=hash(APK_BYTES);output.parts[0]!.size_bytes=APK_BYTES.length;output.parts[0]!.sha256=hash(APK_BYTES);this.bodyByArtifact.set(output.id,APK_BYTES);}
  if(options.preview){const preview=artifact('preview','after');preview.media_type='image/png';preview.name='selected-preview.png';preview.size_bytes=PNG_BYTES.length;preview.sha256=hash(PNG_BYTES);preview.parts[0]!.size_bytes=PNG_BYTES.length;preview.parts[0]!.sha256=hash(PNG_BYTES);this.run.submission.artifacts.push(preview);this.bodyByArtifact.set(preview.id,PNG_BYTES);}
  this.rebind();
 }
 rebind(){this.run=bindRun(this.run.submission,this.inputTask);this.run.report.validator_version=VALIDATOR_VERSION;this.run.report.rules_sha256=rulesDigest(this.inputProject,this.inputTask);this.run.receipt.rules_sha256=this.run.report.rules_sha256;this.run.receipt.report_sha256=recordDigest(this.run.report);
  this.fileBytes.set('project.json',Buffer.from(canonicalJson(this.inputProject)));this.fileBytes.set(this.inputProject.tasks[0]!,Buffer.from(canonicalJson(this.inputTask)));this.fileBytes.set('tasks/small-trial/v1/seed.txt',Buffer.from(SEED));this.fileBytes.set(`submissions/${this.run.submission.run_id}/submission.json`,Buffer.from(canonicalJson(this.run.submission)));this.fileBytes.set('.github/contribute/toolchain.json',Buffer.from(canonicalJson(pin)));
  this.releases.set(20,{id:20,tag_name:'canonical-fixture',draft:false,immutable:true,body:'Synthetic canonical files',published_at:'2026-12-05T12:03:00.000Z',assets:[]});for(const mapping of this.run.receipt.canonical_artifacts){const bytes=this.bodyByArtifact.get(mapping.artifact_id)!;for(const p of mapping.parts)this.assets.set(p.canonical.asset_id,{release:20,bytes,metadata:{id:p.canonical.asset_id,name:`${mapping.artifact_id}.bin`,size:bytes.length,state:'uploaded',digest:`sha256:${hash(bytes)}`,content_type:'application/octet-stream'}});}
  this.syncReceipt();
 }
 syncReceipt(){this.run.receipt.report_sha256=recordDigest(this.run.report);const receipt=Buffer.from(canonicalJson(this.run.receipt)),report=Buffer.from(canonicalJson(this.run.report));const marker={kind:'contribute-acceptance-receipt',run_id:this.run.submission.run_id,receipt_id:this.run.receipt.id,receipt_sha256:hash(receipt),receipt_size:receipt.length,report_sha256:hash(report),report_size:report.length};
  this.releases.set(this.receiptReleaseId,{id:this.receiptReleaseId,tag_name:`contribute-receipt-${this.run.submission.run_id}-${this.run.receipt.id}`,draft:false,immutable:true,published_at:this.run.receipt.accepted_at,body:canonicalJson(marker),assets:[]});for(const [id,name,bytes]of [[this.receiptAssetId,'receipt.json',receipt],[this.reportAssetId,'report.json',report]] as const)this.assets.set(id,{release:this.receiptReleaseId,bytes,metadata:{id,name,size:bytes.length,state:'uploaded',digest:`sha256:${hash(bytes)}`,content_type:'application/json'}});
 }
 override async tree(_repo:string,tree:string):Promise<GitTreeEntry[]>{if(tree==='1'.repeat(40))return this.references.map(r=>({path:`${r.id}.json`,sha:H,type:'blob',mode:'100644',size:Buffer.byteLength(canonicalJson(r))}));if(tree==='2'.repeat(40))return this.evaluations.map(r=>({path:`${r.id}.json`,sha:H,type:'blob',mode:'100644',size:Buffer.byteLength(canonicalJson(r))}));return[{path:'references',sha:'1'.repeat(40),type:'tree',mode:'040000',size:null},{path:'evaluations',sha:'2'.repeat(40),type:'tree',mode:'040000',size:null}];}
 override async readFileAt(repo:string,commit:string,path:string,max:number){const reference=this.references.find(r=>path===`references/${r.id}.json`),evaluation=this.evaluations.find(r=>path===`evaluations/${r.id}.json`);if(reference||evaluation)return Buffer.from(canonicalJson(reference??evaluation));return super.readFileAt(repo,commit,path,max);}
 override async raw(method:Method,path:string,body?:JsonValue):Promise<unknown>{
  if(method==='GET'&&path.includes('/releases?'))return [...this.releases.values()];
  if(method==='GET'&&/^\/repos\/creator\/example\/releases\/\d+$/.test(path))return{...this.releases.get(Number(path.split('/').at(-1))),author:{login:'creator'}};
  if(method==='GET'&&path==='/repos/creator/example/pulls/1')return{...this.pr,head:{sha:H},base:{repo:{id:10}}};
  return super.raw(method,path,body);
 }
}
