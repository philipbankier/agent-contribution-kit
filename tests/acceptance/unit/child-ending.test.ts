import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { trialFixture, ROOT } from './fixture.js';
import { normalizeEvidence } from '../../../src/clients/evidence.js';
import { mergeEvidence } from '../../../src/core/seal.js';
import { verifyNativeEvidence } from '../../../src/validation/evidence.js';
import { SEED, TIME } from '../../../fixtures/contracts/builders.js';

const CHILD = '22222222-2222-4222-8222-222222222222';
const lines = (values: unknown[]) => Buffer.from(values.map(value => `${JSON.stringify(value)}\n`).join(''));
const complete = { type: 'event_msg', payload: { type: 'task_complete' } };
const tool = { type: 'response_item', payload: { type: 'function_call', name: 'read_file', call_id: 'late-call', arguments: '{}' } };

async function fixture(t: { after(fn: () => Promise<void>): void }, tail: unknown[] = [], finalHook: 'SubagentStop' | 'SubagentStart' = 'SubagentStop') {
  const directory = await mkdtemp(join(tmpdir(), 'child-ending-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const f = await trialFixture(directory);
  await f.rewrite('segment-1-hooks', lines([
    { sequence: 0, received_at: TIME, payload: { hook_event_name: 'SessionStart', session_id: ROOT, transcript_path: `/fixture/${ROOT}.jsonl` } },
    { sequence: 1, received_at: TIME, payload: { hook_event_name: 'SubagentStart', session_id: ROOT, agent_id: CHILD } },
    { sequence: 2, received_at: TIME, payload: { hook_event_name: finalHook, session_id: ROOT, agent_id: CHILD } },
  ]));
  await f.rewrite('segment-1-child', lines([
    { type: 'session_meta', payload: { id: CHILD, source: { subagent: { thread_spawn: { parent_thread_id: ROOT, agent_path: '/root/check' } } } } },
    { type: 'event_msg', payload: { type: 'agent_message', message: 'Earlier child result.' } },
    complete,
    ...tail,
  ]));
  f.submission.evidence.transcripts.push({ session_id: CHILD, artifact_id: 'segment-1-child' });
  const sources = f.artifacts.filter(source => source.id.startsWith('segment-1-')).map(source => {
    const id = source.id.slice('segment-1-'.length);
    return { id, artifact_id: id, path: source.path, sha256: source.sha256, format: `codex:${id === 'child' ? 'transcript' : id}`, complete: true };
  });
  // Deliberately claim completion even in negative cases: public admission must
  // independently read the native tail rather than trust this donor index.
  const inventory = {
    runId: f.submission.run_id, segmentId: 'segment-1', rootSessionId: ROOT, sources, gaps: [],
    sessions: [
      { id: ROOT, parent_id: null, source_ids: ['stream', 'hooks', 'stderr', 'transcript'], terminal_observed: true },
      { id: CHILD, parent_id: ROOT, source_ids: ['child'], terminal_observed: true },
    ],
  };
  Object.assign(f.normalized, mergeEvidence([{ segmentId: 'segment-1', evidence: await normalizeEvidence('codex', inventory) }]));
  await f.sync();
  return verifyNativeEvidence({ task: f.task, seed: Buffer.from(SEED), submission: f.submission, artifacts: f.artifacts });
}

test('Codex child remains eligible when its latest own work has a native completion', async t => {
  for (const tail of [[], [tool, complete]]) {
    const verdict = await fixture(t, tail);
    assert.deepEqual(verdict.gaps, []);
    assert.deepEqual(verdict.ineligible, []);
    assert.equal(verdict.evidence!.sessions.find(session => session.id === CHILD)!.terminal_observed, true);
  }
});

test('Codex Stop hook cannot settle later own work after a preserved earlier task_complete', async t => {
  const activities = [
    { name: 'user input', record: { type: 'event_msg', payload: { type: 'user_message', message: 'Continue working.' } } },
    { name: 'tool call', record: tool },
    { name: 'tool result', record: { type: 'response_item', payload: { type: 'function_call_output', call_id: 'late-call', output: 'new result' } } },
    { name: 'assistant output', record: { type: 'event_msg', payload: { type: 'agent_message', message: 'Still working.' } } },
    { name: 'new spawn', record: { type: 'response_item', payload: { type: 'function_call', name: 'spawn_agent', call_id: 'late-spawn', arguments: '{}' } } },
    { name: 'context change', record: { type: 'event_msg', payload: { type: 'thread_settings_applied' } } },
    { name: 'native start', record: { type: 'event_msg', payload: { type: 'task_started' } } },
    { name: 'aborted turn', record: { type: 'event_msg', payload: { type: 'turn_aborted' } } },
  ];
  for (const activity of activities) {
    const verdict = await fixture(t, [activity.record]);
    assert.equal(verdict.evidence!.sessions.find(session => session.id === CHILD)!.terminal_observed, false, activity.name);
    assert(verdict.gaps.some(gap => gap.includes(`session-not-settled (${CHILD})`)), activity.name);
    assert.equal(verdict.checks[0]!.status, 'inconclusive', activity.name);
  }
});

test('Codex later Start hook keeps an otherwise completed captured child unsettled', async t => {
  const verdict = await fixture(t, [], 'SubagentStart');
  assert.equal(verdict.evidence!.sessions.find(session => session.id === CHILD)!.terminal_observed, false);
  assert(verdict.gaps.some(gap => gap.includes(`session-not-settled (${CHILD})`)));
});
