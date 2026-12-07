import test from 'node:test';
import assert from 'node:assert/strict';
import { cp,mkdtemp,readFile,rm,writeFile,access,mkdir,symlink } from 'node:fs/promises';
import { join,resolve } from 'node:path';
import { tmpdir } from 'node:os';
import { spawnSync } from 'node:child_process';
import { prepareOpenPopWorkspace,prepareAuditedInventory,inventoryFingerprint,verifyOpenPopInputs,createOpenPopHardwareCheck } from '../../src/profiles/openpop/preparation.js';
import { createOpenPopWorkspacePreparation } from '../../src/profiles/openpop/materializer.js';
import { createMapTask } from '../../src/profiles/openpop/tasks.js';
import {testPython} from './python.js';

const fixtureFingerprint=inventoryFingerprint(JSON.parse(await readFile('fixtures/profiles/preparation-baseline/.openpop-baseline.json','utf8')));
const prepareFixture=(o:{extractedBaseline:string;destination:string;initializeGit?:boolean})=>prepareAuditedInventory({...o,expectedInventorySha256:fixtureFingerprint});

test('prepared workspace is portable, preserves stock maps and excludes previous-entry guidance',async()=>{
  const dir=await mkdtemp(join(tmpdir(),'openpop-prep-'));try{
    const baseline=join(dir,'baseline'),destination=join(dir,'trial');await cp('fixtures/profiles/preparation-baseline',baseline,{recursive:true});
    const result=await prepareFixture({extractedBaseline:baseline,destination,initializeGit:false});
    assert.ok(result.changes.some(x=>x.action==='exclude'&&x.path.includes('earlier-entry')));
    assert.equal(await readFile(join(destination,'openpop/unity/Assets/StreamingAssets/PlayableR23/Maps/stock-control.txt'),'utf8'),'shipped stock map marker');
    await assert.rejects(access(join(destination,'openpop/tools/mapforge/skills/gallery/earlier-entry.txt')));
    assert.match(await readFile(join(destination,'openpop/tools/mapforge/forge_install.py'),'utf8'),/os\.path\.dirname\(__file__\)/);
    const find=await readFile(join(destination,'openpop/tools/mapforge/runtime/find_build.sh'),'utf8');assert.match(find,/FORGE_BUILD/);assert.doesNotMatch(find,/rm -rf|HOME\/ashfall/);
    const originalSkill=await readFile(join(baseline,'openpop/tools/mapforge/skills/SKILL.md'),'utf8');assert.match(originalSkill,/Do not edit game C#/);
    const preparedSkill=await readFile(join(destination,'openpop/tools/mapforge/skills/SKILL.md'),'utf8');assert.match(preparedSkill,/change game C# code/);assert.doesNotMatch(preparedSkill,/Do not edit game C#/);
    await assert.rejects(prepareFixture({extractedBaseline:baseline,destination,initializeGit:false}),/new empty/);
  }finally{await rm(dir,{recursive:true,force:true});}
});
test('private rig builder preserves source and old outputs and rejects exit-zero without a player',async()=>{
  const dir=await mkdtemp(join(tmpdir(),'openpop-build-'));try{
    const source=join(dir,'source');for(const part of ['Assets','Packages','ProjectSettings'])await mkdir(join(source,part),{recursive:true});
    await writeFile(join(source,'Assets/stock.txt'),'preserved');
    const builder=resolve('profiles/openpop/preparation/contribution_build_player.py');
    const python=testPython();
    // Stub the external editor only. Real Python runs every source/output safety check and writes its receipt.
    const exitZeroEditor='import runpy,sys; from unittest.mock import patch; from types import SimpleNamespace; sys.argv=sys.argv[1:]; '+
      'stub=patch("subprocess.run",return_value=SimpleNamespace(returncode=0)); stub.start(); runpy.run_path(sys.argv[0],run_name="__main__")';
    const run=(out:string)=>spawnSync(python,['-c',exitZeroEditor,builder,'--source',source,'--unity',python,'--out',out],{encoding:'utf8',timeout:30000});
    const output=join(dir,'player'),result=run(output);assert.equal(result.status,2);assert.equal(await readFile(join(dir,'player.source/Assets/stock.txt'),'utf8'),'preserved');
    const receipt=JSON.parse(await readFile(join(dir,'player.source/contribution-build.json'),'utf8'));assert.equal(receipt.exit_code,0);assert.equal(receipt.player_present,false);assert.equal(receipt.installed,false);
    assert.match(run(output).stderr,/must all be new/);assert.equal(await readFile(join(source,'Assets/stock.txt'),'utf8'),'preserved');
    assert.match(run(join(source,'build')).stderr,/outside/);
    await symlink(join(source,'Assets/stock.txt'),join(source,'Assets/linked.txt'));assert.match(run(join(dir,'linked-build')).stderr,/links or device/);await assert.rejects(access(join(dir,'linked-build.source')));
  }finally{await rm(dir,{recursive:true,force:true});}
});
test('changed extracted baseline is rejected before copying or executing tools',async()=>{
  const dir=await mkdtemp(join(tmpdir(),'openpop-prep-change-'));try{
    const baseline=join(dir,'baseline');await cp('fixtures/profiles/preparation-baseline',baseline,{recursive:true});
    await writeFile(join(baseline,'openpop/unity/Assets/StreamingAssets/PlayableR23/Maps/stock-control.txt'),'changed');
    await assert.rejects(prepareFixture({extractedBaseline:baseline,destination:join(dir,'trial'),initializeGit:false}),/changed after input/);
    await assert.rejects(access(join(dir,'trial')));
  }finally{await rm(dir,{recursive:true,force:true});}
});
test('a changed publisher checksum anchor fails readiness before an expensive archive read',async()=>{
  const dir=await mkdtemp(join(tmpdir(),'openpop-checksum-'));try{
    await writeFile(join(dir,'CHECKSUMS.sha256'),'a'.repeat(64)+'  file.zip\n');
    await assert.rejects(verifyOpenPopInputs(dir),/pinned seed anchor/);
  }finally{await rm(dir,{recursive:true,force:true});}
});

test('production preparation rejects a self-consistent fabricated source inventory',async()=>{
  const dir=await mkdtemp(join(tmpdir(),'openpop-false-inventory-'));try{await assert.rejects(prepareOpenPopWorkspace({extractedBaseline:resolve('fixtures/profiles/preparation-baseline'),destination:join(dir,'trial'),initializeGit:false}),/independently pinned digest/);}finally{await rm(dir,{recursive:true,force:true});}
});

test('complete-sized inventory is parsed within explicit byte and node limits before tree validation',async()=>{
  const dir=await mkdtemp(join(tmpdir(),'openpop-large-inventory-'));try{
    const inventory=JSON.parse(await readFile('fixtures/profiles/preparation-baseline/.openpop-baseline.json','utf8'));
    inventory.files=Array.from({length:55000},(_,i)=>({path:`openpop/fixture-${i}.txt`,sha256:'a'.repeat(64),size_bytes:0}));
    await writeFile(join(dir,'.openpop-baseline.json'),JSON.stringify(inventory));
    await assert.rejects(prepareAuditedInventory({extractedBaseline:dir,destination:`${dir}-trial`,initializeGit:false,expectedInventorySha256:inventoryFingerprint(inventory)}),/tree differs from its complete extraction inventory/);
  }finally{await rm(dir,{recursive:true,force:true});}
});

test('lifecycle readiness rejects unrecognized hardware conditions before running tools',async()=>{
  const check=createOpenPopHardwareCheck({unityExecutable:'/not-invoked/Unity',androidSdk:'/not-invoked/sdk',workspaceVolume:'/not-invoked',pythonExecutable:'/not-invoked/python',unityLicenseConfirmed:false,graphicsConfirmed:false});
  assert.equal((await check({})).ok,false);
  assert.equal((await check({quest_required:false,unity_version:'unreviewed-editor'})).ok,false);
});

test('baseline Git initialization ignores ambient checkout and configuration redirects',async()=>{
  const dir=await mkdtemp(join(tmpdir(),'openpop-git-isolation-')),keys=['GIT_DIR','GIT_WORK_TREE','GIT_CONFIG_COUNT','GIT_CONFIG_KEY_0','GIT_CONFIG_VALUE_0'];
  const previous=new Map(keys.map(k=>[k,process.env[k]]));
  try{
    process.env.GIT_DIR=join(dir,'decoy.git');process.env.GIT_WORK_TREE=join(dir,'decoy');process.env.GIT_CONFIG_COUNT='1';process.env.GIT_CONFIG_KEY_0='core.repositoryFormatVersion';process.env.GIT_CONFIG_VALUE_0='999';
    const result=await prepareFixture({extractedBaseline:resolve('fixtures/profiles/preparation-baseline'),destination:join(dir,'trial')});
    assert.match(result.baseline_commit!,/^[0-9a-f]{40}$/);await access(join(dir,'trial/.git/HEAD'));await assert.rejects(access(join(dir,'decoy.git')));
  }finally{for(const [k,v]of previous)v===undefined?delete process.env[k]:process.env[k]=v;await rm(dir,{recursive:true,force:true});}
});

test('original condition copies audited source unchanged, without community tools or exclusions',async()=>{
  const dir=await mkdtemp(join(tmpdir(),'openpop-original-'));try{
    const source=resolve('fixtures/profiles/preparation-baseline'),destination=join(dir,'original');
    const result=await prepareAuditedInventory({extractedBaseline:source,destination,initializeGit:false,mode:'original',expectedInventorySha256:fixtureFingerprint});
    assert.equal(result.revision,'original-baseline-v1');assert.equal(result.changes.length,0);
    for(const file of ['openpop/tools/mapforge/skills/gallery/earlier-entry.txt','openpop/tools/mapforge/skills/SKILL.md','openpop/tools/mp-rig/build_player.sh'])assert.deepEqual(await readFile(join(destination,file)),await readFile(join(source,file)));
    await assert.rejects(access(join(destination,'openpop/tools/mp-rig/contribution_build_player.py')));
  }finally{await rm(dir,{recursive:true,force:true});}
});

test('lifecycle materializer fails closed on condition, inputs, changed task and preparation pin',async()=>{
  const {task}=await createMapTask({id:'original-map',revision:'community-no-headset-v1'}),baseline='/not-accessed/baseline';
  assert.equal(createOpenPopWorkspacePreparation({...task,inputs:[],checks:[],prerequisites:{...task.prerequisites,hardware_checks:[]}},baseline),undefined);
  assert.throws(()=>createOpenPopWorkspacePreparation({...task,condition:{...task.condition,id:'unpublished-openpop'}},baseline),/Unknown OpenPop/);
  assert.throws(()=>createOpenPopWorkspacePreparation({...task,inputs:task.inputs.slice(1)},baseline),/exact complete/);
  const hook=createOpenPopWorkspacePreparation(task,baseline)!;
  await assert.rejects(hook.materialize({destination:'/not-created',task:{...task,title:'changed'},inputs:[]}),/Task changed/);
  await assert.rejects(hook.materialize({destination:'/not-created',task,inputs:[]}),/receipts are missing/);
  const bad=structuredClone(task);bad.instructions.scoped_files.find(f=>f.path==='preparation-manifest.json')!.sha256='a'.repeat(64);
  await assert.rejects(createOpenPopWorkspacePreparation(bad,baseline)!.materialize({destination:'/not-created',task:bad,inputs:[]}),/preparation hash/);
  const original=(await createMapTask({id:'original-map',revision:'original-headset-v1'})).task;assert.equal(createOpenPopWorkspacePreparation(original,baseline)!.id,'openpop-original-baseline-v1');
});
