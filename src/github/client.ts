import { createHash } from 'node:crypto';
import { assertSafeRelativePath, type JsonValue } from '../contracts/index.js';
import type { FileDigest } from '../artifacts/index.js';
import { array,bool,GitHubError,login,num,object,reject,repoName,route,sha,str } from './errors.js';
import { noReplyIdentity } from './identity.js';
import type { ApiOptions,ChangedFile,GitCommit,GitHubApi,GitTreeEntry,PullRequest,Release,ReleaseAsset,Repository,User,Workflow,WorkflowRun } from './types.js';
export function parseUser(value:unknown):User{const o=object(value);return{id:num(o.id),login:login(o.login)};}
export function parseRepository(value:unknown):Repository{const o=object(value);const owner=parseUser(o.owner);const name=str(o.name,100);const full=repoName(str(o.full_name,250));if(full.toLowerCase()!==`${owner.login}/${name}`.toLowerCase())reject('GITHUB_IDENTITY','Repository name and owner disagree.');
 return{id:num(o.id),full_name:full,name,owner,default_branch:str(o.default_branch,255),private:bool(o.private),fork:bool(o.fork),parent_id:o.parent?num(object(o.parent).id):null,allow_merge_commit:o.allow_merge_commit===undefined?true:bool(o.allow_merge_commit)};
}
export function parseAsset(value:unknown):ReleaseAsset{const o=object(value);return{id:num(o.id),name:str(o.name,255),size:num(o.size,0),state:str(o.state,32),digest:o.digest===null||o.digest===undefined?null:str(o.digest,80),content_type:str(o.content_type,200)};}
export function parseRelease(value:unknown):Release{const o=object(value);return{id:num(o.id),tag_name:str(o.tag_name,255),draft:bool(o.draft),immutable:o.immutable===undefined?false:bool(o.immutable),body:o.body===null?'':str(o.body,65536),published_at:o.published_at===null?null:str(o.published_at,40),assets:array(o.assets??[],1000).map(parseAsset)};}
export function parsePullRequest(value:unknown):PullRequest{const o=object(value);const h=object(o.head),b=object(o.base);const state=str(o.state,10);if(state!=='open'&&state!=='closed')reject('GITHUB_RESPONSE','Pull request state is invalid.',5);
 return{number:num(o.number),state,merged:o.merged===undefined?false:bool(o.merged),merge_commit_sha:o.merge_commit_sha===null||o.merge_commit_sha===undefined?null:sha(o.merge_commit_sha),user:parseUser(o.user),head:{sha:sha(h.sha),ref:str(h.ref,255),repo:parseRepository(h.repo)},base:{sha:sha(b.sha),ref:str(b.ref,255),repo:parseRepository(b.repo)},changed_files:o.changed_files===undefined?0:num(o.changed_files,0)};
}
export function parseWorkflowRun(value:unknown):WorkflowRun{const o=object(value);return{id:num(o.id),run_attempt:num(o.run_attempt??1),workflow_id:num(o.workflow_id),event:str(o.event,64),status:str(o.status,64),conclusion:o.conclusion===null?null:str(o.conclusion,64),head_sha:sha(o.head_sha),head_branch:o.head_branch==null?null:str(o.head_branch,255),repository_id:num(object(o.repository).id),head_repository_id:o.head_repository?num(object(o.head_repository).id):null,actor:parseUser(o.actor),triggering_actor:parseUser(o.triggering_actor??o.actor),pull_requests:array(o.pull_requests,100).map(x=>{const pr=object(x),head=object(pr.head),base=object(pr.base);return{number:num(pr.number),head_sha:sha(head.sha),head_repository_id:num(object(head.repo).id),base_repository_id:num(object(base.repo).id)};})};}
function branchName(branch:string):string{if(!branch||branch.length>255||branch.includes('..')||branch.startsWith('/')||branch.endsWith('/')||branch.includes('@{')||/[\s~^:?*\[\\]/.test(branch)||branch.endsWith('.lock'))reject('INVALID_REF','The Git branch name is invalid.',2);return branch;}
export class GitHubClient {
 constructor(public readonly api:GitHubApi){}
 async user():Promise<User>{return parseUser(await this.api.json('GET','/user'));}
 async repository(repo:string|number,anonymous=false,metadata:Pick<ApiOptions,'publicMetadata'>={}):Promise<Repository>{const path=typeof repo==='number'?`/repositories/${num(repo)}`:route(repo);return parseRepository(await this.api.json('GET',path,undefined,{anonymous,...metadata}));}
 /** Existing auth may resolve metadata; public visibility is still mandatory and bytes prove anonymous readability. */
 async publicRepository(repo:string|number):Promise<Repository>{
  const value=await this.repository(repo,false,{publicMetadata:true});
  if(value.private||typeof repo==='number'&&value.id!==repo||typeof repo==='string'&&value.full_name.toLowerCase()!==repo.toLowerCase())reject('ASSET_REPOSITORY','Artifact repository identity is not a public repository.');
  return value;
 }
 async permission(repo:string,user:string):Promise<'write'|'read'|'none'>{const data=object(await this.api.json('GET',`${route(repo)}/collaborators/${encodeURIComponent(login(user))}/permission`));const p=str(data.permission,32);return p==='admin'||p==='write'||p==='maintain'?'write':p==='read'||p==='triage'?'read':'none';}
 async pull(repo:string,number:number):Promise<PullRequest>{return parsePullRequest(await this.api.json('GET',`${route(repo)}/pulls/${num(number)}`));}
 async branchHead(repo:string,branch:string):Promise<string>{const o=object(await this.api.json('GET',`${route(repo)}/branches/${encodeURIComponent(branchName(branch))}`));return sha(object(o.commit).sha);}
 async getRef(repo:string,branch:string):Promise<string|null>{try{const o=object(await this.api.json('GET',`${route(repo)}/git/ref/heads/${branchName(branch).split('/').map(encodeURIComponent).join('/')}`));return sha(object(o.object).sha);}catch(e){if(e instanceof GitHubError&&e.status===404)return null;throw e;}}
 async createRef(repo:string,branch:string,commit:string):Promise<void>{await this.api.json('POST',`${route(repo)}/git/refs`,{ref:`refs/heads/${branchName(branch)}`,sha:sha(commit)});}
 async updateRef(repo:string,branch:string,commit:string):Promise<void>{await this.api.json('PATCH',`${route(repo)}/git/refs/heads/${branchName(branch).split('/').map(encodeURIComponent).join('/')}`,{sha:sha(commit),force:false});}
 async gitCommit(repo:string,commit:string):Promise<GitCommit>{const o=object(await this.api.json('GET',`${route(repo)}/git/commits/${sha(commit)}`));return{sha:sha(o.sha),tree_sha:sha(object(o.tree).sha),parents:array(o.parents,16).map(x=>sha(object(x).sha))};}
 async tree(repo:string,tree:string):Promise<GitTreeEntry[]>{const o=object(await this.api.json('GET',`${route(repo)}/git/trees/${sha(tree)}`));if(o.truncated!==false)reject('GIT_TREE_TRUNCATED','The Git tree cannot be inspected completely.',5);return array(o.tree,100_000).map(x=>{const e=object(x);return{path:str(e.path,4096),mode:str(e.mode,8),type:str(e.type,16),sha:sha(e.sha),size:e.size===undefined?null:num(e.size,0)}});}
 async readFileAt(repo:string,commit:string,path:string,maxBytes:number):Promise<Buffer>{
  assertSafeRelativePath(path);if(!Number.isSafeInteger(maxBytes)||maxBytes<1||maxBytes>16*1024*1024)reject('INVALID_FILE_LIMIT','The Git data file ceiling is invalid.',2);
  let tree=(await this.gitCommit(repo,commit)).tree_sha;const segments=path.split('/');let entry:GitTreeEntry|undefined;
  for(const [index,segment]of segments.entries()){
   const matches=(await this.tree(repo,tree)).filter(e=>e.path===segment);if(matches.length!==1)throw new GitHubError(404,'GIT_FILE_MISSING');entry=matches[0]!;
   if(index<segments.length-1){if(entry.type!=='tree'||entry.mode!=='040000')reject('UNSAFE_GIT_ENTRY','A file path crosses a Git symlink or non-directory entry.');tree=entry.sha;}
  }
  if(!entry||entry.type!=='blob'||entry.mode!=='100644'||entry.size===null||entry.size>maxBytes)reject('UNSAFE_GIT_ENTRY','The record must be a bounded, non-executable regular Git file.');
  const blob=object(await this.api.json('GET',`${route(repo)}/git/blobs/${entry.sha}`,undefined,{maxBytes:Math.ceil(maxBytes*4/3)+8192}));
  if(sha(blob.sha)!==entry.sha||num(blob.size,0)!==entry.size||blob.encoding!=='base64')reject('GIT_BLOB_MISMATCH','Git returned an unexpected file identity.');
  const content=str(blob.content,Math.ceil(maxBytes*4/3)+4096).replace(/\n/g,'');if(!/^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/.test(content))reject('GIT_BLOB_ENCODING','Git returned malformed base64 content.');
  const bytes=Buffer.from(content,'base64');if(bytes.length!==entry.size||bytes.length>maxBytes)reject('GIT_BLOB_MISMATCH','Git file length differs from its declaration.');
  const gitSha=createHash('sha1').update(`blob ${bytes.length}\0`).update(bytes).digest('hex');if(gitSha!==entry.sha)reject('GIT_BLOB_MISMATCH','Git file bytes do not match their object identity.');return bytes;
 }
 async createBlob(repo:string,bytes:Uint8Array):Promise<string>{if(bytes.length>1024*1024)reject('GIT_BLOB_LIMIT','Submission records cannot exceed one MiB.');return sha(object(await this.api.json('POST',`${route(repo)}/git/blobs`,{content:Buffer.from(bytes).toString('base64'),encoding:'base64'})).sha);}
 async createTree(repo:string,baseTree:string,files:{path:string;sha:string}[]):Promise<string>{for(const f of files){assertSafeRelativePath(f.path);sha(f.sha);}return sha(object(await this.api.json('POST',`${route(repo)}/git/trees`,{base_tree:sha(baseTree),tree:files.map(f=>({path:f.path,sha:f.sha,mode:'100644',type:'blob'}))})).sha);}
 async createCommit(repo:string,tree:string,parents:string[],message:string):Promise<string>{
  const identity=noReplyIdentity(await this.user());
  return sha(object(await this.api.json('POST',`${route(repo)}/git/commits`,{tree:sha(tree),parents:parents.map(sha),message:str(message,1000),author:identity,committer:identity})).sha);
 }
 async changedFiles(repo:string,number:number,expectedCount:number,max=300):Promise<ChangedFile[]>{
  if(expectedCount>max||expectedCount<1)reject('CHANGED_FILE_LIMIT','The pull request exceeds the bounded review path limit.');const result:ChangedFile[]=[];
  for(let page=1;page<=Math.ceil(max/100)+1;page++){
   const rows=array(await this.api.json('GET',`${route(repo)}/pulls/${num(number)}/files?per_page=100&page=${page}`),100);
   for(const row of rows){const o=object(row);const filename=str(o.filename,4096);assertSafeRelativePath(filename);result.push({filename,status:str(o.status,32),previous_filename:o.previous_filename===undefined?null:str(o.previous_filename,4096),sha:sha(o.sha)});}
   if(result.length>max)reject('CHANGED_FILE_LIMIT','The pull request exceeds the bounded review path limit.');if(rows.length<100)break;
  }
  if(result.length!==expectedCount||new Set(result.map(f=>f.filename.toLowerCase())).size!==result.length)reject('CHANGED_FILES_INCOMPLETE','The pull request file inventory is incomplete or ambiguous.',7);return result;
 }
 async compareFiles(repo:string,base:string,head:string,max=300):Promise<ChangedFile[]>{const o=object(await this.api.json('GET',`${route(repo)}/compare/${sha(base)}...${sha(head)}`));const values=array(o.files,max);if(values.length>=300)reject('CHANGED_FILES_INCOMPLETE','The branch comparison may be truncated.',7);return values.map(v=>{const f=object(v);const filename=str(f.filename,4096);assertSafeRelativePath(filename);return{filename,status:str(f.status,32),previous_filename:f.previous_filename===undefined?null:str(f.previous_filename,4096),sha:sha(f.sha)}});}
 async workflow(repo:string,pathOrId:string|number):Promise<Workflow>{const requested=typeof pathOrId==='number'?String(num(pathOrId)):pathOrId; if(typeof pathOrId==='string')assertSafeRelativePath(pathOrId);const identifier=requested.startsWith('.github/workflows/')?requested.slice('.github/workflows/'.length):requested;if(identifier.includes('/'))reject('WORKFLOW_IDENTITY','Workflow lookup requires a workflow filename or numeric ID.');const o=object(await this.api.json('GET',`${route(repo)}/actions/workflows/${encodeURIComponent(identifier)}`));return{id:num(o.id),path:str(o.path,4096),state:str(o.state,64)};}
 async workflowRun(repo:string,id:number):Promise<WorkflowRun>{return parseWorkflowRun(await this.api.json('GET',`${route(repo)}/actions/runs/${num(id)}`));}
 async release(repo:string,id:number,anonymous=false,metadata:Pick<ApiOptions,'publicMetadata'>={}):Promise<Release>{return parseRelease(await this.api.json('GET',`${route(repo)}/releases/${num(id)}`,undefined,{anonymous,...metadata}));}
 async publicRelease(repo:string,id:number):Promise<Release>{
  const repository=await this.publicRepository(repo);
  const value=await this.release(repository.full_name,id,false,{publicMetadata:true});
  if(value.id!==id||value.draft||value.published_at===null)reject('ASSET_RELEASE','Artifact release is not a published release.');
  return value;
 }
 async releaseByTag(repo:string,tag:string):Promise<Release|null>{try{return parseRelease(await this.api.json('GET',`${route(repo)}/releases/tags/${encodeURIComponent(str(tag,255))}`));}catch(e){if(e instanceof GitHubError&&e.status===404)return null;throw e;}}
 /** Authenticated listing includes drafts that the tag endpoint does not return. */
 async listReleases(repo:string):Promise<Release[]>{
  const result:Release[]=[];
  for(let page=1;page<=11;page++){
   const batch=array(await this.api.json('GET',`${route(repo)}/releases?per_page=100&page=${page}`),100).map(parseRelease);result.push(...batch);
   if(result.length>1000)reject('RELEASE_LIMIT','The release inventory exceeds the bounded staging lookup.');
   if(batch.length<100)return result;
  }
  reject('RELEASE_LIMIT','The release inventory is incomplete.');
 }
 async listAssets(repo:string,releaseId:number,anonymous=false,metadata:Pick<ApiOptions,'publicMetadata'>={}):Promise<ReleaseAsset[]>{const result:ReleaseAsset[]=[];for(let page=1;page<=11;page++){const batch=array(await this.api.json('GET',`${route(repo)}/releases/${num(releaseId)}/assets?per_page=100&page=${page}`,undefined,{anonymous,...metadata}),100).map(parseAsset);result.push(...batch);if(result.length>1000)reject('ASSET_LIMIT','The release contains too many assets.');if(batch.length<100)return result;}reject('ASSET_LIMIT','The release asset inventory is incomplete.');}
 async publicAssets(repo:string,releaseId:number):Promise<ReleaseAsset[]>{
  const repository=await this.publicRepository(repo);
  await this.publicRelease(repository.full_name,releaseId);
  return this.listAssets(repository.full_name,releaseId,false,{publicMetadata:true});
 }
 async createRelease(repo:string,tag:string,body:string):Promise<Release>{return parseRelease(await this.api.json('POST',`${route(repo)}/releases`,{tag_name:str(tag,255),name:str(tag,255),body:str(body,65536),draft:true,prerelease:false}));}
 async publishRelease(repo:string,id:number,expectedTag?:string):Promise<Release>{
  if(expectedTag===undefined){
   const current=await this.release(repo,id);
   if(current.id!==id)reject('RELEASE_PUBLICATION','The release ID changed before publication.',7);
   expectedTag=current.tag_name;
  }
  const tag = str(expectedTag,255);
  const release = parseRelease(await this.api.json('PATCH',`${route(repo)}/releases/${num(id)}`,{tag_name:tag,draft:false}));
  if(release.id!==id || release.tag_name!==tag || release.draft || !release.published_at)
   reject('RELEASE_PUBLICATION','GitHub did not confirm publication under the reviewed release ID and tag.',7);
  return release;
 }
 async uploadAsset(repo:string,releaseId:number,name:string,file:FileDigest,mediaType='application/octet-stream'):Promise<ReleaseAsset>{if(name.includes('/')||name.includes('\\'))reject('INVALID_ASSET_NAME','Asset names must be basenames.');assertSafeRelativePath(name);return parseAsset(await this.api.upload(`${route(repo)}/releases/${num(releaseId)}/assets?name=${encodeURIComponent(name)}`,file,mediaType));}
 async deleteAsset(repo:string,assetId:number):Promise<void>{await this.api.json('DELETE',`${route(repo)}/releases/assets/${num(assetId)}`);}
 async asset(repo:string,assetId:number,anonymous=false):Promise<ReleaseAsset>{return parseAsset(await this.api.json('GET',`${route(repo)}/releases/assets/${num(assetId)}`,undefined,{anonymous}));}
 async downloadAsset(repo:string,assetId:number,destination:string,expected:{size_bytes:number;sha256:string},options:ApiOptions={}):Promise<FileDigest>{return this.api.download(`${route(repo)}/releases/assets/${num(assetId)}`,destination,expected,options);}
 async downloadPublicAsset(repo:string,releaseId:number,assetId:number,destination:string,expected:{size_bytes:number;sha256:string},options:Pick<ApiOptions,'signal'>={}):Promise<FileDigest>{
  const repository=await this.publicRepository(repo),matches=(await this.publicAssets(repository.full_name,releaseId)).filter(asset=>asset.id===assetId);
  if(matches.length!==1)reject('ASSET_MEMBERSHIP','The asset does not belong uniquely to the declared release.');
  const asset=matches[0]!;
  if(asset.state!=='uploaded'||asset.size!==expected.size_bytes||asset.digest!==null&&asset.digest!==`sha256:${expected.sha256}`)reject('ASSET_INTEGRITY','The declared artifact part differs from GitHub asset metadata.');
  return this.downloadAsset(repository.full_name,assetId,destination,expected,{...options,anonymous:true,publicAsset:true});
 }
 async listPulls(repo:string,owner:string,branch:string,base:string,limit:2|100=100):Promise<PullRequest[]>{
  // Include closed PRs so a notification cannot be rebound to a reused branch.
  const query=new URLSearchParams({state:'all',head:`${login(owner)}:${branchName(branch)}`,base:branchName(base),per_page:String(limit)});
  return array(await this.api.json('GET',`${route(repo)}/pulls?${query}`),limit).map(parsePullRequest);
 }
 async createPull(repo:string,head:string,base:string,title:string,body:string):Promise<PullRequest>{return parsePullRequest(await this.api.json('POST',`${route(repo)}/pulls`,{head,base:branchName(base),title,body,draft:false}));}
 async raw(method:'GET'|'POST'|'PUT'|'PATCH'|'DELETE',path:string,body?:JsonValue):Promise<unknown>{return this.api.json(method,path,body);}
}
