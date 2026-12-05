import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,rm,writeFile,readFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {GitHubRestApi,assertAssetUrl,isPublicAddress} from '../../src/github/index.js';
import type {HttpDriver,WireRequest,WireResponse} from '../../src/github/types.js';
import {hashFile} from '../../src/artifacts/index.js';
import {hash} from './fixture.js';
function response(status:number,body:Uint8Array|string='',headers:Record<string,string>={}):WireResponse{return{status,headers,body:(async function*(){yield Buffer.from(body);})(),cancel(){}};}
const temporary=async(t:{after:(f:()=>Promise<void>)=>void})=>{const p=await mkdtemp(join(tmpdir(),'contribute-github-test-'));t.after(()=>rm(p,{recursive:true,force:true}));return p;};

test('asset redirects strip credentials outside API origin and verify downloaded bytes',async t=>{
 const dir=await temporary(t),calls:WireRequest[]=[];const bytes=Buffer.from('artifact');const driver:HttpDriver=async r=>{calls.push(r);return calls.length===1?response(302,'',{location:'https://release-assets.githubusercontent.com/content?signature=opaque'}):response(200,bytes,{'content-length':String(bytes.length)});};
 const api=new GitHubRestApi({driver,token:async()=>'super-secret'});const file=await api.download('/repos/donor/example/releases/assets/1',join(dir,'part'),{sha256:hash(bytes),size_bytes:bytes.length});assert.equal(file.sha256,hash(bytes));assert.equal(calls[0]!.headers.authorization,'Bearer super-secret');assert.equal(calls[1]!.headers.authorization,undefined);assert.deepEqual(await readFile(file.path),bytes);
});
test('anonymous asset reads never obtain a credential',async t=>{
 const dir=await temporary(t);let calls=0;const api=new GitHubRestApi({token:async()=>{calls++;return 'secret';},driver:async r=>{assert.equal(r.headers.authorization,undefined);return response(200,'');}});await api.download('/repos/a/b/releases/assets/1',join(dir,'empty'),{sha256:hash(''),size_bytes:0},{anonymous:true});assert.equal(calls,0);
});
for(const address of ['127.0.0.1','10.1.2.3','169.254.169.254','172.18.0.1','192.168.1.1','100.64.0.1','198.18.0.1','::1','::ffff:127.0.0.1','fe80::1','fc00::1','2001:0db8::1','2001::1','2002:7f00:1::','3fff::1','not-an-address'])test(`network rejects non-public address ${address}`,()=>assert.equal(isPublicAddress(address),false));
test('network allows normalized global IPv4 and IPv6',()=>{for(const address of ['140.82.112.6','185.199.108.133','2606:50c0:8000::154','2a00:1450:4001:800::200e'])assert.equal(isPublicAddress(address),true,address);});
for(const url of ['http://github.com/a','https://api.github.com.evil.test/a','https://evil.test/a','https://localhost/a','https://127.0.0.1/a','https://x:secret@github.com/a','https://github.com:444/a','https://objects.githubusercontent.com/a#fragment'])test(`asset rejects unsafe redirect ${url}`,()=>assert.throws(()=>assertAssetUrl(url),{code:'UNSAFE_ASSET_URL'}));
test('redirect chains and wrong byte counts fail boundedly',async t=>{
 const dir=await temporary(t);let count=0;const loop=new GitHubRestApi({driver:async()=>{count++;return response(302,'',{location:'https://github.com/loop'});}});await assert.rejects(loop.download('/repos/a/b/releases/assets/1',join(dir,'loop'),{sha256:hash(''),size_bytes:0}),{code:'ASSET_REDIRECT_LIMIT'});assert.equal(count,6);
 const bad=new GitHubRestApi({driver:async()=>response(200,'wrong',{'content-length':'5'})});await assert.rejects(bad.download('/repos/a/b/releases/assets/1',join(dir,'bad'),{sha256:hash('fine'),size_bytes:4}),{code:'ASSET_SIZE_MISMATCH'});
 const corrupt=new GitHubRestApi({driver:async()=>response(200,'evil')});await assert.rejects(corrupt.download('/repos/a/b/releases/assets/1',join(dir,'corrupt'),{sha256:hash('fine'),size_bytes:4}));
});
test('GET retries rate limits, while mutation errors are returned without replay',async()=>{
 let count=0;const delays:number[]=[];const api=new GitHubRestApi({driver:async()=>++count===1?response(429,'',{'retry-after':'1'}):response(200,'{"id":1}'),pause:async ms=>{delays.push(ms);}});assert.equal((await api.json('GET','/user') as {id:number}).id,1);assert.equal(count,2);assert.deepEqual(delays,[1000]);
 count=0;const post=new GitHubRestApi({driver:async()=>{count++;return response(503);},pause:async()=>{throw new Error('must not retry');}});await assert.rejects(post.json('POST','/repos/a/b/releases',{}),{status:503});assert.equal(count,1);
});
test('API responses reject oversized and duplicate-key JSON; foreign API origins are rejected',async()=>{
 const api=new GitHubRestApi({driver:async()=>response(200,'{"id":1,"id":2}')});await assert.rejects(api.json('GET','/user'));await assert.rejects(api.json('GET','/user',undefined,{maxBytes:2}),{code:'GITHUB_RESPONSE_LIMIT'});await assert.rejects(api.json('GET','//evil.test/user'),{code:'UNSAFE_API_PATH'});
});
test('upload streams verified bytes with token only in headers and rejects changed local data',async t=>{
 const dir=await temporary(t),path=join(dir,'part');await writeFile(path,'correct');const file=await hashFile(path);let bytes=Buffer.alloc(0);const api=new GitHubRestApi({token:async()=>'secret',driver:async r=>{assert.equal(r.url.hostname,'uploads.github.com');assert.equal(r.headers.authorization,'Bearer secret');for await(const b of r.body as AsyncIterable<Buffer>)bytes=Buffer.concat([bytes,b]);return response(201,'{"id":1}');}});assert.equal((await api.upload('/repos/a/b/releases/1/assets?name=part',file,'application/octet-stream') as {id:number}).id,1);assert.equal(bytes.toString(),'correct');await writeFile(path,'changed');await assert.rejects(api.upload('/repos/a/b/releases/1/assets?name=part',file,'application/octet-stream'));
});
