import { spawnSync } from 'node:child_process';
import { createReadStream, createWriteStream } from 'node:fs';
import { cp, mkdir, readFile, readdir, stat, writeFile, mkdtemp, rm } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';
import { createHash } from 'node:crypto';
import { pipeline } from 'node:stream/promises';
import yazl from 'yazl';

export async function buildRelease(out, build = true) {
  if (build) {
    const r=spawnSync(process.execPath,['node_modules/typescript/bin/tsc'],{stdio:'inherit'});
    if(r.status!==0) throw new Error('Build failed');
  }
  const manifest=JSON.parse(await readFile('package.json','utf8'));
  const temp=await mkdtemp(join(tmpdir(),'contribute-release-'));
  try {
    for(const item of ['dist/src','schemas','templates','profiles','skills','examples','docs','README.md','HANDOFF.md','THIRD_PARTY_NOTICES.md','package.json','package-lock.json',
      'fixtures/clients/live-verification.json','fixtures/profiles/native-verification.json','fixtures/profiles/original-character-measurements.json','fixtures/profiles/selected-character-pilot.json']) {
      try { await stat(item); } catch { throw new Error(`Required release payload is missing: ${item}`); }
      await cp(item,join(temp,item),{recursive:true,dereference:false});
    }
    // Local review archives may precede the owner's license choice. Once one is
    // present, preserve it; public readiness separately requires that choice.
    try { await cp('LICENSE', join(temp, 'LICENSE')); } catch (error) { if (error.code !== 'ENOENT') throw error; }
    for (const entry of ['dist/src/cli.js','HANDOFF.md','THIRD_PARTY_NOTICES.md','docs/battle-report.template.json','docs/hand.md','schemas/v1/project.schema.json','schemas/v1/task.schema.json',
      'skills/contribute-setup/SKILL.md','skills/contribute-join/SKILL.md',
      'schemas/v2/submission.schema.json','schemas/v2/normalized-evidence.schema.json',
      'schemas/v2/validation-report.schema.json','schemas/v2/acceptance-receipt.schema.json',
      'examples/starter/tasks/impossible-sculpture/desktop-v4/task.json',
      'examples/hand/tasks/cagematch-hand/video-required-v4/task.json',
      'examples/hand/tasks/cagematch-hand/original-seed-v4/task.json',
      'profiles/openpop/map/pban-penthouse/original-headset-v1/task.json',
      'profiles/openpop/map/original-map/original-headset-v1/task.json',
      'profiles/openpop/map/pban-penthouse/focused-no-headset-v1/task.json',
      'profiles/openpop/map/original-map/focused-no-headset-v1/task.json',
      'examples/starter/tasks/impossible-sculpture/v1/task.json',
      'examples/starter/tasks/impossible-sculpture/desktop-v3/task.json',
      'examples/starter/tasks/impossible-sculpture/desktop-v2/task.json',
      'examples/hand/tasks/cagematch-hand/original-seed-v3/task.json',
      'examples/hand/tasks/cagematch-hand/original-seed-v2/task.json',
      'examples/hand/tasks/cagematch-hand/video-required-v3/task.json',
      'examples/hand/tasks/cagematch-hand/video-required-v2/task.json',
      'examples/hand/tasks/cagematch-hand/original-seed-v1/task.json',
      'examples/hand/tasks/cagematch-hand/video-required-v1/task.json']) {
      // The directory itself existing does not establish a usable payload.
      if (!(await stat(join(temp,entry))).isFile()) throw new Error(`Required release entry is missing: ${entry}`);
    }
    const npm = process.platform==='win32' ? 'npm.cmd' : 'npm';
    const deps=spawnSync(npm,['ls','--omit=dev','--all','--parseable'],{encoding:'utf8',shell:process.platform==='win32'});
    if(deps.status!==0) throw new Error('Production dependency inventory failed');
    for(const path of deps.stdout.trim().split(/\r?\n/).slice(1)) {
      const relative=path.slice(resolve('.').length+1);
      if(!relative.startsWith('node_modules')) throw new Error('Dependency outside checkout');
      await cp(path,join(temp,relative),{recursive:true,dereference:false});
    }
    await mkdir(out,{recursive:true});
    const name=`agent-contribution-kit-${manifest.version}.zip`;
    const archive=join(out,name);
    const zip=new yazl.ZipFile();
    const writing=pipeline(zip.outputStream,createWriteStream(archive,{flags:'wx'}));
    async function add(dir,prefix='') {
      const entries=await readdir(dir,{withFileTypes:true});
      for(const e of entries.sort((a,b)=>a.name.localeCompare(b.name))) {
        const rel=prefix?`${prefix}/${e.name}`:e.name;
        if(e.isSymbolicLink()) throw new Error('Release contains unexpected symlink');
        if(e.isDirectory()) await add(join(dir,e.name),rel);
        else if(e.isFile()) zip.addFile(join(dir,e.name),rel,{mtime:new Date('2026-01-01T00:00:00Z'),mode:rel==='dist/src/cli.js'?0o100755:0o100644});
        else throw new Error('Release contains non-regular file');
      }
    }
    await add(temp);zip.end({forceZip64Format:true});await writing;
    const hash=createHash('sha256');for await(const chunk of createReadStream(archive)) hash.update(chunk);
    await writeFile(join(out,`${name}.sha256`),`${hash.digest('hex')}  ${name}\n`);
    return archive;
  } finally { await rm(temp,{recursive:true,force:true}); }
}
if(process.argv[1] && resolve(process.argv[1])===fileURLToPath(import.meta.url)) {
  const index=process.argv.indexOf('--out');
  const archive=await buildRelease(index===-1?'releases':process.argv[index+1],!process.argv.includes('--skip-build'));
  process.stdout.write(`Release archive: ${archive}\n`);
}
