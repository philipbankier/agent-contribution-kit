import { isAbsolute,join,resolve } from 'node:path';
import { parseJsonStrict } from '../../contracts/json.js';
import { bytesHash,fileHash,profileError,readBounded,relativePath,safePath,walkFiles } from './files.js';
import { profileAsset } from './preparation.js';
import type { ProfileCommand,ProfileFinding } from './map.js';

const object=(v:unknown):Record<string,unknown>|null=>v!==null&&typeof v==='object'&&!Array.isArray(v)?v as Record<string,unknown>:null;
/** Data-only seal and registration check. Full format rules are checked separately by the pinned worker. */
export async function inspectForgeRegistration(mapsDirectory:string,mapId:string) {
  if(!/^forge:[a-z0-9][a-z0-9-]{1,39}$/.test(mapId))profileError('FORGE_ID','Expected a FORGE map identifier.');
  const index=object(parseJsonStrict(await readBounded(mapsDirectory,'forge-index.json',4*1024**2),{maxBytes:4*1024**2}));
  if(index?.version!==1||!Array.isArray(index.maps))profileError('FORGE_INDEX','FORGE index must use version 1.');
  const rows=index.maps.map(object),matches=rows.filter(r=>r?.id===mapId);
  if(matches.length!==1)profileError('FORGE_INDEX','Map must have exactly one index registration.');
  const row=matches[0]!,folder=`forge-${mapId.slice(6)}`;
  if(row.folder!==`Maps/${folder}`)profileError('FORGE_INDEX','Map index folder differs from the selected map.');
  const raw=await readBounded(mapsDirectory,`${folder}/map.json`,16*1024**2),map=object(parseJsonStrict(raw,{maxBytes:16*1024**2})),forge=object(map?.forge);
  if(map?.version!==2||map.mapId!==mapId||forge?.format!==1||forge.slug!==mapId.slice(6))profileError('FORGE_MANIFEST','Map identity, version or FORGE format is invalid.');
  if(row.manifestSha256!==bytesHash(raw))profileError('FORGE_HASH','Index manifest hash does not match map.json.');
  const files=[];
  for(const [name,key] of [['geometry.bytes','geometrySha256'],['environment.json','environmentSha256'],['gameplay.json','gameplaySha256']] as const){
    const actual=await fileHash(await safePath(mapsDirectory,`${folder}/${name}`));
    if(forge[key]!==actual.sha256||(name==='geometry.bytes'&&map.sourceSha256!==actual.sha256))profileError('FORGE_HASH','Sealed FORGE source bytes do not match their declared hashes.');
    if(name.endsWith('.json'))parseJsonStrict(await readBounded(mapsDirectory,`${folder}/${name}`,16*1024**2),{maxBytes:16*1024**2});
    files.push({path:`${folder}/${name}`,...actual});
  }
  // Reject any links in the candidate map before a native worker sees it. Texture paths cannot escape it.
  await walkFiles(join(mapsDirectory,folder),20000);
  if(!Array.isArray(map.materials)||map.materials.length<1||map.materials.length>256)profileError('FORGE_MATERIAL','Material list is missing or exceeds the profile parsing ceiling.');
  for(const rawMaterial of map.materials){const material=object(rawMaterial);if(!material)profileError('FORGE_MATERIAL','Material row must be an object.');
    for(const key of ['color','normal','roughnessMap','metallicMap','occlusionMap','emissionMap']){const name=material[key];if(name===undefined||name==='')continue;if(typeof name!=='string')profileError('FORGE_TEXTURE','Texture path must be a string.');relativePath(name);if(!/\.(png|jpe?g)$/i.test(name))profileError('FORGE_TEXTURE','Texture must be PNG or JPEG.');await safePath(join(mapsDirectory,folder),name);}
  }
  return {map_id:mapId,manifest_sha256:bytesHash(raw),files,limitations:['Seal and registration only; use the trusted format checker and runtime checks for full compatibility.']};
}
/** trustedTools must be copied from the verified baseline, never from candidate source. */
export function forgeFormatCommand(o:{python:string;trustedTools:string;mapDirectory:string;output:string}):ProfileCommand {
  if([o.python,o.trustedTools,o.mapDirectory,o.output].some(p=>!isAbsolute(p)||p.includes('\0')))profileError('PROFILE_ARGUMENT','FORGE validation requires explicit absolute paths.',2);
  return {implementation_id:'openpop-forge-format-v1',executable:resolve(o.python),argv:['-I',profileAsset('validators/forge_format.py'),'--trusted-tools',resolve(o.trustedTools),'--map',resolve(o.mapDirectory),'--output',resolve(o.output)],cwd:resolve(o.trustedTools),timeout_seconds:300,env:{PYTHONNOUSERSITE:'1',PYTHONDONTWRITEBYTECODE:'1'},requires_disposable_worker:true};
}
export function interpretForgeFormatReport(exitCode:number|null,value:unknown):ProfileFinding {
  const report=object(value);const limitations=['FORGE-format validation only; custom code maps use their own checks.','Does not certify visual quality, a full match or Quest performance.'];
  if(!report||report.schema_version!==1||!Array.isArray(report.errors)||!Array.isArray(report.warnings)||!report.errors.every(x=>typeof x==='string')||!report.warnings.every(x=>typeof x==='string'))return {id:'forge-format',status:'inconclusive',message:'Format report is incomplete.',limitations};
  if(report.errors.length)return {id:'forge-format',status:'fail',message:`Trusted format validation reported ${report.errors.length} errors.`,limitations};
  return {id:'forge-format',status:exitCode===0?'pass':'inconclusive',message:exitCode===0?'Trusted format validation completed.':'Format worker did not complete.',limitations};
}
