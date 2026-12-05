import { open } from 'node:fs/promises';
import { constants } from 'node:fs';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
export async function kitModule(path){return import(pathToFileURL(resolve('.contribute-tool/dist/src',path)).href);}
export async function boundedFile(path,max=1024*1024){
 const file=await open(path,constants.O_RDONLY|(constants.O_NOFOLLOW??0)|(constants.O_NONBLOCK??0));
 try{const info=await file.stat();if(!info.isFile()||info.size>max)throw new Error('Invalid bounded workflow input.');
  const bytes=Buffer.alloc(info.size);let at=0;while(at<bytes.length){const read=await file.read(bytes,at,bytes.length-at,at);if(!read.bytesRead)throw new Error('Workflow input changed.');at+=read.bytesRead;}return bytes;
 }finally{await file.close();}
}
export function identity(){
 const event=process.env.GITHUB_EVENT_NAME;if(event!=='workflow_run'&&event!=='workflow_dispatch')throw new Error('Unsupported trusted workflow event.');
 const run=Number(process.env.GITHUB_RUN_ID),attempt=Number(process.env.GITHUB_RUN_ATTEMPT);
 if(!Number.isSafeInteger(run)||run<1||!Number.isSafeInteger(attempt)||attempt<1||!/^[a-f0-9]{40}$/.test(process.env.GITHUB_SHA??''))throw new Error('Invalid workflow identity.');
 return{repository:process.env.GITHUB_REPOSITORY,run_id:run,run_attempt:attempt,trusted_code_sha:process.env.GITHUB_SHA,event_name:event};
}
export async function inputs(){const github=await kitModule('github/index.js');const contracts=await kitModule('contracts/index.js');const policy=github.parseTrustedPolicy(contracts.parseJsonStrict(await boundedFile('.github/contribute/policy.json')));
 const client=new github.GitHubClient(new github.GitHubRestApi({token:async()=>process.env.GH_TOKEN}));return{github,client,policy,identity:identity()};}
