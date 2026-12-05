import test, { type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { chmod, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import type { ClientId, JsonValue } from '../../src/contracts/types.js';
import type { CollectRequest, LaunchOptions, LaunchSpec } from '../../src/core/client.js';
import { NativeClientAdapter } from '../../src/clients/adapter.js';
import { collectEvidence, normalizeEvidence } from '../../src/clients/evidence.js';
import { captureHook } from '../../src/clients/hooks.js';
import { nativeFact } from '../../src/clients/native.js';

const writeLines = async (path: string, values: JsonValue[]) => writeFile(path, values.map(value => JSON.stringify(value)).join('\n') + '\n');
async function fixture(t: TestContext, client: ClientId) {
  const directory = await mkdtemp(join(tmpdir(), 'client-review-')); t.after(() => rm(directory, { recursive: true, force: true }));
  const home = join(directory, 'home'), run = join(directory, 'run'), rootId = randomUUID(), hooks = join(run, 'private/hooks/segment-1'), capture = join(run, 'private/captures/segment-1');
  const native = client === 'codex' ? join(home, '.codex/sessions') : client === 'claude-code' ? join(home, '.claude/projects/fixture') : join(home, '.gemini/antigravity-cli/brain', rootId, '.system_generated/logs');
  for (const path of [hooks, capture, native]) await mkdir(path, { recursive: true });
  const transcript = join(native, client === 'antigravity-cli' ? 'transcript_full.jsonl' : `${rootId}.jsonl`), stdout = join(capture, 'stdout.ndjson'), stderr = join(capture, 'stderr.bin'); await writeFile(stderr, '');
  const emit = async (value: JsonValue) => captureHook((async function* () { yield JSON.stringify(value); })(), { CONTRIBUTE_HOOK_DIRECTORY: hooks });
  const at = new Date().toISOString();
  const request: CollectRequest = { runId: randomUUID(), segmentId: 'segment-1', runDirectory: run, workspace: directory, nativeSessionId: rootId, process: { pid: 1, exit_code: 0, signal: null, started_at: at, ended_at: at, termination_reason: 'unknown', stdout_path: stdout, stderr_path: stderr, capture_complete: true }, maxExportBytes: 1024 * 1024, maxLineBytes: 64 * 1024 };
  const collect = () => collectEvidence(client, request, { homeDirectory: home, environment: {} });
  return { directory, home, run, rootId, native, transcript, stdout, emit, collect };
}

test('a resumed Codex root requires a terminal from this execution, not an earlier completed transcript turn', async t => {
  for (const finished of [false, true]) {
    const f = await fixture(t, 'codex');
    await writeLines(f.stdout, [{ type: 'thread.started', thread_id: f.rootId }, ...(finished ? [{ type: 'turn.completed' }] : [])]);
    await writeLines(f.transcript, [
      { type: 'session_meta', payload: { id: f.rootId } },
      { type: 'event_msg', payload: { type: 'user_message', message: 'seed' } },
      { type: 'turn_context', payload: { model: 'example', effort: 'high' } },
      { type: 'event_msg', payload: { type: 'agent_message', message: 'Previous completed response.' } },
      { type: 'event_msg', payload: { type: 'task_complete' } },
      { type: 'event_msg', payload: { type: 'user_message', message: 'continue' } },
      { type: 'event_msg', payload: { type: 'agent_message', message: 'New response.' } },
      ...(finished ? [{ type: 'event_msg', payload: { type: 'task_complete' } }] : []),
    ]);
    await f.emit({ hook_event_name: 'SessionStart', session_id: f.rootId, source: 'resume', transcript_path: f.transcript });
    const inventory = await f.collect(), evidence = await normalizeEvidence('codex', inventory);
    assert.equal(inventory.sessions.find(session => session.id === f.rootId)!.terminal_observed, finished);
    assert.equal(inventory.gaps.some(gap => gap.code === 'session-not-settled' && gap.session_id === f.rootId), !finished);
    assert.ok(evidence.observations.response, 'Partial output must remain visible.');
    if (finished) { assert.ok(evidence.observations.terminal); assert.equal(inventory.gaps.length, 0); }
    else assert.equal(evidence.observations.terminal, null, 'An old terminal cannot certify this incomplete continuation.');
  }
});

test('all Claude Agent calls in one assistant message count toward required child coverage', async t => {
  for (const capturedChildren of [1, 2]) {
    const f = await fixture(t, 'claude-code');
    await writeLines(f.stdout, [{ type: 'system', subtype: 'init', session_id: f.rootId, model: 'example' }, { type: 'result', subtype: 'success', is_error: false, session_id: f.rootId, result: 'done' }]);
    const spawn: JsonValue = { type: 'assistant', sessionId: f.rootId, message: { model: 'example', content: [{ type: 'tool_use', id: 'spawn-a', name: 'Agent', input: { prompt: 'a' } }, { type: 'tool_use', id: 'spawn-b', name: 'Agent', input: { prompt: 'b' } }] } };
    assert.deepEqual(nativeFact('claude-code', spawn, 'claude-code:transcript').spawnCalls, ['spawn-a', 'spawn-b']);
    await writeLines(f.transcript, [{ type: 'user', sessionId: f.rootId, message: { content: 'seed' } }, spawn, { type: 'result', sessionId: f.rootId, subtype: 'success', is_error: false, result: 'done' }]);
    await f.emit({ hook_event_name: 'SessionStart', session_id: f.rootId, transcript_path: f.transcript });
    for (let index = 0; index < capturedChildren; index++) {
      const child = randomUUID(), path = join(f.native, `${child}.jsonl`);
      await writeLines(path, [{ type: 'assistant', sessionId: f.rootId, agentId: child, message: { model: 'example', content: 'done' } }]);
      await f.emit({ hook_event_name: 'SubagentStart', session_id: f.rootId, agent_id: child });
      await f.emit({ hook_event_name: 'SubagentStop', session_id: f.rootId, agent_id: child, agent_transcript_path: path });
    }
    const inventory = await f.collect();
    assert.equal(inventory.sessions.length, capturedChildren + 1);
    assert.equal(inventory.gaps.some(gap => gap.code === 'unresolved-spawn'), capturedChildren !== 2);
    if (capturedChildren === 2) assert.equal(inventory.gaps.length, 0);
  }
});

test('native execution uses the environment that passed readiness and rejects provider overrides', { skip: process.platform === 'win32' }, async t => {
  const directory = await mkdtemp(join(tmpdir(), 'client-review-env-')); t.after(() => rm(directory, { recursive: true, force: true }));
  const executable = join(directory, 'fake-agy');
  await writeFile(executable, `#!${process.execPath}\nconst args=process.argv.slice(2);if(args.includes('--version'))console.log('1.5.25');else if(args.includes('--help'))console.log('--output-format --conversation --effort --settings --input-format');else if(args[0]==='usage')console.log('{}');else console.log(JSON.stringify({event:'result',result:{status:'SUCCESS',response:String(Boolean(process.env.GEMINI_API_KEY))}}));\n`); await chmod(executable, 0o700);
  const previous = process.env.GEMINI_API_KEY;
  try {
    process.env.GEMINI_API_KEY = 'synthetic-test-value';
    const adapter = new NativeClientAdapter('antigravity-cli', { homeDirectory: directory, environment: {}, includedPlanDeclared: true });
    const spec: LaunchSpec = { executable, argv: [], cwd: directory, stdin_path: null, set_environment: {}, unset_environment: [], selected_configuration: { model: 'fake', effort: null }, native_session_id: null, declaration_sha256: 'a'.repeat(64), metadata: { version: '1.5.25' } };
    const options: LaunchOptions = { runDirectory: directory, segmentId: 'segment-1', recorder: { append: async () => undefined }, maxCaptureBytes: 4096, remainingWallTimeMs: null };
    const session = await adapter.launch(spec, options), result = await session.finished;
    assert.equal(JSON.parse(await readFile(result.stdout_path, 'utf8')).result.response, 'false');
    assert.equal(result.termination_reason, 'completed');
    await assert.rejects(adapter.launch(spec, { ...options, segmentId: 'segment-2', environment: { GEMINI_API_KEY: 'synthetic-override' } }), /environment differs/);
    await assert.rejects(adapter.launch({ ...spec, set_environment: { GEMINI_API_KEY: 'synthetic-override' } }, { ...options, segmentId: 'segment-3' }), /override subscription/);
  } finally { if (previous === undefined) delete process.env.GEMINI_API_KEY; else process.env.GEMINI_API_KEY = previous; }
});

test('provider errors after partial output do not become admissible native task-failure terminals', async t => {
  for (const client of ['codex', 'claude-code', 'antigravity-cli'] as const) {
    const f = await fixture(t, client);
    let failure: JsonValue;
    if (client === 'codex') {
      failure = { type: 'turn.failed', error: { message: 'Synthetic provider quota interruption.' } };
      await writeLines(f.stdout, [{ type: 'thread.started', thread_id: f.rootId }, { type: 'item.completed', item: { type: 'agent_message', text: 'Partial response.' } }, failure]);
      await writeLines(f.transcript, [{ type: 'session_meta', payload: { id: f.rootId } }, { type: 'event_msg', payload: { type: 'user_message', message: 'seed' } }, { type: 'turn_context', payload: { model: 'example' } }, { type: 'event_msg', payload: { type: 'agent_message', message: 'Partial response.' } }]);
      await f.emit({ hook_event_name: 'SessionStart', session_id: f.rootId, transcript_path: f.transcript });
    } else if (client === 'claude-code') {
      failure = { type: 'result', session_id: f.rootId, subtype: 'error_during_execution', is_error: true, result: 'Synthetic authentication interruption.' };
      await writeLines(f.stdout, [{ type: 'system', subtype: 'init', session_id: f.rootId, model: 'example' }, { type: 'assistant', session_id: f.rootId, message: { model: 'example', content: 'Partial response.' } }, failure]);
      await writeLines(f.transcript, [{ type: 'user', sessionId: f.rootId, message: { content: 'seed' } }, { type: 'assistant', sessionId: f.rootId, message: { model: 'example', content: 'Partial response.' } }]);
      await f.emit({ hook_event_name: 'SessionStart', session_id: f.rootId, transcript_path: f.transcript });
    } else {
      failure = { event: 'result', result: { conversation_id: f.rootId, status: 'ERROR', response: 'Synthetic provider interruption after partial work.' } };
      await writeLines(f.stdout, [{ event: 'init', conversation_id: f.rootId, init: { model: 'example' } }, { event: 'assistant', conversation_id: f.rootId, content: 'Partial response.' }, failure]);
      await writeLines(f.transcript, [{ step_index: 0, type: 'USER_INPUT', content: '<USER_REQUEST>\nseed\n</USER_REQUEST>\n<ADDITIONAL_METADATA>fixture</ADDITIONAL_METADATA>' }, { step_index: 1, type: 'PLANNER_RESPONSE', model: 'example', content: 'Partial response.' }]);
      await f.emit({ conversationId: f.rootId, hookEventName: 'PreInvocation', lastUserInput: 'seed', transcriptPath: f.transcript });
    }
    assert.equal(nativeFact(client, failure, `${client}:stream`).terminal, null);
    const inventory = await f.collect(), evidence = await normalizeEvidence(client, inventory);
    assert.ok(evidence.observations.response, `${client}: retain partial output`);
    assert.equal(evidence.observations.terminal, null, `${client}: no allowed terminal from generic provider failure`);
    assert.equal(inventory.sessions.find(session => session.id === f.rootId)!.terminal_observed, false);
    assert.ok(inventory.gaps.some(gap => gap.code === 'session-not-settled' && gap.session_id === f.rootId));
  }
});
test('Antigravity nested hook starts do not invent root parents, and reawakened children must settle again', async t => {
  for (const settles of [true, false]) {
    const f = await fixture(t, 'antigravity-cli'), child = randomUUID(), grandchild = randomUUID();
    const childPath = (id: string) => join(f.home, '.gemini/antigravity-cli/brain', id, '.system_generated/logs/transcript_full.jsonl');
    for (const [id, parent] of [[child, f.rootId], [grandchild, child]]) {
      const path = childPath(id!); await mkdir(join(path, '..'), { recursive: true });
      await writeLines(path, [{ step_index: 0, type: 'SYSTEM_MESSAGE', content: `Agent message sender=${parent} priority=normal` }, { step_index: 1, type: 'PLANNER_RESPONSE', model: 'example', content: 'child answer' }]);
    }
    await writeLines(f.transcript, [{ step_index: 0, type: 'USER_INPUT', content: '<USER_REQUEST>\nseed\n</USER_REQUEST>\n<ADDITIONAL_METADATA>fixture</ADDITIONAL_METADATA>' }, { step_index: 1, type: 'PLANNER_RESPONSE', model: 'example', content: 'done' }]);
    await writeLines(f.stdout, [{ event: 'init', conversation_id: f.rootId, init: { model: 'example' } }, { event: 'result', result: { conversation_id: f.rootId, status: 'SUCCESS', response: 'done' } }]);
    const begin = (id: string, path: string) => f.emit({ conversationId: id, hookEventName: 'SessionStart', transcriptPath: path });
    const spawn = (id: string, call: string) => f.emit({ conversationId: id, hookEventName: 'PreToolUse', toolCall: { name: 'invoke_subagent', id: call } });
    const linked = (parent: string, id: string, call: string) => f.emit({ conversationId: parent, hookEventName: 'PostToolUse', toolCall: { name: 'invoke_subagent', id: call }, result: `Created the following subagent:\n${JSON.stringify({ conversationId: id, logAbsoluteUri: childPath(id) }, null, 2)}\n` });
    const stop = (id: string) => f.emit({ conversationId: id, hookEventName: 'Stop', fullyIdle: true, continuationActive: false, error: '', terminationReason: 'NO_TOOL_CALL' });
    await f.emit({ conversationId: f.rootId, hookEventName: 'PreInvocation', lastUserInput: 'seed', transcriptPath: f.transcript });
    await spawn(f.rootId, 'root-call'); await begin(child, childPath(child)); await spawn(child, 'child-call'); await begin(grandchild, childPath(grandchild)); await stop(grandchild); await linked(child, grandchild, 'child-call'); await stop(child); await linked(f.rootId, child, 'root-call');
    await f.emit({ conversationId: child, hookEventName: 'PreInvocation', lastUserInput: 'A second request', transcriptPath: childPath(child) });
    if (settles) await stop(child);
    const inventory = await f.collect(); assert.equal(inventory.sessions.length, 3);
    assert.equal(inventory.sessions.find(session => session.id === grandchild)!.parent_id, child);
    assert.equal(inventory.sessions.find(session => session.id === child)!.terminal_observed, settles);
    assert.equal(inventory.gaps.some(gap => gap.code === 'session-parent-conflict'), false);
    if (settles) assert.deepEqual(inventory.gaps, []); else assert(inventory.gaps.some(gap => gap.code === 'session-not-settled' && gap.session_id === child));
  }
});
