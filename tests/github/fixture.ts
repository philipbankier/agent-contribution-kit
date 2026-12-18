/** In-memory provider control; contains no real GitHub activity or evidence. */
import {createHash} from 'node:crypto';
import {readFile} from 'node:fs/promises';
import {GitHubClient,GitHubError} from '../../src/github/index.js';
import type {Repository,PullRequest,WorkflowRun,TrustedPolicy,ChangedFile,Release,ReleaseAsset,ApiOptions,GitCommit,Method} from '../../src/github/types.js';
import type {FileDigest} from '../../src/artifacts/index.js';
import {writeVerifiedFile} from '../../src/artifacts/index.js';
import {canonicalJson,type JsonValue} from '../../src/contracts/index.js';
import {project,submission,validationReport,RUN_ID} from '../../fixtures/contracts/builders.js';
export {project,submission,validationReport,RUN_ID};
export const H='a'.repeat(40),B='b'.repeat(40),M='c'.repeat(40);
export const hash=(s:Uint8Array|string)=>createHash('sha256').update(s).digest('hex');
export const clone=<T>(value:T):T=>structuredClone(value);
export const policy:TrustedPolicy={repository:'creator/example',advisory_workflow_path:'.github/workflows/contribution-notification.yml',validator_workflow_path:'.github/workflows/contribution-validation.yml',required_status_context:'contribution/admission',required_status_app_id:15368,maintenance_checks:[{name:'ordinary-ci',app_id:15368,workflow_id:13}]};
export const identity={repository:policy.repository,run_id:22,run_attempt:1,trusted_code_sha:B,event_name:'workflow_run' as const};
const repo=(id:number,owner:string,fork:boolean):Repository=>({id,full_name:`${owner}/example`,name:'example',owner:{login:owner,id:id+100},default_branch:'main',private:false,fork,parent_id:fork?10:null,allow_merge_commit:true});
export class FixtureClient extends GitHubClient {
 canonical=repo(10,'creator',false);fork=repo(20,'donor',true);userLogin='donor';base=B;
 additionalRepositories=new Map<string,Repository>();anonymousMetadataDenied=false;
 pr:PullRequest={number:1,state:'open',merged:false,merge_commit_sha:null,user:{login:'donor',id:120},head:{sha:H,ref:`contributions/${RUN_ID}`,repo:this.fork},base:{sha:B,ref:'main',repo:this.canonical},changed_files:1};
 files:ChangedFile[]=[{filename:`submissions/${RUN_ID}/submission.json`,status:'added',previous_filename:null,sha:H}];
 fileBytes=new Map<string,Buffer>([['project.json',Buffer.from(canonicalJson(project()))],[`submissions/${RUN_ID}/submission.json`,Buffer.from(canonicalJson(submission()))]]);
 permissions=new Map<string,'write'|'read'|'none'>([['creator','write'],['donor','read']]);
 runs=new Map<number,WorkflowRun>();
 protected:Record<string,unknown>={required_status_checks:{strict:true,checks:[{context:policy.required_status_context,app_id:policy.required_status_app_id}]},enforce_admins:{enabled:true},allow_force_pushes:{enabled:false},allow_deletions:{enabled:false},required_pull_request_reviews:{required_approving_review_count:1,dismiss_stale_reviews:true,bypass_pull_request_allowances:{users:[],teams:[],apps:[]}}};
 checks:unknown={total_count:1,check_runs:[{name:'ordinary-ci',app:{id:15368},head_sha:H,status:'completed',conclusion:'success',details_url:'https://github.com/creator/example/actions/runs/23'}]};
 actionArtifact:unknown={id:500,name:'contribution-validation-1',expired:false,size_in_bytes:1500,workflow_run:{id:22,repository_id:10,head_repository_id:10,head_sha:B}};
 rawCalls:{method:Method;path:string;body:JsonValue|undefined}[]=[]; statuses:JsonValue[]=[];
 releases=new Map<number,Release>();assets=new Map<number,{metadata:ReleaseAsset;bytes:Buffer;release:number}>();
 uploads=0;deletions:number[]=[];downloads:{id:number;anonymous:boolean}[]=[];nextId=1000;loseUploadResponse=false;loseCreateResponse=false;anonymousDenied=false;extraAsset=false;
 branch:string|null=null;pullExists=true;pullCreations=0;commitCreations=0;compare:ChangedFile[]=[];blobs=new Map<string,Buffer>();trees=new Map<string,Map<string,Buffer>>();commits=new Map<string,GitCommit>();commitFiles=new Map<string,Map<string,Buffer>>();
 mergeParents=[B,H];mergeError:number|null=null;mutateFresh:(()=>void)|null=null;
 constructor(){super({json:async()=>{throw new Error('Unexpected raw API');},upload:async()=>{throw new Error('Unexpected upload');},download:async()=>{throw new Error('Unexpected download');}});
  const common={run_attempt:1,status:'completed',conclusion:'success',repository_id:10,actor:{id:120,login:'donor'},triggering_actor:{id:120,login:'donor'}};
  this.runs.set(21,{...common,id:21,workflow_id:11,event:'pull_request',head_sha:H,head_repository_id:20,pull_requests:[{number:1,head_sha:H,base_repository_id:10,head_repository_id:20}]});
  this.runs.set(22,{...common,id:22,workflow_id:12,event:'workflow_run',head_sha:B,head_repository_id:10,pull_requests:[]});
  this.runs.set(23,{...common,id:23,workflow_id:13,event:'pull_request',head_sha:H,head_repository_id:20,pull_requests:[]});
  this.commits.set(B,{sha:B,tree_sha:'d'.repeat(40),parents:[]});this.commits.set(H,{sha:H,tree_sha:'e'.repeat(40),parents:[B]});
 }
 override async user(){return{id:this.userLogin==='donor'?120:110,login:this.userLogin};}
 override async repository(value:string|number,anonymous=false){if(anonymous&&this.anonymousMetadataDenied)throw new GitHubError(403,'GITHUB_RATE_LIMIT');if(value===this.canonical.id||value===this.canonical.full_name)return clone(this.canonical);if(value===this.fork.id||value===this.fork.full_name)return clone(this.fork);const extra=[...this.additionalRepositories.values()].find(repository=>repository.id===value||repository.full_name===value);if(extra)return clone(extra);throw new GitHubError(404);}
 override async permission(_repo:string,actor:string){return this.permissions.get(actor)??'none';}
 override async branchHead(){this.mutateFresh?.();return this.base;}
 override async pull(){const p=clone(this.pr);if(this.branch&&this.pullExists)p.head.sha=this.branch;return p;}
 override async changedFiles(){return clone(this.files);}
 override async workflow(_repo:string,path:string|number){return{id:path===policy.advisory_workflow_path?11:12,path:String(path),state:'active'};}
 override async workflowRun(_repo:string,id:number){const run=this.runs.get(id);if(!run)throw new GitHubError(404);return clone(run);}
 override async readFileAt(_repo:string,commit:string,path:string,max:number){const bytes=this.commitFiles.get(commit)?.get(path)??this.fileBytes.get(path);if(!bytes)throw new GitHubError(404);if(bytes.length>max)throw new Error('too large');return Buffer.from(bytes);}
 override async raw(method:Method,path:string,body?:JsonValue):Promise<unknown>{
  this.rawCalls.push({method,path,body});
  if(path.endsWith('/protection'))return clone(this.protected);
  if(path.includes('/check-runs?'))return clone(this.checks);
  if(path.includes('/actions/artifacts/'))return clone(this.actionArtifact);
  if(path.includes('/statuses/')){this.statuses.push(body!);return{id:1};}
  if(path.endsWith('/merge')){if(this.mergeError)throw new GitHubError(this.mergeError);this.pr.state='closed';this.pr.merged=true;this.pr.merge_commit_sha=M;this.commits.set(M,{sha:M,tree_sha:'f'.repeat(40),parents:this.mergeParents});return{merged:true,sha:M};}
  throw new Error(`Unexpected raw route ${method} ${path}`);
 }
 override async gitCommit(_repo:string,commit:string){const c=this.commits.get(commit);if(!c)throw new GitHubError(404);return clone(c);}
 override async listReleases(){return clone([...this.releases.values()]);}
 override async releaseByTag(_repo:string,tag:string){return clone([...this.releases.values()].find(r=>r.tag_name===tag)??null);}
 override async createRelease(_repo:string,tag:string,body:string){const id=this.nextId++;const r:Release={id,tag_name:tag,body,draft:true,immutable:false,published_at:null,assets:[]};this.releases.set(id,r);if(this.loseCreateResponse){this.loseCreateResponse=false;throw new GitHubError(503);}return clone(r);}
 override async release(_repo:string,id:number,anonymous=false){if(anonymous&&this.anonymousMetadataDenied)throw new GitHubError(403,'GITHUB_RATE_LIMIT');if(anonymous&&this.anonymousDenied)throw new GitHubError(404);const r=this.releases.get(id);if(!r)throw new GitHubError(404);return clone(r);}
 override async listAssets(_repo:string,id:number,anonymous=false){if(anonymous&&this.anonymousMetadataDenied)throw new GitHubError(403,'GITHUB_RATE_LIMIT');if(anonymous&&this.anonymousDenied)throw new GitHubError(404);return clone([...this.assets.values()].filter(a=>a.release===id).map(a=>a.metadata));}
 override async uploadAsset(_repo:string,release:number,name:string,file:FileDigest,media='application/octet-stream'){
  const bytes=await readFile(file.path),id=this.nextId++;const metadata={id,name,size:bytes.length,state:'uploaded',digest:`sha256:${hash(bytes)}`,content_type:media};this.assets.set(id,{metadata,bytes,release});this.uploads++;
  if(this.loseUploadResponse){this.loseUploadResponse=false;throw new GitHubError(503);}return clone(metadata);
 }
 override async deleteAsset(_repo:string,id:number){this.deletions.push(id);this.assets.delete(id);}
 override async publishRelease(_repo:string,id:number){const r=this.releases.get(id)!;r.draft=false;r.published_at='2026-12-05T12:00:00.000Z';return clone(r);}
 override async downloadAsset(_repo:string,id:number,destination:string,expected:{size_bytes:number;sha256:string},options:ApiOptions={}){
  this.downloads.push({id,anonymous:options.anonymous??false});if(options.anonymous&&this.anonymousDenied)throw new GitHubError(404);const data=this.assets.get(id);if(!data)throw new GitHubError(404);return writeVerifiedFile((async function*(){yield data.bytes;})(),destination,{expectedSha256:expected.sha256,expectedSizeBytes:expected.size_bytes});
 }
 override async getRef(){return this.branch;}
 override async createRef(_repo:string,_branch:string,head:string){if(this.branch)throw new GitHubError(422);this.branch=head;}
 override async updateRef(_repo:string,_branch:string,head:string){this.branch=head;}
 override async compareFiles(){return clone(this.compare);}
 override async createBlob(_repo:string,bytes:Uint8Array){const sha=createHash('sha1').update(bytes).digest('hex');this.blobs.set(sha,Buffer.from(bytes));return sha;}
 override async createTree(_repo:string,_base:string,files:{path:string;sha:string}[]){const sha=createHash('sha1').update(JSON.stringify(files)).digest('hex');this.trees.set(sha,new Map(files.map(f=>[f.path,this.blobs.get(f.sha)!])));return sha;}
 override async createCommit(_repo:string,tree:string,parents:string[]){const sha=createHash('sha1').update(`${++this.commitCreations}:${tree}`).digest('hex');this.commits.set(sha,{sha,tree_sha:tree,parents});this.commitFiles.set(sha,this.trees.get(tree)!);return sha;}
 override async listPulls(){return this.pullExists?[await this.pull()]:[];}
 override async createPull(){this.pullCreations++;this.pullExists=true;return this.pull();}
}
