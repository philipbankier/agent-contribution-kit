import { ContributeError } from '../shared/errors.js';
export class GitHubError extends ContributeError {
 constructor(public readonly status:number,code='GITHUB_REQUEST_FAILED',public readonly retryAfterMs:number|null=null){
  const limited = code === 'GITHUB_RATE_LIMIT';
  const retryAt = limited && retryAfterMs !== null ? new Date(Date.now() + retryAfterMs).toISOString() : null;
  const message = limited ? 'GitHub rate-limited this operation.' : code === 'GITHUB_RETRYABLE' ? 'GitHub is temporarily unavailable.' : status === 401 || status === 403 ? 'GitHub access is unavailable or insufficient.' : status === 404 ? 'The requested GitHub object was not found.' : 'GitHub could not complete this operation.';
  const next = limited ? (retryAt ? `Retry the same command after ${retryAt}.` : 'Retry the same command after the GitHub rate limit resets.') : 'Check your GitHub sign-in or retry the existing operation; do not repeat model work.';
  super(code, message, limited || code === 'GITHUB_RETRYABLE' ? 5 : status === 401 || status === 403 ? 4 : status === 409 || status === 422 ? 7 : 5, next, limited ? { status, retry_after_ms: retryAfterMs, retry_at: retryAt } : null);
 }
}
export function reject(code:string,message:string,exit:2|3|4|5|6|7|8=8):never{
 throw new ContributeError(code,message,exit,exit===7?'Refresh the trusted project state and validate the exact current revision again.':exit===4?'Sign in with the account authorized for this operation.':'Inspect the reported project configuration or submission and retry.');
}
export function object(value:unknown):Record<string,unknown>{if(!value||typeof value!=='object'||Array.isArray(value))reject('GITHUB_RESPONSE','GitHub returned an invalid object.',5);return value as Record<string,unknown>;}
export function str(value:unknown,max=1024):string{if(typeof value!=='string'||value.length>max)reject('GITHUB_RESPONSE','GitHub returned an invalid string field.',5);return value;}
export function num(value:unknown,min=1):number{if(typeof value!=='number'||!Number.isSafeInteger(value)||value<min)reject('GITHUB_RESPONSE','GitHub returned an invalid numeric identity.',5);return value;}
export function bool(value:unknown):boolean{if(typeof value!=='boolean')reject('GITHUB_RESPONSE','GitHub returned an invalid boolean field.',5);return value;}
export function array(value:unknown,max=1000):unknown[]{if(!Array.isArray(value)||value.length>max)reject('GITHUB_RESPONSE','GitHub returned an oversized or invalid list.',5);return value;}
export function sha(value:unknown):string{const x=str(value,40);if(!/^[a-f0-9]{40}$/.test(x))reject('GITHUB_RESPONSE','A Git commit identity is invalid.',5);return x;}
export function login(value:unknown):string{const x=str(value,100);if(!/^[a-z\d](?:[a-z\d-]*[a-z\d])?(?:\[bot\])?$/i.test(x))reject('GITHUB_RESPONSE','A GitHub login is invalid.',5);return x;}
export function repoName(value:string):string{if(!/^[a-z\d](?:[a-z\d-]*[a-z\d])?\/[a-z\d_.-]+$/i.test(value)||value.endsWith('/.')||value.endsWith('/..'))reject('INVALID_REPOSITORY','Use a GitHub owner/repository name.',2);return value;}
export function route(repo:string):string{return `/repos/${repoName(repo)}`;}
export function sameLogin(a:string,b:string):boolean{return a.toLowerCase()===b.toLowerCase();}
