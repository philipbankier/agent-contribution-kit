import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile,mkdtemp,mkdir,writeFile,rm} from 'node:fs/promises';
import {writeFileSync,existsSync} from 'node:fs';
import {join,resolve} from 'node:path';
import {tmpdir} from 'node:os';
import {pathToFileURL} from 'node:url';
import {spawnSync} from 'node:child_process';
import {hash} from './fixture.js';
const base=resolve('templates/project/.github');
test('generated workflows pin actions and isolate trusted validation from status writes',async()=>{
 const text=await readFile(join(base,'workflows/contribution-validation.yml'),'utf8');const actions=[...text.matchAll(/\buses: ([^\s]+)/g)].map(m=>m[1]!);assert.equal(actions.length,6);assert.ok(actions.every(a=>/^actions\/[a-z-]+@[a-f0-9]{40}$/.test(a)));assert.equal((text.match(/ref: \$\{\{ github\.sha \}\}/g)??[]).length,2);
 const readonly=text.slice(text.indexOf('  validate:'),text.indexOf('  status:'));assert.ok(!readonly.includes(': write'));const writer=text.slice(text.indexOf('  status:'));assert.ok(writer.includes('statuses: write'));assert.ok(!writer.includes('contents: write'));assert.ok(text.includes('artifact-ids: ${{ needs.validate.outputs.artifact_id }}'));assert.ok(!text.includes('pull_request_target'));assert.ok(!text.includes('head.sha'));assert.ok(!text.includes('npm install'));
 const advisory=await readFile(join(base,'workflows/contribution-notification.yml'),'utf8');assert.ok(advisory.includes('pull_request:'));assert.ok(!advisory.includes('uses:'));assert.ok(!advisory.includes(': write'));
});
test('workflow scripts have valid syntax and static trusted module imports',async()=>{
 for(const file of ['bootstrap.mjs','common.mjs','validate.mjs','status.mjs'])assert.equal(spawnSync(process.execPath,['--check',join(base,'contribute',file)],{encoding:'utf8'}).status,0,file);
 const validator=await readFile(join(base,'contribute/validate.mjs'),'utf8');assert.ok(validator.includes("kitModule('validation/workflow.js')"));assert.ok(validator.includes('validateForWorkflow'));const status=await readFile(join(base,'contribute/status.mjs'),'utf8');assert.ok(status.includes('decision_sha256:decision'));assert.ok(status.includes('report_sha256:report'));assert.ok(status.includes('artifact_id:artifact'));
});
test('bootstrap executes no downloaded code before exact SHA verification and cleans temporary files',async t=>{
 const root=await mkdtemp(join(tmpdir(),'contribute-bootstrap-test-'));t.after(()=>rm(root,{recursive:true,force:true}));await mkdir(join(root,'.github/contribute'),{recursive:true});const path=join(root,'.github/contribute/toolchain.json');const bytes=Buffer.from('synthetic archive fixture');let config={repository:'creator/kit',tag:'v1.2.3',asset:'kit.zip',sha256:hash(bytes)};await writeFile(path,JSON.stringify(config));
 const {bootstrap}=await import(pathToFileURL(join(base,'contribute/bootstrap.mjs')).href) as {bootstrap:(options:{root:string;run:(program:string,args:string[],options:unknown)=>{status:number}})=>Promise<void>};
 const calls:string[][]=[];let temporary='';const run=(program:string,args:string[])=>{calls.push([program,...args]);if(program==='gh'){temporary=args.at(-1)!;writeFileSync(join(temporary,'kit.zip'),bytes);}return{status:0};};
 await bootstrap({root,run});assert.equal(calls[0]![0],'gh');assert.equal(calls[1]![0],'unzip');assert.ok(calls[0]!.includes('v1.2.3'));assert.ok(!existsSync(temporary));
 calls.length=0;config={...config,sha256:'0'.repeat(64)};await writeFile(path,JSON.stringify(config));await assert.rejects(bootstrap({root,run}),/SHA-256 mismatch/);assert.equal(calls.length,1);assert.ok(!existsSync(temporary));
 calls.length=0;await writeFile(path,JSON.stringify({...config,tag:'$(touch stolen)'}));await assert.rejects(bootstrap({root,run}),/exact kit release/);assert.equal(calls.length,0);
});
