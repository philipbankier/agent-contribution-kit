import { spawnSync } from 'node:child_process';
import { readdirSync, existsSync } from 'node:fs';
import { join, relative } from 'node:path';
const suite = process.argv[2] ?? 'unit';
if (!/^[a-z0-9/-]+$/.test(suite) || suite.includes('..')) throw new Error('Invalid test suite');
const build = spawnSync(process.execPath, ['node_modules/typescript/bin/tsc'], { stdio: 'inherit' });
if (build.status !== 0) process.exit(build.status ?? 1);
function walk(dir) {
  if (!existsSync(dir)) return [];
  return readdirSync(dir, {withFileTypes:true}).flatMap(e => e.isDirectory() ? walk(join(dir,e.name)) : [join(dir,e.name)]);
}
const files = walk('dist/tests').filter(p => p.endsWith('.test.js')).filter(p => {
  const r = relative('dist/tests', p).replaceAll('\\','/');
  return suite === 'unit' ? !r.startsWith('integration/') && !r.startsWith('acceptance/live/') : r.startsWith(`${suite}/`);
});
if (!files.length) { process.stderr.write(`No implemented tests for ${suite}; verification cannot pass.\n`); process.exit(1); }
const result = spawnSync(process.execPath, ['--test', ...files], {stdio:'inherit'});
if (result.status !== 0) process.exit(result.status ?? 1);
process.stdout.write(`SUITE ${suite} PASS\n`);
