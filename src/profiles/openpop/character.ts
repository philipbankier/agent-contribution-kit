import { readFile,lstat,mkdir,cp,unlink } from 'node:fs/promises';
import { join,relative,resolve } from 'node:path';
import type { ChangeManifestV1, HashedPath } from '../../contracts/types.js';
import { assertRecord } from '../../contracts/index.js';
import { parseJsonStrict } from '../../contracts/json.js';
import { APPEARANCE_ROOT, originalCharacter } from './constants.js';
import { bytesHash, fileHash, profileError, readBounded, relativePath, safePath, walkFiles } from './files.js';
import { parseCharacterMesh, type CharacterMesh, type MeshPolicy } from './mesh.js';
import { inspectPng, type PngInfo, type PngPolicy } from './png.js';

const channels=['baseColor','normal','metallicMap','occlusion','emission','cutoutMask'] as const;
export interface CharacterMaterial {
  color:number[];emissionColor:number[];metallic?:number;roughness?:number;normalScale?:number;occlusionStrength?:number;emissionEnergy?:number;specularFactor?:number;alphaCutoff?:number;
  doubleSided?:boolean;packedMge?:boolean;baseColor?:string;normal?:string;metallicMap?:string;occlusion?:string;emission?:string;cutoutMask?:string;
}
export interface CharacterManifest {version:1;id:string;label:string;sourceIndex:number;gloveMaterialIndex:number;eyeToShoulder?:number;bodyRear?:number;leftWrist:number[];rightWrist:number[];chestplateFollowsJacket?:boolean;stabilizePreviewLegs?:boolean;materials:CharacterMaterial[]}
export interface CharacterPolicy {mesh:MeshPolicy;texture:PngPolicy;max_materials:number;max_total_texture_bytes:number;allow_geometry:boolean;preserve_alignment:boolean;allowed_new_files:string[]}
export function assertCharacterPolicy(policy:CharacterPolicy):void {
  const values=[policy.mesh.max_total_vertices,policy.mesh.max_total_indices,policy.mesh.max_bytes,policy.texture.max_width,policy.texture.max_height,policy.texture.max_decoded_bytes,policy.texture.max_file_bytes,policy.max_materials,policy.max_total_texture_bytes];
  if(values.some(v=>!Number.isSafeInteger(v)||v<1)||typeof policy.allow_geometry!=='boolean'||typeof policy.preserve_alignment!=='boolean'||!Array.isArray(policy.allowed_new_files))profileError('CHARACTER_POLICY','Publish positive finite resource budgets and explicit geometry/alignment rules.',2);
  for(const name of policy.allowed_new_files)relativePath(name);
}
function obj(v:unknown):Record<string,unknown>{if(!v||typeof v!=='object'||Array.isArray(v))profileError('CHARACTER_MANIFEST','Character manifest needs an object.');return v as Record<string,unknown>;}
function vector(v:unknown,length:number):v is number[]{return Array.isArray(v)&&v.length===length&&v.every(n=>typeof n==='number'&&Number.isFinite(n));}
export function validateCharacterManifest(value:unknown,targetId:string,maxMaterials:number):CharacterManifest {
  const m=obj(value),style=originalCharacter(targetId);
  const allowed=['version','id','label','sourceIndex','gloveMaterialIndex','eyeToShoulder','bodyRear','leftWrist','rightWrist','chestplateFollowsJacket','stabilizePreviewLegs','materials'];
  if(Object.keys(m).some(k=>!allowed.includes(k)))profileError('CHARACTER_MANIFEST','Character manifest contains fields the source loader does not define.');
  if(m.version!==1||m.id!==style.id||m.sourceIndex!==style.sourceIndex||typeof m.label!=='string'||!m.label||m.label.length>256)profileError('CHARACTER_IDENTITY','Character identity or source index differs from the selected original.');
  if(!Array.isArray(m.materials)||m.materials.length<1||m.materials.length>maxMaterials||!Number.isInteger(m.gloveMaterialIndex)||(m.gloveMaterialIndex as number)<0||(m.gloveMaterialIndex as number)>=m.materials.length)profileError('CHARACTER_MATERIALS','Character material or glove slot is invalid.');
  if(!vector(m.leftWrist,3)||!vector(m.rightWrist,3))profileError('CHARACTER_ALIGNMENT','Character wrist alignment needs finite three-vectors.');
  for(const key of ['eyeToShoulder','bodyRear'])if(m[key]!==undefined&&(typeof m[key]!=='number'||!Number.isFinite(m[key])))profileError('CHARACTER_ALIGNMENT','Character body alignment is non-finite.');
  for(const key of ['chestplateFollowsJacket','stabilizePreviewLegs'])if(m[key]!==undefined&&typeof m[key]!=='boolean')profileError('CHARACTER_MANIFEST','Character pose setting must be boolean.');
  const surfaceAllowed=['color','emissionColor','metallic','roughness','normalScale','occlusionStrength','emissionEnergy','specularFactor','alphaCutoff','doubleSided','packedMge',...channels];
  for(const value of m.materials) {
    const surface=obj(value);
    if(Object.keys(surface).some(k=>!surfaceAllowed.includes(k)))profileError('CHARACTER_MATERIALS','Material contains fields the source loader does not define.');
    if(!vector(surface.color,4)||!vector(surface.emissionColor,3))profileError('CHARACTER_MATERIALS','Material colors need finite source-compatible vectors.');
    for(const key of ['metallic','roughness','normalScale','occlusionStrength','emissionEnergy','specularFactor','alphaCutoff'])if(surface[key]!==undefined&&(typeof surface[key]!=='number'||!Number.isFinite(surface[key])))profileError('CHARACTER_MATERIALS','Material scalar is non-finite.');
    for(const key of ['doubleSided','packedMge'])if(surface[key]!==undefined&&typeof surface[key]!=='boolean')profileError('CHARACTER_MATERIALS','Material switch must be boolean.');
    for(const key of channels)if(surface[key]!==undefined&&surface[key]!=='') {
      if(typeof surface[key]!=='string')profileError('CHARACTER_TEXTURE','Texture reference must be a filename.');const name=relativePath(surface[key]);
      if(name.includes('/')||!name.endsWith('.png'))profileError('CHARACTER_TEXTURE','Original character textures must be local PNG filenames.');
    }
  }
  return value as CharacterManifest;
}
export function characterTextureNames(manifest:CharacterManifest):string[]{return [...new Set(manifest.materials.flatMap(m=>channels.map(c=>m[c]).filter((s):s is string=>typeof s==='string'&&s.length>0)))].sort();}
export interface CharacterInspection {target_id:string;manifest:CharacterManifest;mesh:CharacterMesh;textures:{name:string;sha256:string;info:PngInfo}[];total_texture_bytes:number;files:HashedPath[]}
export async function inspectCharacter(appearanceDirectory:string,targetId:string,policy:CharacterPolicy):Promise<CharacterInspection> {
  assertCharacterPolicy(policy);
  const raw=await readBounded(appearanceDirectory,`${targetId}.json`,1024*1024);
  const manifest=validateCharacterManifest(parseJsonStrict(raw),targetId,policy.max_materials);
  const meshBytes=await readBounded(appearanceDirectory,`${targetId}.meshbin`,policy.mesh.max_bytes);
  const mesh=parseCharacterMesh(meshBytes,manifest.materials.length,manifest.sourceIndex,policy.mesh);
  const files:HashedPath[]=[{path:`${targetId}.json`,sha256:bytesHash(raw)},{path:`${targetId}.meshbin`,sha256:bytesHash(meshBytes)}];
  const textures:CharacterInspection['textures']=[];let total=0;
  for(const name of characterTextureNames(manifest)) {
    let bytes:Buffer;try{bytes=await readBounded(appearanceDirectory,name,policy.texture.max_file_bytes);}catch(e){if((e as NodeJS.ErrnoException).code==='ENOENT')profileError('CHARACTER_TEXTURE_MISSING','A referenced character PNG is missing.');throw e;}
    const info=inspectPng(bytes,policy.texture);total+=info.decoded_with_mips_bytes;if(total>policy.max_total_texture_bytes)profileError('CHARACTER_TEXTURE_BUDGET','Total decoded character textures exceed the published memory budget.');
    const sha256=bytesHash(bytes);textures.push({name,sha256,info});files.push({path:name,sha256});
  }
  for(const asset of [...files]){
    const meta=`${asset.path}.meta`;
    try{const raw=await readBounded(appearanceDirectory,meta,64*1024);if(!/^guid: [0-9a-f]{32}\s*$/m.test(raw.toString('utf8')))profileError('CHARACTER_META','Existing Unity metadata has no valid GUID.');files.push({path:meta,sha256:bytesHash(raw)});}catch(e){if((e as NodeJS.ErrnoException).code!=='ENOENT')throw e;}
  }
  return {target_id:targetId,manifest,mesh,textures,total_texture_bytes:total,files};
}
export function compareCharacter(baseline:CharacterInspection,candidate:CharacterInspection,policy:CharacterPolicy) {
  if(baseline.target_id!==candidate.target_id)profileError('CHARACTER_IDENTITY','Candidate target differs from baseline.');
  if(policy.preserve_alignment)for(const key of ['leftWrist','rightWrist','eyeToShoulder','bodyRear','chestplateFollowsJacket'] as const)if(JSON.stringify(baseline.manifest[key])!==JSON.stringify(candidate.manifest[key]))profileError('CHARACTER_ALIGNMENT','Candidate changes protected wrist/body alignment.');
  const meshName=`${baseline.target_id}.meshbin`;
  if(!policy.allow_geometry&&baseline.files.find(f=>f.path===meshName)?.sha256!==candidate.files.find(f=>f.path===meshName)?.sha256)profileError('CHARACTER_GEOMETRY_POLICY','This task does not permit a geometry change.');
  const original=new Set(baseline.files.map(f=>f.path));
  for(const f of candidate.files)if(!original.has(f.path)&&!policy.allowed_new_files.includes(f.path))profileError('CHARACTER_PATH','New character asset is not in the published target allowlist.');
  return {geometry_vertices_delta:candidate.mesh.total_vertices-baseline.mesh.total_vertices,geometry_indices_delta:candidate.mesh.total_indices-baseline.mesh.total_indices,texture_memory_delta:candidate.total_texture_bytes-baseline.total_texture_bytes,material_count_delta:candidate.manifest.materials.length-baseline.manifest.materials.length};
}
/** Candidate bundle contains only manifest-named files; no hidden extra files are accepted. */
export async function validateCharacterChangeBundle(options:{bundleRoot:string;baselineRoot:string;targetId:string;baselineDigest:string;manifest:ChangeManifestV1;allowedPaths:string[];baselineFiles:HashedPath[]}) {
  assertRecord('change-manifest',options.manifest);
  const {manifest,targetId,allowedPaths}=options;originalCharacter(targetId);
  if(manifest.target_id!==targetId||manifest.baseline_sha256!==options.baselineDigest)profileError('BASELINE_CONFLICT','Change proposal targets another character or baseline.',7);
  if(manifest.operations.length===0)profileError('CHARACTER_EMPTY','A character proposal must contain a change.');
  const actual=await walkFiles(options.bundleRoot);const candidates=new Set<string>();const changed=new Set<string>();
  const baseline=new Map(options.baselineFiles.map(f=>[f.path,f.sha256]));
  const newGuids=new Set<string>();
  for(const op of manifest.operations) {
    relativePath(op.path);if(!allowedPaths.includes(op.path)||!op.path.startsWith(`${APPEARANCE_ROOT}/${targetId}`))profileError('CHARACTER_PATH','Proposal changes a file outside the selected character allowlist.',8);
    if(changed.has(op.path.toLowerCase()))profileError('CHARACTER_PATH','Proposal repeats a changed path.',8);changed.add(op.path.toLowerCase());
    if(op.operation!=='add') {
      if(baseline.get(op.path)!==op.before_sha256)profileError('BASELINE_CONFLICT','Proposal before-hash differs from the published baseline.',7);
      if((await fileHash(await safePath(options.baselineRoot,op.path))).sha256!==op.before_sha256)profileError('BASELINE_CONFLICT','Source baseline has changed.',7);
    } else {
      if(baseline.has(op.path))profileError('BASELINE_CONFLICT','Add operation would overwrite an existing baseline file.',7);
      try{await lstat(await safePath(options.baselineRoot,op.path));profileError('BASELINE_CONFLICT','Add operation would overwrite an existing source file.',7);}catch(e){if((e as NodeJS.ErrnoException).code!=='ENOENT')throw e;}
    }
    if(op.operation!=='delete') {
      relativePath(op.candidate_file);if(candidates.has(op.candidate_file))profileError('CHARACTER_PATH','A candidate file is reused by multiple operations.',8);candidates.add(op.candidate_file);
      if((await fileHash(await safePath(options.bundleRoot,op.candidate_file))).sha256!==op.after_sha256)profileError('CHARACTER_HASH','Candidate replacement bytes do not match their manifest.');
    }
  }
  if(actual.length!==candidates.size||actual.some(p=>!candidates.has(p)))profileError('CHARACTER_EXTRA_FILE','Candidate bundle contains undeclared files.',8);
  for(const op of manifest.operations) {
    if(op.path.endsWith('.meta')) {
      if(!manifest.operations.some(asset=>asset.path===op.path.slice(0,-5)))profileError('CHARACTER_META','A metadata change requires its paired asset operation.');
      continue;
    }
    const sidecar=`${op.path}.meta`,meta=manifest.operations.find(m=>m.path===sidecar);
    if(op.operation==='delete'&&baseline.has(sidecar)&&meta?.operation!=='delete')profileError('CHARACTER_META','Deleting an asset must delete its paired metadata.');
    if(op.operation==='add'&&(!meta||meta.operation!=='add'))profileError('CHARACTER_META','Adding an asset requires its paired Unity metadata.');
    if(op.operation==='replace'&&baseline.has(sidecar)&&meta&&meta.operation==='delete')profileError('CHARACTER_META','Replacing an asset cannot delete its metadata.');
    if(meta&&meta.operation!=='delete') {
      const raw=await readBounded(options.bundleRoot,meta.candidate_file,64*1024);const guid=/^guid: ([0-9a-f]{32})\s*$/m.exec(raw.toString('utf8'))?.[1];
      if(!guid)profileError('CHARACTER_META','Unity metadata has no valid GUID.');
      if(meta.operation==='replace') {const before=await readFile(await safePath(options.baselineRoot,meta.path),'utf8');if(/^guid: ([0-9a-f]{32})\s*$/m.exec(before)?.[1]!==guid)profileError('CHARACTER_META','Replacing an asset must preserve its Unity GUID.');}
      if(meta.operation==='add'){if(newGuids.has(guid))profileError('CHARACTER_META','New assets cannot reuse the same Unity GUID.');newGuids.add(guid);}
    }
  }
  if(newGuids.size){
    const assets=join(options.baselineRoot,'Assets');
    for(const path of await walkFiles(assets))if(path.endsWith('.meta')){const raw=await readBounded(assets,path,64*1024);const guid=/^guid: ([0-9a-f]{32})\s*$/m.exec(raw.toString('utf8'))?.[1];if(guid&&newGuids.has(guid))profileError('CHARACTER_META','A new asset GUID collides with an existing source asset.');}
  }
  return {target_id:targetId,operations:manifest.operations.length,candidate_files:actual.length};
}

/** Materialize target data into a new directory for inspection; never executes candidate code or edits source. */
export async function inspectCharacterProposal(options:Parameters<typeof validateCharacterChangeBundle>[0]&{destination:string;policy:CharacterPolicy}) {
  await validateCharacterChangeBundle(options);
  const dest=resolve(options.destination);
  for(const input of [options.baselineRoot,options.bundleRoot]){const rel=relative(resolve(input),dest);if(!rel||rel.split(/[\\/]/)[0]!=='..')profileError('CHARACTER_STAGE','Candidate staging must be outside its immutable input roots.',8);}
  const prefix=`${APPEARANCE_ROOT}/`;
  const baseline=await inspectCharacter(join(options.baselineRoot,APPEARANCE_ROOT),options.targetId,options.policy);
  // A published baseline must pin every asset used by the real source loader, including existing metadata.
  for(const file of baseline.files)if(!options.baselineFiles.some(f=>f.path===prefix+file.path&&f.sha256===file.sha256))profileError('BASELINE_CONFLICT','Published baseline omits or mismatches a loaded character asset.',7);
  await mkdir(dest,{recursive:false});
  for(const file of options.baselineFiles){
    if(!file.path.startsWith(prefix+options.targetId))profileError('CHARACTER_PATH','Baseline inventory includes another character.',8);
    const name=file.path.slice(prefix.length);relativePath(name);const target=join(dest,name);await mkdir(join(target,'..'),{recursive:true});await cp(await safePath(options.baselineRoot,file.path),target,{force:false,errorOnExist:true});
    if((await fileHash(target)).sha256!==file.sha256)profileError('BASELINE_CONFLICT','Source changed while staging the character proposal.',7);
  }
  for(const op of options.manifest.operations){
    const name=op.path.slice(prefix.length);relativePath(name);const target=join(dest,name);
    if(op.operation!=='add')await unlink(await safePath(dest,name));
    if(op.operation!=='delete'){await mkdir(join(target,'..'),{recursive:true});await cp(await safePath(options.bundleRoot,op.candidate_file),target,{force:false,errorOnExist:true});if((await fileHash(target)).sha256!==op.after_sha256)profileError('CHARACTER_HASH','Replacement changed while staging the proposal.');}
  }
  const candidate=await inspectCharacter(dest,options.targetId,options.policy);
  return {destination:dest,baseline,candidate,delta:compareCharacter(baseline,candidate,options.policy)};
}
