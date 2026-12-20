import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readdir, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { spawnSync } from 'node:child_process';
import { extractArchive } from '../../src/artifacts/index.js';

test('offline release contains the SVG worker, WASM and fallback font and renders outside the checkout', async t => {
  const root = await mkdtemp(join(tmpdir(), 'svg-release-')); t.after(() => rm(root, { recursive: true, force: true }));
  const out = join(root, 'release');
  const build = spawnSync(process.execPath, ['scripts/release.mjs', '--skip-build', '--out', out], { encoding: 'utf8', timeout: 120_000 });
  assert.equal(build.status, 0, build.stderr);
  const name = (await readdir(out)).find(name => name.endsWith('.zip'))!;
  const extracted = join(root, 'standalone');
  await extractArchive(join(out, name), extracted, { maxArchiveBytes: 128 * 1024 ** 2, maxExpandedBytes: 512 * 1024 ** 2, maxEntries: 100_000 });
  const smoke = spawnSync(process.execPath, ['--input-type=module', '-e', `
    import {renderSvgPreview} from './dist/src/site/svg-preview.js';
    globalThis.fetch=async()=>{throw Error('Network prohibited');};
    const result=await renderSvgPreview(Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="100" height="60"><rect width="100" height="60" fill="green"/><text x="2" y="30">Offline</text></svg>'));
    if(result.width!==100||result.height!==60||result.png.length<200)throw Error('Invalid preview');
    console.log('OFFLINE_SVG_PNG_VERIFIED');
  `], { cwd: extracted, env: { PATH: '', NODE_PATH: '' }, encoding: 'utf8', timeout: 20_000 });
  assert.equal(smoke.status, 0, smoke.stdout + smoke.stderr); assert.match(smoke.stdout, /OFFLINE_SVG_PNG_VERIFIED/);
});
