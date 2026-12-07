import test from 'node:test';
import assert from 'node:assert/strict';
import { access,cp,mkdtemp,readFile,rm,writeFile,symlink } from 'node:fs/promises';
import { join,resolve } from 'node:path';
import { tmpdir } from 'node:os';
import { spawnSync } from 'node:child_process';
import { inspectForgeRegistration,forgeFormatCommand,interpretForgeFormatReport } from '../../src/profiles/openpop/forge.js';
import { bytesHash } from '../../src/profiles/openpop/files.js';
import {testPython} from './python.js';

test('FORGE seal and registration require matching index, geometry, environment and gameplay bytes',async()=>{
  const dir=await mkdtemp(join(tmpdir(),'forge-seal-'));try{
    await cp('fixtures/profiles/forge-maps',dir,{recursive:true});
    const result=await inspectForgeRegistration(dir,'forge:fixture-floor');assert.equal(result.files.length,3);
    const path=join(dir,'forge-fixture-floor/gameplay.json'),original=await readFile(path);await writeFile(path,'{}');await assert.rejects(inspectForgeRegistration(dir,'forge:fixture-floor'),/Sealed/);await writeFile(path,original);
    const index=JSON.parse(await readFile(join(dir,'forge-index.json'),'utf8'));index.maps.push(index.maps[0]);await writeFile(join(dir,'forge-index.json'),JSON.stringify(index));await assert.rejects(inspectForgeRegistration(dir,'forge:fixture-floor'),/exactly one/);
    index.maps.pop();await writeFile(join(dir,'forge-index.json'),JSON.stringify(index));
    const mp=join(dir,'forge-fixture-floor/map.json'),map=JSON.parse(await readFile(mp,'utf8'));map.materials[0].color='../secret.png';const raw=JSON.stringify(map);await writeFile(mp,raw);index.maps[0].manifestSha256=bytesHash(raw);await writeFile(join(dir,'forge-index.json'),JSON.stringify(index));await assert.rejects(inspectForgeRegistration(dir,'forge:fixture-floor'),/path/i);
  }finally{await rm(dir,{recursive:true,force:true});}
});
test('trusted format worker checks real format rules on Unix, refuses Windows explicitly, and rejects modified checker code',async()=>{
  const dir=await mkdtemp(join(tmpdir(),'forge-format-'));try{
    const tools=join(dir,'tools'),map=join(dir,'map');await cp('fixtures/profiles/trusted-format-tools',tools,{recursive:true});await cp('fixtures/profiles/forge-maps/forge-fixture-floor',map,{recursive:true});
    const python=testPython();
    const run=async(name:string)=>{const command=forgeFormatCommand({python,trustedTools:tools,mapDirectory:map,output:join(dir,`${name}.json`)});return spawnSync(command.executable,command.argv,{cwd:command.cwd,encoding:'utf8',timeout:30000});};
    const clean=await run('clean');
    if(process.platform==='win32'){
      assert.equal(clean.status,2,clean.stderr);assert.match(clean.stderr,/FORGE_PLATFORM_UNSUPPORTED.*POSIX fcntl/);assert.match(clean.stderr,/No format check was performed/);await assert.rejects(access(join(dir,'clean.json')));
      assert.equal(interpretForgeFormatReport(clean.status,null).status,'inconclusive');
    }else{
      assert.equal(clean.status,0,clean.stderr);assert.equal(interpretForgeFormatReport(clean.status,JSON.parse(await readFile(join(dir,'clean.json'),'utf8'))).status,'pass');
      const geometry=await readFile(join(map,'geometry.bytes'));geometry.writeInt32LE(99,8);await writeFile(join(map,'geometry.bytes'),geometry);
      const bad=await run('bad');assert.equal(bad.status,1);const report=JSON.parse(await readFile(join(dir,'bad.json'),'utf8'));assert.match(report.errors.join(' '),/material index/);assert.equal(interpretForgeFormatReport(0,report).status,'fail');
    }
    await writeFile(join(tools,'forge_install.py'),'raise RuntimeError("candidate must never execute")');const modified=await run('modified');assert.notEqual(modified.status,0);assert.match(modified.stderr,/differs from the pinned/);assert.doesNotMatch(modified.stderr,/RuntimeError: candidate/);
    assert.doesNotMatch(modified.stderr,/FORGE_PLATFORM_UNSUPPORTED/);await assert.rejects(access(join(dir,'modified.json')));
  }finally{await rm(dir,{recursive:true,force:true});}
});
