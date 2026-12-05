// Leaf verification stays independent of unrelated in-flight modules.
// Repository-wide type checking and integration remain root release gates.
import { spawnSync } from 'node:child_process';
import { readdirSync } from 'node:fs';
const mode=process.argv[2]??'unit';
if(mode!=='unit'&&mode!=='large')throw new Error('Choose unit or large artifact verification.');
const build=spawnSync(process.execPath,['node_modules/typescript/bin/tsc','--project','tests/artifacts/tsconfig.json'],{stdio:'inherit'});
if(build.status!==0)process.exit(build.status??1);
const args=mode==='large' ? ['dist/tests/artifacts/large-transfer.js']
  : ['--test',...readdirSync('tests/artifacts').filter(name=>name.endsWith('.test.ts')).sort().map(name=>`dist/tests/artifacts/${name.replace(/\.ts$/,'.js')}`)];
if(mode==='unit'&&args.length===1)throw new Error('No artifact tests found.');
const result=spawnSync(process.execPath,args,{stdio:'inherit'});
if(result.status!==0)process.exit(result.status??1);
if(mode==='unit')process.stdout.write('SUITE artifacts PASS\n');
