import { spawnSync } from 'node:child_process';
import { selectTestFiles } from './test-files.mjs';
const suite = process.argv[2] ?? 'unit';
if (!/^[a-z0-9/-]+$/.test(suite) || suite.includes('..')) throw new Error('Invalid test suite');
const build = spawnSync(process.execPath, ['node_modules/typescript/bin/tsc'], { stdio: 'inherit' });
if (build.status !== 0) process.exit(build.status ?? 1);
const files = selectTestFiles(process.cwd(), suite);
if (!files.length) { process.stderr.write(`No implemented tests for ${suite}; verification cannot pass.\n`); process.exit(1); }
const result = spawnSync(process.execPath, ['--test', ...files], {stdio:'inherit'});
if (result.status !== 0) process.exit(result.status ?? 1);
process.stdout.write(`SUITE ${suite} PASS\n`);
