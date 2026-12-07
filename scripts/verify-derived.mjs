import { spawnSync } from 'node:child_process';
import { selectTestFiles } from './test-files.mjs';
const build = spawnSync(process.execPath, ['node_modules/typescript/bin/tsc'], { stdio: 'inherit' });
if (build.status !== 0) process.exit(build.status ?? 1);
for (const suite of ['unit', 'integration']) {
  const files = selectTestFiles(process.cwd(), suite);
  if (!files.length) throw new Error(`No ${suite} verification tests`);
  const result = spawnSync(process.execPath, ['--test', ...files], { stdio: 'inherit' });
  if (result.status !== 0) process.exit(result.status ?? 1);
}
console.log('DERIVED REGRESSION PASS');
