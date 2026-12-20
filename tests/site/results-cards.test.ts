import test from 'node:test';
import assert from 'node:assert/strict';
import { renderSite } from '../../src/site/render.js';
import { sha256Bytes } from '../../src/contracts/index.js';
import { siteInput, bindRun, limitedRun } from './fixtures.js';

test('accepted repeats are grouped by task in cards with observed fields, preview and comparison choices', () => {
  const input = siteInput(), site = renderSite(input), index = site.files.get('index.html')!;
  assert.equal((index.match(/class="task-trials"/g) ?? []).length, 1);
  assert.equal((index.match(/class="trial-row trial-card"/g) ?? []).length, 2);
  assert.equal((index.match(/data-compare-select=/g) ?? []).length, 2);
  for (const value of ['Preview not published', 'Contributed by', 'Client', 'Observed model', 'Observed effort', 'Evidence admission', 'Task outcome', 'Compare selected trials']) assert.ok(index.includes(value), value);
  assert.match(index, /id="compare-selected" disabled/);
  assert.match(index, /id="comparison"[^>]+hidden/);
  assert.match(site.files.get('styles.css')!, /grid-auto-flow:column/);
  assert.match(site.files.get('site.js')!, /selected.size<2/);
});
test('a contributor profile aggregates accepted records across tasks, with no avatar or external profile fetch', () => {
  const input = siteInput(), second = input.runs[1]!;
  const task = structuredClone(second.task); task.id = 'another-task'; task.title = 'Another task';
  input.runs[1] = bindRun(second.submission, task);
  const files = renderSite(input).files;
  const profile = `contributors/${sha256Bytes(input.runs[0]!.submission.contributor.toLowerCase())}.html`;
  const html = files.get(profile)!;
  assert.ok(html); assert.match(html, /2 accepted trials across 2 task/);
  assert.equal((html.match(/data-trial /g) ?? []).length, 2);
  for (const run of input.runs) assert.ok(html.includes(`../runs/${run.submission.run_id}.html`));
  assert.doesNotMatch(html, /<img|avatars\.githubusercontent|api.github.com|href="https:\/\/github.com\/donor/);
  assert.ok(files.get('index.html')!.includes(`href="${profile}"`));
  assert.ok(files.get(`runs/${input.runs[0]!.submission.run_id}.html`)!.includes(`href="../${profile}"`));
});
test('separate contributors receive only their own accepted trials; references do not create profiles', () => {
  const input = siteInput(); input.runs[1]!.submission.contributor = 'another-donor';
  input.runs[1] = bindRun(input.runs[1]!.submission, input.runs[1]!.task);
  input.references[0]!.imported_by = 'reference-only';
  const files = renderSite(input).files;
  assert.equal([...files.keys()].filter(p => p.startsWith('contributors/')).length, 2);
  for (const run of input.runs) {
    const html = files.get(`contributors/${sha256Bytes(run.submission.contributor)}.html`)!;
    assert.equal((html.match(/data-trial /g) ?? []).length, 1);
    assert.ok(html.includes(run.submission.run_id));
  }
  assert.ok(!files.has(`contributors/${sha256Bytes('reference-only')}.html`));
});
test('profiles and cards retain limited evidence and unavailable observations without substituting requested identity', () => {
  const input = siteInput(), run = limitedRun(); input.runs = [run];
  const files = renderSite(input).files;
  for (const name of ['index.html', `contributors/${sha256Bytes(run.submission.contributor)}.html`]) {
    const html = files.get(name)!;
    assert.match(html, /Accepted · limited evidence/); assert.match(html, /<dd>Unavailable<\/dd>/);
    assert.match(html, /data-outcome="failed"/); assert.doesNotMatch(html, /data-model="example-model"/);
  }
});
test('profile and card metadata remain escaped and cannot supply contributor URLs', () => {
  const input = siteInput(); input.runs[0]!.task = structuredClone(input.runs[0]!.task); input.runs[0]!.task.title = '<img src="https://tracker.invalid/x" onerror="evil()">';
  input.runs[0] = bindRun(input.runs[0]!.submission, input.runs[0]!.task);
  for (const [path, text] of renderSite(input).files) if (path.endsWith('.html')) {
    assert.doesNotMatch(text, /<img src="https:\/\/tracker|onerror="evil/);
    assert.match(text, /connect-src 'none'/);
  }
});
test('profile generation retains receipt integrity checks and never invents duplicate credit', () => {
  const input = siteInput(); input.runs[0]!.receipt.submission_sha256 = 'a'.repeat(64);
  assert.throws(() => renderSite(input), { code: 'PUBLICATION_BINDING' });
  const duplicate = siteInput(); duplicate.runs.push(duplicate.runs[0]!);
  assert.throws(() => renderSite(duplicate), { code: 'PUBLICATION_DUPLICATE' });
});

test('cards prefer an explicitly selected result over a before image and retain its placement label', () => {
  const input = siteInput(), run = input.runs[0]!, before = run.submission.artifacts[0]!, after = run.submission.artifacts[1]!;
  run.media = [{ artifact_id: before.id, sha256: before.sha256, path: `media/${before.sha256}.png`, kind: 'image', placement: 'before', caption: 'Before selection' },
    { artifact_id: after.id, sha256: after.sha256, path: `media/${after.sha256}.png`, kind: 'image', placement: 'after', caption: 'After selection' }];
  const index = renderSite(input).files.get('index.html')!;
  assert.match(index, /After selection/); assert.doesNotMatch(index, /Before selection/);
  assert.match(index, /<span>after<\/span>/);
});
