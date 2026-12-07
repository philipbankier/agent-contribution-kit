import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, writeFile, rm, realpath } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { tmpdir } from 'node:os';
import { pathToFileURL } from 'node:url';
import { spawnSync } from 'node:child_process';

test('live audit binds the actual clean checkout and ignores inherited Git redirection', async t => {
  const directory = await realpath(await mkdtemp(join(tmpdir(), 'audit checkout '))); t.after(() => rm(directory, { recursive: true, force: true }));
  const { assertCheckoutIdentity } = await import(pathToFileURL(resolve('scripts/checkout-identity.mjs')).href);
  const git = (...args: string[]) => {
    const r = spawnSync('git', args, { cwd: directory, encoding: 'utf8', env: Object.fromEntries(Object.entries(process.env).filter(([key]) => !key.startsWith('GIT_'))) });
    assert.equal(r.status, 0, r.stderr); return r.stdout.trim();
  };
  git('init'); await writeFile(join(directory, 'source.txt'), 'reviewed source\n'); git('add', 'source.txt');
  git('-c', 'user.name=Test', '-c', 'user.email=test@example.invalid', '-c', `core.hooksPath=${directory}`, '-c', 'commit.gpgsign=false', 'commit', '-m', 'fixture');
  const head = git('rev-parse', 'HEAD');
  assert.doesNotThrow(() => assertCheckoutIdentity(directory, head));
  assert.throws(() => assertCheckoutIdentity(directory, '0'.repeat(40)), /differs/);
  const old = process.env.GIT_DIR; process.env.GIT_DIR = join(directory, 'wrong-repository');
  try { assert.doesNotThrow(() => assertCheckoutIdentity(directory, head)); }
  finally { if (old === undefined) delete process.env.GIT_DIR; else process.env.GIT_DIR = old; }
  await writeFile(join(directory, 'source.txt'), 'changed source\n');
  assert.throws(() => assertCheckoutIdentity(directory, head), /not clean/);
  await writeFile(join(directory, 'source.txt'), 'reviewed source\n'); await writeFile(join(directory, 'untracked.ts'), 'different implementation');
  assert.throws(() => assertCheckoutIdentity(directory, head), /not clean/);
});
