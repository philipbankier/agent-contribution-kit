/** Entirely synthetic native-shaped process and in-memory GitHub service. No AI or network. */
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { FakeClient } from '../../fixtures/core/fake-client.js';
import { normalizeEvidence } from '../../src/clients/evidence.js';
// This historical transcript predates mandatory Codex cli_version evidence.
const ADAPTER_VERSION = '1.4.0';
import { hashFile } from '../../src/core/files.js';
import type { CollectRequest, EvidenceInventory, LaunchOptions, LaunchSpec, PrepareRequest } from '../../src/core/client.js';
import { FixtureClient, clone, M } from '../github/fixture.js';
import type { GitTreeEntry, Method } from '../../src/github/types.js';
import type { JsonValue } from '../../src/contracts/types.js';

export class NativeFixtureClient extends FakeClient {
  corruptSeed = false;
  outputFiles: Record<string, string> = {};
  override async probe() { const value = await super.probe(); return { ...value, adapter_version: ADAPTER_VERSION }; }
  override async prepare(request: PrepareRequest): Promise<LaunchSpec> {
    const root=request.runId, directory=join(request.runDirectory,'private','synthetic',request.segmentId);await mkdir(directory,{recursive:true});
    const transcript=join(directory,'transcript.jsonl'),hooks=join(directory,'hooks.jsonl'),script=join(directory,'worker.cjs');
    await writeFile(script,`const fs=require('node:fs');const path=require('node:path');const seed=fs.readFileSync(0,'utf8');const root=${JSON.stringify(root)};const lines=x=>x.map(v=>JSON.stringify(v)+'\\n').join('');
for(const [name,bytes] of Object.entries(${JSON.stringify(this.outputFiles)})){fs.mkdirSync(path.dirname(name),{recursive:true});fs.writeFileSync(name,bytes);}
fs.writeFileSync(${JSON.stringify(transcript)},lines([{type:'session_meta',payload:{id:root}},{type:'turn_context',payload:{model:'example-model'}},{type:'event_msg',payload:{type:'user_message',message:${this.corruptSeed ? "'altered seed'" : 'seed'}}},{type:'event_msg',payload:{type:'agent_message',message:${JSON.stringify(Object.keys(this.outputFiles).length ? 'Synthetic process produced configured test files; no model was used.' : 'Synthetic process could not produce the artifact.')}}},{type:'event_msg',payload:{type:'task_complete'}}]));
fs.writeFileSync(${JSON.stringify(hooks)},lines([{sequence:0,received_at:new Date().toISOString(),payload:{hook_event_name:'SessionStart',session_id:root,transcript_path:${JSON.stringify(transcript)}}}]));
process.stdout.write(lines([{type:'thread.started',thread_id:root},{type:'turn.completed',usage:{input_tokens:1,output_tokens:1}}]));`);
    return { executable:process.execPath,argv:[script],cwd:request.workspace,stdin_path:request.seedPath,set_environment:{},unset_environment:[],selected_configuration:request.configuration,native_session_id:root,declaration_sha256:request.declarationDigest,metadata:{synthetic_fixture:true} };
  }
  override async collect(request:CollectRequest):Promise<EvidenceInventory>{
    const directory=join(request.runDirectory,'private','synthetic',request.segmentId);
    const paths=[['stream',request.process.stdout_path],['stderr',request.process.stderr_path],['transcript',join(directory,'transcript.jsonl')],['hooks',join(directory,'hooks.jsonl')]] as const;
    const sources=await Promise.all(paths.map(async([id,path])=>({id,artifact_id:id,path,sha256:(await hashFile(path)).sha256,format:`codex:${id}`,complete:request.process.capture_complete})));
    return {runId:request.runId,segmentId:request.segmentId,rootSessionId:request.nativeSessionId!,sources,sessions:[{id:request.nativeSessionId!,parent_id:null,source_ids:sources.map(s=>s.id),terminal_observed:true}],gaps:[]};
  }
  override async normalize(inventory:EvidenceInventory){return normalizeEvidence('codex',inventory);}
  override async launch(spec:LaunchSpec,options:LaunchOptions){const session=await super.launch(spec,options);return {...session,finished:session.finished.then(result=>({...result,termination_reason:result.exit_code===0?'completed' as const:result.termination_reason}))};}
}

export class IntegratedProvider extends FixtureClient {
  constructor(){super();this.pullExists=false;this.fileBytes.clear();}
  override async tree():Promise<GitTreeEntry[]>{return [];}
  override async raw(method:Method,path:string,body?:JsonValue):Promise<unknown>{
    if(method==='GET'&&path.includes('/releases?'))return [...this.releases.values()];
    if(method==='GET'&&/^\/repos\/creator\/example\/releases\/\d+$/.test(path))return {...this.releases.get(Number(path.split('/').at(-1))),author:{login:'creator'}};
    if(method==='GET'&&path==='/repos/creator/example/pulls/1')return clone(await this.pull());
    if(method==='PATCH'&&/^\/repos\/creator\/example\/releases\/\d+$/.test(path)){const release=this.releases.get(Number(path.split('/').at(-1)))!;release.body=(body as {body:string}).body;return clone(release);}
    if(path.endsWith('/merge')){this.mergeParents=[this.base,this.branch!];this.pr.head.sha=this.branch!;const value=await super.raw(method,path,body);this.commitFiles.set(M,new Map(this.commitFiles.get(this.branch!)));return value;}
    return super.raw(method,path,body);
  }
  async loadProject(directory:string,paths:string[]){for(const path of paths)this.fileBytes.set(path,await readFile(join(directory,path)));}
}
