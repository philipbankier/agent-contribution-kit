import { cp, lstat, mkdir, mkdtemp, readFile, rm, statfs, writeFile } from 'node:fs/promises';
import { isAbsolute, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';
import { createSocket } from 'node:dgram';
import { extractArchive } from '../../artifacts/index.js';
import { CHECKSUM_FILE_SHA256, OPENPOP_INPUTS, OPENPOP_INVENTORY_SHA256, PREPARATION_REVISION, UNITY_VERSION } from './constants.js';
import { canonicalJson,parseJsonStrict } from '../../contracts/json.js';
import type { TaskV1 } from '../../contracts/types.js';
import { bytesHash, fileHash, profileError, readBounded, safePath, walkFiles } from './files.js';

export const profileAsset=(path:string)=>fileURLToPath(new URL(`../../../../profiles/openpop/${path}`,import.meta.url));
export interface PreparationChange {path:string;action:'replace'|'exclude'|'add';before_sha256:string|null;after_sha256:string|null;reason:string}
interface PreparationDefinition {revision:string;replacements:{path:string;expected_sha256:string;replacement_asset:string;replacement_sha256:string;reason:string}[];excluded_prefixes:string[];additions:{path:string;asset:string;sha256:string;reason:string}[]}
export interface BaselineInventory {schema_version:1;input_archives:{id:string;sha256:string;size_bytes:number}[];files:{path:string;sha256:string;size_bytes:number}[]}
export function inventoryFingerprint(inventory:BaselineInventory):string {
  if(!Array.isArray(inventory.files)||inventory.files.length>100000)profileError('BASELINE_INVENTORY','Baseline file inventory is malformed.',3);
  const files=inventory.files.map(f=>{if(typeof f.path!=='string'||!Number.isSafeInteger(f.size_bytes)||f.size_bytes<0||typeof f.sha256!=='string'||!/^[0-9a-f]{64}$/.test(f.sha256))profileError('BASELINE_INVENTORY','Baseline file inventory is malformed.',3);return {path:f.path,sha256:f.sha256,size_bytes:f.size_bytes};}).sort((a,b)=>Buffer.compare(Buffer.from(a.path),Buffer.from(b.path)));
  return bytesHash(canonicalJson(files));
}
export async function verifyOpenPopInputs(cacheDirectory:string) {
  const checksums=await readBounded(cacheDirectory,'CHECKSUMS.sha256',64*1024);
  if(bytesHash(checksums)!==CHECKSUM_FILE_SHA256)profileError('INPUT_CHECKSUM_ANCHOR','Publisher checksum manifest differs from the pinned seed anchor.',3);
  const declarations=new Map(checksums.toString('utf8').trim().split(/\r?\n/).map(line=>{const m=/^([0-9a-f]{64})  ([^/\\]+)$/.exec(line);if(!m)profileError('INPUT_CHECKSUM_FORMAT','Publisher checksum manifest is malformed.',3);return [m[2]!,m[1]!] as const;}));
  const verified=[];
  for(const input of OPENPOP_INPUTS) {
    if(declarations.get(input.filename)!==input.sha256)profileError('INPUT_CHECKSUM_ANCHOR','Archive hash disagrees with the pinned publisher manifest.',3);
    const actual=await fileHash(await safePath(cacheDirectory,input.filename));
    if(actual.sha256!==input.sha256||actual.size_bytes!==input.size_bytes)profileError('INPUT_HASH_MISMATCH','Complete OpenPop archive bytes differ from the published input.',3);
    verified.push({id:input.id,...actual});
  }
  return {checksum_manifest_sha256:CHECKSUM_FILE_SHA256,inputs:verified};
}
/** Full pinned archive verification and bounded extraction; overlap is allowed only for identical files. */
export async function extractOpenPopBaseline(cacheDirectory:string,destination:string):Promise<BaselineInventory> {
  const verified=await verifyOpenPopInputs(cacheDirectory);const dest=resolve(destination);
  try{await lstat(dest);profileError('WORKSPACE_EXISTS','Baseline destination already exists.',7);}catch(e){if((e as NodeJS.ErrnoException).code!=='ENOENT')throw e;}
  await mkdir(join(dest,'..'),{recursive:true});const staging=await mkdtemp(join(dest,'..','.openpop-extraction-'));
  const inventory=new Map<string,{path:string;sha256:string;size_bytes:number;source:string}>();
  try {
    for(const input of OPENPOP_INPUTS) {
      const extracted=await extractArchive(join(cacheDirectory,input.filename),join(staging,input.id),{maxEntries:100000,maxExpandedBytes:40*1024**3,maxArchiveBytes:8*1024**3,allowedRoots:['openpop']});
      const stable=await fileHash(await safePath(cacheDirectory,input.filename));
      if(stable.sha256!==input.sha256||stable.size_bytes!==input.size_bytes)profileError('INPUT_HASH_MISMATCH','Pinned archive changed between verification and extraction.',3);
      for(const file of extracted.files) {
        const key=file.path.toLowerCase(),previous=inventory.get(key);
        if(previous&&(previous.path!==file.path||previous.sha256!==file.sha256||previous.size_bytes!==file.size_bytes))profileError('INPUT_ARCHIVE_COLLISION','Input archives disagree about an overlapping source path.',8);
        if(!previous)inventory.set(key,{...file,source:join(extracted.path,file.path)});
      }
    }
    await mkdir(dest);
    for(const file of inventory.values()){const output=join(dest,file.path);await mkdir(join(output,'..'),{recursive:true});await cp(file.source,output,{errorOnExist:true,force:false});}
    const receipt:BaselineInventory={schema_version:1,input_archives:verified.inputs,files:[...inventory.values()].map(({source,...file})=>file).sort((a,b)=>a.path.localeCompare(b.path))};
    if(inventoryFingerprint(receipt)!==OPENPOP_INVENTORY_SHA256)profileError('BASELINE_INVENTORY','Extracted archive inventory differs from the independently pinned OpenPop inventory.',3);
    await writeFile(join(dest,'.openpop-baseline.json'),JSON.stringify(receipt,null,2)+'\n',{flag:'wx'});return receipt;
  }finally{await rm(staging,{recursive:true,force:true});}
}
export interface OpenPopEnvironment {unityExecutable:string;androidSdk:string;workspaceVolume:string;pythonExecutable:string;compilerExecutable?:string;unityLicenseConfirmed:boolean;graphicsConfirmed:boolean;minimumFreeBytes?:number}
export interface ReadinessCheck {id:string;status:'pass'|'fail'|'inconclusive';message:string}
/** Bind local tool paths and explicit confirmations to the common lifecycle's hardware checker hook. */
export function createOpenPopHardwareCheck(options:OpenPopEnvironment&{adbExecutable?:string;questSerial?:string}) {
  return async(parameters:TaskV1['prerequisites']['hardware_checks'][number]['parameters']):Promise<{ok:boolean;message:string}>=>{
    if(typeof parameters.quest_required!=='boolean'||parameters.unity_version!==undefined&&parameters.unity_version!==UNITY_VERSION)return {ok:false,message:'OpenPop readiness parameters differ from the supported editor/hardware condition.'};
    const report=await probeOpenPopEnvironment(options);
    if(parameters.quest_required){
      let available=false;
      if(options.adbExecutable&&options.questSerial&&/^[A-Za-z0-9._:-]{1,128}$/.test(options.questSerial)){
        const device=spawnSync(options.adbExecutable,['-s',options.questSerial,'shell','getprop','ro.product.model'],{encoding:'utf8',timeout:10000,maxBuffer:64*1024});
        available=device.status===0&&device.stdout.trim()==='Quest 3';
      }
      report.checks.push({id:'quest-3-usb',status:available?'pass':'fail',message:available?'The explicitly selected Quest 3 responds to a read-only model query.':'Select an authorized Quest 3 serial explicitly; no device is selected or installed automatically.'});
    }
    const incomplete=report.checks.filter(c=>c.status!=='pass');
    return {ok:incomplete.length===0,message:incomplete.length?incomplete.map(c=>`${c.id}: ${c.message}`).join(' '):'OpenPop editor, modules, SDK/NDK/JDK, compiler, graphics, licenses, disk and requested hardware passed local readiness checks.'};
  };
}
export async function probeOpenPopEnvironment(options:OpenPopEnvironment):Promise<{ready:boolean;checks:ReadinessCheck[];free_bytes:number}> {
  const checks:ReadinessCheck[]=[];
  const exists=async(p:string)=>{try{return await lstat(p);}catch{return null;}};
  const editor=await exists(options.unityExecutable);
  checks.push({id:'unity-executable',status:editor?.isFile()?'pass':'fail',message:editor?.isFile()?'Editor file exists.':'Install the required Unity editor.'});
  if(editor?.isFile()) {
    const version=spawnSync(options.unityExecutable,['-version'],{encoding:'utf8',timeout:30000,maxBuffer:1024*1024});
    checks.push({id:'unity-version',status:version.status===0&&new RegExp(`(^|\\s)${UNITY_VERSION.replaceAll('.','\\.')}($|\\s)`).test(version.stdout)?'pass':'fail',message:`Required editor version: ${UNITY_VERSION}.`});
  }
  const data=join(options.unityExecutable,'../Data');
  for(const [id,path] of [['android-module',join(data,'PlaybackEngines/AndroidPlayer')],['linux-module',join(data,'PlaybackEngines/LinuxStandaloneSupport')],['sdk-api-36',join(options.androidSdk,'platforms/android-36/android.jar')]] as const)checks.push({id,status:await exists(path)?'pass':'fail',message:`Required ${id} is ${await exists(path)?'present':'missing'}.`});
  for(const [id,path,args] of [['android-ndk',join(data,'PlaybackEngines/AndroidPlayer/NDK/toolchains/llvm/prebuilt/linux-x86_64/bin/clang++'),['--version']],['android-jdk',join(data,'PlaybackEngines/AndroidPlayer/OpenJDK/bin/java'),['-version']]] as const){const result=spawnSync(path,args,{encoding:'utf8',timeout:30000,maxBuffer:1024*1024});checks.push({id,status:result.status===0?'pass':'fail',message:`Required ${id} executable must run; an installed directory alone is insufficient.`});}
  let licenseRecords=false;try{const raw=await readBounded(options.androidSdk,'licenses/android-sdk-license',16*1024);licenseRecords=raw.toString('utf8').trim().split(/\r?\n/).some(line=>/^[0-9a-f]{40}$/.test(line));}catch{/* Missing/unusable SDK license records cannot satisfy readiness. */}
  checks.push({id:'sdk-licenses',status:licenseRecords?'pass':'fail',message:licenseRecords?'SDK license records are present; contributor confirms acceptance.':'Review Android SDK terms with sdkmanager; an empty directory is not acceptance.'});
  const python=spawnSync(options.pythonExecutable,['-c','import sys,numpy,PIL; assert sys.version_info >= (3,10); print("OPENPOP_PYTHON_READY")'],{encoding:'utf8',timeout:30000,maxBuffer:1024*1024});
  checks.push({id:'python-packages',status:python.status===0&&python.stdout.includes('OPENPOP_PYTHON_READY')?'pass':'fail',message:'Python 3.10+, NumPy and Pillow are required by the supplied map tools.'});
  let compilerReady=false,scratch:string|null=null;
  try{scratch=await mkdtemp(join(options.workspaceVolume,'.openpop-compiler-'));const compiled=spawnSync(options.compilerExecutable??'cc',['-x','c','-fopenmp','-o',join(scratch,'probe'),'-'],{input:'#include <omp.h>\nint main(void){return omp_get_max_threads()<1;}\n',encoding:'utf8',timeout:30000,maxBuffer:1024*1024});compilerReady=compiled.status===0;}catch{/* Setup failure is a readiness finding. */}finally{if(scratch)await rm(scratch,{recursive:true,force:true});}
  checks.push({id:'mapforge-native-compiler',status:compilerReady?'pass':'fail',message:'Mapforge compiles a native raycaster and needs a C compiler with OpenMP; the probe is linked but not executed.'});
  checks.push({id:'unity-license',status:options.unityLicenseConfirmed?'pass':'inconclusive',message:'Unity license requires local confirmation and a successful real build; no credentials are exported.'});
  checks.push({id:'graphics',status:options.graphicsConfirmed?'pass':'inconclusive',message:'A usable graphics environment must be confirmed by the live capture/rig check.'});
  const portFree=await new Promise<boolean>(done=>{const socket=createSocket('udp4');socket.once('error',()=>{socket.close();done(false);});socket.bind(24760,'127.0.0.1',()=>socket.close(()=>done(true)));});
  checks.push({id:'rig-port',status:portFree?'pass':'fail',message:'The two-peer desktop rig requires UDP port 24760; availability is checked again when it starts.'});
  const fs=await statfs(options.workspaceVolume,{bigint:true});const free=fs.bavail*fs.bsize;
  const floor=options.minimumFreeBytes??120*1024**3;
  checks.push({id:'disk',status:free>=BigInt(floor)?'pass':'fail',message:`Free-space floor is ${floor} bytes; the default is an engineering allowance, not a measured minimum.`});
  return {ready:checks.every(c=>c.status==='pass'),checks,free_bytes:Number(free)};
}
/** Prepare a new workspace only. Source archives/baseline are never modified. */
export async function prepareOpenPopWorkspace(options:{extractedBaseline:string;destination:string;initializeGit?:boolean}) {
  return prepareAuditedInventory({...options,expectedInventorySha256:OPENPOP_INVENTORY_SHA256});
}
export async function prepareFocusedOpenPopWorkspace(options:{extractedBaseline:string;destination:string;initializeGit?:boolean}) {
  return prepareAuditedInventory({...options,expectedInventorySha256:OPENPOP_INVENTORY_SHA256,mode:'focused'});
}
export async function prepareOriginalOpenPopWorkspace(options:{extractedBaseline:string;destination:string;initializeGit?:boolean}) {
  return prepareAuditedInventory({...options,expectedInventorySha256:OPENPOP_INVENTORY_SHA256,mode:'original'});
}
/** Lower-level copier for independently audited inventories. It is not an OpenPop authenticity check. */
export async function prepareAuditedInventory(options:{extractedBaseline:string;destination:string;initializeGit?:boolean;expectedInventorySha256:string;mode?:'community'|'original'|'focused'}) {
  const source=resolve(options.extractedBaseline),dest=resolve(options.destination);
  const displacement=relative(source,dest);
  // On Windows an absolute relative() result denotes a different drive, which is outside source.
  if(source===dest||(!isAbsolute(displacement)&&displacement.split(/[\\/]/)[0]!=='..'))profileError('WORKSPACE_LOCATION','Trial workspace must be outside the immutable baseline.',8);
  try{await lstat(dest);profileError('WORKSPACE_EXISTS','Choose a new empty trial-workspace path.',7);}catch(e){if((e as NodeJS.ErrnoException).code!=='ENOENT')throw e;}
  const definitionBytes=options.mode==='original'?Buffer.from(canonicalJson({revision:'original-baseline-v1',baseline_inventory_sha256:options.expectedInventorySha256,replacements:[],excluded_prefixes:[],additions:[]})):await readFile(profileAsset(options.mode==='focused'?'focused/manifest.json':'preparation/manifest.json'));
  const definition=JSON.parse(definitionBytes.toString('utf8')) as PreparationDefinition;
  if(definition.revision!==(options.mode==='original'?'original-baseline-v1':options.mode==='focused'?'focused-preparation-v1':PREPARATION_REVISION))profileError('PREPARATION_VERSION','Unknown preparation revision.',3);
  const inventory=parseJsonStrict(await readBounded(source,'.openpop-baseline.json',64*1024**2),{maxBytes:64*1024**2,maxNodes:500000,maxDepth:8}) as unknown as BaselineInventory;
  if(inventoryFingerprint(inventory)!==options.expectedInventorySha256)profileError('BASELINE_INVENTORY','Baseline inventory differs from its independently pinned digest.',3);
  if(inventory.schema_version!==1||inventory.input_archives.length!==OPENPOP_INPUTS.length||OPENPOP_INPUTS.some(i=>!inventory.input_archives.some(x=>x.id===i.id&&x.sha256===i.sha256&&x.size_bytes===i.size_bytes)))profileError('BASELINE_INVENTORY','Baseline extraction receipt does not bind the pinned source archives.',3);
  const files=(await walkFiles(source)).filter(p=>p!=='.openpop-baseline.json');const changes:PreparationChange[]=[];
  const expected=new Map(inventory.files.map(f=>[f.path,f]));
  if(expected.size!==inventory.files.length||files.length!==expected.size||files.some(p=>!expected.has(p)))profileError('BASELINE_INVENTORY','Baseline tree differs from its complete extraction inventory.',3);
  for(const path of files){const actual=await fileHash(await safePath(source,path)),entry=expected.get(path)!;if(actual.sha256!==entry.sha256||actual.size_bytes!==entry.size_bytes)profileError('BASELINE_CHANGED','Extracted baseline file changed after input verification.',7);}
  const replacements=new Map(definition.replacements.map(r=>[r.path,r]));
  for(const r of definition.replacements)if((await fileHash(await safePath(source,r.path))).sha256!==r.expected_sha256)profileError('PREPARATION_INPUT_CHANGED','Tool source differs from the audited preparation input.',3);
  await mkdir(dest,{recursive:false});
  for(const path of files) {
    const excluded=definition.excluded_prefixes.some(prefix=>path===prefix||path.startsWith(`${prefix}/`));
    if(excluded) {changes.push({path,action:'exclude',before_sha256:(await fileHash(await safePath(source,path))).sha256,after_sha256:null,reason:'Previous-entry material or author-specific release route excluded from this published community condition.'});continue;}
    const replacement=replacements.get(path);const target=join(dest,path);await mkdir(join(target,'..'),{recursive:true});
    if(replacement) {const data=await readFile(profileAsset(replacement.replacement_asset));if(bytesHash(data)!==replacement.replacement_sha256)profileError('PREPARATION_HASH','Preparation replacement differs from its published hash.',3);await writeFile(target,data,{flag:'wx'});changes.push({path,action:'replace',before_sha256:replacement.expected_sha256,after_sha256:bytesHash(data),reason:replacement.reason});}
    else {await cp(await safePath(source,path),target,{errorOnExist:true,force:false,preserveTimestamps:true});const copied=await fileHash(target),entry=expected.get(path)!;if(copied.sha256!==entry.sha256||copied.size_bytes!==entry.size_bytes)profileError('BASELINE_CHANGED','Baseline changed while creating the trial copy.',7);}
  }
  for(const add of definition.additions) {const data=await readFile(profileAsset(add.asset));if(bytesHash(data)!==add.sha256)profileError('PREPARATION_HASH','Preparation addition differs from its published hash.',3);const target=join(dest,add.path);await mkdir(join(target,'..'),{recursive:true});await writeFile(target,data,{flag:'wx'});changes.push({path:add.path,action:'add',before_sha256:null,after_sha256:bytesHash(data),reason:add.reason});}
  const receipt={schema_version:1,revision:definition.revision,input_archives:OPENPOP_INPUTS.map(x=>({id:x.id,sha256:x.sha256})),preparation_sha256:bytesHash(definitionBytes),changes};
  await writeFile(join(dest,'preparation-receipt.json'),JSON.stringify(receipt,null,2)+'\n',{flag:'wx'});
  let baselineCommit:string|null=null;
  if(options.initializeGit!==false) {
    // Ambient Git redirects/configuration must never point this private baseline at another checkout or hook.
    const gitEnvironment={...Object.fromEntries(Object.entries(process.env).filter(([name])=>!name.startsWith('GIT_'))),GIT_CONFIG_NOSYSTEM:'1',GIT_CONFIG_GLOBAL:'/dev/null'};
    const gitArguments=['-c','gc.auto=0','-c','core.hooksPath=/dev/null','-c','init.templateDir='];
    for(const args of [['init','-b','main','--quiet'],['add','--all'],['-c','user.name=Contribution baseline','-c','user.email=baseline@invalid','commit','--quiet','-m',`Prepared OpenPop ${PREPARATION_REVISION}`]]) {
      const result=spawnSync('git',[...gitArguments,...args],{cwd:dest,encoding:'utf8',timeout:1800000,maxBuffer:1024*1024,env:gitEnvironment});
      if(result.status!==0)profileError('BASELINE_GIT','Could not initialize the isolated source baseline commit.',3);
    }
    const result=spawnSync('git',[...gitArguments,'rev-parse','HEAD'],{cwd:dest,encoding:'utf8',timeout:5000,env:gitEnvironment});if(result.status!==0||!/^[0-9a-f]{40,64}\n?$/.test(result.stdout))profileError('BASELINE_GIT','Prepared baseline commit identity is unavailable.',3);baselineCommit=result.stdout.trim();
  }
  return {destination:dest,baseline_commit:baselineCommit,...receipt};
}
