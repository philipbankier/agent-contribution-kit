import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,readFile,rm,cp,mkdir} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join,relative,resolve} from 'node:path';
import {spawnSync} from 'node:child_process';
import {extractArchive,hashFile} from '../../src/artifacts/index.js';

test('two offline release builds reproduce exact ZIP bytes and run from their bundled dependencies',async t=>{
 const root=await mkdtemp(join(tmpdir(),'ack-release-integration-'));t.after(()=>rm(root,{recursive:true,force:true}));
 // Freeze inputs once: concurrent development must not masquerade as nondeterministic ZIP output.
 const source=join(root,'source');await mkdir(source);
 const verificationFiles=['fixtures/clients/live-verification.json','fixtures/profiles/native-verification.json','fixtures/profiles/original-character-measurements.json','fixtures/profiles/selected-character-pilot.json'];
 for(const path of ['dist/src','schemas','templates','profiles','skills','examples','docs','README.md','HANDOFF.md','THIRD_PARTY_NOTICES.md','package.json','package-lock.json','scripts/release.mjs',...verificationFiles])await cp(path,join(source,path),{recursive:true});
 try { await cp('LICENSE',join(source,'LICENSE')); } catch(error) { if((error as NodeJS.ErrnoException).code!=='ENOENT')throw error; }
 const inventory=spawnSync(process.platform==='win32'?'npm.cmd':'npm',['ls','--omit=dev','--all','--parseable'],{encoding:'utf8',shell:process.platform==='win32'});assert.equal(inventory.status,0,inventory.stderr);
 for(const dependency of inventory.stdout.trim().split(/\r?\n/).slice(1)){const path=relative(resolve('.'),dependency);assert.ok(path.startsWith('node_modules'));await cp(dependency,join(source,path),{recursive:true});}
 const manifest=JSON.parse(await readFile(join(source,'package.json'),'utf8')),name=`agent-contribution-kit-${manifest.version}.zip`;
 for(const directory of ['first','second']){const run=spawnSync(process.execPath,['scripts/release.mjs','--skip-build','--out',join(root,directory)],{cwd:source,encoding:'utf8',timeout:120_000});assert.equal(run.status,0,run.stdout+run.stderr);}
 const first=await hashFile(join(root,'first',name)),second=await hashFile(join(root,'second',name));assert.equal(first.sha256,second.sha256);assert.equal(await readFile(join(root,'first',`${name}.sha256`),'utf8'),`${first.sha256}  ${name}\n`);
 const extracted=join(root,'standalone');await extractArchive(first.path,extracted,{maxArchiveBytes:128*1024**2,maxExpandedBytes:512*1024**2,maxEntries:100_000});
 for(const path of verificationFiles)assert.deepEqual(await readFile(join(extracted,path)),await readFile(join(source,path)));
 const command=spawnSync(process.execPath,[join(extracted,'dist/src/cli.js'),'--help'],{cwd:extracted,encoding:'utf8',timeout:10_000,env:{...process.env,NODE_PATH:'',GH_TOKEN:'',GITHUB_TOKEN:''}});assert.equal(command.status,0,command.stderr);assert.match(command.stdout,/Usage: contribute/);assert.match(command.stdout,/publish-site/);assert.match(command.stdout,/check-package/);
 const contracts=spawnSync(process.execPath,['--input-type=module','-e',"const kit=await import('./dist/src/contracts/index.js'); if(typeof kit.parseRecord!=='function')process.exit(1)"],{cwd:extracted,encoding:'utf8',timeout:10_000,env:{...process.env,NODE_PATH:''}});assert.equal(contracts.status,0,contracts.stderr);
});
