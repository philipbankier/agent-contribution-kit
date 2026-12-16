import { spawn } from 'node:child_process';
import { homedir, tmpdir } from 'node:os';
import { mkdtemp, rmdir } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { parse as parseToml } from 'smol-toml';
import { parseJsonStrict } from '../contracts/index.js';
import type { ClientId, JsonObject } from '../contracts/types.js';
import type { ClientCapabilities, ProbeOptions } from '../core/client.js';
import { readBounded } from '../shared/io.js';

import { adapterVersion, compatibleClient, PINNED_CLIENTS } from './compatibility.js';
import { claudeSubscriptionEnvironment, dedicatedEnvironment, verifyDedicatedProfile } from './dedicated.js';
import { resolveClientExecutable, withoutSubmissionCredentials } from './discovery.js';
export { ADAPTER_VERSION, PINNED_CLIENTS, VERIFIED_ADAPTER_VERSIONS } from './compatibility.js';
export { EXECUTABLES } from './discovery.js';
export interface ProbeResult { code: number | null; stdout: string; stderr: string; complete: boolean; spawnError?: string }
/** Read-only CLI probes are bounded, never invoke a model, and never return raw output to public diagnostics. */
export async function probeCommand(executable: string, argv: string[], environment: NodeJS.ProcessEnv, cwd?: string): Promise<ProbeResult> {
  return new Promise(resolveResult => {
    const child = spawn(executable, argv, { cwd, env: environment, shell: false, detached: process.platform !== 'win32', windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
    const outputs = { stdout: [] as Buffer[], stderr: [] as Buffer[] };
    let size = 0, complete = true, settled = false;
    const finish = (code: number | null, spawnError?: string) => {
      if (settled) return; settled = true; clearTimeout(timer);
      resolveResult({ code, stdout: Buffer.concat(outputs.stdout).toString('utf8'), stderr: Buffer.concat(outputs.stderr).toString('utf8'), complete, ...(spawnError ? { spawnError } : {}) });
    };
    const abort = () => {
      complete = false;
      try { if (process.platform !== 'win32' && child.pid) process.kill(-child.pid, 'SIGKILL'); else child.kill('SIGKILL'); } catch { /* already exited */ }
      child.stdout.destroy(); child.stderr.destroy(); child.unref(); finish(null);
    };
    const timer = setTimeout(abort, 15_000);
    const capture = (which: 'stdout' | 'stderr', bytes: Buffer) => {
      size += bytes.length;
      if (size > 2 * 1024 * 1024) { abort(); return; }
      outputs[which].push(Buffer.from(bytes));
    };
    child.stdout.on('data', bytes => capture('stdout', bytes)); child.stderr.on('data', bytes => capture('stderr', bytes));
    child.once('error', error => { complete = false; finish(null, (error as NodeJS.ErrnoException).code ?? 'UNKNOWN'); });
    child.once('close', finish);
  });
}
export function object(value: unknown): JsonObject {
  return value !== null && typeof value === 'object' && !Array.isArray(value) ? value as JsonObject : {};
}
export function string(value: unknown): string | null { return typeof value === 'string' && value.length > 0 ? value : null; }

const providerEnvironment: Record<ClientId, string[]> = {
  'claude-code': ['ANTHROPIC_API_KEY', 'ANTHROPIC_AUTH_TOKEN', 'ANTHROPIC_BASE_URL', 'ANTHROPIC_PROFILE', 'CLAUDE_CODE_USE_BEDROCK', 'CLAUDE_CODE_USE_VERTEX', 'CLAUDE_CODE_USE_FOUNDRY', 'ANTHROPIC_CUSTOM_HEADERS', 'CLAUDE_CODE_USE_ANTHROPIC_AWS', 'CLAUDE_CODE_USE_ANTHROPIC_GOOGLE_CLOUD', 'CLAUDE_CODE_USE_MANTLE'],
  codex: ['OPENAI_API_KEY', 'CODEX_API_KEY', 'CODEX_ACCESS_TOKEN', 'OPENAI_BASE_URL', 'CODEX_AUTH_JSON', 'CODEX_AUTH_PROVIDER'],
  'antigravity-cli': ['GEMINI_API_KEY', 'GOOGLE_API_KEY', 'GOOGLE_APPLICATION_CREDENTIALS', 'GOOGLE_GENAI_USE_VERTEXAI', 'ANTIGRAVITY_API_KEY', 'ANTIGRAVITY_BASE_URL'],
};
const dangerousKeys: Record<ClientId, Set<string>> = {
  'claude-code': new Set(['apiKeyHelper', 'apiKey', 'primaryApiKey', 'anthropicApiKey', ...providerEnvironment['claude-code']]),
  codex: new Set(['env_key', 'api_key', 'api_key_env_var', 'bearer_token', 'base_url', 'experimental_bearer_token', 'auth_token', 'OPENAI_API_KEY']),
  'antigravity-cli': new Set(['apiKey', 'geminiApiKey', 'apiEndpoint', 'baseUrl', 'GEMINI_API_KEY', 'GOOGLE_API_KEY', 'gcp']),
};
function active(value: unknown): boolean { return value !== undefined && value !== null && value !== false && value !== ''; }
function isOfficialEndpoint(client: ClientId, key: string, value: unknown): boolean {
  return client === 'claude-code' && key === 'ANTHROPIC_BASE_URL' && typeof value === 'string' &&
    /^https:\/\/api\.anthropic\.com(?::443)?\/?$/i.test(value);
}

/** A helper's account location and subscription can be shared, but its
 * messaging, entry point, session and tool settings must not reach a new CLI. */
export function claudeTrialEnvironment(env: NodeJS.ProcessEnv): NodeJS.ProcessEnv {
  const retained = new Set(['CLAUDE_CONFIG_DIR', 'CLAUDE_CODE_OAUTH_TOKEN', ...providerEnvironment['claude-code']]);
  return Object.fromEntries(Object.entries(withoutSubmissionCredentials(env)).filter(([name]) => retained.has(name) ||
    !/^(?:CLAUDE(?:CODE|_.*)|ANTHROPIC_(?:MODEL|DEFAULT_.*_MODEL)|CODEX_(?:APP_.*|MCP_.*|SESSION_ID|THREAD_ID|TOOL_CALL_ID|SAGE_.*|TASK_WORKSPACE_.*))$/i.test(name)));
}

function validLoginExpiry(expiry: unknown): boolean {
  if (expiry === null || expiry === undefined) return true; // No expiry reported by this CLI.
  if (typeof expiry !== 'number' && typeof expiry !== 'string') return false;
  const parsed = typeof expiry === 'string' && !/^\d+$/.test(expiry) ? Date.parse(expiry) : Number(expiry);
  return Number.isFinite(parsed) && (parsed < 1e12 ? parsed * 1000 : parsed) > Date.now();
}

/** Exercise the native sandbox against the declared public GitHub upstream.
 * No model request, credential helpers, redirects or interactive Git prompts. */
export async function probeCodexGit(executable: string, options: ProbeOptions, upstream: string, cwd?: string): Promise<boolean> {
  const participation = options.participation;
  if (!participation || participation.access !== 'workspace-write' || !participation.network ||
      !/^https:\/\/github\.com\/[A-Za-z0-9_-][A-Za-z0-9_.-]*\/[A-Za-z0-9_-][A-Za-z0-9_.-]*\/?$/.test(upstream)) return false;
  let source = options.environment ?? process.env;
  if (participation.setup === 'dedicated') {
    if (!options.profileDirectory) return false;
    await verifyDedicatedProfile(options.profileDirectory, 'codex');
    source = dedicatedEnvironment(options.profileDirectory, 'codex', source);
  }
  const env: NodeJS.ProcessEnv = {};
  for (const key of ['PATH','HOME','CODEX_HOME','LANG','LC_ALL','TMPDIR']) if (source[key]) env[key] = source[key];
  const parent = resolve(cwd ?? tmpdir()), isolated = await mkdtemp(join(parent, 'ack-git-'));
  try {
    // Codex still loads the selected profile. Git gets neither its credentials
    // nor a parent checkout's remotes, insteadOf rules, netrc or extra headers.
    const probe = await probeCommand(executable, ['sandbox', '-c', 'sandbox_mode="workspace-write"',
      '-c', 'sandbox_workspace_write.network_access=true', '--', '/usr/bin/env', '-i',
      'PATH=' + (env.PATH ?? '/usr/bin:/bin'), 'HOME=' + isolated, 'GIT_CEILING_DIRECTORIES=' + parent,
      'GIT_TERMINAL_PROMPT=0', 'GIT_CONFIG_NOSYSTEM=1', 'GIT_CONFIG_GLOBAL=/dev/null', 'GIT_ASKPASS=/usr/bin/false',
      'git', '-c', 'credential.helper=', '-c', 'http.followRedirects=false', 'ls-remote', '--exit-code', upstream, 'HEAD'], env, isolated);
    return probe.complete && probe.code === 0 && /^(?:[a-f0-9]{40}|[a-f0-9]{64})\s+HEAD$/m.test(probe.stdout);
  } finally { await rmdir(isolated).catch(() => {}); }
}

/** Inspect only settings that participate in this client's active billing route.
 * Credentials for unrelated tools and unselected provider/profile tables are
 * not native model authentication. Never read or print credential values. */
function inspectAuthentication(client: ClientId, value: unknown): boolean {
  const config = object(value);
  for (const [key, item] of Object.entries(config)) {
    if (dangerousKeys[client].has(key) && active(item) && !isOfficialEndpoint(client, key, item)) return true;
  }
  if (client === 'codex') return (active(config.model_provider) && config.model_provider !== 'openai') ||
    (active(config.forced_login_method) && config.forced_login_method !== 'chatgpt') ||
    ['openai_base_url','chatgpt_base_url'].some(key => active(config[key]));
  if (client === 'antigravity-cli' && active(config.modelProvider)) return true;
  return client === 'claude-code' && inspectAuthenticationEnvironment(config.env);
}
function inspectAuthenticationEnvironment(value: unknown): boolean {
  const env = object(value);
  return providerEnvironment['claude-code'].some(key => active(env[key]) && !isOfficialEndpoint('claude-code', key, env[key]));
}
function mergeConfiguration(base: JsonObject, higher: JsonObject): JsonObject {
  const result: JsonObject = Object.assign(Object.create(null) as JsonObject, base);
  for (const [key, value] of Object.entries(higher)) {
    result[key] = value && typeof value === 'object' && !Array.isArray(value) &&
      result[key] && typeof result[key] === 'object' && !Array.isArray(result[key])
      ? mergeConfiguration(object(result[key]), object(value)) : value;
  }
  return result;
}
/** Resolve the selected profile before examining its provider. Dormant profiles
 * cannot select a billing route; the native CLI still validates their syntax. */
function codexConfigurationConflict(config: JsonObject, profileOverride: string | undefined, legacyProfiles: boolean): boolean {
  const selected = legacyProfiles ? profileOverride ?? config.profile : undefined;
  if (selected !== undefined && (typeof selected !== 'string' || !selected)) return true;
  const profiles = object(config.profiles);
  if (selected !== undefined && (!Object.hasOwn(profiles, selected) || !profiles[selected] || typeof profiles[selected] !== 'object' || Array.isArray(profiles[selected]))) return true;
  const effective = selected === undefined ? config : mergeConfiguration(config, object(profiles[selected]));
  if (inspectAuthentication('codex', effective)) return true;
  const providerId = typeof effective.model_provider === 'string' ? effective.model_provider : 'openai';
  if (effective.model_providers !== undefined && (!effective.model_providers || typeof effective.model_providers !== 'object' || Array.isArray(effective.model_providers))) return true;
  const providers = object(effective.model_providers), provider = providers[providerId];
  if (provider !== undefined && (!provider || typeof provider !== 'object' || Array.isArray(provider))) return true;
  const activeProvider = object(provider);
  return inspectAuthentication('codex', activeProvider) || activeProvider.requires_openai_auth === false ||
    ['auth','gateway_oauth','http_headers','env_http_headers'].some(key => Object.keys(object(activeProvider[key])).length > 0);
}
function legacyCodexProfiles(version: string | undefined): boolean {
  const match = /^0\.(\d+)\./.exec(version ?? PINNED_CLIENTS.codex);
  return !!match && Number(match[1]) < 134;
}
export function clientHome(client: ClientId, options: ProbeOptions = {}): string {
  const env = options.environment ?? process.env, home = options.homeDirectory ?? (process.platform === 'win32' ? env.USERPROFILE ?? env.HOME : env.HOME) ?? homedir();
  return resolve(client === 'codex' ? env.CODEX_HOME ?? join(home, '.codex') : client === 'claude-code' ? env.CLAUDE_CONFIG_DIR ?? join(home, '.claude') : join(home, '.gemini'));
}
export async function configurationConflicts(client: ClientId, options: ProbeOptions, additionalPaths: string[] = []): Promise<string[]> {
  const environment = options.environment ?? process.env, home = options.homeDirectory ?? (process.platform === 'win32' ? environment.USERPROFILE ?? environment.HOME : environment.HOME) ?? homedir(), root = clientHome(client, options);
  const conflicts: string[] = [];
  for (const name of providerEnvironment[client]) if (active(environment[name]) && !isOfficialEndpoint(client, name, environment[name])) conflicts.push(`environment:${name}`);
  const legacyProfiles = legacyCodexProfiles(options.clientVersion);
  const profile = options.configurationProfile;
  if (client === 'codex' && profile !== undefined && !/^[a-zA-Z0-9_-]+$/.test(profile)) return [...conflicts, 'configuration:profile_unavailable'];
  const profilePath = client === 'codex' && profile && !legacyProfiles ? join(root, profile + '.config.toml') : null;
  const paths = client === 'claude-code'
    ? [join(home, '.claude.json'), join(root, '.credentials.json'), join(root, 'settings.json'), join(root, 'settings.local.json'), ...additionalPaths, '/etc/claude-code/managed-settings.json']
    : client === 'codex' ? ['/etc/codex/config.toml', join(root, 'config.toml'), ...(profilePath ? [profilePath] : []), ...additionalPaths]
    : [join(root, 'antigravity-cli', 'settings.json'), join(root, 'settings.json'), join(root, 'config', 'settings.json'), ...additionalPaths];
  let effective: JsonObject = {};
  for (const path of paths) {
    try {
      const bytes = await readBounded(path, 4 * 1024 * 1024);
      const data = path.endsWith('.toml') ? parseToml(bytes.toString('utf8')) : parseJsonStrict(bytes);
      if (!data || typeof data !== 'object' || Array.isArray(data)) throw new Error('Invalid configuration object');
      const layer = object(data);
      // Modern native project layers cannot select an account or provider.
      // Mirror that boundary instead of treating ignored project data as active.
      if (client === 'codex' && !legacyProfiles && additionalPaths.includes(path)) for (const key of ['openai_base_url','chatgpt_base_url','model_provider','model_providers','profile','profiles']) delete layer[key];
      effective = mergeConfiguration(effective, layer);
    } catch (error) {
      if (object(error).code !== 'ENOENT' || path === profilePath) conflicts.push('configuration:unreadable');
    }
  }
  if (client === 'codex' ? codexConfigurationConflict(effective, profile, legacyProfiles) : inspectAuthentication(client, effective)) conflicts.push('configuration:provider_override');
  // Requirements are constraints, not another configuration layer. Do not let a
  // higher user setting hide an enforced account/provider restriction.
  if (client === 'codex') try {
    const requirements = parseToml((await readBounded('/etc/codex/requirements.toml', 4 * 1024 * 1024)).toString('utf8'));
    if (inspectAuthentication(client, requirements)) conflicts.push('configuration:provider_override');
  } catch (error) { if (object(error).code !== 'ENOENT') conflicts.push('configuration:unreadable'); }
  return [...new Set(conflicts)];
}
const flags: Record<ClientId, string[]> = {
  'claude-code': ['--include-hook-events', '--forward-subagent-text', '--session-id', '--effort', '--settings', '--resume'],
  codex: ['--json', '--model', '--sandbox'],
  'antigravity-cli': ['--output-format', '--conversation', '--effort', '--settings', '--input-format'],
};
const recordingFlags: Record<ClientId, string[]> = {
  'claude-code': ['--include-hook-events', '--forward-subagent-text', '--session-id', '--output-format', '--verbose', '--resume'],
  codex: ['--json'],
  'antigravity-cli': [],
};
export async function probeClient(client: ClientId, options: ProbeOptions = {}, execute = probeCommand): Promise<ClientCapabilities> {
  let environment = withoutSubmissionCredentials(options.environment ?? process.env);
  const dedicated = options.participation?.setup === 'dedicated';
  const executable = options.executable ?? await resolveClientExecutable(client, dedicated ? process.env : environment);
  const result: ClientCapabilities = {
    client, version: 'unknown', adapter_version: adapterVersion(client), executable, supported: false,
    authentication: { client, provider: null, account_mode: 'unknown', source: 'unavailable', included_plan_declared: options.includedPlanDeclared ?? false, evidence: null },
    capabilities: [], blockers: [],
  };
  const block = (code: string, message: string, next_action: string) => result.blockers.push({ code, message, next_action });
  if (dedicated) {
    if (!options.profileDirectory) {
      block('DEDICATED_PROFILE_REQUIRED', 'No dedicated profile was selected.', 'Use create-profile and login-profile, then pass --profile with that directory.');
      return result;
    }
    await verifyDedicatedProfile(options.profileDirectory, client);
    environment = dedicatedEnvironment(options.profileDirectory, client, environment);
    options = { ...options, homeDirectory: options.profileDirectory, environment };
  } else if (client === 'claude-code') {
    environment = claudeTrialEnvironment(environment);
    options = { ...options, environment };
  }
  const version = await execute(executable, ['--version'], environment, options.profileDirectory);
  result.version = (version.stdout || version.stderr).trim().match(/^(?:(?:codex-cli|codex|claude(?: code)?|agy|antigravity(?: cli)?)\s+)?v?(\d+\.\d+\.\d+(?:-[\w.-]+)?(?:\+[\w.-]+)?)(?=\s|$)/im)?.[1] ?? 'unknown';
  if (version.spawnError) {
    const missing = version.spawnError === 'ENOENT';
    block(missing ? 'CLIENT_EXECUTABLE_MISSING' : 'CLIENT_EXECUTABLE_UNAVAILABLE', `Cannot launch ${executable} for ${client} (${version.spawnError}).`, 'Select your existing CLI with --client-executable and confirm it runs in this shell.');
    return result;
  }
  if (!version.complete || version.code !== 0 || result.version === 'unknown') {
    block('CLIENT_VERSION_UNVERIFIED', `Could not read the version of ${executable}; expected a ${client} version string.`, 'Run the selected executable with --version and check its output before retrying doctor.');
    return result;
  }
  if (!compatibleClient(client, result.version, result.adapter_version)) {
    const family = client === 'codex' ? 'Codex CLI 0.x' : client === 'claude-code' ? 'Claude Code 2.x' : 'Antigravity CLI ' + PINNED_CLIENTS[client];
    block('CLIENT_VERSION_UNSUPPORTED', 'Detected ' + result.version + '. This adapter supports ' + family + '.',
      'Check the exact version and select a compatible installed CLI with --client-executable. Keep the current installation intact.');
    return result;
  }
  const help = await execute(executable, client === 'codex' ? ['exec', '--help'] : ['--help'], environment, options.profileDirectory);
  const advertised = new Set((help.stdout + help.stderr).match(/--[a-z][\w-]*/g) ?? []);
  const reviewed = options.evidencePolicy === 'reviewed';
  const required = flags[client].filter(flag => !reviewed || !recordingFlags[client].includes(flag));
  if (reviewed && client === 'codex' && options.participation?.access === 'native') required.splice(required.indexOf('--sandbox'), 1);
  if (reviewed && options.configuration?.effort === null) {
    const index = required.indexOf('--effort'); if (index !== -1) required.splice(index, 1);
  }
  if (client === 'claude-code' && result.version !== PINNED_CLIENTS[client]) {
    required.push('--print','--input-format','--model');
    if (!reviewed) required.push('--output-format','--verbose');
    if (options.participation?.access !== 'native') required.push('--permission-mode');
  }
  if (client === 'claude-code' && options.participation?.access === 'acceptEdits') required.push('--allowedTools');
  if (client === 'claude-code' && dedicated) required.push('--tools', '--disable-slash-commands', '--strict-mcp-config', '--restricted');
  const missing = required.filter(flag => !advertised.has(flag));
  if (!help.complete || help.code !== 0 || missing.length) {
    block('CLIENT_CAPABILITIES_MISSING', missing.length ? 'Missing native CLI options: ' + missing.join(', ') : 'The native CLI help check did not complete.',
      'Check the selected executable. Keep your installation and select another compatible CLI only with permission.');
    return result;
  }
  result.recording = { flags: [...advertised].sort(), limitations: recordingFlags[client].filter(flag => !advertised.has(flag)).map(flag => 'Native recording option ' + flag + ' is unavailable.') };
  if (reviewed && client === 'codex') result.recording.limitations.push('Recorder hooks are optional and are not installed or trusted automatically.');
  if (client === 'codex' && result.version !== PINNED_CLIENTS.codex && options.participation?.setup !== 'existing') {
    for (const args of [['debug','prompt-input','--help'], ['app-server','--help']]) {
      const probe = await execute(executable, args, environment, options.profileDirectory);
      if (!probe.complete || probe.code !== 0 || !probe.stdout.includes(args.at(-2)!)) {
        block('CLIENT_CAPABILITIES_MISSING', 'Cannot inspect the native Codex prompt or skill catalog.',
          'Select a CLI supporting debug prompt-input and app-server. Context isolation is required before launch.');
        return result;
      }
    }
  }
  const conflicts = await configurationConflicts(client, { ...options, clientVersion: result.version });
  if (conflicts.length) block('AUTH_MODE_CONFLICT', 'Provider credentials or unreadable configuration prevent verifying subscription-only execution.', `Review these configuration sources without sharing credentials: ${conflicts.join(', ')}.`);
  if (!result.blockers.length) {
    if (client === 'claude-code' && dedicated) {
      const authenticated = await claudeSubscriptionEnvironment(environment);
      if (!authenticated) {
        block('SUBSCRIPTION_SIGN_IN_REQUIRED', 'No dedicated Claude subscription token was available from Keychain.', 'Run login-profile locally with the dedicated profile.');
        return result;
      }
      environment = authenticated;
    }
    const auth = await execute(executable, client === 'claude-code' ? ['auth', 'status', '--json'] : client === 'codex' ? [...(options.configurationProfile ? ['--profile', options.configurationProfile] : []), 'login', 'status'] : ['usage', '--json'], environment, options.profileDirectory);
    if (client === 'claude-code') {
      let data: JsonObject = {}; try { data = object(parseJsonStrict(Buffer.from(auth.stdout))); } catch { /* no claimed auth observation */ }
      const method = data.authMethod === 'claude.ai' || (data.authMethod === 'oauth_token' && !!environment.CLAUDE_CODE_OAUTH_TOKEN);
      if (auth.complete && auth.code === 0 && data.loggedIn === true && method && data.apiProvider === 'firstParty' && (!data.apiKeySource || data.apiKeySource === 'none') && validLoginExpiry(data.loginExpiresAt)) result.authentication = { ...result.authentication, provider: 'anthropic', account_mode: 'subscription', source: 'native' };
    } else if (client === 'codex') {
      if (auth.complete && auth.code === 0 && /^Logged in using ChatGPT\s*$/m.test(auth.stdout + auth.stderr)) result.authentication = { ...result.authentication, provider: 'openai', account_mode: 'subscription', source: 'native' };
    } else if (auth.complete && auth.code === 0 && options.includedPlanDeclared) {
      // Usage availability proves a cached account works, not its plan or billing eligibility.
      try { parseJsonStrict(Buffer.from(auth.stdout)); result.authentication = { ...result.authentication, provider: 'google', account_mode: 'subscription', source: 'declared' }; } catch { /* unknown native output stays unknown */ }
    }
    if (result.authentication.account_mode !== 'subscription') block('SUBSCRIPTION_SIGN_IN_REQUIRED', 'Subscription authentication is missing, expired or cannot be verified.', dedicated ? 'Run login-profile for the selected profile to renew your subscription sign-in.' : client === 'antigravity-cli' ? 'Sign in through interactive agy using your Google account and declare eligible included-plan use.' : `Sign in through ${client === 'codex' ? 'codex login' : 'claude auth login'} with your subscription.`);
  }
  if (client === 'codex' && options.configuration?.effort === 'persistent' && !result.blockers.length) {
    const requested = options.configuration.model;
    const catalog = await execute(executable, [...(options.configurationProfile ? ['--profile', options.configurationProfile] : []), 'debug', 'models', '-c', 'model_provider="openai"', '-c', 'forced_login_method="chatgpt"'], environment, options.profileDirectory);
    let levels: unknown;
    if (catalog.complete && catalog.code === 0) {
      try {
        const models = object(parseJsonStrict(catalog.stdout, { maxBytes: 2 * 1024 * 1024 })).models;
        if (Array.isArray(models)) levels = object(models.find(model => object(model).slug === requested)).supported_reasoning_levels;
      } catch { /* Unreadable catalogs cannot establish support. */ }
    }
    if (!Array.isArray(levels)) block('EFFORT_UNVERIFIED', 'The selected Codex client could not confirm Persistent for this model.', 'Check the model and effort in the selected client. No other effort was substituted.');
    else if (!levels.some(level => object(level).effort === 'persistent')) block('EFFORT_UNSUPPORTED', 'The selected Codex model does not list Persistent.', 'Select a model and effort offered together by the signed-in client.');
  }
  result.capabilities = [
    { id: 'native-evidence', available: true, assurance: 'evidenced' },
    { id: 'native-stream', available: !result.blockers.length && advertised.has(client === 'codex' ? '--json' : '--output-format') && (client !== 'claude-code' || advertised.has('--verbose') || !reviewed), assurance: 'evidenced' },
    { id: 'native-transcripts', available: true, assurance: 'evidenced' },
    { id: 'subagents', available: true, assurance: 'evidenced' },
    { id: 'fresh-session', available: true, assurance: 'enforced' },
    { id: 'exact-session-resume', available: client === 'codex' || advertised.has(client === 'claude-code' ? '--resume' : '--conversation'), assurance: 'enforced' },
    { id: 'runtime-effort-observation', available: client === 'codex', assurance: 'evidenced' },
  ];
  result.supported = result.blockers.length === 0;
  return result;
}
