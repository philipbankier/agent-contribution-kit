/** Synthetic versions of observed nested Codex shapes; never includes private native history. */
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { trialFixture, ROOT } from './fixture.js';
import { SEED, TIME } from '../../../fixtures/contracts/builders.js';
import { normalizeEvidence } from '../../../src/clients/evidence.js';
import { mergeEvidence } from '../../../src/core/seal.js';
import { verifyNativeEvidence } from '../../../src/validation/evidence.js';
import type { EvidenceInventory } from '../../../src/core/client.js';

const CHILD = '22222222-2222-4222-8222-222222222222', GRAND = '33333333-3333-4333-8333-333333333333';
const lines = (values: unknown[]) => Buffer.from(values.map(value => JSON.stringify(value)).join('\n') + '\n');
const meta = (id: string, parent?: string, alias?: string) => ({ type: 'session_meta', payload: { id, ...(parent ? { parent_thread_id: parent, forked_from_id: parent, source: { subagent: { thread_spawn: { parent_thread_id: parent, agent_path: alias } } } } : {}) } });
const event = (type: string, message?: string) => ({ type: 'event_msg', payload: { type, ...(message ? { message } : {}) } });
const context = (threadId: string) => ({ type: 'event_msg', payload: { type: 'thread_settings_applied', thread_id: threadId, thread_settings: {} } });
const spawn = (id: string, alias: string) => [{ type: 'response_item', payload: { type: 'function_call', name: 'collaboration.spawn_agent', call_id: id } }, { type: 'response_item', payload: { type: 'function_call_output', call_id: id, output: JSON.stringify({ task_name: alias }) } }];

async function fixture(t: { after(fn: () => Promise<void>): void }, mode = 'valid') {
  const directory = await mkdtemp(join(tmpdir(), 'codex-nested-admission-')); t.after(() => rm(directory, { recursive: true, force: true }));
  const f = await trialFixture(directory), rootMeta = meta(ROOT), childMeta = meta(CHILD, ROOT, '/root/calculate');
  const grandMeta = meta(GRAND, mode === 'foreign-parent' ? '44444444-4444-4444-8444-444444444444' : mode === 'malformed-parent' ? '/root/calculate' : CHILD, '/root/calculate/sum');
  // Isolate the contradictory ancestry claim; its copied context still came
  // from CHILD, so this negative reaches parent validation without a bad index.
  grandMeta.payload.forked_from_id = CHILD;
  const rootBody = [rootMeta, { type: 'turn_context', payload: { model: 'example-model' } }, event('user_message', SEED), ...spawn('root-spawn', '/root/calculate'), event('agent_message', '8'), event('task_complete')];
  const childBody = [childMeta, rootMeta, event('agent_message', 'INHERITED_ROOT_CONTEXT'), context(CHILD), ...spawn('nested-spawn', '/root/calculate/sum'), event('agent_message', '8'), event('task_complete')];
  const inheritedGrandBody = [grandMeta, childMeta, ...spawn('inherited-only', '/root/should-not-execute'), context(CHILD), event('agent_message', 'INHERITED_CHILD_RESULT'), event('task_complete')];
  const grandBody = mode === 'inherited-ending' ? inheritedGrandBody : [...inheritedGrandBody, mode === 'unidentified-boundary' ? event('thread_settings_applied') : context(GRAND), event('agent_message', '4'), event('task_complete')];
  await f.rewrite('segment-1-transcript', lines(rootBody)); await f.rewrite('segment-1-child', lines(childBody));
  if (mode !== 'missing-grandchild') await f.rewrite('segment-1-grandchild', lines(grandBody));
  const hooks = [
    { hook_event_name: 'SessionStart', session_id: ROOT, transcript_path: `/fixture/${ROOT}.jsonl` },
    { hook_event_name: 'SubagentStart', session_id: ROOT, agent_id: CHILD, transcript_path: `/fixture/${CHILD}.jsonl` },
    { hook_event_name: 'SubagentStart', session_id: ROOT, agent_id: GRAND, transcript_path: `/fixture/${GRAND}.jsonl` },
    { hook_event_name: 'SubagentStop', session_id: ROOT, agent_id: GRAND, transcript_path: `/fixture/${CHILD}.jsonl`, agent_transcript_path: `/fixture/${GRAND}.jsonl` },
    { hook_event_name: 'SubagentStop', session_id: ROOT, agent_id: CHILD, transcript_path: `/fixture/${ROOT}.jsonl`, agent_transcript_path: `/fixture/${CHILD}.jsonl` },
    ...(mode === 'reawakened' ? [{ hook_event_name: 'SubagentStart', session_id: ROOT, agent_id: GRAND, transcript_path: `/fixture/${GRAND}.jsonl` }] : []),
  ];
  await f.rewrite('segment-1-hooks', lines(hooks.map((payload, sequence) => ({ sequence, received_at: TIME, payload: mode === 'foreign-hook' && 'agent_id' in payload && payload.agent_id === GRAND ? { ...payload, session_id: '44444444-4444-4444-8444-444444444444' } : payload }))));
  f.submission.evidence.transcripts.push({ session_id: CHILD, artifact_id: 'segment-1-child' });
  if (mode !== 'missing-grandchild') f.submission.evidence.transcripts.push({ session_id: GRAND, artifact_id: 'segment-1-grandchild' });
  const sources = f.artifacts.filter(a => a.role === 'native-evidence').map(a => ({ id: a.id.slice(10), artifact_id: a.id.slice(10), path: a.path, sha256: a.sha256, format: `codex:${['child', 'grandchild'].includes(a.id.slice(10)) ? 'transcript' : a.id.slice(10)}`, complete: true }));
  const inventory: EvidenceInventory = { runId: f.submission.run_id, segmentId: 'segment-1', rootSessionId: ROOT, sources, sessions: [
    { id: ROOT, parent_id: null, source_ids: ['stream', 'hooks', 'transcript', 'stderr'], terminal_observed: true },
    { id: CHILD, parent_id: ROOT, source_ids: ['hooks', 'child'], terminal_observed: true },
    { id: GRAND, parent_id: CHILD, source_ids: mode === 'missing-grandchild' ? ['hooks'] : ['hooks', 'grandchild'], terminal_observed: mode !== 'reawakened' },
    ...(mode === 'missing-grandchild' ? [{ id: '/root/calculate/sum', parent_id: CHILD, source_ids: [] as string[], terminal_observed: false }] : []),
  ], gaps: [] };
  Object.assign(f.normalized, mergeEvidence([{ segmentId: 'segment-1', evidence: await normalizeEvidence('codex', inventory) }]));
  f.submission.configuration.observed.model = f.normalized.observations.model.find(x => x.value !== null)!;
  await f.sync(); return f;
}

test('independent verifier derives nested Codex parent from owning metadata and ignores inherited spawn history', async t => {
  const f = await fixture(t), verdict = await verifyNativeEvidence({ task: f.task, seed: Buffer.from(SEED), submission: f.submission, artifacts: f.artifacts });
  assert.deepEqual(verdict.gaps, []); assert.deepEqual(verdict.ineligible, []);
  assert.equal(verdict.evidence!.sessions.find(s => s.id === GRAND)!.parent_id, CHILD);
  assert(!verdict.evidence!.sessions.some(s => s.id === '/root/should-not-execute'));
  assert(verdict.evidence!.events.some(e => e.native_type.startsWith('inherited:')));
});

test('missing, foreign-parent or reawakened grandchild cannot be certified by root-associated hooks', async t => {
  for (const mode of ['missing-grandchild', 'foreign-parent', 'malformed-parent', 'reawakened']) {
    const f = await fixture(t, mode), verdict = await verifyNativeEvidence({ task: f.task, seed: Buffer.from(SEED), submission: f.submission, artifacts: f.artifacts });
    assert(verdict.gaps.length > 0, `${mode} was falsely accepted`);
  }
});

test('independent verifier rejects foreign-root hooks despite valid immediate child ancestry', async t => {
  const f = await fixture(t, 'foreign-hook'), verdict = await verifyNativeEvidence({ task: f.task, seed: Buffer.from(SEED), submission: f.submission, artifacts: f.artifacts });
  assert(verdict.gaps.some(gap => gap.includes('hook-root-mismatch')));
  assert.equal(verdict.checks[0]!.status, 'inconclusive');
});

test('inherited parent marker and completion cannot settle a grandchild without its identified own boundary', async t => {
  for (const mode of ['inherited-ending', 'unidentified-boundary']) {
    const f = await fixture(t, mode), verdict = await verifyNativeEvidence({ task: f.task, seed: Buffer.from(SEED), submission: f.submission, artifacts: f.artifacts });
    assert.equal(verdict.evidence!.sessions.find(session => session.id === GRAND)!.terminal_observed, false, mode);
    assert(verdict.gaps.some(gap => gap.includes(`session-not-settled (${GRAND})`)), mode);
    assert.equal(verdict.checks[0]!.status, 'inconclusive', mode);
  }
});
