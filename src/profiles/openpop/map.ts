import { isAbsolute, join, resolve } from 'node:path';
import type { CheckStatus } from '../../contracts/types.js';
import { STOCK_PACKAGE_IDS,originalCharacter,characterReference } from './constants.js';
import { profileError } from './files.js';

export interface ProfileFinding {id:string;status:CheckStatus;message:string;limitations:string[]}
export interface ProfileCommand {implementation_id:string;executable:string;argv:readonly string[];cwd:string;timeout_seconds:number;env:Readonly<Record<string,string>>;requires_disposable_worker:true}
const object=(v:unknown):Record<string,unknown>|null=>v!==null&&typeof v==='object'&&!Array.isArray(v)?v as Record<string,unknown>:null;
export function interpretCompileReport(exitCode:number|null,report:unknown):ProfileFinding {
  const data=object(report);const rows=data?.results;
  const changed=['changed_during_check','added_during_check','configuration_changed_during_check'];
  if(exitCode===2||exitCode===null||!data||!Array.isArray(rows)||rows.length===0||changed.some(k=>!Array.isArray(data[k])))return {id:'compile',status:'inconclusive',message:'Compile setup, source stability or report coverage is incomplete.',limitations:['No build or playability claim.']};
  if(changed.some(k=>(data[k] as unknown[]).length>0))return {id:'compile',status:'inconclusive',message:'Source or configuration changed during compile checks.',limitations:['Repeat against a stable source snapshot.']};
  const statuses=rows.map(r=>object(r)?.status);
  if(statuses.some(s=>s==='error'||s==='blocked')||exitCode===1)return {id:'compile',status:'fail',message:'At least one compilation failed or was blocked.',limitations:['This is an artifact finding, not a provenance-admission verdict.']};
  if(exitCode!==0||statuses.some(s=>s!=='ok'&&s!=='cached'))return {id:'compile',status:'inconclusive',message:'Unknown compile result.',limitations:['Do not infer success from an unknown report.']};
  return {id:'compile',status:'pass',message:'The requested source assemblies compiled without observed mutation.',limitations:['Does not prove a packaged build, runtime loading or Quest performance.']};
}
export function interpretMapforgeReport(exitCode:number|null,report:unknown):ProfileFinding {
  const issues=object(report)?.issues;
  if(!Array.isArray(issues))return {id:'mapforge-analysis',status:'inconclusive',message:'Mapforge report is missing or malformed.',limitations:['No playability claim.']};
  const statuses=issues.map(r=>object(r)?.status);
  if(statuses.some(s=>s!=='OK'&&s!=='WARN'&&s!=='FAIL'))return {id:'mapforge-analysis',status:'inconclusive',message:'Mapforge report contains an unknown issue status.',limitations:['Retain the original report for inspection.']};
  if(statuses.includes('FAIL'))return {id:'mapforge-analysis',status:'fail',message:'Mapforge reported FAIL, independently of its process exit code.',limitations:['Analysis budgets originated in another player-count condition; they are findings, not automatic trial exclusion.']};
  if(exitCode!==0)return {id:'mapforge-analysis',status:'inconclusive',message:'The analysis process did not complete cleanly.',limitations:['Report may be incomplete.']};
  return {id:'mapforge-analysis',status:'pass',message:`Analysis completed with ${statuses.filter(s=>s==='WARN').length} warnings.`,limitations:['Static analysis does not certify device performance or a complete multiplayer match.']};
}
export function interpretRigReport(exitCode:number|null,run:unknown,summary:unknown):ProfileFinding {
  const meta=object(run),sum=object(summary),exits=object(meta?.exit),roles=object(sum?.roles),checks=object(sum?.checks);
  const limitations=['Desktop loopback evidence only.','Does not prove Quest frame rate, worn-headset comfort, a completed stock-mode match or restart.'];
  if(!meta||!exits||!roles||meta.mode!=='mp'||meta.joiners!==1||!('host'in exits)||!('join'in exits)||!('host'in roles)||!('join'in roles))return {id:'desktop-multiplayer',status:'inconclusive',message:'A complete two-peer rig report is unavailable.',limitations};
  if(meta.timedOut===true||exitCode===null)return {id:'desktop-multiplayer',status:'inconclusive',message:'The rig timed out or was interrupted.',limitations};
  if(exitCode!==0||Object.values(exits).some(v=>v!==0))return {id:'desktop-multiplayer',status:'fail',message:'At least one desktop peer or rig check failed.',limitations};
  if(!checks||['host','join'].some(role=>{const c=object(checks[role]);return !c||!Array.isArray(c.passed)||!Array.isArray(c.failed)||c.passed.length<1||![...c.passed,...c.failed].every(x=>typeof x==='string');}))return {id:'desktop-multiplayer',status:'inconclusive',message:'Both peers must emit their final native named-check summary.',limitations};
  if(['host','join'].some(role=>(object(checks[role])!.failed as unknown[]).length>0))return {id:'desktop-multiplayer',status:'fail',message:'A native peer final summary reports failed checks.',limitations};
  for(const role of ['host','join']){const required=['second-member','remote-presence','map-entered','movement','weapon-held','local-shots',...(role==='host'?['host-accepted-shots']:[])];if(required.some(name=>!(object(checks[role])!.passed as string[]).includes(name)))return {id:'desktop-multiplayer',status:'inconclusive',message:'The native summaries omit a required two-peer check.',limitations};}
  return {id:'desktop-multiplayer',status:'pass',message:'Host and one joiner completed the supplied desktop rig checks.',limitations};
}
function absolute(value:string):string {if(!isAbsolute(value)||value.includes('\0'))profileError('PROFILE_ARGUMENT','An explicit absolute path is required.',2);return resolve(value);}
function spec(id:string,executable:string,argv:string[],cwd:string,timeout:number,env:Record<string,string>={}):ProfileCommand {return Object.freeze({implementation_id:id,executable:absolute(executable),argv:Object.freeze(argv),cwd:absolute(cwd),timeout_seconds:timeout,env:Object.freeze(env),requires_disposable_worker:true});}
export function compileCommand(o:{python:string;kitRoot:string;project?:string;unity:string;cache:string;output:string}):ProfileCommand {
  const root=absolute(o.kitRoot);return spec('openpop-compile-v1',o.python,[join(root,'tools/compile_check.py'),o.project?absolute(o.project):join(root,'unity'),'--editor',join(absolute(o.unity),'..'),'--cache',absolute(o.cache),'--output',absolute(o.output),'--mode','both'],root,1800);
}
export function questBuildCommand(o:{unity:string;project:string;sdk:string;output:string;packageId:string;appName:string;log:string}):ProfileCommand {
  if(!/^org\.alingold\.openpop\.trial\.[a-z][a-z0-9_]{4,64}$/.test(o.packageId)||STOCK_PACKAGE_IDS.includes(o.packageId))profileError('STOCK_PACKAGE_PROTECTED','Use a unique org.alingold.openpop.trial.<run> package ID; stock package IDs are protected.',8);
  if(!o.appName.trim()||o.appName.length>80||/[\x00-\x1f]/.test(o.appName))profileError('PROFILE_ARGUMENT','Provide a short neutral player-facing app name.',2);
  if(!o.output.toLowerCase().endsWith('.apk'))profileError('PROFILE_ARGUMENT','Build output must be a new APK path.',2);
  return spec('openpop-quest-build-v1',o.unity,['-batchmode','-quit','-projectPath',absolute(o.project),'-buildTarget','Android','-executeMethod','Ashfall.Editor.Playable.R23PlayableBuild.BuildQuest','-ashfallQuestBuild',absolute(o.output),'-ashfallAndroidSdk',absolute(o.sdk),'-ashfallQuestAppId',o.packageId,'-ashfallQuestName',o.appName,'-ashfallCompressGeometry','true','-logFile',absolute(o.log)],o.project,7200);
}
export function focusedQuestBuildCommand(o:Parameters<typeof questBuildCommand>[0]):ProfileCommand {
  const original=questBuildCommand(o);return {...original,implementation_id:'openpop-focused-quest-build-v1',argv:Object.freeze([...original.argv,'-contributionFocusedApk','true'])};
}
export function linuxBuildCommand(o:{unity:string;project:string;output:string;log:string}):ProfileCommand {
  return spec('openpop-linux-build-v1',o.unity,['-batchmode','-quit','-projectPath',absolute(o.project),'-buildTarget','Linux64','-executeMethod','Ashfall.Editor.Playable.R26LinuxBuild.BuildLinux','-ashfallLinuxBuild',absolute(o.output),'-ashfallDeepProfile','false','-ashfallDevelopment','true','-logFile',absolute(o.log)],o.project,7200);
}
export function mapforgeCheckCommand(o:{python:string;kitRoot:string;mapDirectory:string;output:string}):ProfileCommand {
  const root=absolute(o.kitRoot);return spec('openpop-mapforge-analysis-v1',o.python,['-m','mapforge.check',absolute(o.mapDirectory),'--out',absolute(o.output)],join(root,'tools/mapforge'),900,{PYTHONPATH:join(root,'tools/mapforge')});
}
export function rigCommand(o:{python:string;kitRoot:string;build:string;mapId:string;output:string;minutes:number;rendererDeviceIndex?:number}):ProfileCommand {
  if(!/^[a-z0-9][a-z0-9:_-]{0,100}$/.test(o.mapId)||!Number.isFinite(o.minutes)||o.minutes<=0||o.minutes>60)profileError('PROFILE_ARGUMENT','Rig map or duration is invalid.',2);
  if(o.rendererDeviceIndex!==undefined&&(!Number.isInteger(o.rendererDeviceIndex)||o.rendererDeviceIndex<0||o.rendererDeviceIndex>31))profileError('PROFILE_ARGUMENT','Renderer device index must be 0–31.',2);
  const device=o.rendererDeviceIndex===undefined?[]:[`--host-args=-force-device-index ${o.rendererDeviceIndex}`,`--join-args=-force-device-index ${o.rendererDeviceIndex}`];
  const root=absolute(o.kitRoot);return spec('openpop-desktop-rig-v1',o.python,[join(root,'tools/mp-rig/mp_rig.py'),'run','--build',absolute(o.build),'--map',o.mapId,'--minutes',String(o.minutes),'--mode','mp','--joiners','1','--roam','both','--routine','soak','--batch','--out',absolute(o.output),...device],root,Math.ceil(o.minutes*60+600));
}
/** Execution is deliberately delegated to the credential-free worker, never the data validator. */
export async function runProfileCommand<T>(command:ProfileCommand,worker:{run:(command:ProfileCommand)=>Promise<T>}):Promise<T>{return worker.run(command);}

/** Menu card-tap selection and remote visibility through the shipped native outfit proof path. */
export function characterRigCommand(o:Parameters<typeof rigCommand>[0]&{targetId:string;controlId:string}):ProfileCommand {
  originalCharacter(o.targetId);characterReference(o.controlId);
  if(o.targetId===o.controlId||o.minutes<1.5)profileError('PROFILE_ARGUMENT','Character rig requires a distinct unchanged control style and at least 90 seconds.',2);
  const base=rigCommand(o),argv=base.argv.filter(a=>!a.startsWith('--host-args=')&&!a.startsWith('--join-args='));
  const device=o.rendererDeviceIndex===undefined?'':` -force-device-index ${o.rendererDeviceIndex}`;
  argv.push(`--host-args=-ashfallNetBotOutfit ${o.targetId} -ashfallNetBotOutfitExpect ${o.controlId} -ashfallNetBotOutfitRequire own,lobby,match -ashfallNetBotMapEntryDelay 90${device}`,`--join-args=-ashfallNetBotOutfit ${o.controlId} -ashfallNetBotOutfitExpect ${o.targetId} -ashfallNetBotOutfitRequire own,lobby,match${device}`);
  return {...base,implementation_id:'openpop-character-network-v1',argv:Object.freeze(argv)};
}
export function interpretCharacterRigReport(exitCode:number|null,run:unknown,summary:unknown,rows:{host:readonly Record<string,unknown>[];join:readonly Record<string,unknown>[]},targetId:string,controlId:string):ProfileFinding {
  originalCharacter(targetId);characterReference(controlId);const base=interpretRigReport(exitCode,run,summary),limitations=['Native card-tap and network appearance checks; not worn-headset interaction or aesthetic acceptance.'];
  if(base.status!=='pass')return {...base,id:'character-network',limitations:[...base.limitations,...limitations]};
  const checks=object(object(summary)?.checks)!;
  for(const [role,own,remote]of [['host',targetId,controlId],['join',controlId,targetId]] as const){
    const passed=object(checks[role])!.passed as string[];
    if(['own','lobby','match'].some(phase=>!passed.includes(`outfit-${phase}`))||!rows[role].some(r=>r.kind==='outfit-pick'&&typeof r.detail==='string'&&r.detail.startsWith(`id=${own} accepted=True `))||!rows[role].some(r=>r.kind==='outfit-remote'&&typeof r.detail==='string'&&r.detail.includes(` loaded=${remote} `)&&r.detail.endsWith(` expected=${remote} match=True`)))return {id:'character-network',status:'inconclusive',message:'Native menu selection or matched remote-style observations are incomplete.',limitations};
  }
  return {id:'character-network',status:'pass',message:'Both styles were selected through native cards and observed remotely through lobby and match.',limitations};
}
