import { request as httpsRequest } from 'node:https';
import { lookup } from 'node:dns/promises';
import { isIP, type LookupFunction } from 'node:net';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { constants } from 'node:fs';
import { open } from 'node:fs/promises';
import { spawn } from 'node:child_process';
import { parseJsonStrict, canonicalJson, type JsonValue } from '../contracts/index.js';
import { hashFile, writeVerifiedFile, type FileDigest } from '../artifacts/index.js';
import { ContributeError } from '../shared/errors.js';
import { PublicReads } from './public-reads.js';
import { GitHubError,reject } from './errors.js';
import type { ApiOptions,GitHubApi,HttpDriver,Method,WireRequest,WireResponse } from './types.js';
export const GITHUB_API_VERSION='2026-03-10';
const ASSET_HOSTS=new Set(['api.github.com','github.com','release-assets.githubusercontent.com','objects.githubusercontent.com','github-releases.githubusercontent.com']);
/** Only globally routable addresses are eligible; DNS is pinned into the HTTPS connection. */
export function isPublicAddress(address:string):boolean{
 const family=isIP(address);
 if(family===4){const p=address.split('.').map(Number);const a=p[0]!,b=p[1]!,c=p[2]!;
  return !(a===0||a===10||a===127||a>=224||(a===100&&b>=64&&b<=127)||(a===169&&b===254)||(a===172&&b>=16&&b<=31)||(a===192&&(b===168||b===0||b===2))||(a===198&&(b===18||b===19||(b===51&&c===100)))||(a===203&&b===0&&c===113));
 }
 if(family===6){
  // Normalize zero compression and leading zeros before testing network prefixes.
  const [left,right]=address.toLowerCase().split('::');
  const first=left ? left.split(':') : []; const last=right ? right.split(':') : [];
  const groups=right!==undefined ? [...first,...Array(8-first.length-last.length).fill('0'),...last] : first;
  const words=groups.map(part=>Number.parseInt(part,16));
  if(words.length!==8||words.some(word=>!Number.isInteger(word)))return false;
  const a=words[0]!,b=words[1]!;
  // Global unicast only; exclude IETF assignments, documentation, 6to4 and benchmark ranges.
  return a>=0x2000&&a<=0x3fff&&!(a===0x2001&&(b<0x0200||b===0x0db8))&&a!==0x2002&&!(a===0x3fff&&b<=0x0fff);
 }
 return false;
}
export function assertAssetUrl(input:string|URL):URL{
 const url=new URL(input);
 if(url.protocol!=='https:'||url.username||url.password||(url.port&&url.port!=='443')||!ASSET_HOSTS.has(url.hostname)||url.hash)reject('UNSAFE_ASSET_URL','The asset redirect is outside supported GitHub delivery hosts.');
 return url;
}
export const nodeHttpsDriver:HttpDriver=async(request:WireRequest)=>{
 request.signal.throwIfAborted();
 const addresses=await new Promise<{address:string;family:number}[]>((resolve,rejectPromise)=>{
  const abort=()=>rejectPromise(new Error('DNS lookup interrupted.'));request.signal.addEventListener('abort',abort,{once:true});
  void lookup(request.url.hostname,{all:true,verbatim:true}).then(resolve,rejectPromise).finally(()=>request.signal.removeEventListener('abort',abort));
 });
 request.signal.throwIfAborted();
 if(!addresses.length||addresses.some(x=>!isPublicAddress(x.address)))reject('UNSAFE_NETWORK_ADDRESS','GitHub resolved to an unsupported network address.');
 const pinned:LookupFunction=(_host,options,callback)=>{if(options.all)callback(null,addresses);else callback(null,addresses[0]!.address,addresses[0]!.family);};
 return await new Promise<WireResponse>((resolve,rejectPromise)=>{
  const req=httpsRequest(request.url,{method:request.method,headers:request.headers,lookup:pinned,agent:false,signal:request.signal},response=>{
   const headers:Record<string,string>={};for(const [key,value]of Object.entries(response.headers)){if(value!==undefined)headers[key.toLowerCase()]=Array.isArray(value)?value.join(', '):value;}
   resolve({status:response.statusCode??0,headers,body:response,cancel:()=>response.destroy()});
  });
  req.once('error',rejectPromise);
  if(request.body instanceof Readable)void pipeline(request.body,req).catch(rejectPromise);
  else req.end(request.body);
 });
};
export interface RestOptions {token?:()=>Promise<string|undefined>;driver?:HttpDriver;timeoutMs?:number;transferTimeoutMs?:number;maxAttempts?:number;pause?:(ms:number)=>Promise<void>}
async function collect(response:WireResponse,maxBytes:number):Promise<Uint8Array>{
 const chunks:Uint8Array[]=[];let length=0;
 try{for await(const chunk of response.body){length+=chunk.byteLength;if(length>maxBytes)reject('GITHUB_RESPONSE_LIMIT','GitHub response exceeds its byte ceiling.',5);chunks.push(chunk);}return Buffer.concat(chunks,length);}
 finally{response.cancel();}
}
function responseError(response: WireResponse): GitHubError {
 const { status, headers } = response;
 const exhausted = headers['x-ratelimit-remaining'] === '0';
 const retry = headers['retry-after'];
 const limited = status === 429 || status === 403 && (exhausted || retry !== undefined);
 const reset = headers['x-ratelimit-reset'];
 const retryMs = retry && /^\d{1,9}$/.test(retry) ? Number(retry) * 1000 : null;
 const resetMs = exhausted && reset && /^\d{1,11}$/.test(reset) ? Math.max(0, Number(reset) * 1000 - Date.now()) : null;
 const delay = resetMs === null ? retryMs : Math.max(resetMs, retryMs ?? 0);
 return new GitHubError(status, limited ? 'GITHUB_RATE_LIMIT' : status >= 500 ? 'GITHUB_RETRYABLE' : 'GITHUB_REQUEST_FAILED', delay);
}
export class GitHubRestApi implements GitHubApi {
 private readonly publicReads = new PublicReads();
 private readonly authenticatedPublicReads = new PublicReads();
 private metadataGeneration = 0;
 private invalidatePublicReads():void { this.metadataGeneration++; this.publicReads.clear(); this.authenticatedPublicReads.clear(); }
 private readonly driver:HttpDriver;private readonly timeout:number;private readonly transferTimeout:number;private readonly attempts:number;private readonly pause:(ms:number)=>Promise<void>;
 constructor(private readonly options:RestOptions={}){this.driver=options.driver??nodeHttpsDriver;this.timeout=options.timeoutMs??30_000;this.transferTimeout=options.transferTimeoutMs??600_000;this.attempts=options.maxAttempts??3;this.pause=options.pause??(ms=>new Promise(resolve=>setTimeout(resolve,ms)));
  if(!Number.isSafeInteger(this.timeout)||this.timeout<1||this.timeout>120_000||!Number.isSafeInteger(this.transferTimeout)||this.transferTimeout<1||this.transferTimeout>1_800_000||!Number.isSafeInteger(this.attempts)||this.attempts<1||this.attempts>5)reject('INVALID_NETWORK_LIMIT','Network bounds are invalid.',2);
 }
 private url(path:string,uploads=false):URL{
  if(!path.startsWith('/')||path.startsWith('//')||path.includes('\\')||/[\x00-\x20]/.test(path)||path.includes('#'))reject('UNSAFE_API_PATH','The GitHub API path is invalid.');
  const url=new URL(path,uploads?'https://uploads.github.com':'https://api.github.com');if(url.hostname!==(uploads?'uploads.github.com':'api.github.com'))reject('UNSAFE_API_PATH','The GitHub API origin changed.');return url;
 }
 private async headers(anonymous:boolean,accept:string):Promise<Record<string,string>>{
  const headers:Record<string,string>={'accept':accept,'user-agent':'agent-contribution-kit','x-github-api-version':GITHUB_API_VERSION};
  if(!anonymous){const token=await this.options.token?.();if(token){if(/[\r\n]/.test(token))reject('GITHUB_AUTH','GitHub returned an invalid credential.',4);headers.authorization=`Bearer ${token}`;}}
  return headers;
 }
 private signal(options:ApiOptions,transfer=false):AbortSignal{const timeout=transfer?this.transferTimeout:this.timeout;return options.signal?AbortSignal.any([options.signal,AbortSignal.timeout(timeout)]):AbortSignal.timeout(timeout);}
 private async perform(method:Method,url:URL,headers:Record<string,string>,options:ApiOptions,body?:Uint8Array|Readable,transfer=false):Promise<WireResponse>{
  try{return await this.driver({method,url,headers,signal:this.signal(options,transfer),...(body?{body}:{})});}
  catch(error){if(error instanceof ContributeError)throw error;reject('GITHUB_UNAVAILABLE','GitHub transfer was interrupted or unavailable.',5);}
 }
 async json(method:Method,path:string,body?:JsonValue,options:ApiOptions={}):Promise<unknown>{
  const limit = options.maxBytes ?? 16 * 1024 * 1024;
  if (options.publicAsset || options.publicMetadata && (options.anonymous === true || method !== 'GET' || body !== undefined))
   reject('INVALID_PUBLIC_READ', 'Public metadata and anonymous byte downloads require separate requests.', 2);
  const url=this.url(path);
  options.signal?.throwIfAborted();
  if (method !== 'GET') this.invalidatePublicReads();
  const generation = this.metadataGeneration;
  const headers=await this.headers(options.anonymous??false,'application/vnd.github+json');
  const publicGet = method === 'GET' && body === undefined && (options.publicMetadata === true || !headers.authorization);
  const reads = headers.authorization ? this.authenticatedPublicReads : this.publicReads;
  if (publicGet) {
   const cached = reads.get(path, limit);
   if (cached !== undefined) return cached;
  }
  // The 2026 PR representations omit merge_commit_sha. Pin just the reads that
  // rely on GitHub's merged commit identity; parent checks remain independent.
  if(method==='GET' && /^\/repos\/[^/]+\/[^/]+\/(?:pulls\/[0-9]+|commits\/(?:[0-9a-f]{40}|[0-9a-f]{64})\/pulls)$/.test(url.pathname))
   headers['x-github-api-version']='2022-11-28';
  const bytes=body===undefined?undefined:Buffer.from(canonicalJson(body));if(bytes){headers['content-type']='application/json';headers['content-length']=String(bytes.length);}
  for(let attempt=0;attempt<this.attempts;attempt++){
   let response:WireResponse;
   try{response=await this.perform(method,url,headers,options,bytes);}catch(error){if(method==='GET'&&attempt+1<this.attempts&&!options.signal?.aborted){await this.pause(250*2**attempt);continue;}if(method!=='GET')this.invalidatePublicReads();throw error;}
   if(method!=='GET')this.invalidatePublicReads();
   if(response.status>=200&&response.status<300){
    const content = await collect(response, limit);
    const value = content.length ? parseJsonStrict(content, { maxBytes: limit }) : null;
    if (publicGet && generation === this.metadataGeneration) reads.remember(path, value, content.length);
    return value;
   }
   const failure = responseError(response); response.cancel();
   const delay = failure.retryAfterMs ?? (failure.code === 'GITHUB_RATE_LIMIT' ? 60_000 : 250 * 2 ** attempt);
   if (method === 'GET' && (failure.code === 'GITHUB_RETRYABLE' || failure.code === 'GITHUB_RATE_LIMIT') && delay <= 30_000 && attempt + 1 < this.attempts) {
    await this.pause(delay); continue;
   }
   throw failure;
  }
  reject('GITHUB_UNAVAILABLE','GitHub exhausted bounded retry attempts.',5);
 }
 async upload(path:string,file:FileDigest,mediaType:string,options:ApiOptions={}):Promise<unknown>{
  this.invalidatePublicReads();
  await hashFile(file.path,{expectedSha256:file.sha256,expectedSizeBytes:file.size_bytes,maxBytes:256*1024*1024});
  if(!/^[a-z0-9!#$&^_.+-]+\/[a-z0-9!#$&^_.+-]+$/i.test(mediaType))reject('INVALID_MEDIA_TYPE','The upload media type is invalid.',2);
  const headers=await this.headers(false,'application/vnd.github+json');headers['content-type']=mediaType;headers['content-length']=String(file.size_bytes);
  const handle=await open(file.path,constants.O_RDONLY|(constants.O_NOFOLLOW??0)|(constants.O_NONBLOCK??0));
  try{
   const before=await handle.stat();if(!before.isFile()||before.size!==file.size_bytes)reject('UPLOAD_SOURCE_CHANGED','The upload source is not the verified regular file.');
   const response=await this.perform('POST',this.url(path,true),headers,options,handle.createReadStream({autoClose:false}),true);
   if(response.status<200||response.status>=300){const failure=responseError(response);response.cancel();throw failure;}
   const result=parseJsonStrict(await collect(response,1024*1024),{maxBytes:1024*1024});
   const after=await handle.stat();if(before.size!==after.size||before.mtimeMs!==after.mtimeMs||before.ctimeMs!==after.ctimeMs)reject('UPLOAD_SOURCE_CHANGED','The upload source changed while streaming.');
   await hashFile(file.path,{expectedSha256:file.sha256,expectedSizeBytes:file.size_bytes,maxBytes:256*1024*1024});return result;
  }finally{this.invalidatePublicReads();await handle.close();}
 }
 async download(path:string,destination:string,expected:{size_bytes:number;sha256:string},options:ApiOptions={}):Promise<FileDigest>{
  if (options.publicMetadata || options.publicAsset && options.anonymous !== true)
   reject('INVALID_PUBLIC_READ', 'A public asset download must explicitly omit all credentials.', 2);
  let url=this.url(path);
  if (options.publicAsset) {
   const publicUrl = this.authenticatedPublicReads.assetURL(path) ?? this.publicReads.assetURL(path);
   if (!publicUrl) reject('PUBLIC_ASSET_URL_UNVERIFIED', 'GitHub has not supplied a valid public URL for this exact published asset.', 5);
   url = publicUrl;
  } else if (options.anonymous === true || !this.options.token) url = this.publicReads.assetURL(path) ?? url;
  const headers=await this.headers(options.anonymous??false,'application/octet-stream');const bounded={...options,signal:this.signal(options,true)};
  for(let redirects=0;redirects<=5;redirects++){
   const forwarded={...headers};if(url.hostname!=='api.github.com')delete forwarded.authorization;
   const response=await this.perform('GET',url,forwarded,bounded,undefined,true);
   if([301,302,303,307,308].includes(response.status)){
    response.cancel();if(redirects===5||!response.headers.location)reject('ASSET_REDIRECT_LIMIT','The GitHub asset redirect chain is invalid.',5);
    url=assertAssetUrl(new URL(response.headers.location,url));continue;
   }
   if(response.status!==200){const failure=responseError(response);response.cancel();throw failure;}
   const declared=response.headers['content-length'];if(declared&&(!/^\d+$/.test(declared)||Number(declared)!==expected.size_bytes)){response.cancel();reject('ASSET_SIZE_MISMATCH','The asset response length differs from its declaration.');}
   try{return await writeVerifiedFile(response.body,destination,{expectedSha256:expected.sha256,expectedSizeBytes:expected.size_bytes,maxBytes:256*1024*1024,signal:bounded.signal});}
   finally{response.cancel();}
  }
  reject('ASSET_REDIRECT_LIMIT','The GitHub asset redirect chain is too long.',5);
 }
}
/** Credentials remain in memory and are never included in logs, journals or child argv. */
/** Bind authenticated requests within one CLI command to the same login. */
export function githubCliSessionToken(): () => Promise<string> {
 let token: Promise<string> | undefined;
 return () => token ??= githubCliToken();
}
/** Public readers reuse an existing login when available; missing gh/sign-in never requires setup. */
export function optionalGithubCliSessionToken(resolveToken: () => Promise<string> = githubCliToken): () => Promise<string | undefined> {
 let token: Promise<string | undefined> | undefined;
 return () => token ??= resolveToken().catch(error => {
  if (error instanceof ContributeError && error.code === 'GITHUB_AUTH') return undefined;
  throw error;
 });
}
export function githubCliToken():Promise<string>{
 return new Promise((resolve,rejectPromise)=>{
  const child=spawn('gh',['auth','token','--hostname','github.com'],{stdio:['ignore','pipe','ignore'],windowsHide:true});let output='',oversized=false;
  const timer=setTimeout(()=>child.kill(),10_000);
  child.stdout.on('data',(bytes:Buffer)=>{output+=bytes.toString('utf8');if(output.length>16_384){oversized=true;child.kill();}});
  child.once('error',()=>{clearTimeout(timer);rejectPromise(new ContributeError('GITHUB_AUTH','GitHub CLI sign-in is unavailable.',4,'Run gh auth login for github.com.'));});
  child.once('close',code=>{clearTimeout(timer);const token=output.trim();if(code!==0||oversized||!token||/[\r\n]/.test(token))rejectPromise(new ContributeError('GITHUB_AUTH','GitHub CLI sign-in is unavailable.',4,'Run gh auth login for github.com.'));else resolve(token);});
 });
}
