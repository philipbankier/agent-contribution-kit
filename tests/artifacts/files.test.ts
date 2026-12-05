import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, writeFile, rm, stat, chmod, symlink, readdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createHash } from 'node:crypto';
import { hashFile, snapshotFile, writeVerifiedFile, chunkFile, reassembleParts, verifyParts } from '../../src/artifacts/index.js';
const hash=(data:Uint8Array|string)=>createHash('sha256').update(data).digest('hex');
async function temp(t:test.TestContext){const p=await mkdtemp(join(tmpdir(),'artifact-test-'));t.after(()=>rm(p,{recursive:true,force:true}));return p;}
const code=(expected:string)=>(error:unknown)=>{assert.equal((error as {code?:string}).code,expected);return true;};

test('streamed snapshot hashes exact bytes, is read-only and cannot overwrite',async t=>{
 const p=await temp(t);const source=join(p,'source');const target=join(p,'sealed');const bytes=Buffer.from('exact\r\nbytes\u0000');await writeFile(source,bytes);
 const result=await snapshotFile(source,target,{expectedSha256:hash(bytes),expectedSizeBytes:bytes.length});
 assert.equal(result.sha256,hash(bytes));assert.deepEqual(await readFile(target),bytes);assert.equal((await stat(target)).mode&0o222,0);
 await assert.rejects(snapshotFile(source,target),code('DESTINATION_EXISTS'));
 await writeFile(source,'later creative edit');assert.deepEqual(await readFile(target),bytes);
});
test('snapshot abort, size limit and source mutation leave no published file',async t=>{
 const p=await temp(t);const source=join(p,'source');await writeFile(source,Buffer.alloc(2*1024*1024,0x5a));
 await assert.rejects(snapshotFile(source,join(p,'too-big'),{maxBytes:2}),code('SIZE_LIMIT'));
 const controller=new AbortController();controller.abort();
 await assert.rejects(snapshotFile(source,join(p,'aborted'),{signal:controller.signal}),code('TRANSFER_INTERRUPTED'));
 let changed=false;
 await assert.rejects(snapshotFile(source,join(p,'mutated'),{onProgress:async()=>{if(!changed){changed=true;await writeFile(source,Buffer.alloc(2*1024*1024,0x41));}}}),code('SOURCE_CHANGED'));
 assert.deepEqual((await readdir(p)).sort(),['source']);
});
test('hashing enforces expected identity and rejects source symlinks',async t=>{
 const p=await temp(t);const source=join(p,'source');await writeFile(source,'known');
 assert.equal((await hashFile(source)).sha256,hash('known'));
 await assert.rejects(hashFile(source,{expectedSha256:hash('different')}),code('INTEGRITY_MISMATCH'));
 if(process.platform!=='win32'){await symlink(source,join(p,'link'));await assert.rejects(hashFile(join(p,'link')),code('UNSAFE_FILE'));}
});
test('provider byte stream enforces actual bytes and digest without trusting length',async t=>{
 const p=await temp(t);
 async function* data(){yield Buffer.from('first');yield Buffer.from('second');}
 const result=await writeVerifiedFile(data(),join(p,'ok'),{expectedSizeBytes:11,expectedSha256:hash('firstsecond')});assert.equal(result.size_bytes,11);
 await assert.rejects(writeVerifiedFile(data(),join(p,'short'),{expectedSizeBytes:10,expectedSha256:hash('firstsecond')}),code('SIZE_LIMIT'));
 await assert.rejects(writeVerifiedFile(data(),join(p,'wrong'),{expectedSizeBytes:11,expectedSha256:hash('wrong')}),code('INTEGRITY_MISMATCH'));
 assert.deepEqual(await readdir(p),['ok']);
});
test('interrupted chunking resumes verified parts, repairs corruption and reconstructs exact bytes',async t=>{
 const p=await temp(t);const source=join(p,'source');const bytes=Buffer.from('abcdefghijklmno');await writeFile(source,bytes);
 const chunks=join(p,'chunks');let interrupted=false;
 await assert.rejects(chunkFile(source,chunks,{partSizeBytes:4,onPart:part=>{if(part.index===1){interrupted=true;throw new Error('simulated interruption');}}}),/simulated interruption/);
 assert.equal(interrupted,true);const first=join(chunks,'part-000000.bin');await chmod(first,0o600);await writeFile(first,'BAD!');
 const reuse:boolean[]=[];const result=await chunkFile(source,chunks,{partSizeBytes:4,onPart:(_part,reused)=>{reuse.push(reused);}});
 assert.deepEqual(reuse,[false,true,false,false]);assert.equal(result.parts.length,4);
 const restored=await reassembleParts(result,join(p,'restored'));assert.equal(restored.sha256,hash(bytes));assert.deepEqual(await readFile(restored.path),bytes);
 await verifyParts(result.parts,{expectedSha256:hash(bytes),expectedSizeBytes:bytes.length});
 const allReused:boolean[]=[];await chunkFile(source,chunks,{partSizeBytes:4,onPart:(_part,reused)=>{allReused.push(reused);}});assert.ok(allReused.every(Boolean));
});
test('chunk journal is bound to immutable source and boundaries; forged journal hashes cannot bless corrupt data',async t=>{
 const p=await temp(t);const source=join(p,'source');await writeFile(source,'0123456789');const chunks=join(p,'chunks');const result=await chunkFile(source,chunks,{partSizeBytes:4});
 await assert.rejects(chunkFile(source,chunks,{partSizeBytes:5}),code('SOURCE_CHANGED'));
 await writeFile(source,'changedbytes');await assert.rejects(chunkFile(source,chunks,{partSizeBytes:4}),code('SOURCE_CHANGED'));
 await chmod(result.parts[0]!.path,0o600);await writeFile(result.parts[0]!.path,'evil');
 await assert.rejects(verifyParts(result.parts),code('INTEGRITY_MISMATCH'));
 await assert.rejects(reassembleParts(result,join(p,'bad')),code('INTEGRITY_MISMATCH'));
 await assert.rejects(stat(join(p,'bad')),{code:'ENOENT'});
});
test('malformed ordering, duplicate paths, over-limit parts and existing destinations fail',async t=>{
 const p=await temp(t);const source=join(p,'source');await writeFile(source,'abcdefgh');
 await assert.rejects(chunkFile(source,join(p,'limit'),{partSizeBytes:1,maxParts:7}),code('PART_LIMIT'));
 const parts=await chunkFile(source,join(p,'chunks'),{partSizeBytes:4});
 await assert.rejects(reassembleParts({...parts,parts:[parts.parts[1]!,parts.parts[0]!]},join(p,'wrong-order')),code('PART_ORDER'));
 await assert.rejects(reassembleParts({...parts,parts:[parts.parts[0]!,{...parts.parts[0]!,index:1}]},join(p,'duplicate')),code('PART_ORDER'));
 await writeFile(join(p,'preserved'),'existing');await assert.rejects(reassembleParts(parts,join(p,'preserved')),code('DESTINATION_EXISTS'));assert.equal(await readFile(join(p,'preserved'),'utf8'),'existing');
});
test('zero byte file has one explicit verifiable empty part',async t=>{
 const p=await temp(t);await writeFile(join(p,'empty'),'');const result=await chunkFile(join(p,'empty'),join(p,'chunks'));
 assert.equal(result.parts.length,1);assert.equal(result.parts[0]!.size_bytes,0);assert.equal(result.sha256,hash(''));
 await reassembleParts(result,join(p,'restored'));assert.equal((await stat(join(p,'restored'))).size,0);
});
test('changed source during packaging cannot be reported as a completed artifact',async t=>{
 const p=await temp(t);const source=join(p,'source');await writeFile(source,'abcdefgh');
 await assert.rejects(chunkFile(source,join(p,'chunks'),{partSizeBytes:4,onPart:async part=>{if(part.index===1)await writeFile(source,'different');}}),code('SOURCE_CHANGED'));
});

test('journal crash leftovers are recovered without deleting unrelated files',async t=>{
 const p=await temp(t);const source=join(p,'source');await writeFile(source,'abcdef');const chunks=join(p,'chunks');
 const {mkdir}=await import('node:fs/promises');await mkdir(chunks);
 const leftover=join(chunks,'.chunks.json.11111111-1111-4111-8111-111111111111.partial');await writeFile(leftover,'partial');
 const result=await chunkFile(source,chunks,{partSizeBytes:3});assert.equal(result.parts.length,2);await assert.rejects(stat(leftover),{code:'ENOENT'});
 await writeFile(join(chunks,'user-note.txt'),'preserve me');await chunkFile(source,chunks,{partSizeBytes:3});assert.equal(await readFile(join(chunks,'user-note.txt'),'utf8'),'preserve me');
});
test('active lock and malformed journal fail closed; part ceiling applies before copying',async t=>{
 const p=await temp(t);const source=join(p,'source');await writeFile(source,'abcdef');const chunks=join(p,'chunks');await chunkFile(source,chunks,{partSizeBytes:3});
 await writeFile(join(chunks,'.chunks.lock'),JSON.stringify({pid:process.pid,nonce:'active'}));await assert.rejects(chunkFile(source,chunks,{partSizeBytes:3}),code('TRANSFER_BUSY'));
 const {unlink}=await import('node:fs/promises');await unlink(join(chunks,'.chunks.lock'));await writeFile(join(chunks,'chunks.json'),'{"schema_version":1,"schema_version":1}');
 await assert.rejects(chunkFile(source,chunks,{partSizeBytes:3}),code('JOURNAL_INVALID'));
 await assert.rejects(chunkFile(source,join(p,'huge-part'),{partSizeBytes:256*1024*1024+1}),code('PART_LIMIT'));
});
test('shared run budget counts every artifact and part',async()=>{
 const {assertArtifactBudget}=await import('../../src/artifacts/index.js');
 assertArtifactBudget([{size_bytes:8,parts:[{},{}]},{size_bytes:2,parts:[{}]}],10);
 assert.throws(()=>assertArtifactBudget([{size_bytes:11,parts:[]}],10),code('SIZE_LIMIT'));
 assert.throws(()=>assertArtifactBudget(Array.from({length:129},()=>({size_bytes:0,parts:[]}))),code('ARTIFACT_LIMIT'));
 assert.throws(()=>assertArtifactBudget([{size_bytes:0,parts:Array(901).fill({})}]),code('PART_LIMIT'));
});

test('a process crash after a saved part resumes through a dead-process lock',async t=>{
 const p=await temp(t);const source=join(p,'source');await writeFile(source,'abcdef');const chunks=join(p,'chunks');
 const {spawnSync}=await import('node:child_process');const {pathToFileURL}=await import('node:url');
 const moduleUrl=pathToFileURL(join(process.cwd(),'dist/src/artifacts/index.js')).href;
 const script=`import {chunkFile} from ${JSON.stringify(moduleUrl)}; await chunkFile(${JSON.stringify(source)},${JSON.stringify(chunks)},{partSizeBytes:3,onPart:()=>process.exit(77)});`;
 const child=spawnSync(process.execPath,['--input-type=module','-e',script],{encoding:'utf8'});assert.equal(child.status,77,child.stderr);
 const reused:boolean[]=[];const result=await chunkFile(source,chunks,{partSizeBytes:3,onPart:(_part,reuse)=>{reused.push(reuse);}});
 assert.deepEqual(reused,[true,false]);assert.equal(result.sha256,hash('abcdef'));await assert.rejects(stat(join(chunks,'.chunks.lock')),{code:'ENOENT'});await assert.rejects(stat(join(chunks,'.chunks.recover')),{code:'ENOENT'});
});

test('forged completed-part digest in a canonical journal is rechecked against source bytes',async t=>{
 const p=await temp(t);const source=join(p,'source');await writeFile(source,'0123456789');const directory=join(p,'chunks');const original=await chunkFile(source,directory,{partSizeBytes:4});
 const first=original.parts[0]!;await chmod(first.path,0o600);await writeFile(first.path,'evil');
 const journal=join(directory,'chunks.json');const bytes=await readFile(journal,'utf8');await writeFile(journal,bytes.replace(`"sha256": "${first.sha256}"`,`"sha256": "${hash('evil')}"`));
 const reused:boolean[]=[];const corrected=await chunkFile(source,directory,{partSizeBytes:4,onPart:(_part,reuse)=>{reused.push(reuse);}});
 assert.equal(reused[0],false);assert.equal(corrected.parts[0]!.sha256,hash('0123'));assert.equal(await readFile(first.path,'utf8'),'0123');
});
