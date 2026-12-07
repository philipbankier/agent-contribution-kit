import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp,mkdir,readFile,writeFile,rm,symlink } from 'node:fs/promises';
import { join,resolve } from 'node:path';
import { tmpdir } from 'node:os';
import { canonicalJson,assertRecord } from '../../src/contracts/index.js';
import { APPEARANCE_ROOT, COMMUNITY_HEADSET_PARAGRAPH, OPENPOP_INPUTS, ORIGINAL_CHARACTERS } from '../../src/profiles/openpop/constants.js';
import { createMapTask, createCharacterTask } from '../../src/profiles/openpop/tasks.js';
import { inspectCharacter,compareCharacter,validateCharacterManifest,validateCharacterChangeBundle,inspectCharacterProposal } from '../../src/profiles/openpop/character.js';
import { parseCharacterMesh } from '../../src/profiles/openpop/mesh.js';
import { inspectPng } from '../../src/profiles/openpop/png.js';
import { interpretCompileReport,interpretMapforgeReport,interpretRigReport,interpretCharacterRigReport,characterRigCommand,questBuildCommand,compileCommand,rigCommand,runProfileCommand } from '../../src/profiles/openpop/map.js';
import { createCaptureRecipe, compareCaptureReceipts, type CaptureReceipt } from '../../src/profiles/openpop/capture.js';
import { bytesHash } from '../../src/profiles/openpop/files.js';
import { POLICY,manifest,mesh,png } from './fixtures.js';
import type { ChangeManifestV1 } from '../../src/contracts/types.js';

test('both map tasks preserve original seeds and change only the published headset paragraph',async()=>{
  for(const id of ['pban-penthouse','original-map'] as const){
    const original=await createMapTask({id,revision:'original-headset-v1'}),community=await createMapTask({id,revision:'community-no-headset-v1'});
    assertRecord('task',original.task);assertRecord('task',community.task);
    for(const result of [original,community])for(const file of result.task.instructions.scoped_files)assert.equal(bytesHash(result.files.get(file.path)!),file.sha256);
    assert.equal(bytesHash(original.files.get('START HERE.txt')!),'4a3559d799e2f2c1d606be5f9c3ef5839c4f7d662137a896e33f9838ccf932c9');
    const parts=original.seed.toString().split('\n\n');const position=parts.findIndex(p=>p.startsWith('You have full development access'));
    assert.notEqual(position,-1);parts[position]=COMMUNITY_HEADSET_PARAGRAPH;assert.equal(community.seed.toString(),parts.join('\n\n'));
    assert.equal(community.task.seed.sha256,bytesHash(community.seed));assert.notEqual(original.task.seed.sha256,community.task.seed.sha256);
    assert.deepEqual(community.task.condition.hardware,[]);assert.deepEqual(original.task.condition.hardware,['quest-3-usb']);
    const guidance=[...community.files.values()].map(x=>x.toString()).join('\n');assert.match(guidance,/change game C# code/);assert.match(guidance,/Previous-entry galleries/);
    assert.equal(community.task.checks.find(x=>x.id==='mapforge-analysis')?.stage,'artifact');
  }
});
test('original catalog and explicit creator selection configure a source-bound improvement task',async()=>{
  assert.equal(ORIGINAL_CHARACTERS.length,24);assert.equal(ORIGINAL_CHARACTERS[22]?.id,'magma_golem');
  const options={targetId:'magma_golem',referenceId:'cinder_scout',brief:'Improve readable material definition.',repository:'creator/game',revision:'skin-v1',baselineDigest:OPENPOP_INPUTS[0]!.sha256,baselineRevision:'openpop-1-0-4',baselineFiles:[{path:`${APPEARANCE_ROOT}/magma_golem.json`,sha256:'a'.repeat(64)}],allowedNewFiles:[],policy:POLICY};
  const result=await createCharacterTask(options);assertRecord('task',result.task);assert.equal(result.task.improvement?.target_id,'magma_golem');assert.match(result.seed.toString(),/Compatible geometry changes/);
  for(const file of result.task.instructions.scoped_files)assert.equal(bytesHash(result.files.get(file.path)!),file.sha256);
  await assert.rejects(createCharacterTask({...options,brief:''}),/Choose a target/);
  await assert.rejects(createCharacterTask({...options,baselineFiles:[{path:`${APPEARANCE_ROOT}/paper_crane.json`,sha256:'a'.repeat(64)}]}),/selected character/);
});
test('character mesh reader accepts both runtime formats and compatible geometry, rejects malformed bodies',()=>{
  for(const compact of [false,true]){
    assert.equal(parseCharacterMesh(mesh({compact}),1,22,POLICY.mesh).parts.length,14);
    assert.equal(parseCharacterMesh(mesh({compact,extraVertex:true}),1,22,POLICY.mesh).total_vertices,56);
    assert.equal(parseCharacterMesh(mesh({compact,duplicate:true}),1,22,POLICY.mesh).parts.length,15);
    assert.throws(()=>parseCharacterMesh(mesh({compact,badIndex:true}),1,22,POLICY.mesh),/missing vertex/);
    assert.throws(()=>parseCharacterMesh(mesh({compact,badMaterial:true}),1,22,POLICY.mesh),/runtime vertex/);
  }
  assert.equal(parseCharacterMesh(mesh({missing:'ChestPlate'}),1,22,POLICY.mesh).parts.length,13);
  assert.throws(()=>parseCharacterMesh(mesh({missing:'ChestPlate'}),1,0,POLICY.mesh),/ChestPlate/);
  assert.throws(()=>parseCharacterMesh(mesh({missing:'LForearm'}),1,22,POLICY.mesh),/LForearm/);
  assert.throws(()=>parseCharacterMesh(mesh().subarray(0,-1),1,22,POLICY.mesh),/truncated/);
  assert.throws(()=>parseCharacterMesh(Buffer.concat([mesh(),Buffer.from([0])]),1,22,POLICY.mesh),/trailing/);
  assert.throws(()=>parseCharacterMesh(mesh(),1,22,{...POLICY.mesh,max_total_vertices:20}),/budgets/);
});
test('PNG structural decoder enforces real data, checksums, dimensions and published budgets',()=>{
  assert.deepEqual(inspectPng(png(),POLICY.texture),{width:2,height:2,bit_depth:8,color_type:6,decoded_rgba_bytes:16,decoded_with_mips_bytes:20});
  const corrupt=png();corrupt[corrupt.length-1]=corrupt[corrupt.length-1]!^1;assert.throws(()=>inspectPng(corrupt,POLICY.texture),/checksum/);
  assert.throws(()=>inspectPng(Buffer.from('<html>not an image</html>'),POLICY.texture),/PNG/);
  assert.throws(()=>inspectPng(png(128,1),POLICY.texture),/dimensions/);
  assert.throws(()=>inspectPng(png().subarray(0,-12),POLICY.texture),/end marker/);
});
test('character inspection loads matching references, permits texture/geometry change but preserves alignment',async()=>{
  const dir=await mkdtemp(join(tmpdir(),'profile-character-'));try{
    await writeFile(join(dir,'magma_golem.json'),JSON.stringify(manifest()));await writeFile(join(dir,'magma_golem.meshbin'),mesh());await writeFile(join(dir,'magma_golem-base.png'),png());
    const before=await inspectCharacter(dir,'magma_golem',POLICY);
    await writeFile(join(dir,'magma_golem.meshbin'),mesh({extraVertex:true}));await writeFile(join(dir,'magma_golem-base.png'),png(2,2,140));
    const after=await inspectCharacter(dir,'magma_golem',POLICY);assert.equal(compareCharacter(before,after,POLICY).geometry_vertices_delta,14);
    assert.throws(()=>compareCharacter(before,after,{...POLICY,allow_geometry:false}),/geometry change/);
    const altered=structuredClone(after);altered.manifest.leftWrist[0]=1;assert.throws(()=>compareCharacter(before,altered,POLICY),/alignment/);
    await rm(join(dir,'magma_golem-base.png'));await assert.rejects(inspectCharacter(dir,'magma_golem',POLICY),/PNG is missing/);
    assert.throws(()=>validateCharacterManifest({...manifest(),sourceIndex:3},'magma_golem',4),/identity/);
  }finally{await rm(dir,{recursive:true,force:true});}
});
test('target-only bundle binds exact baseline and rejects undeclared files, unrelated styles and links',async()=>{
  const dir=await mkdtemp(join(tmpdir(),'profile-proposal-'));try{
    const base=join(dir,'base'),bundle=join(dir,'bundle'),path=`${APPEARANCE_ROOT}/magma_golem-base.png`;await mkdir(join(base,APPEARANCE_ROOT),{recursive:true});await mkdir(bundle);
    const before=png(),after=png(2,2,120);await writeFile(join(base,path),before);await writeFile(join(bundle,'texture.png'),after);
    const changes:ChangeManifestV1={schema_version:1,target_id:'magma_golem',baseline_sha256:'a'.repeat(64),operations:[{operation:'replace',path,before_sha256:bytesHash(before),after_sha256:bytesHash(after),candidate_file:'texture.png'}]};
    const args={bundleRoot:bundle,baselineRoot:base,targetId:'magma_golem',baselineDigest:'a'.repeat(64),manifest:changes,allowedPaths:[path],baselineFiles:[{path,sha256:bytesHash(before)}]};
    assert.equal((await validateCharacterChangeBundle(args)).candidate_files,1);
    await writeFile(join(bundle,'hidden.sh'),'exit 0');await assert.rejects(validateCharacterChangeBundle(args),/undeclared files/);await rm(join(bundle,'hidden.sh'));
    await assert.rejects(validateCharacterChangeBundle({...args,allowedPaths:[]}),/outside/);
    const metadata=`${path}.meta`;await writeFile(join(bundle,'meta'),`guid: ${'c'.repeat(32)}\n`);
    const orphan:ChangeManifestV1={...changes,operations:[{operation:'add',path:metadata,after_sha256:bytesHash(await readFile(join(bundle,'meta'))),candidate_file:'meta'}]};
    await rm(join(bundle,'texture.png'));await assert.rejects(validateCharacterChangeBundle({...args,manifest:orphan,allowedPaths:[metadata]}),/paired asset/);await rm(join(bundle,'meta'));await writeFile(join(bundle,'texture.png'),after);
    const add:ChangeManifestV1={...changes,operations:[{operation:'add',path,after_sha256:bytesHash(after),candidate_file:'texture.png'}]};
    await assert.rejects(validateCharacterChangeBundle({...args,manifest:add,baselineFiles:[]}),/existing source/);
    await writeFile(join(base,path),after);await assert.rejects(validateCharacterChangeBundle(args),/baseline has changed/);await writeFile(join(base,path),before);
    if(process.platform!=='win32'){await rm(join(bundle,'texture.png'));await symlink(join(base,path),join(bundle,'texture.png'));await assert.rejects(validateCharacterChangeBundle(args),/link/);}
  }finally{await rm(dir,{recursive:true,force:true});}
});
test('character proposal reconstructs a complete target-only candidate and preserves original data',async()=>{
  const dir=await mkdtemp(join(tmpdir(),'profile-stage-'));try{
    const baselineRoot=join(dir,'base'),appearance=join(baselineRoot,APPEARANCE_ROOT),bundleRoot=join(dir,'bundle');await mkdir(appearance,{recursive:true});await mkdir(bundleRoot);
    for(const [name,bytes]of [['magma_golem.json',Buffer.from(JSON.stringify(manifest()))],['magma_golem.meshbin',mesh()],['magma_golem-base.png',png()]] as const)await writeFile(join(appearance,name),bytes);
    const original=await inspectCharacter(appearance,'magma_golem',POLICY),baselineFiles=original.files.map(f=>({...f,path:`${APPEARANCE_ROOT}/${f.path}`}));
    const replacement=mesh({extraVertex:true});await writeFile(join(bundleRoot,'new.meshbin'),replacement);const path=`${APPEARANCE_ROOT}/magma_golem.meshbin`;
    const changes:ChangeManifestV1={schema_version:1,target_id:'magma_golem',baseline_sha256:'a'.repeat(64),operations:[{operation:'replace',path,before_sha256:bytesHash(mesh()),after_sha256:bytesHash(replacement),candidate_file:'new.meshbin'}]};
    const options={baselineRoot,bundleRoot,targetId:'magma_golem',baselineDigest:'a'.repeat(64),manifest:changes,allowedPaths:baselineFiles.map(f=>f.path),baselineFiles,destination:join(dir,'candidate'),policy:POLICY};
    const result=await inspectCharacterProposal(options);assert.equal(result.delta.geometry_vertices_delta,14);assert.equal(bytesHash(await readFile(join(appearance,'magma_golem.meshbin'))),bytesHash(mesh()));
    await assert.rejects(inspectCharacterProposal({...options,destination:join(baselineRoot,'..hidden')}),/outside/);
    await assert.rejects(inspectCharacterProposal({...options,destination:join(dir,'missing-pin'),baselineFiles:baselineFiles.filter(f=>!f.path.endsWith('.png'))}),/omits/);
  }finally{await rm(dir,{recursive:true,force:true});}
});
test('added Unity metadata cannot collide with a different baseline asset GUID',async()=>{
  const dir=await mkdtemp(join(tmpdir(),'profile-meta-'));try{
    const baselineRoot=join(dir,'base'),bundleRoot=join(dir,'bundle');await mkdir(join(baselineRoot,APPEARANCE_ROOT),{recursive:true});await mkdir(bundleRoot);
    const guid='d'.repeat(32),meta=Buffer.from(`guid: ${guid}\n`),bytes=png();await writeFile(join(baselineRoot,APPEARANCE_ROOT,'other.png.meta'),meta);await writeFile(join(bundleRoot,'texture.png'),bytes);await writeFile(join(bundleRoot,'texture.png.meta'),meta);
    const path=`${APPEARANCE_ROOT}/magma_golem-new.png`,operations:ChangeManifestV1['operations']=[{operation:'add',path,after_sha256:bytesHash(bytes),candidate_file:'texture.png'},{operation:'add',path:`${path}.meta`,after_sha256:bytesHash(meta),candidate_file:'texture.png.meta'}];
    const options={baselineRoot,bundleRoot,targetId:'magma_golem',baselineDigest:'a'.repeat(64),manifest:{schema_version:1 as const,target_id:'magma_golem',baseline_sha256:'a'.repeat(64),operations},allowedPaths:[path,`${path}.meta`],baselineFiles:[]};
    await assert.rejects(validateCharacterChangeBundle(options),/collides/);
    const unique=Buffer.from(`guid: ${'e'.repeat(32)}\n`);await writeFile(join(bundleRoot,'texture.png.meta'),unique);(operations[1] as {after_sha256:string}).after_sha256=bytesHash(unique);assert.equal((await validateCharacterChangeBundle(options)).candidate_files,2);
  }finally{await rm(dir,{recursive:true,force:true});}
});
test('report semantics never turn exit-zero static failure into success or desktop checks into Quest evidence',()=>{
  assert.equal(interpretMapforgeReport(0,{issues:[{status:'FAIL',text:'bad spawn'}]}).status,'fail');assert.equal(interpretMapforgeReport(0,{issues:[{status:'OK'}]}).status,'pass');assert.equal(interpretMapforgeReport(0,{}).status,'inconclusive');
  const clean={results:[{status:'ok'}],changed_during_check:[],added_during_check:[],configuration_changed_during_check:[]};
  assert.equal(interpretCompileReport(0,clean).status,'pass');assert.equal(interpretCompileReport(2,clean).status,'inconclusive');assert.equal(interpretCompileReport(0,{...clean,results:[{status:'error'}]}).status,'fail');
  const rig=interpretRigReport(0,{mode:'mp',joiners:1,exit:{host:0,join:0}},{roles:{host:{},join:{}},checks:{host:{passed:['second-member','remote-presence','map-entered','movement','weapon-held','local-shots','host-accepted-shots'],failed:[]},join:{passed:['second-member','remote-presence','map-entered','movement','weapon-held','local-shots'],failed:[]}}});assert.equal(rig.status,'pass');assert.match(rig.limitations.join(' '),/Does not prove Quest/);
  assert.equal(interpretRigReport(0,{mode:'mp',joiners:2,exit:{host:0,join:0}},{roles:{host:{},join:{}}}).status,'inconclusive');
  assert.equal(interpretRigReport(0,{mode:'mp',joiners:1,exit:{host:0,join:0}},{roles:{host:{},join:{}}}).status,'inconclusive');
  assert.equal(interpretRigReport(0,{mode:'mp',joiners:1,exit:{host:0,join:0}},{roles:{host:{},join:{}},checks:{host:{passed:['movement'],failed:[]},join:{passed:['movement'],failed:['remote-presence']}}}).status,'fail');
});
test('portable commands require explicit paths, protected package identity and separate disposable execution',async()=>{
  const c=questBuildCommand({unity:'/test/Unity',project:'/workspace/unity',sdk:'/sdk',output:'/out/new/map.apk',packageId:'org.alingold.openpop.trial.r12345',appName:'OpenPop Trial',log:'/out/build.log'});
  assert.ok(c.argv.includes('Ashfall.Editor.Playable.R23PlayableBuild.BuildQuest'));assert.equal(c.argv[c.argv.indexOf('-ashfallCompressGeometry')+1],'true');assert.ok(!c.argv.includes('-ashfallSkipReleaseLint'));assert.ok(!c.argv.some(x=>x.includes('build_release.sh')||x.includes('adb')));assert.equal(c.requires_disposable_worker,true);
  assert.throws(()=>questBuildCommand({unity:'/test/Unity',project:'/workspace/unity',sdk:'/sdk',output:'/out/map.apk',packageId:'org.alingold.openpop',appName:'Map',log:'/out/log'}),/protected/);
  const compile=compileCommand({python:'/bin/python3',kitRoot:'/new path/openpop',unity:'/new editor/Editor/Unity',cache:'/cache',output:'/compile'});assert.ok(compile.argv.includes(resolve('/new path/openpop/unity')));assert.ok(!compile.argv.join(' ').includes('/home/'));
  const isolated=compileCommand({python:'/bin/python3',kitRoot:'/trusted/openpop',project:'/candidate/unity',unity:'/editor/Unity',cache:'/cache',output:'/compile'});assert.equal(isolated.argv[0],resolve('/trusted/openpop/tools/compile_check.py'));assert.equal(isolated.argv[1],resolve('/candidate/unity'));
  const rig=rigCommand({python:'/bin/python3',kitRoot:'/kit',build:'/build',mapId:'forge:test-map',output:'/run',minutes:1});assert.equal(rig.argv[rig.argv.indexOf('--joiners')+1],'1');
  assert.deepEqual(await runProfileCommand(c,{run:async spec=>({observed:spec.implementation_id})}),{observed:'openpop-quest-build-v1'});
});
test('character network checks require real menu-pick and remote-style observations in every phase',()=>{
  const core=['second-member','remote-presence','map-entered','movement','weapon-held','local-shots'],outfits=['outfit-own','outfit-lobby','outfit-warmup','outfit-match'];
  const run={mode:'mp',joiners:1,exit:{host:0,join:0}},summary={roles:{host:{},join:{}},checks:{host:{passed:[...core,...outfits,'host-accepted-shots'],failed:[]},join:{passed:[...core,...outfits],failed:[]}}};
  const rows={host:[{kind:'outfit-pick',detail:'id=magma_golem accepted=True page=0/3'},{kind:'outfit-remote',detail:'actor scene=match loaded=cinder_scout requested=cinder_scout expected=cinder_scout match=True'}],join:[{kind:'outfit-pick',detail:'id=cinder_scout accepted=True page=0/3'},{kind:'outfit-remote',detail:'actor scene=match loaded=magma_golem requested=magma_golem expected=magma_golem match=True'}]};
  assert.equal(interpretCharacterRigReport(0,run,summary,rows,'magma_golem','cinder_scout').status,'pass');
  assert.equal(interpretCharacterRigReport(0,run,summary,{...rows,host:[]},'magma_golem','cinder_scout').status,'inconclusive');
  const missing=structuredClone(summary);missing.checks.join.passed=core;assert.equal(interpretCharacterRigReport(0,run,missing,rows,'magma_golem','cinder_scout').status,'inconclusive');
  const command=characterRigCommand({python:'/bin/python3',kitRoot:'/kit',build:'/build',mapId:'range',output:'/out',minutes:1.5,rendererDeviceIndex:0,targetId:'magma_golem',controlId:'cinder_scout'});assert.ok(command.argv.some(a=>a.includes('-ashfallNetBotOutfit magma_golem')));assert.ok(command.argv.some(a=>a.includes('-force-device-index 0')));
});
test('matched-capture comparison rejects different lighting recipes and incomplete native captures',()=>{
  const recipe=createCaptureRecipe('magma_golem');
  const receipt:CaptureReceipt={schema_version:1,recipe_sha256:bytesHash(canonicalJson(recipe)),target_id:'magma_golem',source_index:22,source_manifest_sha256:'a'.repeat(64),source_mesh_sha256:'b'.repeat(64),harness_sha256:'c'.repeat(64),unity_version:'6000.6.8f1',color_space:'Gamma',build_target:'StandaloneLinux64',renderer:'fixture',graphics_api:'fixture',runtime_errors:[],editor_errors:[],source_files:[{path:'magma_golem.json',sha256:'a'.repeat(64)},{path:'magma_golem.meshbin',sha256:'b'.repeat(64)}],native_executed:true,success:true,preview_loaded:true,remote_loaded:true,gloves_loaded:true,images:recipe.views.map(v=>({view:v.id,path:`${v.id}.png`,sha256:'d'.repeat(64),width:960,height:960})),quest_verified:false,menu_selection_verified:false,error:''};
  assert.equal(compareCaptureReceipts(receipt,receipt,recipe).status,'pass');assert.equal(compareCaptureReceipts(receipt,{...receipt,recipe_sha256:'e'.repeat(64)},recipe).status,'fail');assert.equal(compareCaptureReceipts(receipt,{...receipt,color_space:'Linear'},recipe).status,'fail');assert.equal(compareCaptureReceipts(receipt,{...receipt,gloves_loaded:false},recipe).status,'inconclusive');
  assert.equal(compareCaptureReceipts(receipt,{} as CaptureReceipt,recipe).status,'inconclusive');
  assert.equal(compareCaptureReceipts(receipt,{...receipt,source_files:[...receipt.source_files,receipt.source_files[0]!]},recipe).status,'inconclusive');
  assert.equal(compareCaptureReceipts(receipt,{...receipt,images:[...receipt.images.slice(1),receipt.images[1]!]},recipe).status,'inconclusive');
});
