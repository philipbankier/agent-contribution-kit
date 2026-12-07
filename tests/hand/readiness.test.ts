import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, realpath, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { runHandReadiness, type HandTool } from '../../src/hand/index.js';

/** Synthetic native tool protocol fixture. A passing fixture is not Blender/ffmpeg compatibility evidence. */
const fixture = `const fs=require('node:fs'),path=require('node:path');
const [tool,mode,...args]=process.argv.slice(2);
if(process.env.HAND_SYNTHETIC_SECRET||process.env.GIT_TRACE||process.env.PYTHONPATH)throw new Error('environment leaked');
const version=args.includes('--version')||args.includes('-version');
if(mode==='hang')setInterval(()=>{},1000);
else if(mode==='flood')process.stdout.write('x'.repeat(3*1024*1024));
else if(mode==='fail'){process.stderr.write('synthetic tool failure');process.exitCode=7;}
else if(version)console.log(tool==='blender'?'Blender '+(mode==='old'?'4.5.0':'5.0.1'):tool+' version 7.1.1');
else if(tool==='blender'){
 const root=args.at(-1);if(!args.includes('--factory-startup')||!args.includes('--disable-autoexec'))throw new Error('unsafe startup');
 if(mode!=='no-files'){
 fs.writeFileSync(path.join(root,'control.blend'),'BLENDER-v501fixture');
 const png=Buffer.alloc(40);Buffer.from([137,80,78,71,13,10,26,10]).copy(png);png.write('IHDR',12);png.writeUInt32BE(128,16);png.writeUInt32BE(128,20);fs.writeFileSync(path.join(root,'control.png'),png);
 const glb=Buffer.alloc(24);glb.write('glTF');glb.writeUInt32LE(2,4);glb.writeUInt32LE(24,8);fs.writeFileSync(path.join(root,'control.glb'),glb);
 fs.writeFileSync(path.join(root,'blender-control.json'),JSON.stringify({schema_version:1,blender_version:'5.0.1',engine:'CYCLES',device:'CPU',render_width:128,render_height:128,blend_reopened_meshes:1,glb_reopened_meshes:1,glb_reopened_vertices:mode==='bad-reopen'?0:8}));
 }
}else if(tool==='ffmpeg'){
 if(mode==='remove-source')fs.unlinkSync(path.join(path.dirname(args.at(-1)),'control.blend'));
 const bytes=Buffer.alloc(24);bytes.writeUInt32BE(24);bytes.write('ftyp',4);bytes.write('isom',8);fs.writeFileSync(args.at(-1),bytes);
}else if(tool==='ffprobe')console.log(JSON.stringify({format:{format_name:'mov,mp4,m4a,3gp,3g2,mj2',duration:'1.0'},streams:[{codec_type:'video',codec_name:'mpeg4',width:128,height:128,nb_read_frames:mode==='bad-video'?'0':'4'}]}));
`;
async function setup(t: { after(fn: () => Promise<void>): void }) {
  const root = await realpath(await mkdtemp(join(tmpdir(), 'hand readiness '))); t.after(() => rm(root, { recursive: true, force: true }));
  const script = join(root, 'tool fixture.cjs'); await writeFile(script, fixture);
  const tool = (id: string, mode = 'ok'): HandTool => ({ executable: process.execPath, argvPrefix: [script, id, mode] });
  return { root, tool, options: { directory: join(root, 'control results'), blender: tool('blender'), ffmpeg: tool('ffmpeg'), ffprobe: tool('ffprobe') } };
}
test('authored control success records exact files and versions without inheriting credentials', async t => {
  const f = await setup(t), previous = process.env.HAND_SYNTHETIC_SECRET; process.env.HAND_SYNTHETIC_SECRET = 'synthetic-do-not-return';
  try {
    const report = await runHandReadiness(f.options);
    assert.equal(report.status, 'pass'); assert.equal(report.checks.length, 6); assert(report.checks.every(c => c.status === 'pass'));
    assert.deepEqual(report.tools.map(t => t.version), ['5.0.1', '7.1.1', '7.1.1']);
    assert.equal(report.outputs.length, 6); assert(report.outputs.every(o => /^[a-f0-9]{64}$/.test(o.sha256) && o.size_bytes > 0));
    assert.equal(report.reference_generation, 'requires-separate-scored-client-verification');
    assert.doesNotMatch(JSON.stringify(report), /synthetic-do-not-return/);
    const script = await readFile(join(report.directory, 'control.py'), 'utf8');
    assert.match(script, /open_mainfile/); assert.match(script, /import_scene.gltf/); assert.doesNotMatch(script, /https?:|subprocess|os\.system/);
    assert.equal(JSON.parse(await readFile(join(report.directory, 'readiness.json'), 'utf8')).status, 'pass');
    await assert.rejects(runHandReadiness(f.options), { code: 'EEXIST' });
  } finally { if (previous === undefined) delete process.env.HAND_SYNTHETIC_SECRET; else process.env.HAND_SYNTHETIC_SECRET = previous; }
});
test('missing and old tools safely fail before functional execution', async t => {
  const f = await setup(t);
  const report = await runHandReadiness({ ...f.options, blender: { executable: join(f.root, 'not-installed') }, ffmpeg: f.tool('ffmpeg', 'fail') });
  assert.equal(report.status, 'fail'); assert.equal(report.checks.find(c => c.id === 'save-render-export-reopen')!.status, 'not_run'); assert.deepEqual(report.outputs, []);
  const old = await runHandReadiness({ ...f.options, directory: join(f.root, 'old'), blender: f.tool('blender', 'old') });
  assert.equal(old.checks.find(c => c.id === 'blender-version')!.status, 'fail');
  assert.equal(old.tools.find(t => t.id === 'blender')!.version, '4.5.0');
});
test('zero exit without control artifacts or reopened geometry cannot pass', async t => {
  const f = await setup(t);
  for (const mode of ['no-files', 'bad-reopen']) {
    const report = await runHandReadiness({ ...f.options, directory: join(f.root, mode), blender: f.tool('blender', mode) });
    assert.equal(report.status, 'fail'); assert.equal(report.checks.find(c => c.id === 'save-render-export-reopen')!.status, 'fail');
    assert.equal(report.checks.find(c => c.id === 'encode-mp4')!.status, 'not_run');
  }
});
test('video process success without decoded frames cannot pass', async t => {
  const f = await setup(t), report = await runHandReadiness({ ...f.options, ffprobe: f.tool('ffprobe', 'bad-video') });
  assert.equal(report.status, 'fail'); assert.equal(report.checks.find(c => c.id === 'probe-mp4')!.status, 'fail');
});
test('a required artifact disappearing before final hashing cannot pass', async t => {
  const f = await setup(t), report = await runHandReadiness({ ...f.options, ffmpeg: f.tool('ffmpeg', 'remove-source') });
  assert.equal(report.checks.find(c => c.id === 'probe-mp4')!.status, 'pass');
  assert.equal(report.checks.find(c => c.id === 'hash-control.blend')!.status, 'fail'); assert.equal(report.status, 'fail');
});
test('tool timeout and capture overflow remain bounded failures', { timeout: 15_000 }, async t => {
  const f = await setup(t);
  for (const mode of ['hang', 'flood']) {
    const start = Date.now(), report = await runHandReadiness({ ...f.options, directory: join(f.root, mode), blender: f.tool('blender', mode), timeoutSeconds: 1 });
    assert.equal(report.status, 'fail'); assert(Date.now() - start < 7000); assert.match(report.checks[0]!.detail, mode === 'hang' ? /timed_out/ : /capture_limit/);
  }
});
test('pre-aborted control does not invoke tools', async t => {
  const f = await setup(t), controller = new AbortController(); controller.abort();
  const report = await runHandReadiness({ ...f.options, signal: controller.signal });
  assert.equal(report.status, 'fail'); assert(report.checks.slice(0, 3).every(c => c.detail.includes('aborted'))); assert.deepEqual(report.outputs, []);
});
