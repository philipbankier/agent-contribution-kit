/** Synthetic native shapes from the observed Codex format; no private trace bytes or model calls. */
import test, { type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { JsonValue } from '../../src/contracts/types.js';
import type { CollectRequest } from '../../src/core/client.js';
import { captureHook } from '../../src/clients/hooks.js';
import { collectEvidence, normalizeEvidence } from '../../src/clients/evidence.js';
import { nativeFact } from '../../src/clients/native.js';

type Mode = 'complete' | 'reawakened' | 'late-work' | 'missing' | 'foreign-parent' | 'foreign-hook' | 'parent-ending-only' | 'unbound-marker';
const writeLines = (path: string, values: JsonValue[]) => writeFile(path, values.map(value => JSON.stringify(value)).join('\n') + '\n');
const event = (type: string, message = ''): JsonValue => ({ type: 'event_msg', payload: { type, ...(message ? { message } : {}) } });
const marker = (threadId: string): JsonValue => ({ type: 'event_msg', payload: { type: 'thread_settings_applied', thread_id: threadId } });
const spawn = (id: string, alias: string): JsonValue[] => [
  { type: 'response_item', payload: { type: 'function_call', name: 'collaboration.spawn_agent', call_id: id } },
  { type: 'response_item', payload: { type: 'function_call_output', call_id: id, output: JSON.stringify({ task_name: alias }) } },
];
function meta(id: string, parent: string | null, alias: string | null): JsonValue {
  return { type: 'session_meta', payload: { id, ...(parent ? { parent_thread_id: parent, forked_from_id: parent, source: { subagent: { thread_spawn: { parent_thread_id: parent, agent_path: alias } } } } : {}) } };
}
async function fixture(t: TestContext, mode: Mode) {
  const directory = await mkdtemp(join(tmpdir(), 'codex nested evidence ')); t.after(() => rm(directory, { recursive: true, force: true }));
  const home = join(directory, 'home'), run = join(directory, 'run'), native = join(home, '.codex/sessions/2026/12/07');
  const captures = join(run, 'private/captures/segment-1'), hooks = join(run, 'private/hooks/segment-1');
  for (const path of [native, captures, hooks]) await mkdir(path, { recursive: true });
  const root = randomUUID(), child = randomUUID(), grandchild = randomUUID(), foreign = randomUUID();
  const rootPath = join(native, `rollout-${root}.jsonl`), childPath = join(native, `rollout-${child}.jsonl`), grandchildPath = join(native, `rollout-${grandchild}.jsonl`);
  const childAlias = '/root/calculate', grandchildAlias = '/root/calculate/sum';
  const rootMeta = meta(root, null, null), childMeta = meta(child, root, childAlias);
  await writeLines(rootPath, [rootMeta, event('user_message', 'exact synthetic seed'), { type: 'turn_context', payload: { model: 'synthetic-model', effort: 'high' } }, ...spawn('root-spawn', childAlias), event('agent_message', 'root final'), event('task_complete')]);
  const childRecords = [childMeta, rootMeta, ...spawn('inherited-root-spawn', childAlias), marker(child), ...spawn('child-spawn', grandchildAlias), event('agent_message', 'first child result'), event('task_complete'), event('user_message', 'reawaken same child'), event('agent_message', 'second child result'), ...(mode === 'reawakened' || mode === 'late-work' ? [] : [event('task_complete')])];
  await writeLines(childPath, childRecords);
  if (mode !== 'missing') await writeLines(grandchildPath, [meta(grandchild, mode === 'foreign-parent' ? foreign : child, grandchildAlias), childMeta, ...spawn('inherited-child-spawn', grandchildAlias), marker(child), event('agent_message', 'inherited parent result'), event('task_complete'), ...(mode === 'parent-ending-only' ? [] : [mode === 'unbound-marker' ? event('thread_settings_applied') : marker(grandchild), event('agent_message', mode === 'foreign-parent' || mode === 'foreign-hook' ? 'FOREIGN_HISTORY_CANARY' : 'grandchild final'), event('task_complete')])]);
  const stdout = join(captures, 'stdout.ndjson'), stderr = join(captures, 'stderr.bin');
  await writeLines(stdout, [{ type: 'thread.started', thread_id: root }, { type: 'turn.completed' }]); await writeFile(stderr, '');
  const emit = (payload: JsonValue) => captureHook((async function* () { yield JSON.stringify(payload); })(), { CONTRIBUTE_HOOK_DIRECTORY: hooks });
  await emit({ hook_event_name: 'SessionStart', session_id: root, transcript_path: rootPath });
  await emit({ hook_event_name: 'SubagentStart', session_id: root, agent_id: child, transcript_path: childPath });
  await emit({ hook_event_name: 'PreModelRequest', session_id: root, agent_id: child, transcript_path: childPath });
  const hookRoot = mode === 'foreign-hook' ? foreign : root;
  await emit({ hook_event_name: 'SubagentStart', session_id: hookRoot, agent_id: grandchild, transcript_path: grandchildPath });
  await emit({ hook_event_name: 'PreModelRequest', session_id: hookRoot, agent_id: grandchild, transcript_path: grandchildPath });
  // Codex identifies the root here, but transcript_path is the immediate parent's file.
  await emit({ hook_event_name: 'SubagentStop', session_id: hookRoot, agent_id: grandchild, transcript_path: childPath, agent_transcript_path: grandchildPath });
  await emit({ hook_event_name: 'SubagentStop', session_id: root, agent_id: child, transcript_path: rootPath, agent_transcript_path: childPath });
  if (mode !== 'late-work') await emit({ hook_event_name: 'SubagentStart', session_id: root, agent_id: child, transcript_path: childPath });
  if (mode !== 'reawakened' && mode !== 'late-work') await emit({ hook_event_name: 'SubagentStop', session_id: root, agent_id: child, transcript_path: rootPath, agent_transcript_path: childPath });
  const at = new Date().toISOString();
  const request: CollectRequest = { runId: randomUUID(), segmentId: 'segment-1', runDirectory: run, workspace: directory, nativeSessionId: root, process: { pid: 1, exit_code: 0, signal: null, started_at: at, ended_at: at, termination_reason: 'completed', stdout_path: stdout, stderr_path: stderr, capture_complete: true }, maxExportBytes: 4 * 1024 * 1024, maxLineBytes: 64 * 1024 };
  const inventory = await collectEvidence('codex', request, { homeDirectory: home, environment: {} });
  return { root, child, grandchild, childAlias, grandchildAlias, inventory, request, home, rootPath, childPath, grandchildPath };
}

test('Codex root-associated nested hooks use owning immediate ancestry and preserve inherited history as context', async t => {
  const f = await fixture(t, 'complete');
  assert.deepEqual(f.inventory.gaps, []);
  assert.equal(f.inventory.sessions.length, 3);
  assert.equal(f.inventory.sessions.find(session => session.id === f.child)!.parent_id, f.root);
  assert.equal(f.inventory.sessions.find(session => session.id === f.grandchild)!.parent_id, f.child);
  assert(f.inventory.sessions.every(session => session.terminal_observed));
  const normalized = await normalizeEvidence('codex', f.inventory);
  const grandchildSource = f.inventory.sources.find(source => source.format === 'codex:transcript' && f.inventory.sessions.find(session => session.id === f.grandchild)!.source_ids.includes(source.id))!;
  const prefix = normalized.events.filter(event => event.source_id === grandchildSource.id && event.ordinal >= 1 && event.ordinal < 7);
  assert.equal(prefix.length, 6); assert(prefix.every(event => event.native_type.startsWith('inherited:') && event.kind === 'context_change'));
  const nestedHook = normalized.events.find(event => event.native_type === 'SubagentStart' && event.related_session_id === f.grandchild)!;
  assert.equal(nestedHook.actor_id, f.child);
  assert(normalized.events.some(event => event.native_type === 'response_item:function_call_output' && event.related_session_id === f.grandchild));
  assert(!f.inventory.sessions.some(session => session.id === f.childAlias || session.id === f.grandchildAlias));
  const stop = nativeFact('codex', { payload: { hook_event_name: 'SubagentStop', session_id: f.root, agent_id: f.grandchild, transcript_path: '/parent.jsonl', agent_transcript_path: '/child.jsonl' } }, 'codex:hooks');
  assert.equal(stop.parent, null); assert.equal(stop.transcript, null); assert.equal(stop.childTranscript, '/child.jsonl');
});

test('nested child old completion and Stop cannot settle reawakened or later own work', async t => {
  for (const mode of ['reawakened', 'late-work'] as const) {
    const f = await fixture(t, mode);
    assert.equal(f.inventory.sessions.find(session => session.id === f.child)!.terminal_observed, false, mode);
    assert(f.inventory.gaps.some(gap => gap.code === 'session-not-settled' && gap.session_id === f.child), mode);
    assert.equal(f.inventory.sessions.find(session => session.id === f.grandchild)!.terminal_observed, true);
    const evidence = await normalizeEvidence('codex', f.inventory);
    assert(evidence.events.some(event => event.actor_id === f.child && event.native_type === 'event_msg:task_complete'), 'Preserve the old ending as historical evidence.');
  }
});

test('an inherited parent marker and completion cannot settle a grandchild without an owner-bound context', async t => {
  for (const mode of ['parent-ending-only', 'unbound-marker'] as const) {
    const f = await fixture(t, mode), child = f.inventory.sessions.find(session => session.id === f.grandchild)!;
    assert.equal(child.terminal_observed, false, mode);
    assert(f.inventory.gaps.some(gap => gap.code === 'session-not-settled' && gap.session_id === f.grandchild));
    const normalized = await normalizeEvidence('codex', f.inventory), source = f.inventory.sources.find(source => source.format === 'codex:transcript' && child.source_ids.includes(source.id))!;
    assert(normalized.events.filter(event => event.source_id === source.id && event.ordinal > 0).every(event => event.kind === 'context_change' && event.native_type.startsWith('inherited:')), mode);
  }
});

test('missing child, foreign immediate parent and foreign-root hooks cannot authorize full descendant capture', async t => {
  for (const mode of ['missing', 'foreign-parent', 'foreign-hook'] as const) {
    const f = await fixture(t, mode);
    assert(f.inventory.gaps.some(gap => gap.required && (gap.session_id === f.grandchild || gap.session_id === f.grandchildAlias)), mode);
    assert(!f.inventory.sessions.some(session => session.id === f.grandchild));
    for (const source of f.inventory.sources) assert(!(await readFile(source.path, 'utf8')).includes('FOREIGN_HISTORY_CANARY'), mode);
    const normalized = await normalizeEvidence('codex', f.inventory);
    assert(normalized.gaps.some(gap => gap.required));
  }
});

test('same-root resume resolves a grandchild-only hook through retained same-run parent metadata', async t => {
  const f = await fixture(t, 'complete');
  for (const withPrior of [true, false]) {
    const segment = withPrior ? 'segment-2' : 'segment-3', hooks = join(f.request.runDirectory, 'private/hooks', segment); await mkdir(hooks);
    const emit = (payload: JsonValue) => captureHook((async function* () { yield JSON.stringify(payload); })(), { CONTRIBUTE_HOOK_DIRECTORY: hooks });
    await emit({ hook_event_name: 'SessionStart', session_id: f.root, transcript_path: f.rootPath });
    await emit({ hook_event_name: 'SubagentStart', session_id: f.root, agent_id: f.grandchild, transcript_path: f.grandchildPath });
    await emit({ hook_event_name: 'SubagentStop', session_id: f.root, agent_id: f.grandchild, transcript_path: f.childPath, agent_transcript_path: f.grandchildPath });
    const current = await collectEvidence('codex', { ...f.request, segmentId: segment, nativeSessionId: f.root, priorCaptures: withPrior ? [f.inventory] : [] }, { homeDirectory: f.home, environment: {} });
    if (!withPrior) { assert(current.gaps.some(gap => gap.required)); assert(!current.sessions.some(session => session.id === f.grandchild)); continue; }
    assert.deepEqual(current.gaps, []);
    assert.equal(current.sessions.find(session => session.id === f.grandchild)!.parent_id, f.child);
    assert.equal(current.sessions.length, 3);
    assert(current.sources.filter(source => source.format === 'codex:transcript').every(source => source.path.split('\\').join('/').includes(`/${segment}/`)), 'Each selected transcript is freshly captured for this segment.');
    const evidence = await normalizeEvidence('codex', current);
    assert(evidence.events.some(event => event.actor_id === f.child && event.related_session_id === f.grandchild && event.native_type === 'SubagentStart'));
  }
});
