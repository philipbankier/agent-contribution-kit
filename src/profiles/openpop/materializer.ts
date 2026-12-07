import { readFile,writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { TaskV1 } from '../../contracts/types.js';
import { canonicalJson } from '../../contracts/json.js';
import { CHECKSUM_FILE_SHA256,OPENPOP_INPUTS } from './constants.js';
import { bytesHash,fileHash,profileError } from './files.js';
import { prepareOpenPopWorkspace,prepareFocusedOpenPopWorkspace,prepareOriginalOpenPopWorkspace,profileAsset } from './preparation.js';

export interface OpenPopWorkspacePreparation {
  id:string;
  materialize(context:{destination:string;task:TaskV1;inputs:{source:string;path:string;sha256:string;size_bytes:number;role:string}[]}):Promise<void>;
}
/** Trusted lifecycle hook; raw source ZIPs remain outside the model's supplied workspace. */
export function createOpenPopWorkspacePreparation(task:TaskV1,extractedBaseline:string):OpenPopWorkspacePreparation|undefined {
  const isOpenPop=task.prerequisites.hardware_checks.some(c=>c.implementation_id.startsWith('openpop-'))||task.checks.some(c=>c.implementation_id.startsWith('openpop-'))||task.inputs.some(i=>OPENPOP_INPUTS.some(p=>p.sha256===i.sha256));
  if(!isOpenPop)return undefined;
  const focused=task.condition.id==='focused-no-headset-v1',community=task.condition.id==='community-no-headset-v1'||focused;
  if(!community&&task.condition.id!=='original-headset-v1'||!community&&task.kind!=='benchmark')profileError('OPENPOP_CONDITION','Unknown OpenPop preparation condition; no generic fallback is allowed.',3);
  if(task.inputs.length!==3||OPENPOP_INPUTS.some(pin=>!task.inputs.some(i=>i.id===pin.id&&i.filename===pin.filename&&i.sha256===pin.sha256&&i.size_bytes===pin.size_bytes&&i.extraction_root==='openpop'&&i.required)))profileError('OPENPOP_INPUTS','Task does not bind the exact complete OpenPop source inputs.',3);
  const checksum=task.inputs.find(i=>i.id==='publisher-checksums');
  if(!checksum||checksum.filename!=='CHECKSUMS.sha256'||checksum.sha256!==CHECKSUM_FILE_SHA256||!checksum.required)profileError('OPENPOP_INPUTS','Task does not bind the publisher checksum anchor.',3);
  const pinnedTask=bytesHash(canonicalJson(task));
  return {id:focused?'openpop-focused-preparation-v1':community?'openpop-community-preparation-v1':'openpop-original-baseline-v1',async materialize(context){
    if(bytesHash(canonicalJson(context.task))!==pinnedTask)profileError('OPENPOP_CONDITION','Task changed after choosing its source materializer.',3);
    const manifestHash=bytesHash(await readFile(profileAsset(focused?'focused/manifest.json':'preparation/manifest.json'))),scoped=task.instructions.scoped_files.filter(f=>f.path==='preparation-manifest.json');
    if(community?(scoped.length!==1||scoped[0]!.sha256!==manifestHash):scoped.length!==0)profileError('OPENPOP_CONDITION','Task preparation hash does not match its published original/community condition.',3);
    if(context.inputs.length!==task.inputs.length)profileError('OPENPOP_INPUTS','Prepared input receipts are missing or contain unexpected inputs.',3);
    for(const input of task.inputs){
      const matches=context.inputs.filter(f=>f.role==='input'&&f.path===input.filename);
      if(matches.length!==1||matches[0]!.sha256!==input.sha256||matches[0]!.size_bytes!==input.size_bytes)profileError('OPENPOP_INPUTS','Prepared input receipt differs from the pinned task.',3);
      const actual=await fileHash(matches[0]!.source);if(actual.sha256!==input.sha256||actual.size_bytes!==input.size_bytes)profileError('INPUT_HASH_MISMATCH','An external source input changed before preparation.',3);
    }
    const options={extractedBaseline,destination:context.destination,initializeGit:false};
    if(focused)await prepareFocusedOpenPopWorkspace(options);else if(community)await prepareOpenPopWorkspace(options);else await prepareOriginalOpenPopWorkspace(options);
    // This text input is safe/useful in the seed context; the archives stay in the evidence cache.
    const checksumBytes=await readFile(profileAsset('CHECKSUMS.sha256'));
    if(bytesHash(checksumBytes)!==CHECKSUM_FILE_SHA256||checksumBytes.length!==checksum.size_bytes)profileError('OPENPOP_INPUTS','Bundled checksum manifest differs from the pinned input.',3);
    await writeFile(join(context.destination,'CHECKSUMS.sha256'),checksumBytes,{flag:'wx'});
  }};
}
