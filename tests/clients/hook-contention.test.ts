import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,readdir,readFile,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {captureHook,captureHookFailure,hookDefinition} from '../../src/clients/hooks.js';
import {withFileLock} from '../../src/shared/io.js';

test('recorder waits through a slow live writer without dropping the next native event', async t => {
  const directory=await mkdtemp(join(tmpdir(),'hook-backlog-'));
  t.after(()=>rm(directory,{recursive:true,force:true}));
  let acquired!:()=>void;
  const ready=new Promise<void>(resolve=>{acquired=resolve;});
  const writer=withFileLock(join(directory,'.sequence.lock'),async()=>{
    acquired(); await new Promise(resolve=>setTimeout(resolve,2300));
  });
  await ready;
  const result=await Promise.allSettled([writer,captureHook((async function*(){yield '{"hookEventName":"PreToolUse","toolCall":{"name":"read_file"}}';})(),{CONTRIBUTE_HOOK_DIRECTORY:directory})]);
  assert.equal(result[0]!.status,'fulfilled');
  assert.equal(result[1]!.status,'fulfilled');
  if(result[1]!.status==='fulfilled')assert.deepEqual(result[1]!.value,{decision:'allow'});
  const events=(await readdir(directory)).filter(name=>/^\d{12}-/.test(name));
  assert.equal(events.length,1);
  const event=JSON.parse(await readFile(join(directory,events[0]!),'utf8'));
  assert.equal(event.sequence,0);assert.equal(event.payload.toolCall.name,'read_file');
  // Native hook execution must allow the recorder's bounded backlog wait.
  for(const client of ['codex','claude-code','antigravity-cli'] as const){
    const definition=hookDefinition(client), events=definition[client==='antigravity-cli'?'contribute-recorder':'hooks'] as Record<string,unknown>;
    for(const [event,groups] of Object.entries(events)){
      const timeouts=[...JSON.stringify(groups).matchAll(/"timeout":(\d+)/g)].map(match=>Number(match[1]));
      const expected=client==='codex'&&['Interrupt','SessionEnd'].includes(event)?3:30;
      assert(timeouts.length>0&&timeouts.every(seconds=>seconds===expected));
    }
  }
});


test('terminal-hook contention records failure before the native three-second cap', async t => {
  const directory=await mkdtemp(join(tmpdir(),'terminal-hook-backlog-'));
  t.after(()=>rm(directory,{recursive:true,force:true}));
  let acquired!:()=>void; const ready=new Promise<void>(resolve=>{acquired=resolve;});
  let release!:()=>void; const held=new Promise<void>(resolve=>{release=resolve;});
  const writer=withFileLock(join(directory,'.sequence.lock'),async()=>{acquired();await held;});
  await ready;
  try{
    const started=performance.now();
    await assert.rejects(captureHook((async function*(){yield '{"hook_event_name":"SessionEnd"}';})(),{CONTRIBUTE_HOOK_DIRECTORY:directory}),{code:'STATE_LOCKED'});
    await captureHookFailure({CONTRIBUTE_HOOK_DIRECTORY:directory});
    assert(performance.now()-started<3000,'Failure marker must precede the native shutdown timeout');
    const files=await readdir(directory), markers=files.filter(name=>name.startsWith('failure-'));
    assert.equal(markers.length,1);
    assert.deepEqual(JSON.parse(await readFile(join(directory,markers[0]!),'utf8')),{capture_failed:true});
    assert.equal(files.filter(name=>/^\d{12}-/.test(name)).length,0);
  }finally{release();await writer;}
});
