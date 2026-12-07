import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm, symlink, writeFile, readFile, realpath } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { readBounded, resolveWithin, withFileLock, writeAtomic } from '../../src/shared/io.js';

test('bounded reads and trusted-root resolution refuse oversized files and symlink escape', async () => {
  const temp=await realpath(await mkdtemp(join(tmpdir(),'kit-io-')));
  try {
    await writeFile(join(temp,'file'),'abc');
    assert.equal((await readBounded(join(temp,'file'),3)).toString(),'abc');
    await assert.rejects(readBounded(join(temp,'file'),2),{code:'FILE_LIMIT'});
    await assert.rejects(resolveWithin(temp,'../outside'),{code:'UNSAFE_PATH'});
    await symlink(await realpath(tmpdir()),join(temp,'escape'),process.platform==='win32'?'junction':'dir');
    await assert.rejects(resolveWithin(temp,'escape/file',true),{code:'UNSAFE_PATH'});
    await assert.rejects(readBounded(join(temp,'escape'),1024));
    assert.equal(await resolveWithin(temp,'new/file',true),join(temp,'new','file'));
  } finally { await rm(temp,{recursive:true,force:true}); }
});

test('a concurrent writer cannot take a lock; atomic state is complete after replacement',async()=>{
  const temp=await realpath(await mkdtemp(join(tmpdir(),'kit-lock-')));const lock=join(temp,'lock');
  try {
    await withFileLock(lock,async()=>{
      await assert.rejects(withFileLock(lock,async()=>false),{code:'STATE_LOCKED'});
      await writeAtomic(join(temp,'state.json'),'complete');
    });
    await withFileLock(lock,async()=>assert.equal(await readFile(join(temp,'state.json'),'utf8'),'complete'));
  } finally {await rm(temp,{recursive:true,force:true});}
});
