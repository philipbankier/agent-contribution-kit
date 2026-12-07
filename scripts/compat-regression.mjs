import { spawnSync } from 'node:child_process';
import { selectTestFiles } from './test-files.mjs';
const run = argv => { const result = spawnSync(process.execPath, argv, { stdio: 'inherit' }); if (result.status !== 0) process.exit(result.status ?? 1); };
run(['node_modules/typescript/bin/tsc', '--noEmit']);
const files = selectTestFiles(process.cwd(), 'unit').filter(file => /[\\/]tests[\\/](core|clients|evidence|acceptance[\\/]unit)[\\/]/.test(file));
if (!files.length) throw new Error('No regression files selected');
run(['--test', ...files]);
console.log('COMPAT REGRESSION PASSED');
