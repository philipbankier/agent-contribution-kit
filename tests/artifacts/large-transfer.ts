/** Explicit resource test; not part of npm test. Uses ~18 GiB temporary disk and no network/model access. */
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, open, writeFile, readFile, chmod, rm, stat, statfs } from 'node:fs/promises';
import { createReadStream } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createHash } from 'node:crypto';
import { chunkFile, reassembleParts, createArchive, extractArchive, ARTIFACT_LIMITS } from '../../src/artifacts/index.js';
const bytes=4*1024*1024*1024+16*1024*1024;
const temp=await mkdtemp(join(tmpdir(),'kit-large-artifact-'));
const startRss=process.memoryUsage().rss;let peakRss=startRss;
const sample=()=>{peakRss=Math.max(peakRss,process.memoryUsage().rss);};
const timer=setInterval(sample,20);timer.unref();
async function independentlyHash(path:string){const hash=createHash('sha256');for await(const chunk of createReadStream(path))hash.update(chunk);return hash.digest('hex');}
try {
 const disk=await statfs(temp);assert.ok(disk.bavail*disk.bsize>bytes*5,'Need at least 22 GiB temporary space for the explicit large test');
 const source=join(temp,'source');await mkdir(source);const apk=join(source,'synthetic.apk');
 const handle=await open(apk,'wx');await handle.truncate(bytes);
 // Sparse zero bytes plus identifiable boundaries; it is explicitly synthetic, not an installable APK.
 await handle.write(Buffer.from('synthetic fixture'),0,17,0);await handle.write(Buffer.from('tail'),0,4,bytes-4);await handle.close();
 await writeFile(join(source,'source.txt'),'Rebuild fixture only, no game source.\n');await writeFile(join(source,'video.bin'),Buffer.alloc(65536,0x73));
 const expected=await independentlyHash(apk);process.stdout.write(`Large fixture: ${bytes} bytes; independent SHA-256 ${expected}\n`);
 const chunks=join(temp,'chunks');
 await assert.rejects(chunkFile(apk,chunks,{onPart:part=>{sample();if(part.index===1)throw new Error('simulated transfer stop');}}),/simulated transfer stop/);
 const corrupt=join(chunks,'part-000000.bin');await chmod(corrupt,0o600);const corruptHandle=await open(corrupt,'r+');await corruptHandle.write(Buffer.from('corrupt'),0,7,11);await corruptHandle.close();
 const reuse:boolean[]=[];const result=await chunkFile(apk,chunks,{onPart:(_part,reused)=>{reuse.push(reused);sample();}});
 assert.equal(result.sha256,expected);assert.equal(result.size_bytes,bytes);assert.equal(result.parts.length,Math.ceil(bytes/ARTIFACT_LIMITS.partSizeBytes));assert.equal(reuse[0],false);assert.equal(reuse[1],true);
 process.stdout.write(`Chunk resume: ${result.parts.length} parts; corruption repaired and intact part reused.\n`);
 const reconstructed=await reassembleParts(result,join(temp,'reassembled.apk'),{onProgress:sample});assert.equal(reconstructed.sha256,expected);assert.equal(await independentlyHash(reconstructed.path),expected);
 const archive=await createArchive(source,join(temp,'bundle.zip'),{onEntry:sample});assert.ok(archive.size_bytes>0xffffffff);
 process.stdout.write(`ZIP64 archive: ${archive.size_bytes} bytes.\n`);
 const extracted=await extractArchive(archive.path,join(temp,'extracted'),{onEntry:sample});assert.equal((await stat(join(extracted.path,'synthetic.apk'))).size,bytes);assert.equal(await independentlyHash(join(extracted.path,'synthetic.apk')),expected);
 assert.equal(await readFile(join(extracted.path,'source.txt'),'utf8'),'Rebuild fixture only, no game source.\n');
 sample();assert.ok(peakRss-startRss<384*1024*1024,`Peak RSS growth was ${peakRss-startRss}, should stay under 384 MiB for a >4 GiB input`);
 process.stdout.write(`ARTIFACT LARGE PASS bytes=${bytes} parts=${result.parts.length} peak_rss_bytes=${peakRss} rss_growth_bytes=${peakRss-startRss}\n`);
} finally {clearInterval(timer);await rm(temp,{recursive:true,force:true});}
