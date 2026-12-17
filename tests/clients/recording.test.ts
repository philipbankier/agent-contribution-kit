import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { configurationConflicts, probeClient, PINNED_CLIENTS, type ProbeResult } from '../../src/clients/probe.js';
import { NativeClientAdapter } from '../../src/clients/adapter.js';
import { recorderHookCommand } from '../../src/clients/hooks.js';
import { collectEvidence, normalizeEvidence } from '../../src/clients/evidence.js';
import { participationProblems } from '../../src/core/participation.js';
import { task } from '../../fixtures/contracts/builders.js';
import type { ClientId } from '../../src/contracts/types.js';
import type { CollectRequest, ProbeOptions } from '../../src/core/client.js';

async function directory(t: { after(fn: () => Promise<void>): void }) {
  const root = await mkdtemp(join(tmpdir(), 'ack-recording-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  return root;
}
function probe(client: ClientId, flags: string, calls: string[][] = []) {
  return async (_executable: string, args: string[]): Promise<ProbeResult> => {
    calls.push(args);
    return { code: 0, complete: true, stderr: '', stdout: args.includes('--version') ? PINNED_CLIENTS[client] :
      args.includes('--help') ? flags : client === 'codex' ? 'Logged in using ChatGPT\n' :
        JSON.stringify({ loggedIn: true, authMethod: 'claude.ai', apiProvider: 'firstParty' }) };
  };
}
const participation = { setup: 'existing', surface: 'cli', access: 'native', network: true } as const;
function definition() {
  const value = task();
  value.extensions = { evidence_policy: 'reviewed', participation: { setups: ['existing'], platforms: 'any' } };
  value.condition.allowed_access = ['native','workspace-write','danger-full-access'];
  value.condition.allowed_tools = ['filesystem','shell','network'];
  value.condition.required_capabilities = [];
  return value;
}

test('reviewed execution works without recording flags; strict and required execution flags still block', async t => {
  const home = await directory(t);
  for (const client of ['codex', 'claude-code'] as const) {
    const flags = client === 'codex' ? '--model' : '--settings --effort --input-format --model --output-format';
    const options: ProbeOptions = { homeDirectory: home, environment: {}, includedPlanDeclared: true, participation, configuration: { model: 'selected-model', effort: 'low' }, evidencePolicy: 'reviewed' };
    const calls: string[][] = [];
    const reviewed = await probeClient(client, options, probe(client, flags, calls));
    assert.equal(reviewed.supported, true);
    assert(reviewed.recording?.limitations.length);
    assert.equal(reviewed.capabilities.find(c => c.id === 'native-stream')?.available, false);
    assert(calls.some(args => args[0] === (client === 'codex' ? 'login' : 'auth')));
    const strict = await probeClient(client, { ...options, evidencePolicy: 'strict' }, probe(client, flags));
    assert.equal(strict.supported, false);
    assert.equal(strict.blockers[0]?.code, 'CLIENT_CAPABILITIES_MISSING');
    const missingRequired = await probeClient(client, options, probe(client, flags.replace(client === 'codex' ? '--model' : '--settings', '')));
    assert.equal(missingRequired.supported, false);
  }
});

test('selected Codex profile and effective provider determine billing conflicts, dormant tables do not', async t => {
  const home = await directory(t), file = join(home, 'config.toml');
  const base = '[model_providers.other]\nbase_url="https://example.invalid/v1"\nenv_key="PRIVATE_KEY_NAME"\n[profiles.other_project]\nmodel_provider="other"\n[profiles.normal]\nmodel_provider="openai"\n';
  const options: ProbeOptions = { environment: { CODEX_HOME: home }, participation, clientVersion: '0.133.0' };
  await writeFile(file, base);
  assert.deepEqual(await configurationConflicts('codex', options), []);
  assert.deepEqual(await configurationConflicts('codex', { ...options, configurationProfile: 'other_project' }), ['configuration:provider_override']);
  await writeFile(file, 'profile="other_project"\n' + base);
  assert.deepEqual(await configurationConflicts('codex', options), ['configuration:provider_override']);
  assert.deepEqual(await configurationConflicts('codex', { ...options, configurationProfile: 'normal' }), []);
  await writeFile(file, 'model_provider="other"\nprofile="normal"\n' + base);
  assert.deepEqual(await configurationConflicts('codex', options), []);
  assert.deepEqual(await configurationConflicts('codex', { ...options, configurationProfile: 'missing' }), ['configuration:provider_override']);
  assert.deepEqual(await configurationConflicts('codex', { ...options, environment: { ...options.environment, OPENAI_API_KEY: 'test-only-not-a-credential' } }), ['environment:OPENAI_API_KEY']);
  assert.equal(await readFile(file, 'utf8'), 'model_provider="other"\nprofile="normal"\n' + base);
});

test('current Codex uses only explicitly selected profile files and ignores legacy or project provider selectors', async t => {
  const home = await directory(t), file = join(home, 'config.toml'), workspace = join(home, 'project.toml');
  const options: ProbeOptions = { environment: { CODEX_HOME: home }, participation, clientVersion: '0.164.0' };
  const dormant = 'profile="unused"\n[profiles.unused]\nmodel_provider="other"\n[model_providers.other]\nbase_url="https://example.invalid"\n';
  await writeFile(file, dormant);
  await writeFile(join(home, 'paid.config.toml'), 'model_provider="other"\n');
  await writeFile(join(home, 'normal.config.toml'), 'model_provider="openai"\n');
  await writeFile(workspace, 'model_provider="other"\n');
  assert.deepEqual(await configurationConflicts('codex', options, [workspace]), []);
  assert.deepEqual(await configurationConflicts('codex', { ...options, configurationProfile: 'normal' }), []);
  assert.deepEqual(await configurationConflicts('codex', { ...options, configurationProfile: 'paid' }), ['configuration:provider_override']);
  assert.deepEqual(await configurationConflicts('codex', { ...options, configurationProfile: '../outside' }), ['configuration:profile_unavailable']);
  assert.deepEqual(await configurationConflicts('codex', { ...options, configurationProfile: 'missing' }), ['configuration:unreadable']);
  for (const override of ['openai_base_url="https://example.invalid"', '[model_providers.openai.http_headers]\nAuthorization="test-only"', '[model_providers.openai]\nrequires_openai_auth=false']) {
    await writeFile(file, override + '\n');
    assert.deepEqual(await configurationConflicts('codex', options), ['configuration:provider_override']);
  }
});

test('Claude resolves active settings instead of inactive project metadata or unrelated tool credentials', async t => {
  const home = await directory(t), config = join(home, '.claude'), project = join(home, 'project');
  await mkdir(config); await mkdir(project);
  await writeFile(join(home, '.claude.json'), JSON.stringify({ projects: { '/unused/project': { apiKeyHelper: 'unused-private-helper' } } }));
  await writeFile(join(config, 'settings.json'), JSON.stringify({ apiKeyHelper: 'active-private-helper', mcpServers: { unrelated: { env: { ANTHROPIC_API_KEY: 'not-model-routing' } } } }));
  const options: ProbeOptions = { homeDirectory: home, environment: {} };
  assert.deepEqual(await configurationConflicts('claude-code', options), ['configuration:provider_override']);
  const local = join(project, 'settings.local.json');
  await writeFile(local, JSON.stringify({ apiKeyHelper: '' }));
  assert.deepEqual(await configurationConflicts('claude-code', options, [local]), []);
  await writeFile(local, JSON.stringify({ apiKeyHelper: '', env: { ANTHROPIC_BASE_URL: 'https://example.invalid' } }));
  assert.deepEqual(await configurationConflicts('claude-code', options, [local]), ['configuration:provider_override']);
});

test('reviewed launch preserves choices, installs Claude hooks and skips unsupported recorder flags and Codex hook setup', async t => {
  const root = await directory(t);
  for (const client of ['codex', 'claude-code'] as const) {
    const run = join(root, client), workspace = join(run, 'workspace'); await mkdir(workspace, { recursive: true });
    const seed = join(run, 'seed.txt'); await writeFile(seed, 'Exact seed\n');
    const flags = client === 'codex' ? '--model' : '--settings --effort --input-format --model --output-format';
    const options: ProbeOptions = { homeDirectory: join(root, 'home'), environment: { PATH: process.env.PATH }, includedPlanDeclared: true, participation, evidencePolicy: 'reviewed' };
    const configuration = { model: 'exact-model', effort: 'high' };
    const capabilities = await probeClient(client, { ...options, configuration }, probe(client, flags));
    capabilities.executable = process.execPath; // Fixture: metadata commands fail immediately, without any model invocation.
    const adapter = new NativeClientAdapter(client, options);
    const request = { task: definition(), taskDigest: 'a'.repeat(64), runId: randomUUID(), segmentId: 'segment-1', workspace, runDirectory: run, seedPath: seed, configuration, capabilities, accessMode: 'native', declarationDigest: 'b'.repeat(64) };
    const spec = await adapter.prepare(request);
    assert.deepEqual(spec.selected_configuration, configuration);
    assert.equal(spec.argv[spec.argv.indexOf('--model') + 1], configuration.model);
    assert(!spec.argv.some(arg => /--(?:json|include-hook-events|forward-subagent-text|session-id|output-format|verbose|sandbox|permission-mode)/.test(arg)));
    assert(!spec.argv.some(arg => /network_access|bypass|skip-permissions/.test(arg)));
    assert.equal(spec.native_session_id, null);
    assert.equal(await readFile(spec.stdin_path!, 'utf8'), 'Exact seed\n');
    if (client === 'codex') {
      assert(spec.argv.includes('model_reasoning_effort="high"'));
      assert.equal(spec.metadata.hook_review_required, false);
      assert(!(await readdir(workspace)).includes('.codex'));
      adapter.probe = async () => capabilities;
      await adapter.assertLaunchReady(spec);
      assert.equal(spec.metadata.hook_review_required, false);
      assert.equal((spec.metadata.codex_skill_discovery as { catalog_observed?: boolean }).catalog_observed, false);
    } else {
      assert.equal(spec.argv[spec.argv.indexOf('--effort') + 1], 'high');
      const settings = JSON.parse(await readFile(spec.argv[spec.argv.indexOf('--settings') + 1]!, 'utf8'));
      assert.deepEqual(Object.keys(settings.hooks), ['SessionStart', 'UserPromptSubmit', 'PreToolUse', 'PostToolUse', 'SubagentStart', 'SubagentStop', 'Stop', 'SessionEnd']);
      for (const groups of Object.values(settings.hooks)) assert.deepEqual(groups, [{ hooks: [{ type: 'command', command: recorderHookCommand(), timeout: 30 }] }]);
      assert.equal(spec.set_environment.CONTRIBUTE_HOOK_DIRECTORY, join(run, 'private', 'hooks', 'segment-1'));
      assert.equal(settings.autoMemoryEnabled, undefined, 'existing Claude memory settings are preserved');
      assert.equal(settings.claudeMdExcludes, undefined, 'existing instruction discovery is preserved');
      assert.equal(settings.switchModelsOnFlag, false);
      assert.deepEqual(settings.fallbackModel, []);
      await assert.rejects(adapter.resume({ ...request, segmentId: 'segment-2', nativeSessionId: 'exact-native-session', previousClientVersion: capabilities.version, previousConfiguration: configuration, continuationPromptPath: seed }), { code: 'RESUME_UNSUPPORTED' });
    }
  }
});

test('existing Codex permissions are allowed only when the creator explicitly permits that mode', () => {
  const value = definition();
  for (const access of ['native','workspace-write','danger-full-access']) assert.deepEqual(participationProblems(value, { ...participation, access }, 'codex', 'cli', PINNED_CLIENTS.codex, 'selected-model'), []);
  value.condition.allowed_tools = ['filesystem','shell'];
  for (const access of ['native','danger-full-access']) assert(participationProblems(value, { ...participation, access, network: false }, 'codex', 'cli', PINNED_CLIENTS.codex, 'selected-model').some(message => message.includes('network isolation')));
  assert.deepEqual(participationProblems(value, { ...participation, access: 'workspace-write', network: false }, 'codex', 'cli', PINNED_CLIENTS.codex, 'selected-model'), []);
  value.condition.allowed_tools.push('network');
  value.condition.allowed_access = ['workspace-write'];
  assert(participationProblems(value, participation, 'codex', 'cli', PINNED_CLIENTS.codex, 'selected-model').length);
});

test('missing native identifiers remain null with no invented sessions or requested model observations', async t => {
  for (const client of ['codex', 'claude-code'] as const) {
    const root = await directory(t), workspace = join(root, 'workspace'); await mkdir(workspace);
    const stdout = join(root, 'stdout.ndjson'), stderr = join(root, 'stderr.bin');
    await writeFile(stdout, 'Useful plain text response without native metadata\n'); await writeFile(stderr, '');
    const request: CollectRequest = { runId: randomUUID(), segmentId: 'segment-1', runDirectory: root, workspace, nativeSessionId: null, maxExportBytes: 1024 * 1024, maxLineBytes: 65536,
      process: { pid: 123, exit_code: 0, signal: null, started_at: '2026-12-16T00:00:00.000Z', ended_at: '2026-12-16T00:01:00.000Z', termination_reason: 'unknown', stdout_path: stdout, stderr_path: stderr, capture_complete: true } };
    const inventory = await collectEvidence(client, request, { homeDirectory: join(root, 'home'), environment: {}, evidencePolicy: 'reviewed' });
    assert.equal(inventory.rootSessionId, null); assert.deepEqual(inventory.sessions, []);
    const normalized = await normalizeEvidence(client, inventory);
    assert.equal(normalized.schema_version, 2); assert.equal(normalized.root_session_id, null); assert.deepEqual(normalized.sessions, []);
    assert.deepEqual(normalized.observations.model, [{ value: null, source: 'unavailable', evidence: null }]);
    assert(normalized.gaps.some(gap => gap.code === 'root-session-unavailable'));
    assert(!JSON.stringify(normalized).includes('unresolved-'));
  }
});
