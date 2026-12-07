import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, readdir, rm, readFile, realpath } from 'node:fs/promises';
import { createWriteStream } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { spawnSync } from 'node:child_process';
import { pipeline } from 'node:stream/promises';
import yauzl from 'yauzl';
import { createHash } from 'node:crypto';

test('missing mandatory release payload refuses publication before writing an archive', async t => {
  const temp = await realpath(await mkdtemp(join(tmpdir(), 'kit missing release '))); t.after(() => rm(temp, { recursive: true, force: true }));
  await import('node:fs/promises').then(fs => fs.copyFile('package.json', join(temp, 'package.json')));
  const script = join(process.cwd(), 'scripts/release.mjs');
  const result = spawnSync(process.execPath, [script, '--skip-build', '--out', join(temp, 'release')], { cwd: temp, encoding: 'utf8' });
  assert.notEqual(result.status, 0); assert.match(result.stderr, /Required release payload is missing: dist\/src/);
  await assert.rejects(readdir(join(temp, 'release')), { code: 'ENOENT' });
});

test('release archive runs offline outside the source checkout with bundled runtime dependencies', async () => {
  const temp=await realpath(await mkdtemp(join(tmpdir(),'kit offline ')));
  try {
    const r=spawnSync(process.execPath,['scripts/release.mjs','--skip-build','--out',join(temp,'release')],{encoding:'utf8'});
    assert.equal(r.status,0,r.stderr);
    const name=(await readdir(join(temp,'release'))).find(n=>n.endsWith('.zip'))!;
    const archive=join(temp,'release',name);
    const checksum=(await readFile(`${archive}.sha256`,'utf8')).split(' ')[0];
    assert.equal(createHash('sha256').update(await readFile(archive)).digest('hex'),checksum);
    const unpack=join(temp,'offline');await mkdir(unpack);
    await new Promise<void>((resolve,reject)=>yauzl.open(archive,{lazyEntries:true},(error,zip)=>{
      if(error||!zip){reject(error);return;}
      zip.on('error',reject);zip.on('end',resolve);
      zip.on('entry',(entry:yauzl.Entry)=>{
        (async()=>{
          assert.ok(!entry.fileName.includes('..')&&!entry.fileName.startsWith('/'));
          const dest=join(unpack,entry.fileName);await mkdir(dirname(dest),{recursive:true});
          await new Promise<void>((done,fail)=>zip.openReadStream(entry,(err,stream)=>{
            if(err||!stream){fail(err);return;}
            pipeline(stream,createWriteStream(dest,{flags:'wx'})).then(()=>done(),fail);
          }));zip.readEntry();
        })().catch(reject);
      });zip.readEntry();
    }));
    const smoke=spawnSync(process.execPath,[join(unpack,'dist/src/cli.js'),'--help'],{cwd:unpack,encoding:'utf8',env:{PATH:'',HOME:temp,USERPROFILE:temp}});
    assert.equal(smoke.status,0,smoke.stderr);assert.match(smoke.stdout,/Contribute recorded/);
    assert.match(await readFile(join(unpack,'HANDOFF.md'),'utf8'),/release-manifest\.json/);
    assert.deepEqual(await readFile(join(unpack,'THIRD_PARTY_NOTICES.md')),await readFile('THIRD_PARTY_NOTICES.md'));
    const report=JSON.parse(await readFile(join(unpack,'docs/battle-report.template.json'),'utf8'));
    assert.deepEqual(report.tests.map((test:{id:string})=>test.id),Array.from({length:12},(_,i)=>`BT${String(i+1).padStart(2,'0')}`));
    assert(report.tests.every((test:{result:string;rescue_count:unknown})=>test.result==='not_run'&&test.rescue_count===null));
    assert.equal(report.release_certified,false);
    assert.equal(JSON.parse(await readFile(join(unpack,'fixtures/clients/live-verification.json'),'utf8')).release_certified,false);
    assert.deepEqual((await readdir(join(unpack,'fixtures/profiles'))).sort(),['native-verification.json','original-character-measurements.json','selected-character-pilot.json']);
    const examples=spawnSync(process.execPath,['--input-type=module','-e',"import {readFile} from 'node:fs/promises'; import {parseRecord,sha256Bytes} from './dist/src/contracts/index.js'; for(const name of ['starter','hand']){const dir='examples/'+name; const p=parseRecord('project',await readFile(dir+'/project.json'));for(const path of p.tasks){const t=parseRecord('task',await readFile(dir+'/'+path));const seed=await readFile(dir+'/'+path.replace('task.json','seed.txt'));if(sha256Bytes(seed)!==t.seed.sha256)throw Error('Example seed changed');}} console.log('BUNDLED_EXAMPLES_VALID');"],{cwd:unpack,encoding:'utf8',env:{PATH:'',HOME:temp,USERPROFILE:temp}});
    assert.equal(examples.status,0,examples.stderr);assert.match(examples.stdout,/BUNDLED_EXAMPLES_VALID/);
  } finally {await rm(temp,{recursive:true,force:true});}
});
