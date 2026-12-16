import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, writeFile, readFile, readdir, symlink, chmod, rm, realpath } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { configurationConflicts, probeClient, probeCommand, clientHome, PINNED_CLIENTS, type ProbeResult } from '../../src/clients/probe.js';
import { nativeFact } from '../../src/clients/native.js';
import { captureHook, hookDefinition, installWorkspaceHooks } from '../../src/clients/hooks.js';
import { collectEvidence, normalizeEvidence } from '../../src/clients/evidence.js';
import { NativeClientAdapter } from '../../src/clients/adapter.js';
import { activeCodexExecutable, resolveClientExecutable } from '../../src/clients/discovery.js';
import { hashFile } from '../../src/artifacts/index.js';
import { task } from '../../fixtures/contracts/builders.js';
import type { ClientId } from '../../src/contracts/types.js';
import type { CollectRequest } from '../../src/core/client.js';
import { inheritedPipeFixture } from '../helpers/inherited-pipe.js';

const time = '2026-12-05T00:00:00.000Z';
const allFlags = '--include-hook-events --forward-subagent-text --session-id --effort --settings --resume --json --model --sandbox --output-format --conversation --input-format';
function fixtureProbe(client: ClientId, calls: string[][], auth = true, version = PINNED_CLIENTS[client]): (exe: string, args: string[]) => Promise<ProbeResult> {
  return async (_exe, args) => { calls.push(args); return { code: auth || args.includes('--help') || args.includes('--version') ? 0 : 1, complete: true, stderr: '', stdout: args.includes('--version') ? version : args.includes('--help') ? allFlags : client === 'claude-code' ? JSON.stringify({ loggedIn: auth, authMethod: 'claude.ai', apiProvider: 'firstParty' }) : client === 'codex' ? auth ? 'Logged in using ChatGPT\n' : 'Not logged in' : auth ? '{"usage":{}}' : '' }; };
}
test('all adapters gate exact releases and read-only auth; Antigravity billing remains declared', async () => {
  for (const client of Object.keys(PINNED_CLIENTS) as ClientId[]) {
    const home = await mkdtemp(join(tmpdir(), 'client-auth-')), calls: string[][] = [];
    const result = await probeClient(client, { homeDirectory: home, environment: {}, includedPlanDeclared: true }, fixtureProbe(client, calls));
    assert.equal(result.supported, true); assert.equal(result.authentication.account_mode, 'subscription');
    assert.equal(result.authentication.source, client === 'antigravity-cli' ? 'declared' : 'native');
    assert(calls.every(args => args.includes('--version') || args.includes('--help') || args[0] === 'auth' || args[0] === 'login' || args[0] === 'usage'));
    const unknownCalls: string[][] = [], unknown = await probeClient(client, { homeDirectory: home, environment: {} }, fixtureProbe(client, unknownCalls, true, '99.0.0' as typeof PINNED_CLIENTS[typeof client]));
    assert.equal(unknown.supported, false); assert.equal(unknownCalls.length, 1);
  }
});
test('client home follows the actual launch environment and cannot change during readiness', () => {
  const home = join(tmpdir(), 'declared-account-home');
  assert.equal(clientHome('antigravity-cli', { environment: { HOME: home, USERPROFILE: home } }), join(home, '.gemini'));
  const adapter = new NativeClientAdapter('antigravity-cli', { environment: {}, homeDirectory: home });
  assert.throws(() => adapter.probe({ homeDirectory: `${home}-other` }), { code: 'ENVIRONMENT_CHANGED' });
});
test('read-only probe bounds output and a descendant keeping its pipe open', { timeout: 60_000 }, async t => {
  const flood = await probeCommand(process.execPath, ['-e', 'process.stdout.write(Buffer.alloc(3*1024*1024));setInterval(()=>{},1000)'], {});
  assert.equal(flood.complete, false); assert(Buffer.byteLength(flood.stdout) <= 2 * 1024 * 1024);
  const root = await realpath(await mkdtemp(join(tmpdir(), 'probe inherited pipe ')));
  const fixture = await inheritedPipeFixture(root, 'hold');
  t.after(async () => { await fixture.cleanup(); await rm(root, { recursive: true, force: true, maxRetries: 20, retryDelay: 100 }); });
  const started = performance.now();
  const held = await probeCommand(fixture.executable, fixture.argv, { ...process.env }), elapsed = performance.now() - started;
  const facts = await fixture.facts(), diagnostic = JSON.stringify({ facts, stderr: held.stderr, elapsed });
  assert.equal(facts.pipe_valid, true, diagnostic); assert.equal(facts.parent_exited, true, diagnostic); assert.equal(facts.write_succeeded, true, diagnostic);
  assert.equal(held.stdout, 'descendant-ready', diagnostic);
  assert.equal(held.complete, false, diagnostic); assert(elapsed >= 14_000 && elapsed < 18_500, diagnostic);
});
test('Codex Git preparation cannot follow inherited repository redirects', async () => {
  const root = await mkdtemp(join(tmpdir(), 'client-git-')), workspace = join(root, 'workspace'); await mkdir(workspace);
  const redirected = join(root, 'outside-git');
  const adapter = new NativeClientAdapter('codex', { environment: { ...process.env, GIT_DIR: redirected, GIT_WORK_TREE: root, GIT_CONFIG_COUNT: '1', GIT_CONFIG_KEY_0: 'init.templateDir', GIT_CONFIG_VALUE_0: '/does/not/exist' } });
  await adapter.initializeWorkspace(workspace);
  assert((await readdir(join(workspace, '.git'))).includes('HEAD')); assert(!(await readdir(root)).includes('outside-git'));
});
test('API environment, hidden provider TOML, malformed config and missing sign-in block before inference', async () => {
  const home = await mkdtemp(join(tmpdir(), 'client-conflict-')); await mkdir(join(home, '.codex'));
  for (const config of ['[model_providers.alt]\nenv_key="CUSTOM_SECRET"\n', '"model_provider"="elsewhere"\n', 'this is not TOML']) {
    await writeFile(join(home, '.codex/config.toml'), config); const calls: string[][] = [];
    const result = await probeClient('codex', { homeDirectory: home, environment: {} }, fixtureProbe('codex', calls));
    assert.equal(result.supported, false); assert.equal(result.blockers[0]?.code, 'AUTH_MODE_CONFLICT'); assert(!JSON.stringify(result).includes('CUSTOM_SECRET'));
  }
  await writeFile(join(home, '.codex/config.toml'), '');
  const key = 'never-print-this-secret';
  const result = await probeClient('codex', { homeDirectory: home, environment: { OPENAI_API_KEY: key } }, fixtureProbe('codex', []));
  assert.equal(result.supported, false); assert(!JSON.stringify(result).includes(key));
  assert.equal((await probeClient('codex', { homeDirectory: home, environment: {} }, fixtureProbe('codex', [], false))).supported, false);
  assert.equal((await probeClient('antigravity-cli', { homeDirectory: home, environment: {} }, fixtureProbe('antigravity-cli', []))).supported, false);
});
test('only a usable Codex app runtime can take precedence over a different terminal CLI on macOS', { skip: process.platform !== 'darwin' }, async t => {
  const home = await mkdtemp(join(tmpdir(), 'codex-app-'));
  t.after(() => rm(home, { recursive: true, force: true }));
  const bin = join(home, 'bin'), app = join(home, 'Applications/ChatGPT.app/Contents/Resources/codex-cli/CodexCLI.app/Contents/MacOS');
  for (const dir of [bin, app]) {
    await mkdir(dir, { recursive: true });
    await writeFile(join(dir, 'codex'), '', { mode: 0o755 });
  }
  const env = { HOME: home, PATH: bin }, path = join(app, 'codex');
  assert.equal(await activeCodexExecutable(env), undefined);
  assert.equal(await resolveClientExecutable('codex', env), join(bin, 'codex'));
  assert.equal(await activeCodexExecutable({ ...env, CODEX_APP_RUNTIME_CLI_PATH: path }), path);
  assert.equal(await activeCodexExecutable({ ...env, CODEX_APP_RUNTIME_CLI_PATH: join(bin, 'codex') }), undefined);
  await chmod(path, 0o777);
  assert.equal(await activeCodexExecutable({ ...env, CODEX_APP_RUNTIME_CLI_PATH: path }), undefined);
});
test('existing Codex checks the active route and leaves dormant provider definitions alone', async t => {
  const home = await mkdtemp(join(tmpdir(), 'codex-existing-'));
  t.after(() => rm(home, { recursive: true, force: true }));
  const config = join(home, 'config.toml'), workspace = join(home, 'project.toml');
  const options = { environment: { CODEX_HOME: home }, includedPlanDeclared: true,
    participation: { setup: 'existing', surface: 'cli', access: 'workspace-write', network: true } as const };
  const unused = '[model_providers.unused]\nbase_url="https://example.invalid/v1"\nenv_key="UNUSED_EXAMPLE"\n';
  for (const source of [unused, 'model_provider="openai"\n' + unused]) {
    await writeFile(config, source);
    const calls: string[][] = [];
    const caps = await probeClient('codex', options, fixtureProbe('codex', calls));
    assert(caps.supported);
    assert.equal(caps.authentication.source, 'native');
    assert(calls.some(args => args.join(' ') === 'login status'));
    assert.equal(await readFile(config, 'utf8'), source);
    assert(!JSON.stringify(caps).includes('UNUSED_EXAMPLE'));
  }
  assert.equal((await probeClient('codex', options, fixtureProbe('codex', [], false))).blockers[0]?.code, 'SUBSCRIPTION_SIGN_IN_REQUIRED');
  assert.deepEqual(await configurationConflicts('codex', { environment: options.environment }), ['configuration:provider_override']);
  await writeFile(workspace, unused);
  assert.deepEqual(await configurationConflicts('codex', options, [workspace]), ['configuration:provider_override']);
  assert.deepEqual(await configurationConflicts('codex', { ...options, environment: { ...options.environment, OPENAI_BASE_URL: 'https://example.invalid' } }), ['environment:OPENAI_BASE_URL']);
  for (const source of ['model_provider="unused"\n' + unused, unused.replace('.unused]', '.openai]'),
    'forced_login_method="api"\n' + unused, 'base_url="https://example.invalid"\n' + unused,
    unused + 'api_key="example"\n', 'model_providers = []', 'model_providers.alt = "invalid"',
    '[model_providers.alt]\nbase_url = { api_key = "example" }', 'invalid TOML']) {
    await writeFile(config, source);
    assert.equal((await probeClient('codex', options, fixtureProbe('codex', []))).blockers[0]?.code, 'AUTH_MODE_CONFLICT');
  }
});
test('Codex Persistent requires an explicit match for the requested model in the native catalog', async t => {
  const home = await mkdtemp(join(tmpdir(), 'codex-effort-'));
  t.after(() => rm(home, { recursive: true, force: true }));
  const options = { homeDirectory: home, environment: {}, configuration: { model: 'selected-model', effort: 'persistent' } };
  const catalog = (slug: string, effort: string) => JSON.stringify({ models: [{ slug, supported_reasoning_levels: [{ effort }] }] });
  for (const [stdout, expected] of [[catalog('selected-model', 'persistent'), undefined],
    [catalog('selected-model', 'ultra'), 'EFFORT_UNSUPPORTED'], [catalog('another-model', 'persistent'), 'EFFORT_UNVERIFIED'],
    ['invalid response', 'EFFORT_UNVERIFIED']] as const) {
    const probe = fixtureProbe('codex', []);
    const caps = await probeClient('codex', options, async (exe, args) =>
      args[0] === 'debug' && args[1] === 'models' ? { code: 0, complete: true, stdout, stderr: '' } : probe(exe, args));
    assert.equal(caps.blockers[0]?.code, expected);
    assert.equal(caps.supported, expected === undefined);
  }
});
test('native outcomes do not turn authentication errors or missing terminal events into completed trials', () => {
  assert.equal(nativeFact('claude-code', { type: 'result', subtype: 'success', is_error: true, result: 'OAuth failed' }, 'claude-code:stream').terminal, null);
  assert.equal(nativeFact('claude-code', { type: 'result', subtype: 'success', is_error: false }, 'claude-code:stream').terminal, 'completed');
  assert.equal(nativeFact('codex', { type: 'turn.completed' }, 'codex:stream').terminal, 'completed');
  for (const status of ['CANCELED', 'INTERRUPTED', 'INVALID', 'WAITING', 'RUNNING']) assert.equal(nativeFact('antigravity-cli', { event: 'result', result: { status } }, 'antigravity-cli:stream').terminal, null);
  assert.equal(nativeFact('antigravity-cli', { event: 'result', result: { status: 'SUCCESS', response: 'done' } }, 'antigravity-cli:stream').terminal, 'completed');
});
test('observed model and effort preserve native pointers and do not infer a missing setting', () => {
  const codex = nativeFact('codex', { type: 'turn_context', payload: { model: 'different-model', effort: 'low' } }, 'codex:transcript');
  assert.equal(codex.modelPointer, '/payload/model'); assert.equal(codex.effort, 'low');
  const claude = nativeFact('claude-code', { received_at: time, payload: { hook_event_name: 'PostToolUse', effort: { level: 'max' } } }, 'claude-code:hooks');
  assert.equal(claude.effort, 'max'); assert.equal(claude.effortPointer, '/payload/effort/level');
  const agy = nativeFact('antigravity-cli', { event: 'init', init: { model: 'model-max' } }, 'antigravity-cli:stream');
  assert.equal(agy.model, 'model-max'); assert.equal(agy.effort, null);
});
test('an actual generated tool call is a model response, while an empty native result is not', () => {
  const response = nativeFact('antigravity-cli', { type: 'PLANNER_RESPONSE', model: 'example', tool_calls: [{ name: 'run_command', args: { CommandLine: 'denied test' } }] }, 'antigravity-cli:transcript');
  assert.equal(response.responsePointer, '/tool_calls');
  assert.equal(nativeFact('antigravity-cli', { event: 'result', result: { status: 'SUCCESS', response: '' } }, 'antigravity-cli:stream').responsePointer, null);
  assert.equal(nativeFact('codex', { type: 'response_item', payload: { type: 'function_call', name: 'read_file', arguments: '{}' } }, 'codex:transcript').responsePointer, '/payload');
});
test('hook capture is inert outside a run, preserves unknown fields and neither injects nor blocks', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'client-hook-'));
  async function* input() { yield Buffer.from('{"hook_event_name":"Stop","unknown":{"safe":true}}'); }
  await captureHook(input(), {}); assert.equal((await readdir(directory)).length, 0);
  await captureHook(input(), { CONTRIBUTE_HOOK_DIRECTORY: directory });
  const files = (await readdir(directory)).filter(name => !name.startsWith('.')); assert.equal(files.length, 1);
  const data = JSON.parse(await readFile(join(directory, files[0]!), 'utf8')); assert.equal(data.payload.unknown.safe, true);
  for (const client of Object.keys(PINNED_CLIENTS) as ClientId[]) { const config = JSON.stringify(hookDefinition(client)); assert(!config.includes('additionalContext')); assert(!config.includes('decision')); }
  await assert.rejects(() => captureHook((async function* () { yield Buffer.alloc(2 * 1024 * 1024 + 1); })(), { CONTRIBUTE_HOOK_DIRECTORY: directory }));
});
test('workspace recorder merge retains existing hooks and is idempotent', async () => {
  const workspace = await mkdtemp(join(tmpdir(), 'client-merge-')); await mkdir(join(workspace, '.codex'));
  await writeFile(join(workspace, '.codex/hooks.json'), JSON.stringify({ hooks: { Stop: [{ hooks: [{ type: 'command', command: 'trusted-existing-hook' }] }] } }));
  await installWorkspaceHooks('codex', workspace); const first = await readFile(join(workspace, '.codex/hooks.json'), 'utf8');
  await installWorkspaceHooks('codex', workspace); assert.equal(await readFile(join(workspace, '.codex/hooks.json'), 'utf8'), first); assert(first.includes('trusted-existing-hook'));
});
test('Antigravity recorder delegates tool permissions and sequences concurrent hooks', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'client-hook-concurrent-'));
  const input = async function* () { yield Buffer.from('{"hookEventName":"PreToolUse","toolCall":{"name":"read_file"}}'); };
  assert.deepEqual(await captureHook(input(), {}), { decision: 'allow' });
  const responses = await Promise.all(Array.from({ length: 16 }, () => captureHook(input(), { CONTRIBUTE_HOOK_DIRECTORY: directory })));
  assert(responses.every(response => JSON.stringify(response) === '{"decision":"allow"}'));
  const files = (await readdir(directory)).filter(name => !name.startsWith('.')).sort();
  assert.equal(files.length, 16);
  for (const [index, file] of files.entries()) assert.equal(JSON.parse(await readFile(join(directory, file), 'utf8')).sequence, index);
  assert.equal(JSON.parse(await readFile(join(directory, '.sequence.json'), 'utf8')).next, 16);
});
test('Antigravity full transcript binds exact native locator and corroborates the wrapped seed', async () => {
  const root = await mkdtemp(join(tmpdir(), 'client-agy-')), home = join(root, 'home'), run = join(root, 'run'), id = randomUUID();
  const native = join(home, '.gemini/antigravity-cli/brain', id, '.system_generated/logs'), captures = join(run, 'private/captures/segment-1'), hooks = join(run, 'private/hooks/segment-1');
  for (const directory of [native, captures, hooks]) await mkdir(directory, { recursive: true });
  const path = join(native, 'transcript_full.jsonl'), lines = async (path: string, values: unknown[]) => writeFile(path, values.map(v => JSON.stringify(v)).join('\n') + '\n');
  await lines(path, [{ step_index: 0, type: 'USER_INPUT', source: 'USER_EXPLICIT', content: '<USER_REQUEST>\nExact seed\n\n</USER_REQUEST>\n<ADDITIONAL_METADATA>native</ADDITIONAL_METADATA>' }, { step_index: 1, type: 'PLANNER_RESPONSE', model: 'gemini-model', content: 'done' }]);
  await lines(join(captures, 'stdout.ndjson'), [{ event: 'init', conversation_id: id, init: { model: 'gemini-model' } }, { event: 'result', result: { conversation_id: id, status: 'SUCCESS', response: 'done' } }]);
  await writeFile(join(captures, 'stderr.bin'), '');
  await captureHook((async function* () { yield JSON.stringify({ conversationId: id, hookEventName: 'PreInvocation', lastUserInput: 'Exact seed\n', transcriptPath: path }); })(), { CONTRIBUTE_HOOK_DIRECTORY: hooks });
  const request: CollectRequest = { runId: randomUUID(), segmentId: 'segment-1', runDirectory: run, workspace: root, nativeSessionId: null, process: { pid: 1, exit_code: 0, signal: null, started_at: time, ended_at: time, termination_reason: 'completed', stdout_path: join(captures, 'stdout.ndjson'), stderr_path: join(captures, 'stderr.bin'), capture_complete: true }, maxExportBytes: 1024 * 1024, maxLineBytes: 64 * 1024 };
  const inventory = await collectEvidence('antigravity-cli', request, { homeDirectory: home, environment: {} });
  assert.equal(inventory.gaps.length, 0);
  const normalized = await normalizeEvidence('antigravity-cli', inventory);
  assert.equal(normalized.gaps.length, 0); assert.equal(normalized.observations.seed?.json_pointer, '/payload/lastUserInput');
  assert.equal(normalized.observations.effort[0]?.source, 'unavailable');
});

async function collectionFixture() {
  const root = await mkdtemp(join(tmpdir(), 'client-evidence-')), home = join(root, 'home'), run = join(root, 'run'), native = join(home, '.codex/sessions/2026/12/05'), captures = join(run, 'private/captures/segment-1'), hooks = join(run, 'private/hooks/segment-1');
  await Promise.all([mkdir(native, { recursive: true }), mkdir(captures, { recursive: true }), mkdir(hooks, { recursive: true })]);
  const rootId = randomUUID(), childId = randomUUID(), rootPath = join(native, `rollout-${rootId}.jsonl`), childPath = join(native, `rollout-${childId}.jsonl`);
  const writeLines = async (path: string, data: unknown[]) => writeFile(path, data.map(v => JSON.stringify(v)).join('\n') + '\n');
  await writeLines(rootPath, [{ type: 'session_meta', payload: { id: rootId } }, { type: 'event_msg', payload: { type: 'user_message', message: 'exact seed' } }, { type: 'turn_context', payload: { model: 'observed-model', effort: 'high' } }, { type: 'event_msg', payload: { type: 'task_complete' } }]);
  await writeLines(childPath, [{ type: 'session_meta', payload: { id: childId, source: { subagent: { parent_thread_id: rootId } } } }, { type: 'event_msg', payload: { type: 'agent_message', message: 'child answer' } }, { type: 'event_msg', payload: { type: 'task_complete' } }]);
  await writeLines(join(captures, 'stdout.ndjson'), [{ type: 'thread.started', thread_id: rootId }, { type: 'turn.completed' }]); await writeFile(join(captures, 'stderr.bin'), '');
  await writeLines(join(hooks, '1-abcdef12.json'), [{ received_at: time, payload: { hook_event_name: 'SessionStart', session_id: rootId, transcript_path: rootPath } }]);
  await writeLines(join(hooks, '2-abcdef12.json'), [{ received_at: time, payload: { hook_event_name: 'SubagentStart', session_id: rootId, agent_id: childId } }]);
  await writeLines(join(hooks, '3-abcdef12.json'), [{ received_at: time, payload: { hook_event_name: 'SubagentStop', session_id: rootId, agent_id: childId, agent_transcript_path: childPath } }]);
  const request: CollectRequest = { runId: randomUUID(), segmentId: 'segment-1', runDirectory: run, workspace: join(root, 'workspace'), nativeSessionId: null, process: { pid: 1, exit_code: 0, signal: null, started_at: time, ended_at: time, termination_reason: 'completed', stdout_path: join(captures, 'stdout.ndjson'), stderr_path: join(captures, 'stderr.bin'), capture_complete: true }, maxExportBytes: 1024 * 1024, maxLineBytes: 64 * 1024 };
  return { root, home, run, native, rootId, childId, rootPath, childPath, hooks, request, writeLines };
}
test('collector copies only the linked graph, normalizes source-local pointers and leaves unrelated chats untouched', async () => {
  const f = await collectionFixture(); const unrelated = join(f.native, `rollout-${randomUUID()}.jsonl`); await writeFile(unrelated, 'PRIVATE_OTHER_CHAT\n');
  const inventory = await collectEvidence('codex', f.request, { homeDirectory: f.home, environment: {} }); assert.equal(inventory.gaps.length, 0); assert.equal(inventory.sessions.length, 2);
  const normalized = await normalizeEvidence('codex', inventory); assert.equal(normalized.observations.model[0]?.value, 'observed-model'); assert.equal(normalized.observations.effort[0]?.value, 'high');
  assert.equal(normalized.observations.seed?.record_ordinal, 1); assert.equal(normalized.observations.seed?.json_pointer, '/payload/message');
  for (const source of inventory.sources) { assert(source.path.startsWith(join(f.run, 'private'))); assert(!(await readFile(source.path, 'utf8')).includes('PRIVATE_OTHER_CHAT')); assert.equal((await hashFile(source.path)).sha256, source.sha256); }
  await writeFile(f.rootPath, 'mutated original'); assert.equal((await normalizeEvidence('codex', inventory)).observations.model[0]?.value, 'observed-model');
});
test('missing, remote, mismatched and symlink child transcripts produce evidence gaps', async () => {
  for (const kind of ['missing', 'remote', 'mismatched', 'symlink']) {
    if (kind === 'symlink' && process.platform === 'win32') continue;
    const f = await collectionFixture(); let childPath = f.childPath;
    if (kind === 'missing') { childPath = join(f.native, 'missing.jsonl'); await writeFile(f.childPath, ''); }
    if (kind === 'remote') { childPath = 'https://example.com/transcript'; await writeFile(f.childPath, ''); }
    if (kind === 'mismatched') await f.writeLines(f.childPath, [{ type: 'session_meta', payload: { id: randomUUID() } }, { secret: 'UNRELATED_PRIVATE_CHAT' }]);
    if (kind === 'symlink') { childPath = join(f.native, 'linked.jsonl'); await symlink(f.childPath, childPath); }
    await f.writeLines(join(f.hooks, '3-abcdef12.json'), [{ received_at: time, payload: { hook_event_name: 'SubagentStop', session_id: f.rootId, agent_id: f.childId, agent_transcript_path: childPath } }]);
    const inventory = await collectEvidence('codex', f.request, { homeDirectory: f.home, environment: {} }); assert(inventory.gaps.some(g => g.code === 'transcript-unreadable')); assert(inventory.gaps.some(g => g.code === 'transcript-missing'));
    for (const source of inventory.sources) assert(!(await readFile(source.path, 'utf8')).includes('UNRELATED_PRIVATE_CHAT'));
  }
});
test('truncated stream, absent effort and missing root terminal remain explicit', async () => {
  const f = await collectionFixture(); await writeFile(f.request.process.stdout_path, '{"type":"thread.started","thread_id":"'+f.rootId+'"}\n{broken');
  await f.writeLines(f.rootPath, [{ type: 'session_meta', payload: { id: f.rootId } }, { type: 'event_msg', payload: { type: 'user_message', message: 'seed' } }]);
  const inventory = await collectEvidence('codex', f.request, { homeDirectory: f.home, environment: {} }); const normalized = await normalizeEvidence('codex', inventory);
  assert(inventory.gaps.some(g => g.code === 'native-parse-gap')); assert(inventory.gaps.some(g => g.code === 'session-not-settled')); assert.equal(normalized.observations.effort[0]?.source, 'unavailable'); assert.equal(normalized.observations.terminal, null);
});
test('Codex inherited child history is context, and native agent-path aliases resolve to the captured UUID', async () => {
  const f = await collectionFixture(), alias = '/root/arithmetic_check';
  await f.writeLines(f.rootPath, [{ type: 'session_meta', payload: { id: f.rootId } }, { type: 'response_item', payload: { type: 'function_call', name: 'spawn_agent', call_id: 'spawn-1' } }, { type: 'response_item', payload: { type: 'function_call_output', call_id: 'spawn-1', output: JSON.stringify({ task_name: alias }) } }, { type: 'event_msg', payload: { type: 'agent_message', message: 'actual parent final' } }, { type: 'event_msg', payload: { type: 'task_complete' } }]);
  await f.writeLines(f.childPath, [
    { type: 'session_meta', payload: { id: f.childId, forked_from_id: f.rootId, source: { subagent: { thread_spawn: { parent_thread_id: f.rootId, agent_path: alias } } } } },
    { type: 'session_meta', payload: { id: f.rootId } },
    { type: 'response_item', payload: { type: 'function_call', name: 'spawn_agent', call_id: 'spawn-1' } },
    { type: 'event_msg', payload: { type: 'agent_message', message: 'inherited parent message' } },
    { type: 'event_msg', payload: { type: 'thread_settings_applied', thread_id: f.childId } },
    { type: 'event_msg', payload: { type: 'agent_message', message: 'child final' } },
    { type: 'event_msg', payload: { type: 'task_complete' } },
  ]);
  await f.writeLines(join(f.hooks, '2-abcdef12.json'), [{ received_at: time, payload: { hook_event_name: 'SubagentStart', session_id: f.rootId, agent_id: f.childId, transcript_path: f.childPath } }]);
  const inventory = await collectEvidence('codex', f.request, { homeDirectory: f.home, environment: {} }); assert.equal(inventory.gaps.length, 0); assert.equal(inventory.sessions.length, 2); assert(!inventory.sessions.some(s => s.id === alias));
  const normalized = await normalizeEvidence('codex', inventory);
  assert(normalized.events.some(e => e.native_type === 'inherited:response_item:function_call' && e.kind === 'context_change'));
  assert.equal(normalized.observations.response?.record_ordinal, 3);
  assert(normalized.events.some(e => e.related_session_id === f.childId));
});
test('Codex resume resolves earlier task-name children from bound metadata and freshly checks their traces', async () => {
  for (const mode of ['valid', 'no-hint', 'wrong-root', 'changed-source', 'reawakened', 'late-native-work', 'foreign-parent']) {
    const f = await collectionFixture(), alias = '/root/arithmetic_check';
    await f.writeLines(f.rootPath, [{ type: 'session_meta', payload: { id: f.rootId } }, { type: 'response_item', payload: { type: 'function_call', name: 'spawn_agent', call_id: 'spawn-1' } }, { type: 'response_item', payload: { type: 'function_call_output', call_id: 'spawn-1', output: JSON.stringify({ task_name: alias }) } }, { type: 'event_msg', payload: { type: 'task_complete' } }]);
    const meta = { type: 'session_meta', payload: { id: f.childId, parent_thread_id: f.rootId, agent_path: alias, source: { subagent: { thread_spawn: { parent_thread_id: f.rootId, agent_path: alias } } } } };
    await f.writeLines(f.childPath, [meta, { type: 'event_msg', payload: { type: 'agent_message', message: 'earlier child answer' } }, { type: 'event_msg', payload: { type: 'task_complete' } }]);
    const prior = await collectEvidence('codex', f.request, { homeDirectory: f.home, environment: {} }); assert.equal(prior.gaps.length, 0);
    const hooks = join(f.run, 'private/hooks/segment-2'); await mkdir(hooks);
    await f.writeLines(join(hooks, '1-abcdef12.json'), [{ received_at: time, payload: { hook_event_name: 'SessionStart', session_id: f.rootId, transcript_path: f.rootPath } }]);
    await f.writeLines(f.childPath, [meta, { type: 'event_msg', payload: { type: 'agent_message', message: 'fresh current child bytes' } }, ...(mode === 'reawakened' ? [] : [{ type: 'event_msg', payload: { type: 'task_complete' } }])]);
    if (mode === 'late-native-work') await f.writeLines(f.childPath, [meta, { type: 'event_msg', payload: { type: 'task_complete' } }, { type: 'event_msg', payload: { type: 'user_message', message: 'more work after the old ending' } }, { type: 'response_item', payload: { type: 'function_call', name: 'read_file', call_id: 'late-call' } }]);
    if (mode === 'foreign-parent') { const foreign = structuredClone(meta), parent = randomUUID(); foreign.payload.parent_thread_id = parent; foreign.payload.source.subagent.thread_spawn.parent_thread_id = parent; await f.writeLines(f.childPath, [foreign, { type: 'event_msg', payload: { type: 'agent_message', message: 'FOREIGN_PARENT_PRIVATE_CANARY' } }]); }
    if (mode === 'reawakened') await f.writeLines(join(hooks, '2-abcdef12.json'), [{ received_at: time, payload: { hook_event_name: 'SubagentStart', session_id: f.rootId, agent_id: f.childId } }]);
    if (mode === 'wrong-root') prior.rootSessionId = randomUUID();
    if (mode === 'changed-source') { const source = prior.sources.find(s => s.format.endsWith(':transcript') && prior.sessions.find(s => s.id === f.childId)!.source_ids.includes(s.id))!; await chmod(source.path, 0o600); await writeFile(source.path, 'changed capture'); }
    const current = await collectEvidence('codex', { ...f.request, segmentId: 'segment-2', nativeSessionId: f.rootId, priorCaptures: mode === 'no-hint' ? [] : [prior] }, { homeDirectory: f.home, environment: {} });
    if (mode === 'valid') { assert.equal(current.gaps.length, 0); assert.equal(current.sessions.length, 2); const child = current.sessions.find(s => s.id === f.childId)!; assert(child.terminal_observed); const source = current.sources.find(s => s.format.endsWith(':transcript') && child.source_ids.includes(s.id))!; assert.match(await readFile(source.path, 'utf8'), /fresh current child bytes/); }
    else { assert(current.gaps.some(g => g.required)); if (['reawakened', 'late-native-work'].includes(mode)) assert.equal(current.sessions.find(s => s.id === f.childId)!.terminal_observed, false); }
    for (const source of current.sources) assert(!(await readFile(source.path, 'utf8')).includes('FOREIGN_PARENT_PRIVATE_CANARY'));
  }
});
test('native preparation uses exact seed, preserves harness defaults and exact resume ID', async () => {
  for (const client of Object.keys(PINNED_CLIENTS) as ClientId[]) {
    const root = await mkdtemp(join(tmpdir(), 'client-prepare-')), workspace = join(root, 'workspace'); await mkdir(workspace); await writeFile(join(root, 'seed.txt'), 'Exact seed\n');
    const options = { homeDirectory: join(root, 'home'), environment: {}, includedPlanDeclared: true }, capabilities = await probeClient(client, options, fixtureProbe(client, [])), definition = task();
    const accessMode = client === 'claude-code' ? 'acceptEdits' : client === 'codex' ? 'workspace-write' : 'accept-edits'; definition.condition.allowed_access = [accessMode];
    const adapter = new NativeClientAdapter(client, options), request = { task: definition, taskDigest: 'a'.repeat(64), runId: randomUUID(), segmentId: 'segment-1', workspace, runDirectory: root, seedPath: join(root, 'seed.txt'), configuration: { model: 'explicit-model', effort: 'low' }, capabilities, accessMode, declarationDigest: 'b'.repeat(64) };
    const persistent = { model: 'gpt-6.3-astra', effort: 'persistent' };
    if (client === 'codex') request.configuration = persistent;
    else await assert.rejects(adapter.prepare({ ...request, configuration: persistent }), { code: 'EFFORT_UNSUPPORTED' });
    await assert.rejects(adapter.prepare({ ...request, configuration: { ...request.configuration, effort: 'unknown' } }), { code: 'EFFORT_UNSUPPORTED' });
    const spec = await adapter.prepare(request);
    assert(!spec.argv.some(arg => /bypass|skip-permissions|ignore-user-config|disable-slash|no-session-persistence|ephemeral|--last|--continue/.test(arg)));
    assert.equal(spec.declaration_sha256, request.declarationDigest);
    if (client === 'antigravity-cli') assert.equal(JSON.parse(await readFile(spec.stdin_path!, 'utf8')).message.content, 'Exact seed\n'); else assert.equal(await readFile(spec.stdin_path!, 'utf8'), 'Exact seed\n');
    const resumed = await adapter.resume({ ...request, segmentId: 'segment-2', nativeSessionId: 'exact-native-session', previousClientVersion: capabilities.version, previousConfiguration: request.configuration, continuationPromptPath: join(root, 'seed.txt') });
    assert(resumed.argv.includes('exact-native-session'));
    if (client === 'codex') for (const launch of [spec, resumed]) {
      assert.deepEqual(launch.selected_configuration, persistent);
      assert.equal(launch.argv[launch.argv.indexOf('--model') + 1], persistent.model);
      assert(launch.argv.includes('model_reasoning_effort="persistent"'));
    }
    await assert.rejects(() => adapter.resume({ ...request, nativeSessionId: 'exact-native-session', previousClientVersion: capabilities.version, previousConfiguration: { model: 'changed', effort: 'low' }, continuationPromptPath: join(root, 'seed.txt') }));
  }
});
test('a reawakened child is unsettled even when its earlier transcript has a final answer', async () => {
  const f = await collectionFixture();
  await f.writeLines(join(f.hooks, '4-abcdef12.json'), [{ received_at: time, payload: { hook_event_name: 'SubagentStart', session_id: f.rootId, agent_id: f.childId } }]);
  const inventory = await collectEvidence('codex', f.request, { homeDirectory: f.home, environment: {} });
  assert.equal(inventory.sessions.find(s => s.id === f.childId)?.terminal_observed, false);
  assert(inventory.gaps.some(g => g.code === 'session-not-settled' && g.session_id === f.childId));
});
