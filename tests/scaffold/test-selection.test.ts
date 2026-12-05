import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, writeFile, rm } from 'node:fs/promises';
import { join, dirname, resolve } from 'node:path';
import { tmpdir } from 'node:os';
import { pathToFileURL } from 'node:url';

test('deleted compiled tests cannot re-enter portable verification; live worker checks remain explicit', async t => {
  const root = await mkdtemp(join(tmpdir(), 'test-selection-')); t.after(() => rm(root, { recursive: true, force: true }));
  const { selectTestFiles } = await import(pathToFileURL(resolve('scripts/test-files.mjs')).href);
  for (const file of ['tests/scaffold/current.test.ts', 'dist/tests/scaffold/current.test.js', 'dist/tests/scaffold/deleted.test.js', 'tests/worker/live/boundary.test.ts', 'dist/tests/worker/live/boundary.test.js', 'dist/tests/worker/old-boundary.test.js']) { const path = join(root, file); await mkdir(dirname(path), { recursive: true }); await writeFile(path, 'fixture'); }
  assert.deepEqual(selectTestFiles(root, 'unit'), [join(root, 'dist/tests/scaffold/current.test.js')]);
  assert.deepEqual(selectTestFiles(root, 'worker'), [join(root, 'dist/tests/worker/live/boundary.test.js')]);
});
