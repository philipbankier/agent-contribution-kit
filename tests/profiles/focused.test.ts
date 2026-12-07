import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,mkdir,writeFile,readFile,rm,access,symlink,cp,realpath} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join,resolve} from 'node:path';
import {spawnSync} from 'node:child_process';
import {createMapTask,createOpenPopWorkspacePreparation,prepareAuditedInventory,inventoryFingerprint,focusedQuestBuildCommand} from '../../src/profiles/openpop/index.js';
import {assertRecord} from '../../src/contracts/index.js';
import {testPython} from './python.js';
const script=resolve('profiles/openpop/focused/contribution_focus.py');
const python=testPython();
const run=(args:string[])=>spawnSync(python,[script,...args],{encoding:'utf8',timeout:30_000});
async function fixture(root:string){
 const source=join(root,'source/Assets/StreamingAssets/PlayableR23');
 for(const folder of ['World','Maps/forge-selected','Maps/forge-other','Legacy/Maps/old','Legacy/Appearance','Appearance'])await mkdir(join(source,folder),{recursive:true});
 for(const file of ['World/core.bin','Maps/forge-selected/shape.bin','Maps/forge-other/shape.bin','Legacy/Maps/old/shape.bin','Legacy/Appearance/skin.bin','Appearance/skin.bin'])await writeFile(join(source,file),file);
 await writeFile(join(source,'Maps/forge-index.json'),JSON.stringify({version:1,maps:[{id:'forge:selected',folder:'Maps/forge-selected'},{id:'forge:other',folder:'Maps/forge-other'}]}));
 await writeFile(join(source,'Legacy/manifest.json'),JSON.stringify({version:1,owner:'ashfall.legacy_pack/1',maps:[{id:'archive:old'}],mapCount:1,files:['Maps/old/shape.bin','Appearance/skin.bin']}));
 const project=join(root,'source');await mkdir(join(project,'ProjectSettings'));await writeFile(join(project,'ProjectSettings/ProjectVersion.txt'),'m_EditorVersion: 6000.6.8f1');
 const assets=join(root,'generated/unityLibrary/src/main/assets/PlayableR23');await cp(source,assets,{recursive:true});
 return {source,project,assets,selection:join(project,'Assets/Resources/ContributionFocusedMaps.json')};
}
test('focused staging retains selected map and required runtime, inventories exclusions, and leaves editable source unchanged',async t=>{
 const root=await realpath(await mkdtemp(join(tmpdir(),'focused content ')));t.after(()=>rm(root,{recursive:true,force:true}));const f=await fixture(root);
 const configured=run(['configure','--project',f.project,'--map-id','forge:selected','--map-folder','Maps/forge-selected']);assert.equal(configured.status,0,configured.stderr);
 const repeated=run(['configure','--project',f.project,'--map-id','forge:other','--map-folder','Maps/forge-other']);assert.equal(repeated.status,2);assert.match(repeated.stderr,/Preserve existing/);
 const receipt=join(root,'receipt.json');const result=run(['stage','--assets',f.assets,'--selection',f.selection,'--receipt',receipt]);assert.equal(result.status,0,result.stderr);
 for(const path of ['World/core.bin','Maps/forge-selected/shape.bin','Appearance/skin.bin','Legacy/Appearance/skin.bin'])assert.equal(await readFile(join(f.assets,path),'utf8'),path);
 for(const path of ['Maps/forge-other/shape.bin','Legacy/Maps/old/shape.bin']){await assert.rejects(access(join(f.assets,path)));assert.equal(await readFile(join(f.source,path),'utf8'),path);}
 assert.deepEqual(JSON.parse(await readFile(join(f.assets,'Maps/forge-index.json'),'utf8')).maps,[{id:'forge:selected',folder:'Maps/forge-selected'}]);
 assert.equal(JSON.parse(await readFile(join(f.source,'Maps/forge-index.json'),'utf8')).maps.length,2);
 const report=JSON.parse(await readFile(receipt,'utf8'));assert.equal(report.editable_source_pruned,false);assert.equal(report.generated_assets_only,true);assert.equal(report.files.filter((r:{action:string})=>r.action==='exclude').length,2);assert.equal(report.files.filter((r:{action:string})=>r.action==='rewrite-index').length,2);
 assert.equal(run(['stage','--assets',f.assets,'--selection',f.selection,'--receipt',receipt]).status,2);
});
test('focused staging rejects source paths, unsafe selections, and symlinks before pruning',async t=>{
 const root=await realpath(await mkdtemp(join(tmpdir(),'focused reject ')));t.after(()=>rm(root,{recursive:true,force:true}));const f=await fixture(root);
 assert.equal(run(['configure','--project',f.project,'--map-id','forge:selected','--map-folder','Maps/forge-selected']).status,0);
 const receipt=join(root,'receipt.json');assert.equal(run(['stage','--assets',f.source,'--selection',f.selection,'--receipt',receipt]).status,2);
 await symlink(join(f.source,'World/core.bin'),join(f.assets,'linked'));assert.equal(run(['stage','--assets',f.assets,'--selection',f.selection,'--receipt',receipt]).status,2);await access(join(f.assets,'Maps/forge-other/shape.bin'));await assert.rejects(access(receipt));await rm(join(f.assets,'linked'));
 const selected=JSON.parse(await readFile(f.selection,'utf8'));selected.map_folder='../outside';await writeFile(f.selection,JSON.stringify(selected));assert.equal(run(['stage','--assets',f.assets,'--selection',f.selection,'--receipt',receipt]).status,2);await access(join(f.assets,'Maps/forge-other/shape.bin'));
});
test('focused condition is separately bound and materializes complete source with explicit focused tools',async t=>{
 for(const id of ['pban-penthouse','original-map'] as const){const focused=await createMapTask({id,revision:'focused-no-headset-v1'}),community=await createMapTask({id,revision:'community-no-headset-v1'});assertRecord('task',focused.task);assert.notEqual(focused.task.seed.sha256,community.task.seed.sha256);assert.ok(focused.seed.toString().startsWith(community.seed.toString()));assert.equal(focused.task.deliverables.at(-1)?.role,'runtime-inventory');assert.equal(createOpenPopWorkspacePreparation(focused.task,'/baseline')?.id,'openpop-focused-preparation-v1');}
 const root=await realpath(await mkdtemp(join(tmpdir(),'focused preparation ')));t.after(()=>rm(root,{recursive:true,force:true}));const baseline=resolve('fixtures/profiles/preparation-baseline'),inventory=JSON.parse(await readFile(join(baseline,'.openpop-baseline.json'),'utf8'));
 const prepared=await prepareAuditedInventory({extractedBaseline:baseline,destination:join(root,'trial'),mode:'focused',expectedInventorySha256:inventoryFingerprint(inventory),initializeGit:false});assert.equal(prepared.revision,'focused-preparation-v1');assert.equal(await readFile(join(root,'trial/openpop/unity/Assets/StreamingAssets/PlayableR23/Maps/stock-control.txt'),'utf8'),'shipped stock map marker');
 assert.match(await readFile(join(root,'trial/openpop/tools/contribution_focus.py'),'utf8'),/generated packaging assets/);
 const spec=focusedQuestBuildCommand({unity:'/editor/Unity',project:'/trial/unity',sdk:'/sdk',output:'/new/control.apk',packageId:'org.alingold.openpop.trial.control',appName:'Trial',log:'/logs/build.log'});assert.deepEqual(spec.argv.slice(-2),['-contributionFocusedApk','true']);assert.ok(!spec.argv.includes('-ashfallSkipReleaseLint'));
});
