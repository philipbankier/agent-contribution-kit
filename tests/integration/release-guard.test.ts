/** Executes the actual inline workflow guard with a local command stub; no GitHub traffic or mutations. */
import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {runInNewContext} from 'node:vm';
const workflow=readFileSync('.github/workflows/release.yml','utf8');
const code=workflow.split('// BEGIN_RELEASE_TAG_GUARD\n')[1]?.split('// END_RELEASE_TAG_GUARD')[0];
assert.ok(code,'The reviewed workflow guard must remain directly exercised.');
const commit='1234567890abcdef1234567890abcdef12345678';
interface Response {status:number|null;stdout:string;signal?:string|null;error?:Error}
function response(status:number,body:unknown):Response{return{status:status>=400?1:0,stdout:`HTTP/2.0 ${status} Fixture\r\ncontent-type: application/json\r\n\r\n${JSON.stringify(body)}`,signal:null};}
function run(tag:Response,overrides:Record<string,Response>={}){
 const calls:string[]=[];
 runInNewContext(code!,{process:{env:{GH_REPO:'creator/example',RELEASE_TAG:'v0.1.0-dev.1',REVIEWED_COMMIT:commit}},spawnSync:(binary:string,args:string[],options:{timeout:number;maxBuffer:number})=>{
  assert.equal(binary,'gh');assert.deepEqual(Array.from(args.slice(0,4)),['api','--include','--method','GET']);assert.equal(options.timeout,30000);assert.equal(options.maxBuffer,1024*1024);const route=args[4]!;calls.push(route);
  return overrides[route]??(route==='/repos/creator/example'?response(200,{full_name:'creator/example'}):route.endsWith(`/commits/${commit}`)?response(200,{sha:commit}):tag);
 }},{timeout:1000});return calls;
}
test('draft tag guard proceeds only after exact repository/commit checks and explicit missing-tag response',()=>{
 const calls=run(response(404,{message:'Not Found'}));assert.equal(calls.length,3);assert.equal(calls.at(-1),'/repos/creator/example/git/ref/tags/v0.1.0-dev.1');
});
test('existing lightweight and annotated tags are refused even if they name the requested commit',()=>{
 for(const type of ['commit','tag'])assert.throws(()=>run(response(200,{ref:'refs/tags/v0.1.0-dev.1',object:{type,sha:commit}})),/already exists/);
});
test('permission, rate-limit, network and malformed responses never become tag absence',()=>{
 for(const failure of [response(401,{}),response(403,{}),response(429,{}),response(503,{}),{status:null,stdout:'',error:new Error('connection unavailable')},{status:1,stdout:'not an HTTP response'},{status:0,stdout:response(404,{}).stdout},{status:0,stdout:'HTTP/2.0 200 OK\n\ninvalid JSON'}])assert.throws(()=>run(failure));
 assert.throws(()=>run(response(404,{}),{'/repos/creator/example':response(404,{})}),/repository cannot be verified/);
 assert.throws(()=>run(response(404,{}),{[`/repos/creator/example/git/commits/${commit}`]:response(404,{})}),/source commit cannot be verified/);
 assert.throws(()=>run(response(404,{}),{[`/repos/creator/example/git/commits/${commit}`]:response(200,{sha:'f'.repeat(40)})}),/source commit cannot be verified/);
});
