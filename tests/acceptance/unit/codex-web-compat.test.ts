/** Synthetic admission bundles exercise independent recomputation, never inference. */
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { recordDigest } from '../../../src/contracts/index.js';
import { interpretCapturedCodexInventory, normalizeEvidence } from '../../../src/clients/evidence.js';
import { mergeEvidence } from '../../../src/core/seal.js';
import { verifyNativeEvidence } from '../../../src/validation/evidence.js';
import { SEED } from '../../../fixtures/contracts/builders.js';
import { trialFixture } from './fixture.js';
import { webBodies, scalarWebBodies, webFixture, TURN } from '../../clients/codex-web-fixture.js';

async function fixture(t: { after(fn: () => Promise<void>): void }, limit = false, scalar = false) {
  const dir = await mkdtemp(join(tmpdir(), 'codex-web-admission-')); t.after(() => rm(dir, { recursive: true, force: true }));
  const f = await trialFixture(dir, { limit }), bodies = scalar ? scalarWebBodies(SEED, !limit) : webBodies(SEED, !limit), inventory = await webFixture(dir, bodies);
  inventory.runId = f.submission.run_id; inventory.sessions[0]!.terminal_observed = !limit;
  if (limit) inventory.gaps.push({ code: 'session-not-settled', description: 'No native ending.', source_id: null, session_id: inventory.rootSessionId, required: true });
  for (const [format, body] of Object.entries(bodies)) await f.rewrite(`segment-1-${format}`, Buffer.from(body));
  const derived = await interpretCapturedCodexInventory(inventory), normalized = await normalizeEvidence('codex', derived);
  Object.assign(f.normalized, mergeEvidence([{ segmentId: 'segment-1', evidence: normalized }]));
  f.submission.configuration.observed.model = f.normalized.observations.model.find(m => m.value !== null)!;
  f.recorder.find(r => r.type === 'native_record')!.payload.length = Buffer.byteLength(bodies.stream!);
  f.recorder.find(r => r.type === 'evidence_collected')!.payload.required_gaps = limit ? 1 : 0;
  await sync();
  async function sync() { for (const [index, event] of f.recorder.entries()) { event.previous_sha256 = f.recorder[index - 1]?.event_sha256 ?? null; const { event_sha256: _ignored, ...body } = event; event.event_sha256 = recordDigest(body); } await f.sync(); }
  const verify = () => verifyNativeEvidence({ task: f.task, seed: Buffer.from(SEED), submission: f.submission, artifacts: f.artifacts });
  return { f, bodies, verify, sync };
}

test('admission independently accepts exact compatible web bytes and retains both IDs after merge', async t => {
  for (const scalar of [false, true]) {
  const { f, verify } = await fixture(t, false, scalar), verdict = await verify();
  assert.deepEqual(verdict.gaps, []); assert.deepEqual(verdict.ineligible, []); assert.equal(verdict.checks[0]!.status, 'pass');
  assert(verdict.evidence!.extensions?.codex_web_compatibility);
  // The normalized annotation is not an input to the independent interpretation.
  f.normalized.extensions = { codex_web_compatibility: { fabricated: true } }; await f.sync();
  const recomputed = await verify(); assert.deepEqual(recomputed.gaps, []);
  assert.notDeepEqual(recomputed.evidence!.extensions, f.normalized.extensions);
  }
});

test('donor compatibility flags cannot hide foreign turn, content change, unsupported version or missing raw pair', async t => {
  for (const scalar of [false, true]) for (const mode of ['foreign-turn', 'content', 'version', 'missing-pair']) {
    const { f, bodies, verify } = await fixture(t, false, scalar);
    if (mode === 'foreign-turn') await f.rewrite('segment-1-transcript', Buffer.from(bodies.transcript!.replace(`"turn_id":"${TURN}","item"`, '"turn_id":"99999999-9999-4999-8999-999999999999","item"')));
    if (mode === 'content') await f.rewrite('segment-1-transcript', Buffer.from(bodies.transcript!.replace('https://example.test/', 'https://changed.test/')));
    if (mode === 'missing-pair') await f.rewrite('segment-1-stream', Buffer.from(bodies.stream!.split('\n').filter(s => !s.includes('"item.started"')).join('\n')));
    if (mode === 'version') f.submission.harness.client_version = '0.164.1';
    // Make every submitted hash internally consistent; only raw semantics expose the forgery.
    for (const source of f.normalized.sources) {
      const before = source.sha256, after = f.artifacts.find(a => a.id === source.artifact_id)!.sha256;
      const update = (value: unknown): void => { if (value && typeof value === 'object') { const v = value as Record<string, unknown>; if (v.artifact_sha256 === before) v.artifact_sha256 = after; for (const item of Object.values(v)) update(item); } };
      update(f.normalized); update(f.submission.configuration); source.sha256 = after;
    }
    await f.sync(); const verdict = await verify();
    assert.equal(verdict.checks[0]!.status, 'inconclusive', mode); assert(verdict.gaps.some(g => g.includes('native-parse-gap')), mode);
  }
});

test('scalar interpretation cannot waive historical collector parser findings without a separate proved history', async t => {
  const { f, verify, sync } = await fixture(t, false, true);
  assert.deepEqual((await verify()).gaps, []);
  f.recorder.find(r => r.type === 'evidence_collected')!.payload.required_gaps = 3;
  f.recorder.find(r => r.type === 'evidence_collected')!.payload.complete = false;
  await sync(); const verdict = await verify();
  assert(verdict.gaps.some(g => g.includes('additional native coverage loss')));
  assert.equal(verdict.checks[0]!.status, 'inconclusive');
});

test('compatibility never manufactures natural completion and old recorder gap loss remains rejected', async t => {
  const { f, verify, sync } = await fixture(t, true), verdict = await verify();
  assert.deepEqual(verdict.gaps, []); assert.equal(verdict.checks[0]!.status, 'pass');
  assert.equal((verdict.evidence!.extensions?.recorder_limit as { natural_native_completion: boolean }).natural_native_completion, false);
  assert.equal(f.normalized.observations.terminal, null);
  f.recorder.find(r => r.type === 'evidence_collected')!.payload.required_gaps = 4;
  f.recorder.find(r => r.type === 'evidence_collected')!.payload.complete = false;
  await sync(); const historical = await verify();
  assert(historical.gaps.some(g => g.includes('additional native coverage loss')));
  assert.equal(historical.checks[0]!.status, 'inconclusive');
});
