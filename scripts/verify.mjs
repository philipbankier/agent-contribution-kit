import { spawnSync } from 'node:child_process';
for (const args of [['node_modules/typescript/bin/tsc','--noEmit'], ['scripts/run-tests.mjs','unit']]) {
  const r=spawnSync(process.execPath,args,{stdio:'inherit'});
  if(r.status!==0) process.exit(r.status??1);
}
process.stdout.write('KIT VERIFICATION PASS\n');
