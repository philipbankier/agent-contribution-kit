// Only this trusted default-branch file runs before the checksum-pinned kit is loaded.
import { mkdtemp,stat,rm,access } from 'node:fs/promises';
import { createReadStream } from 'node:fs';
import { createHash } from 'node:crypto';
import { join,resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { tmpdir } from 'node:os';
import { spawnSync } from 'node:child_process';
import { boundedFile } from './common.mjs';
export async function bootstrap({root=process.cwd(),run=spawnSync}={}){
 const config=JSON.parse((await boundedFile(join(root,'.github/contribute/toolchain.json'),16384)).toString('utf8'));
 if(Object.keys(config).sort().join(',')!=='asset,repository,sha256,tag'||!/^[a-z\d-]+\/[a-z\d_.-]+$/i.test(config.repository)||!/^v?[a-z\d][a-z\d_.-]{0,99}$/i.test(config.tag)||!/^[a-z\d][a-z\d_.-]*\.zip$/i.test(config.asset)||!/^[a-f0-9]{64}$/.test(config.sha256))throw new Error('Creator setup must supply an exact kit release and SHA-256.');
 const destination=join(root,'.contribute-tool');let exists=false;try{await access(destination);exists=true;}catch{}
 if(exists)throw new Error('The tool destination must be fresh.');
 const temp=await mkdtemp(join(tmpdir(),'contribute-bootstrap-'));
 try{
  const download=run('gh',['release','download',config.tag,'--repo',config.repository,'--pattern',config.asset,'--dir',temp],{stdio:'inherit',cwd:root,timeout:600000});
  if(download.status!==0)throw new Error('Pinned kit download failed.');
  const archive=join(temp,config.asset),info=await stat(archive);if(!info.isFile()||info.size>128*1024*1024)throw new Error('Pinned kit archive exceeds bootstrap limit.');
  const hash=createHash('sha256');for await(const bytes of createReadStream(archive))hash.update(bytes);
  if(hash.digest('hex')!==config.sha256)throw new Error('Pinned kit SHA-256 mismatch.');
  const unpack=run('unzip',['-q',archive,'-d',destination],{stdio:'inherit',cwd:root,timeout:120000});
  if(unpack.status!==0)throw new Error('Pinned kit extraction failed.');
 }finally{await rm(temp,{recursive:true,force:true});}
}
if(process.argv[1]&&resolve(process.argv[1])===fileURLToPath(import.meta.url))await bootstrap();
