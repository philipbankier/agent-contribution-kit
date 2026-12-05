// Isolated leaf compilation avoids unrelated concurrent module edits.
// Full repository type checking remains a required parent integration gate.
import {spawnSync} from 'node:child_process';
import {readdirSync} from 'node:fs';
const build=spawnSync(process.execPath,['node_modules/typescript/bin/tsc','--project','tests/github/tsconfig.json'],{stdio:'inherit'});
if(build.status!==0)process.exit(build.status??1);
const files=readdirSync('tests/github').filter(name=>name.endsWith('.test.ts')).sort().map(name=>`dist/tests/github/${name.replace(/\.ts$/,'.js')}`);
if(files.length===0)throw new Error('No GitHub tests found.');
const result=spawnSync(process.execPath,['--test',...files],{stdio:'inherit'});
if(result.status!==0)process.exit(result.status??1);
process.stdout.write('SUITE github PASS\n');
