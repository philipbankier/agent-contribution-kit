import { mkdtemp,writeFile,rename,mkdir,rm,lstat,open } from 'node:fs/promises';
import { dirname,join } from 'node:path';
import { tmpdir } from 'node:os';
import { randomUUID,createHash } from 'node:crypto';
import { canonicalJson,parseJsonStrict,assertRecord,type ArtifactV1,type JsonValue,type Submission } from '../contracts/index.js';
import { assertArtifactBudget,hashFile,verifyParts,type FileDigest } from '../artifacts/index.js';
import { GitHubClient,parseRepository } from './client.js';
import { GitHubError,object,reject,route,sameLogin,sha } from './errors.js';
import { readBounded } from '../shared/io.js';
import type { LocalArtifactInput,Repository,StageResult,ReleaseAsset,PullRequest } from './types.js';
const uuid=(value:string)=>{if(!/^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/.test(value))reject('INVALID_RUN_ID','The run ID is invalid.',2);return value;};
const digest=(value:Uint8Array|string)=>createHash('sha256').update(value).digest('hex');
export async function saveProviderJournal(path:string,value:JsonValue):Promise<void>{
 await mkdir(dirname(path),{recursive:true,mode:0o700});const temp=`${path}.${randomUUID()}.partial`;const bytes=canonicalJson(value);
 if(Buffer.byteLength(bytes)>1024*1024)reject('JOURNAL_LIMIT','The provider journal exceeds its byte ceiling.');
 const handle=await open(temp,'wx',0o600);
 try{await handle.writeFile(bytes);await handle.sync();await handle.close();try{const existing=await lstat(path);if(!existing.isFile()||existing.isSymbolicLink())reject('JOURNAL_PATH','Provider journals must be regular files.');}catch(e){if((e as NodeJS.ErrnoException).code!=='ENOENT')throw e;}await rename(temp,path);}
 finally{await handle.close().catch(()=>undefined);await rm(temp,{force:true});}
}
/** The owner stages on the canonical repository; everyone else uses their own direct fork. */
export function validStagingRepository(repository: Repository, canonical: Repository, user: {id:number;login:string}): boolean {
 return !repository.private && repository.owner.id === user.id && sameLogin(repository.owner.login, user.login) &&
  (repository.id === canonical.id ? canonical.owner.id === user.id && sameLogin(canonical.owner.login, user.login) : repository.fork && repository.parent_id === canonical.id);
}
export async function ensureFork(client:GitHubClient,canonical:Repository,options:{name?:string;expectedUserId?:number;pause?:(ms:number)=>Promise<void>}={}):Promise<Repository>{
 const user=await client.user();
 if(options.expectedUserId!==undefined && user.id!==options.expectedUserId)reject('CONTRIBUTOR_IDENTITY','The signed-in account differs from the reviewed donor.',7);
 if(canonical.owner.id===user.id && sameLogin(canonical.owner.login,user.login)){const current=await client.repository(canonical.id);if(!validStagingRepository(current,canonical,user))reject('CONTRIBUTOR_IDENTITY','The owner repository changed after review.');return current;}
 const name=options.name??canonical.name;if(!/^[a-z\d_.-]{1,100}$/i.test(name))reject('INVALID_REPOSITORY','The fork repository name is invalid.',2);
 const full=`${user.login}/${name}`;let existing:Repository|null=null;
 try{existing=await client.repository(full);}catch(e){if(!(e instanceof GitHubError&&e.status===404))throw e;}
 if(!existing){
  try{existing=parseRepository(await client.raw('POST',`${route(canonical.full_name)}/forks`,{name,default_branch_only:true}));}
  catch(e){if(!(e instanceof GitHubError&&(e.status===422||e.status>=500)))throw e;}
  for(let attempt=0;attempt<8;attempt++){
   try{existing=await client.repository(full);break;}catch(e){if(!(e instanceof GitHubError&&e.status===404))throw e;}
   await(options.pause??(ms=>new Promise(resolve=>setTimeout(resolve,ms))))(1000);
  }
 }
 if(!existing)reject('FORK_PENDING','GitHub has not finished creating the fork; retry this operation.',5);
 if(!validStagingRepository(existing,canonical,user))reject('FORK_IDENTITY','Use your public fork, or a branch of the project you own.');return existing;
}
export function packageIdentity(runId:string,artifacts:LocalArtifactInput[]):string{
 return digest(canonicalJson({schema_version:1,run_id:runId,artifacts:artifacts.map(a=>({id:a.id,role:a.role,name:a.name,media_type:a.media_type,size_bytes:a.size_bytes,sha256:a.sha256,parts:a.parts.map(p=>({index:p.index,size_bytes:p.size_bytes,sha256:p.sha256}))}))}));
}
export function remotePartName(id:string,index:number,sha256:string):string{return `${id}.part-${String(index).padStart(6,'0')}.${sha256}.bin`;}
interface StarterCleanup {asset:ReleaseAsset;expected:{size_bytes:number;sha256:string};requested_at:string;result:'delete_requested'|'delete_confirmed'}
function cleanupHistory(value:unknown):StarterCleanup[]{
 if(value===undefined)return[];
 if(!Array.isArray(value)||value.length>1024)reject('JOURNAL_HISTORY','The interrupted-upload cleanup history is invalid or full.');
 for(const raw of value){
  const entry=object(raw),asset=object(entry.asset),expected=object(entry.expected);
  if(Object.keys(entry).sort().join(',')!=='asset,expected,requested_at,result'||Object.keys(asset).sort().join(',')!=='content_type,digest,id,name,size,state'||Object.keys(expected).sort().join(',')!=='sha256,size_bytes'||!Number.isSafeInteger(asset.id)||(asset.id as number)<1||typeof asset.name!=='string'||asset.name.length>1024||typeof asset.content_type!=='string'||asset.content_type.length>1024||asset.state!=='starter'||asset.digest!==null||!Number.isSafeInteger(expected.size_bytes)||(expected.size_bytes as number)<0||!Number.isSafeInteger(asset.size)||(asset.size!==0&&asset.size!==expected.size_bytes)||typeof expected.sha256!=='string'||!/^[a-f0-9]{64}$/.test(expected.sha256)||typeof entry.requested_at!=='string'||!Number.isFinite(Date.parse(entry.requested_at))||!['delete_requested','delete_confirmed'].includes(String(entry.result)))reject('JOURNAL_HISTORY','The interrupted-upload cleanup history has unsupported metadata.');
 }
 return value as StarterCleanup[];
}
async function verifyRemote(client:GitHubClient,repo:Repository,asset:ReleaseAsset,file:Pick<FileDigest,'size_bytes'|'sha256'>,temporary:string,publicReleaseId?:number):Promise<void>{
 if(asset.size!==file.size_bytes||asset.state!=='uploaded'||(asset.digest!==null&&asset.digest!==`sha256:${file.sha256}`))reject('ASSET_INTEGRITY','A GitHub asset differs from its expected size or digest.');
 const path=join(temporary,`${asset.id}-${randomUUID()}`);try{if(publicReleaseId!==undefined)await client.downloadPublicAsset(repo.full_name,publicReleaseId,asset.id,path,file);else await client.downloadAsset(repo.full_name,asset.id,path,file);}finally{await rm(path,{force:true});}
}
/** Stage one immutable package revision. A retry verifies remote bytes and resumes missing parts. */
export async function stageArtifacts(client:GitHubClient,options:{canonical:Repository;fork:Repository;run_id:string;artifacts:LocalArtifactInput[];journal_path?:string;max_total_bytes?:number}):Promise<StageResult>{
 const runId=uuid(options.run_id);const user=await client.user();const fork=await client.repository(options.fork.id);
 if(fork.id!==options.fork.id||!validStagingRepository(fork,options.canonical,user))reject('FORK_IDENTITY','The staging repository does not belong to the authenticated contributor.');
 assertArtifactBudget(options.artifacts,options.max_total_bytes);
 const ids=new Set<string>();for(const artifact of options.artifacts){if(artifact.id.length>128||!/^[a-z0-9]+(?:[-_][a-z0-9]+)*$/.test(artifact.id)||ids.has(artifact.id))reject('ARTIFACT_IDENTITY','Artifact IDs must be unique safe slugs.');ids.add(artifact.id);await verifyParts(artifact.parts,{expectedSha256:artifact.sha256,expectedSizeBytes:artifact.size_bytes,...(options.max_total_bytes?{maxBytes:options.max_total_bytes}:{})});}
 const packageSha=packageIdentity(runId,options.artifacts);const tag=`contribute-${runId}-${packageSha.slice(0,16)}`;const marker=`contribute-stage-v1:${runId}:${packageSha}`;
 let cleanupEvents:StarterCleanup[]=[];let journalReleaseId:number|undefined;
 // Bind the saved package before looking up or creating any release. A known ID
 // remains authoritative even if an earlier buggy retry created another draft.
 if(options.journal_path){
  try{
   const previous=object(parseJsonStrict(await readBounded(options.journal_path,1024*1024)));
   if(previous.schema_version!==1||previous.run_id!==runId||previous.package_sha256!==packageSha||previous.repository_id!==fork.id||!Number.isSafeInteger(previous.release_id)||(previous.release_id as number)<1)reject('JOURNAL_IDENTITY','The provider journal belongs to another run or package.');
   journalReleaseId=previous.release_id as number;cleanupEvents=cleanupHistory(previous.cleanup_events);
  }catch(error){if((error as NodeJS.ErrnoException).code!=='ENOENT')throw error;}
 }
 const findRelease=async()=>{
  const published=await client.releaseByTag(fork.full_name,tag);if(published)return published;
  const matches=(await client.listReleases(fork.full_name)).filter(candidate=>candidate.tag_name===tag);
  if(matches.length>1)reject('RELEASE_COLLISION','Multiple staging releases have this tag; an exact provider journal is required.');
  return matches[0]??null;
 };
 let release=journalReleaseId===undefined?await findRelease():await client.release(fork.full_name,journalReleaseId);
 if(!release){try{release=await client.createRelease(fork.full_name,tag,marker);}catch(error){release=await findRelease();if(!release)throw error;}}
 if(journalReleaseId!==undefined&&release.id!==journalReleaseId)reject('JOURNAL_IDENTITY','GitHub returned a different release from the provider journal.');
 if(release.tag_name!==tag||release.body!==marker)reject('RELEASE_COLLISION','The run release tag already belongs to different content.');
 const journal=async(extra:Record<string,JsonValue>)=>{if(options.journal_path)await saveProviderJournal(options.journal_path,{schema_version:1,run_id:runId,package_sha256:packageSha,repository_id:fork.id,release_id:release!.id,...extra,cleanup_events:cleanupEvents as unknown as JsonValue});};
 // A failure before the first journal checkpoint is recovered by exact tag and
 // marker. Completed-parts claims never replace verification of remote bytes.
 const temp=await mkdtemp(join(tmpdir(),'contribute-stage-'));const result:ArtifactV1[]=[];
 try{
  const assets=await client.listAssets(fork.full_name,release.id);const byName=new Map<string,ReleaseAsset>();for(const asset of assets){if(byName.has(asset.name))reject('ASSET_COLLISION','The release has duplicate asset names.');byName.set(asset.name,asset);}
  const expectedNames=new Set(['artifact-index.json']);for(const a of options.artifacts)for(const p of a.size_bytes===0?[]:a.parts)expectedNames.add(remotePartName(a.id,p.index,p.sha256));
  for(const asset of assets)if(!expectedNames.has(asset.name))reject('ASSET_COLLISION','The staging release contains an unrelated asset.');
  const removeStarter=async(asset:ReleaseAsset|undefined,name:string,expected:Pick<FileDigest,'size_bytes'|'sha256'>,completed:ArtifactV1['parts']):Promise<ReleaseAsset|undefined>=>{
   if(!asset||asset.state!=='starter'||asset.digest!==null||(asset.size!==0&&asset.size!==expected.size_bytes)||!release!.draft||release!.immutable||release!.published_at!==null)return asset;
   if(!options.journal_path)reject('STARTER_JOURNAL_REQUIRED','An interrupted upload requires journal_path before cleanup; retry the same package with a private provider journal.',7);
   const freshUser=await client.user(),freshFork=await client.repository(fork.id);
   if(freshUser.id!==user.id||!sameLogin(freshUser.login,user.login)||freshFork.id!==fork.id||freshFork.full_name!==fork.full_name||freshFork.owner.id!==fork.owner.id||freshFork.owner.id!==freshUser.id||!sameLogin(freshFork.owner.login,freshUser.login)||!validStagingRepository(freshFork,options.canonical,freshUser))reject('FORK_IDENTITY','The authenticated staging fork changed before interrupted-upload cleanup.');
   const freshRelease=await client.release(fork.full_name,release!.id);
   if(freshRelease.id!==release!.id||freshRelease.tag_name!==tag||freshRelease.body!==marker||!freshRelease.draft||freshRelease.immutable||freshRelease.published_at!==null)reject('STARTER_CHANGED','The package release changed before interrupted-upload cleanup.',7);
   const freshAssets=await client.listAssets(fork.full_name,release!.id),matches=freshAssets.filter(a=>a.id===asset.id||a.name===name);
   if(new Set(freshAssets.map(a=>a.name)).size!==freshAssets.length||freshAssets.some(a=>!expectedNames.has(a.name))||matches.length!==1||matches[0]!.id!==asset.id||matches[0]!.name!==name||canonicalJson(matches[0])!==canonicalJson(asset))reject('STARTER_CHANGED','The unfinished asset or package inventory changed before cleanup.',7);
   if(cleanupEvents.length>=1024)reject('JOURNAL_HISTORY','The interrupted-upload cleanup history is full; retain it for review.');
   const event:StarterCleanup={asset:{...matches[0]!},expected:{size_bytes:expected.size_bytes,sha256:expected.sha256},requested_at:new Date().toISOString(),result:'delete_requested'};
   cleanupEvents.push(event);await journal({completed_parts:completed as unknown as JsonValue});
   // GitHub offers no conditional DELETE for this metadata. These fresh reads
   // narrow but cannot eliminate the final read-to-delete concurrent-writer race.
   await client.deleteAsset(fork.full_name,asset.id);
   event.result='delete_confirmed';await journal({completed_parts:completed as unknown as JsonValue});
   byName.delete(name);return undefined;
  };
  for(const local of options.artifacts){const artifact:ArtifactV1={schema_version:1,id:local.id,role:local.role,name:local.name,media_type:local.media_type,size_bytes:local.size_bytes,sha256:local.sha256,parts:[]};
   // Keep local dev.11 chunk/package identities, but never upload zero bytes.
   for(const part of local.size_bytes===0?[]:local.parts){const name=remotePartName(local.id,part.index,part.sha256);let asset=byName.get(name);
    // Interrupted GitHub uploads can report either zero or the declared full size.
    asset=await removeStarter(asset,name,part,[...result.flatMap(a=>a.parts),...artifact.parts]);
    if(!asset){if(!release.draft)reject('PUBLISHED_PACKAGE_INCOMPLETE','A published package is missing a part; create a new export revision.',7);
     try{asset=await client.uploadAsset(fork.full_name,release.id,name,part);}catch(error){const matches=(await client.listAssets(fork.full_name,release.id)).filter(a=>a.name===name);if(matches.length!==1)throw error;asset=matches[0]!;}
     if(asset.name!==name)reject('ASSET_IDENTITY','GitHub returned an unexpected upload name.');byName.set(name,asset);
    }
    await verifyRemote(client,fork,asset,part,temp);artifact.parts.push({index:part.index,size_bytes:part.size_bytes,sha256:part.sha256,repository_id:fork.id,release_id:release.id,asset_id:asset.id});
    await journal({completed_parts:[...result.flatMap(a=>a.parts),...artifact.parts] as unknown as JsonValue});
   }
   assertRecord('artifact',artifact);result.push(artifact);
  }
  const indexBytes=Buffer.from(canonicalJson({schema_version:1,run_id:runId,package_sha256:packageSha,artifacts:result}));const indexFile=join(temp,'artifact-index.json');await writeFile(indexFile,indexBytes,{flag:'wx',mode:0o600});const indexDigest={path:indexFile,size_bytes:indexBytes.length,sha256:digest(indexBytes)};
  let indexAsset=byName.get('artifact-index.json');
  indexAsset=await removeStarter(indexAsset,'artifact-index.json',indexDigest,result.flatMap(a=>a.parts));
  if(!indexAsset){if(!release.draft)reject('PUBLISHED_PACKAGE_INCOMPLETE','A published package is missing its index.',7);try{indexAsset=await client.uploadAsset(fork.full_name,release.id,'artifact-index.json',indexDigest,'application/json');}catch(error){const matches=(await client.listAssets(fork.full_name,release.id)).filter(a=>a.name==='artifact-index.json');if(matches.length!==1)throw error;indexAsset=matches[0]!;}}
  await verifyRemote(client,fork,indexAsset,indexDigest,temp);
  if(release.draft)release=await client.publishRelease(fork.full_name,release.id,tag);
  const publishedId=release.id;
  release=await client.publicRelease(fork.full_name,publishedId);if(release.id!==publishedId||release.draft||!release.published_at||release.tag_name!==tag||release.body!==marker)reject('PACKAGE_PUBLICATION','The staged package is not publicly readable.',5);
  const published=await client.publicAssets(fork.full_name,release.id);if(published.length!==expectedNames.size||new Set(published.map(a=>a.name)).size!==published.length||published.some(a=>!expectedNames.has(a.name)))reject('ASSET_COLLISION','Published asset inventory differs from the package.');
  for(const artifact of result)for(const part of artifact.parts){const asset=published.find(a=>a.id===part.asset_id);if(!asset)reject('ASSET_IDENTITY','A staged asset disappeared during publication.');await verifyRemote(client,fork,asset,part,temp,release.id);}
  const publishedIndex=published.find(a=>a.id===indexAsset.id);if(!publishedIndex)reject('ASSET_IDENTITY','The published artifact index changed.');await verifyRemote(client,fork,publishedIndex,indexDigest,temp,release.id);
  await journal({published:true,artifacts:result as unknown as JsonValue,index_asset_id:indexAsset.id});
  return{repository:fork,release,package_sha256:packageSha,artifacts:result,index_asset_id:indexAsset.id};
 }finally{await rm(temp,{recursive:true,force:true});}
}
/** Keep preview, submission and verification bound to the same text. */
export function contributionPullRequest(submission: Pick<Submission, 'task_id' | 'run_id'>) {
 return { title: `Contribution: ${submission.task_id} / ${submission.run_id}`,
  body: `One recorded contribution.\n\nRun: ${submission.run_id}\n\nAutomated admission and creator review are required.` };
}
/** Small Git records only; editable source and binaries stay in staged release assets. */
export async function submitRun(client:GitHubClient,options:{canonical:Repository;fork:Repository;submission:Submission;note?:string;reviewed_note?:boolean;journal_path?:string}):Promise<{pr:PullRequest;head_sha:string;reused:boolean}>{
 const user=await client.user();const canonical=await client.repository(options.canonical.id);const fork=await client.repository(options.fork.id);const runId=uuid(options.submission.run_id);
 if(!validStagingRepository(fork,canonical,user)||!sameLogin(options.submission.contributor,user.login))reject('CONTRIBUTOR_IDENTITY','Submission account, fork and contributor do not agree.');
 const base=await client.branchHead(canonical.full_name,canonical.default_branch);const project=(await import('../contracts/index.js')).parseRecord('project',await client.readFileAt(canonical.full_name,base,'project.json',1024*1024));assertRecord('submission',options.submission,{limits:project.limits});
 if(project.id!==options.submission.project_id||project.repository.toLowerCase()!==canonical.full_name.toLowerCase())reject('PROJECT_IDENTITY','The submission belongs to another project.');
 const bytes=Buffer.from(canonicalJson(options.submission));if(bytes.length>project.limits.submission_bytes)reject('SUBMISSION_LIMIT','The submission JSON exceeds its byte ceiling.');
 if(options.note!==undefined&&Buffer.byteLength(options.note)>project.limits.contributor_note_bytes)reject('NOTE_LIMIT','The contributor note exceeds its byte ceiling.');
 const branch=`contributions/${runId}`;const manifestPath=`submissions/${runId}/submission.json`;const notePath=`submissions/${runId}/note.txt`;
 const reviewedPull=contributionPullRequest(options.submission);
 const verifyPullText=async(number:number)=>{
  if(!options.submission.execution_declaration.extensions?.participation)return;
  const actual=object(await client.raw('GET',`${route(canonical.full_name)}/pulls/${number}`));
  if(actual.title!==reviewedPull.title||actual.body!==reviewedPull.body)reject('PUBLIC_REVIEW_CHANGED','The pull request title or body differs from the reviewed text. Inspect the existing PR before continuing.',7);
 };
 const matches=(await client.listPulls(canonical.full_name,user.login,branch,canonical.default_branch)).filter(p=>p.head.repo.id===fork.id&&p.head.ref===branch&&p.base.repo.id===canonical.id);
 if(matches.length>1)reject('DUPLICATE_RUN_PR','More than one pull request exists for this run.');
 let pr=matches.length?await client.pull(canonical.full_name,matches[0]!.number):null;
 if(pr)await verifyPullText(pr.number);
 if(pr&&pr.state==='closed'){
  if(pr.merged&&(await client.readFileAt(fork.full_name,pr.head.sha,manifestPath,project.limits.submission_bytes)).equals(bytes)){
   let noteMatches=options.note===undefined;
   if(options.note!==undefined){try{noteMatches=(await client.readFileAt(fork.full_name,pr.head.sha,notePath,project.limits.contributor_note_bytes)).equals(Buffer.from(options.note));}catch(error){if(!(error instanceof GitHubError&&error.status===404))throw error;}}
   if(noteMatches && options.reviewed_note && options.note===undefined){
    try{await client.readFileAt(fork.full_name,pr.head.sha,notePath,project.limits.contributor_note_bytes);noteMatches=false;}
    catch(error){if(!(error instanceof GitHubError&&error.status===404))throw error;}
   }
   if(noteMatches)return{pr,head_sha:pr.head.sha,reused:true};
  }
  reject('RUN_ALREADY_CLOSED','This run already has a closed PR; accepted bytes stay immutable.',7);
 }
 const previous=await client.getRef(fork.full_name,branch);
 let noteBytes:Buffer|undefined=options.note===undefined?undefined:Buffer.from(options.note);
 if(previous&&noteBytes===undefined){try{noteBytes=await client.readFileAt(fork.full_name,previous,notePath,project.limits.contributor_note_bytes);}catch(error){if(!(error instanceof GitHubError&&error.status===404))throw error;}}
 if(options.reviewed_note && options.note===undefined && noteBytes!==undefined)reject('NOTE_REVIEW_REQUIRED','The existing donor branch contains a note missing from this review. Preview again with the exact note.',7);
 let same=false;
 if(previous){
  const changed=await client.compareFiles(canonical.full_name,base,previous);if(changed.some(f=>![manifestPath,notePath].includes(f.filename)||f.previous_filename!==null))reject('BRANCH_COLLISION','The contribution branch contains unrelated changes.');
  try{same=(await client.readFileAt(fork.full_name,previous,manifestPath,project.limits.submission_bytes)).equals(bytes);if(same&&noteBytes!==undefined)same=(await client.readFileAt(fork.full_name,previous,notePath,project.limits.contributor_note_bytes)).equals(noteBytes);}catch(error){if(!(error instanceof GitHubError&&error.status===404))throw error;}
 }
 let head=previous;
 // A merge-parent update incorporates the current trusted base without forcing another writer's branch.
 const previousCommit=previous?await client.gitCommit(fork.full_name,previous):null;
 const currentBaseIncluded=previousCommit?.parents.includes(base)??false;
 if(!same||!currentBaseIncluded){
  const baseCommit=await client.gitCommit(canonical.full_name,base);const files=[{path:manifestPath,sha:await client.createBlob(fork.full_name,bytes)}];if(noteBytes!==undefined)files.push({path:notePath,sha:await client.createBlob(fork.full_name,noteBytes)});
  const tree=await client.createTree(fork.full_name,baseCommit.tree_sha,files);const parents=previous&&previous!==base?[previous,base]:[base];head=await client.createCommit(fork.full_name,tree,parents,`Record contribution ${runId}`);
  if(previous)await client.updateRef(fork.full_name,branch,head);else{try{await client.createRef(fork.full_name,branch,head);}catch(error){if(await client.getRef(fork.full_name,branch)!==head)throw error;}}
 }
 if(!head)reject('SUBMISSION_BRANCH','The contribution branch could not be prepared.',5);
 if(!pr){try{pr=await client.createPull(canonical.full_name,`${user.login}:${branch}`,canonical.default_branch,reviewedPull.title,reviewedPull.body);}catch(error){const found=await client.listPulls(canonical.full_name,user.login,branch,canonical.default_branch);if(found.length!==1)throw error;pr=await client.pull(canonical.full_name,found[0]!.number);}}
 pr=await client.pull(canonical.full_name,pr.number);if(pr.head.sha!==head||pr.head.repo.id!==fork.id||!sameLogin(pr.user.login,user.login))reject('SUBMISSION_RACE','The submitted PR no longer matches the contributor branch.',7);
 await verifyPullText(pr.number);
 if(options.journal_path)await saveProviderJournal(options.journal_path,{schema_version:1,run_id:runId,repository_id:canonical.id,pr_number:pr.number,head_sha:head,submission_sha256:digest(bytes)});
 return{pr,head_sha:head,reused:same};
}
