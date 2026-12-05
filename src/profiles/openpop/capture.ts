import { readFile, mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { canonicalJson } from '../../contracts/json.js';
import { originalCharacter } from './constants.js';
import { bytesHash, profileError,readBounded } from './files.js';
import { inspectPng } from './png.js';
import { profileAsset } from './preparation.js';
import type { ProfileCommand, ProfileFinding } from './map.js';

export interface CaptureRecipe {schema_version:1;id:string;target_id:string;source_index:number;width:number;height:number;warmup_frames:number;fov:number;near:number;far:number;ambient:number[];background:number[];sun_rotation:number[];sun_intensity:number;views:{id:string;position:number[];target:number[]}[]}
export function createCaptureRecipe(targetId:string):CaptureRecipe {
  const style=originalCharacter(targetId);
  return {schema_version:1,id:'openpop-character-matched-v1',target_id:targetId,source_index:style.sourceIndex,width:960,height:960,warmup_frames:12,fov:38,near:0.02,far:100,ambient:[0.55,0.58,0.65],background:[0.06,0.07,0.09],sun_rotation:[35,35,0],sun_intensity:1,views:[
    {id:'front',position:[0,1,3.3],target:[0,0.95,0]}, {id:'back',position:[0,1,-3.3],target:[0,0.95,0]},
    {id:'side',position:[3.3,1,0],target:[0,0.95,0]}, {id:'face',position:[0,1.68,0.9],target:[0,1.68,0]},
    {id:'hands',position:[0,0.82,1.8],target:[0,0.82,0]},
  ]};
}
export interface CaptureReceipt {schema_version:1;recipe_sha256:string;target_id:string;source_index:number;source_manifest_sha256:string;source_mesh_sha256:string;harness_sha256:string;unity_version:string;color_space:string;build_target:string;renderer:string;graphics_api:string;runtime_errors:string[];editor_errors:string[];source_files:{path:string;sha256:string}[];native_executed:boolean;success:boolean;preview_loaded:boolean;remote_loaded:boolean;gloves_loaded:boolean;images:{view:string;path:string;sha256:string;width:number;height:number}[];quest_verified:false;menu_selection_verified:boolean;error:string}
function completeReceipt(value:unknown):value is CaptureReceipt {
  if(!value||typeof value!=='object'||Array.isArray(value))return false;const r=value as Record<string,unknown>;
  const digest=(v:unknown)=>typeof v==='string'&&/^[0-9a-f]{64}$/.test(v);
  if(r.schema_version!==1||!Number.isSafeInteger(r.source_index)||['recipe_sha256','source_manifest_sha256','source_mesh_sha256','harness_sha256'].some(k=>!digest(r[k]))||['target_id','unity_version','color_space','build_target','renderer','graphics_api'].some(k=>typeof r[k]!=='string'||!r[k])||['native_executed','success','preview_loaded','remote_loaded','gloves_loaded','menu_selection_verified'].some(k=>typeof r[k]!=='boolean')||r.quest_verified!==false||typeof r.error!=='string')return false;
  if(['runtime_errors','editor_errors'].some(k=>!Array.isArray(r[k])||!(r[k] as unknown[]).every(v=>typeof v==='string')))return false;
  if(!Array.isArray(r.source_files)||!Array.isArray(r.images))return false;
  const paths=new Set<string>(),views=new Set<string>();
  for(const entry of r.source_files){if(!entry||typeof entry!=='object'||typeof entry.path!=='string'||!entry.path||!digest(entry.sha256)||paths.has(entry.path))return false;paths.add(entry.path);}
  for(const entry of r.images){if(!entry||typeof entry!=='object'||typeof entry.view!=='string'||typeof entry.path!=='string'||!digest(entry.sha256)||!Number.isSafeInteger(entry.width)||!Number.isSafeInteger(entry.height)||views.has(entry.view))return false;views.add(entry.view);}
  return true;
}
export function compareCaptureReceipts(before:CaptureReceipt,after:CaptureReceipt,recipe:CaptureRecipe):ProfileFinding {
  const limitations=['Matched desktop presentation only; game-menu selection, network replication and Quest comfort require their own checks.'];
  const digest=bytesHash(canonicalJson(recipe));
  for(const receipt of [before,after]) {
    if(!completeReceipt(receipt))return {id:'matched-character-capture',status:'inconclusive',message:'Capture receipt is missing required typed evidence fields.',limitations};
    if(receipt.runtime_errors.length>0||!receipt.success||!receipt.native_executed||!receipt.preview_loaded||!receipt.remote_loaded||!receipt.gloves_loaded)return {id:'matched-character-capture',status:'inconclusive',message:'One capture did not complete native preview, gloves and remote loading.',limitations};
    if(!Array.isArray(receipt.source_files)||!receipt.source_files.some(f=>f.path===`${recipe.target_id}.json`&&f.sha256===receipt.source_manifest_sha256)||!receipt.source_files.some(f=>f.path===`${recipe.target_id}.meshbin`&&f.sha256===receipt.source_mesh_sha256))return {id:'matched-character-capture',status:'fail',message:'Capture must bind the loaded source manifest, mesh and texture inventory.',limitations};
    if(receipt.recipe_sha256!==digest||receipt.target_id!==recipe.target_id||receipt.source_index!==recipe.source_index||receipt.images.length!==recipe.views.length||recipe.views.some(v=>!receipt.images.some(i=>i.view===v.id&&i.width===recipe.width&&i.height===recipe.height&&/^[0-9a-f]{64}$/.test(i.sha256))))return {id:'matched-character-capture',status:'fail',message:'Capture identity, recipe, views or image dimensions do not match.',limitations};
  }
  if(before.harness_sha256!==after.harness_sha256||before.unity_version!==after.unity_version||before.build_target!==after.build_target||before.color_space!==after.color_space||before.renderer!==after.renderer||before.graphics_api!==after.graphics_api)return {id:'matched-character-capture',status:'fail',message:'Before/after rendering environment differs.',limitations};
  return {id:'matched-character-capture',status:'pass',message:'Before and after use the same recipe, harness, editor, pose, cameras and lighting.',limitations};
}
/** Verify the actual immutable image bytes in addition to comparing receipt claims. */
export async function verifyCaptureFiles(directory:string,receipt:CaptureReceipt,recipe:CaptureRecipe,expectedSource?:{path:string;sha256:string}[]) {
  if(compareCaptureReceipts(receipt,receipt,recipe).status!=='pass')profileError('CAPTURE_INCOMPLETE','Capture receipt does not describe a complete matching native capture.');
  if(expectedSource){const rendered=expectedSource.filter(f=>!f.path.endsWith('.meta'));if(rendered.length!==receipt.source_files.length||rendered.some(f=>!receipt.source_files.some(x=>x.path===f.path&&x.sha256===f.sha256)))profileError('CAPTURE_SOURCE','Capture does not bind the exact inspected source assets.');}
  for(const image of receipt.images){
    if(image.path!==`${image.view}.png`)profileError('CAPTURE_PATH','Capture view must use its canonical PNG filename.');
    const raw=await readBounded(directory,image.path,64*1024**2);
    if(bytesHash(raw)!==image.sha256)profileError('CAPTURE_HASH','Capture PNG does not match its receipt hash.');
    const parsed=inspectPng(raw,{max_width:4096,max_height:4096,max_decoded_bytes:4096*4096*4,max_file_bytes:64*1024**2});
    if(parsed.width!==recipe.width||parsed.height!==recipe.height)profileError('CAPTURE_DIMENSIONS','Actual capture dimensions differ from the matched recipe.');
  }
  return {verified_images:receipt.images.length,limitations:['Image hashes bind evidence bytes; editable local receipts do not attest remote execution.']};
}
export async function installCaptureHarness(project:string):Promise<{path:string;sha256:string}> {
  const source=await readFile(profileAsset('character/ContributionOpenPopCapture.cs'));const path=join(project,'Assets/ContributionCapture/ContributionOpenPopCapture.cs');
  await mkdir(join(path,'..'),{recursive:true});await writeFile(path,source,{flag:'wx'});return {path,sha256:bytesHash(source)};
}
export function captureCommand(o:{unity:string;project:string;recipe:string;output:string;log:string}):ProfileCommand {
  if([o.unity,o.project,o.recipe,o.output,o.log].some(p=>!p.startsWith('/')||p.includes('\0')))profileError('PROFILE_ARGUMENT','Capture requires explicit absolute Linux paths.',2);
  return Object.freeze({implementation_id:'openpop-character-capture-v1',executable:o.unity,argv:Object.freeze(['-batchmode','-buildTarget','Linux64','-projectPath',o.project,'-executeMethod','Contribution.OpenPopCapture.Run','-contributeCaptureRecipe',o.recipe,'-contributeCaptureOutput',o.output,'-ashfallStatsRoot',join(o.output,'private-native-state'),'-ashfallStatsConfig',join(o.output,'private-native-state/disabled-discord.json'),'-logFile',o.log]),cwd:o.project,timeout_seconds:300,env:Object.freeze({}),requires_disposable_worker:true});
}
