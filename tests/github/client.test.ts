import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {GitHubClient,GitHubError,parseTrustedPolicy} from '../../src/github/index.js';
import type {GitHubApi,ApiOptions,Method} from '../../src/github/types.js';
import type {JsonValue} from '../../src/contracts/index.js';
import {H,policy} from './fixture.js';
class Api implements GitHubApi{
 calls:{method:Method;path:string;body:JsonValue|undefined;options:ApiOptions|undefined}[]=[];
 constructor(public handler:(method:Method,path:string,body?:JsonValue)=>unknown){}
 async json(method:Method,path:string,body?:JsonValue,options?:ApiOptions){this.calls.push({method,path,body,options});return this.handler(method,path,body);}
 async upload():Promise<never>{throw new Error('unexpected upload');}
 async download():Promise<never>{throw new Error('unexpected download');}
}
function gitFixture(){const bytes=Buffer.from('{"safe":true}\n'),blob=createHash('sha1').update(`blob ${bytes.length}\0`).update(bytes).digest('hex'),root='b'.repeat(40),child='c'.repeat(40);let mode='100644',truncated=false,content=bytes.toString('base64'),size=bytes.length;
 const api=new Api((_method,path)=>{if(path.endsWith(`/git/commits/${H}`))return{sha:H,tree:{sha:root},parents:[]};if(path.endsWith(`/git/trees/${root}`))return{truncated:false,tree:[{path:'records',mode:'040000',type:'tree',sha:child}]};if(path.endsWith(`/git/trees/${child}`))return{truncated,tree:[{path:'submission.json',mode,type:'blob',sha:blob,size}]};if(path.endsWith(`/git/blobs/${blob}`))return{sha:blob,size,encoding:'base64',content};throw new Error(path);});
 return{api,bytes,setMode:(v:string)=>mode=v,setTruncated:()=>truncated=true,setContent:(v:string)=>content=v,setSize:(v:number)=>size=v};
}
test('Git data reader walks immutable commit trees and verifies actual blob bytes',async()=>{const f=gitFixture(),client=new GitHubClient(f.api);assert.deepEqual(await client.readFileAt('donor/example',H,'records/submission.json',1024),f.bytes);assert.ok(f.api.calls.every(c=>c.method==='GET'));assert.equal(f.api.calls.length,4);assert.ok(f.api.calls.every(c=>!c.path.includes('/contents/')));});
for(const mode of ['120000','100755','160000'])test(`Git data rejects mode ${mode} before reading blob data`,async()=>{const f=gitFixture();f.setMode(mode);await assert.rejects(new GitHubClient(f.api).readFileAt('donor/example',H,'records/submission.json',1024),{code:'UNSAFE_GIT_ENTRY'});assert.ok(!f.api.calls.some(c=>c.path.includes('/blobs/')));});
test('Git data rejects truncated trees, declared limits and corrupt content',async()=>{
 const f=gitFixture();f.setTruncated();await assert.rejects(new GitHubClient(f.api).readFileAt('donor/example',H,'records/submission.json',1024),{code:'GIT_TREE_TRUNCATED'});
 const large=gitFixture();large.setSize(2048);await assert.rejects(new GitHubClient(large.api).readFileAt('donor/example',H,'records/submission.json',1024),{code:'UNSAFE_GIT_ENTRY'});
 const corrupt=gitFixture();corrupt.setContent(Buffer.alloc(corrupt.bytes.length,1).toString('base64'));await assert.rejects(new GitHubClient(corrupt.api).readFileAt('donor/example',H,'records/submission.json',1024),{code:'GIT_BLOB_MISMATCH'});
 const malformed=gitFixture();malformed.setContent('!@#$');await assert.rejects(new GitHubClient(malformed.api).readFileAt('donor/example',H,'records/submission.json',1024),{code:'GIT_BLOB_ENCODING'});
});
test('Git data rejects traversal without any API request',async()=>{const f=gitFixture();await assert.rejects(new GitHubClient(f.api).readFileAt('donor/example',H,'records/../private',1024));assert.equal(f.api.calls.length,0);});
test('workflow lookup uses official filename endpoint and preserves full returned identity',async()=>{const api=new Api((_method,path)=>{assert.equal(path,'/repos/creator/example/actions/workflows/contribution-notification.yml');return{id:11,path:policy.advisory_workflow_path,state:'active'};});assert.equal((await new GitHubClient(api).workflow('creator/example',policy.advisory_workflow_path)).path,policy.advisory_workflow_path);});
test('changed paths are completely paginated and fail on duplicates, traversal or count races',async()=>{
 const files=Array.from({length:101},(_,i)=>({filename:`records/file-${i}.json`,status:'added',sha:H}));const api=new Api((_m,path)=>path.includes('page=2')?files.slice(100):files.slice(0,100));const client=new GitHubClient(api);assert.equal((await client.changedFiles('creator/example',1,101)).length,101);assert.equal(api.calls.length,2);
 await assert.rejects(client.changedFiles('creator/example',1,100),{code:'CHANGED_FILES_INCOMPLETE'});await assert.rejects(client.changedFiles('creator/example',1,301),{code:'CHANGED_FILE_LIMIT'});
 for(const names of [['a','A'],['a','../secret']]){const bad=new GitHubClient(new Api(()=>names.map(filename=>({filename,status:'added',sha:H}))));await assert.rejects(bad.changedFiles('creator/example',1,2));}
});
test('ref updates are never forceful and mutations use Git data regular-file modes',async()=>{
 const api=new Api(()=>({sha:H})),c=new GitHubClient(api);await c.updateRef('donor/example','contributions/run',H);assert.deepEqual(api.calls[0]!.body,{sha:H,force:false});await c.createTree('donor/example',H,[{path:'submissions/run/submission.json',sha:H}]);assert.deepEqual((api.calls[1]!.body as {tree:unknown[]}).tree,[{path:'submissions/run/submission.json',sha:H,mode:'100644',type:'blob'}]);
});
test('missing ref is distinguishable from permission and service failure',async()=>{let code=404;const c=new GitHubClient(new Api(()=>{throw new GitHubError(code);}));assert.equal(await c.getRef('a/b','main'),null);code=403;await assert.rejects(c.getRef('a/b','main'),{status:403});});
test('trusted policy enforces bounded identities, separate workflows and unknown-field rejection',()=>{assert.equal(parseTrustedPolicy(policy).repository,policy.repository);for(const p of [{...policy,max_changed_files:1000},{...policy,validator_workflow_path:policy.advisory_workflow_path},{...policy,advisory_workflow_path:'https://evil.test/workflow'},{...policy,allow_status_override:true},{...policy,maintenance_checks:[{name:'CI',app_id:1}]}])assert.throws(()=>parseTrustedPolicy(p));});
