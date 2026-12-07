import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtemp, readFile, realpath, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { observeHandSource, verifyHandSourceProvenance } from '../../src/hand/index.js';

async function setup(t: { after(fn: () => Promise<void>): void }) {
  const root = await realpath(await mkdtemp(join(tmpdir(), 'hand source '))); t.after(() => rm(root, { recursive: true, force: true }));
  const repository = join(root, 'repository');
  const git = (...args: string[]) => {
    const env = Object.fromEntries(Object.entries(process.env).filter(([key]) => !key.startsWith('GIT_')));
    const run = spawnSync('git', ['-c', 'core.hooksPath=', '-c', 'core.fsmonitor=false', '-c', 'commit.gpgsign=false', ...args], { cwd: args[0] === 'init' ? root : repository, encoding: 'utf8', env });
    assert.equal(run.status, 0, run.stderr); return run.stdout.trim();
  };
  git('init', repository); git('config', 'user.name', 'Synthetic hand test'); git('config', 'user.email', 'fixture@example.invalid'); git('config', 'core.autocrlf', 'false');
  await writeFile(join(repository, 'method.txt'), 'reviewed method\n'); git('add', 'method.txt'); git('commit', '-m', 'synthetic source');
  git('remote', 'add', 'origin', 'https://example.invalid/synthetic/hand.git');
  const observe = (name: string, phase: 'initial' | 'final', prior?: string) => observeHandSource({ repository, outputFile: join(root, `${name}.json`), phase, ...(prior ? { initialObservationFile: prior } : {}) });
  return { root, repository, git, observe };
}
test('linked clean observations measure consistent source without attesting study timing or identical inputs', async t => {
  const f = await setup(t), initial = await f.observe('initial', 'initial'), final = await f.observe('final', 'final', initial.path);
  assert.equal(initial.observation.commit, f.git('rev-parse', 'HEAD')); assert.equal(initial.observation.tree, f.git('rev-parse', 'HEAD^{tree}'));
  assert.equal(initial.observation.files[0]!.matches_index, true); assert.deepEqual(initial.observation.status, []);
  const result = await verifyHandSourceProvenance({ initialObservationFile: initial.path, finalObservationFile: final.path });
  assert.equal(result.status, 'consistent-observations'); assert.equal(result.same_observed_source, true);
  assert.equal(result.before_method_study_proven, false); assert.equal(result.identical_inputs_proven, false);
  assert.equal(final.observation.initial_observation_sha256, initial.sha256);
  await assert.rejects(f.observe('initial', 'initial'), { code: 'EEXIST' });
});
test('final HEAD alone never fills missing initial evidence', async t => {
  const f = await setup(t), final = await f.observe('final', 'final');
  const report = await verifyHandSourceProvenance({ finalObservationFile: final.path });
  assert.equal(report.status, 'incomplete'); assert.equal(report.initial_observation_present, false); assert.equal(report.same_observed_source, false);
  const later = await f.observe('late-initial', 'initial');
  const unlinked = await verifyHandSourceProvenance({ initialObservationFile: later.path, finalObservationFile: final.path });
  assert.equal(unlinked.status, 'invalid');
});
test('changed tracked bytes, untracked paths and commits remain changed', async t => {
  const f = await setup(t), initial = await f.observe('initial', 'initial');
  await writeFile(join(f.repository, 'method.txt'), 'changed method\n'); await writeFile(join(f.repository, 'new-file.txt'), 'new source');
  const final = await f.observe('dirty-final', 'final', initial.path);
  assert(final.observation.status.some(c => c.path === 'method.txt')); assert(final.observation.status.some(c => c.path === 'new-file.txt'));
  assert.equal(final.observation.files.find(f => f.path === 'method.txt')!.matches_index, false);
  assert.equal((await verifyHandSourceProvenance({ initialObservationFile: initial.path, finalObservationFile: final.path })).status, 'changed');
  f.git('add', '.'); f.git('commit', '-m', 'changed source');
  const committed = await f.observe('new-commit', 'final', initial.path);
  assert.equal((await verifyHandSourceProvenance({ initialObservationFile: initial.path, finalObservationFile: committed.path })).status, 'changed');
});
test('skip-worktree and ignored paths cannot masquerade as clean source', async t => {
  const f = await setup(t), initial = await f.observe('initial', 'initial');
  f.git('update-index', '--skip-worktree', 'method.txt'); await writeFile(join(f.repository, 'method.txt'), 'hidden modified source\n');
  assert.equal(f.git('status', '--porcelain'), '');
  const hidden = await f.observe('hidden', 'final', initial.path);
  assert.equal(hidden.observation.files[0]!.matches_index, false);
  assert.equal((await verifyHandSourceProvenance({ initialObservationFile: initial.path, finalObservationFile: hidden.path })).status, 'changed');
  f.git('update-index', '--no-skip-worktree', 'method.txt'); f.git('checkout', '--', 'method.txt');
  await writeFile(join(f.repository, '.gitignore'), 'ignored.txt\n'); f.git('add', '.gitignore'); f.git('commit', '-m', 'ignore fixture'); await writeFile(join(f.repository, 'ignored.txt'), 'not inventoried');
  const a = await f.observe('ignored-initial', 'initial'), b = await f.observe('ignored-final', 'final', a.path);
  assert.equal((await verifyHandSourceProvenance({ initialObservationFile: a.path, finalObservationFile: b.path })).status, 'incomplete');
});
test('Git filters are disabled and credential-bearing remote URLs are sanitized', async t => {
  const f = await setup(t);
  await writeFile(join(f.repository, '.gitattributes'), '*.txt filter=unsafe\n'); f.git('add', '.gitattributes'); f.git('commit', '-m', 'filter fixture');
  // A status operation can invoke a clean filter: make the file require refresh, then ensure ours cannot run it.
  const marker = join(f.root, 'filter-executed');
  const script = join(f.root, 'filter.cjs'); await writeFile(script, `require('node:fs').writeFileSync(${JSON.stringify(marker)},'bad');process.stdin.pipe(process.stdout);`);
  f.git('config', 'filter.unsafe.clean', `"${process.execPath}" "${script}"`); f.git('config', 'filter.unsafe.required', 'true');
  await writeFile(join(f.repository, 'method.txt'), 'reviewed method\n');
  f.git('remote', 'set-url', 'origin', 'https://synthetic-user:synthetic-token@example.invalid/hand.git?token=synthetic-query#secret');
  const observed = await f.observe('observation', 'initial');
  assert.equal(observed.observation.origin.url, 'https://example.invalid/hand.git'); assert.equal(observed.observation.origin.redacted, true);
  assert.doesNotMatch(await readFile(observed.path, 'utf8'), /synthetic-token|synthetic-query|synthetic-user/);
  await assert.rejects(readFile(marker), { code: 'ENOENT' });
});
test('observation tampering and in-repository report paths are refused', async t => {
  const f = await setup(t), a = await f.observe('initial', 'initial'), b = await f.observe('final', 'final', a.path);
  const value = JSON.parse(await readFile(a.path, 'utf8')); value.files[0].sha256 = 'a'.repeat(64); await writeFile(a.path, JSON.stringify(value));
  assert.equal((await verifyHandSourceProvenance({ initialObservationFile: a.path, finalObservationFile: b.path })).status, 'invalid');
  await assert.rejects(observeHandSource({ repository: f.repository, outputFile: join(f.repository, 'observation.json'), phase: 'initial' }), { code: 'HAND_OBSERVATION_PATH' });
  await assert.rejects(observeHandSource({ repository: f.repository, outputFile: join(f.root, 'bad.json'), phase: 'initial', initialObservationFile: a.path }), { code: 'HAND_OBSERVATION_PATH' });
});
