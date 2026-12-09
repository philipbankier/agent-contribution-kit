import { spawn } from 'node:child_process';
import { homedir } from 'node:os';
import { join, resolve } from 'node:path';
import { parse as parseToml } from 'smol-toml';
import { parseJsonStrict } from '../contracts/index.js';
import type { ClientId, JsonObject } from '../contracts/types.js';
import type { ClientCapabilities, ProbeOptions } from '../core/client.js';
import { readBounded } from '../shared/io.js';

import { adapterVersion, compatibleClient, PINNED_CLIENTS } from './compatibility.js';
import { resolveClientExecutable } from './discovery.js';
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
  'claude-code': ['ANTHROPIC_API_KEY', 'ANTHROPIC_AUTH_TOKEN', 'ANTHROPIC_BASE_URL', 'ANTHROPIC_PROFILE', 'CLAUDE_CODE_USE_BEDROCK', 'CLAUDE_CODE_USE_VERTEX', 'CLAUDE_CODE_USE_FOUNDRY', 'CLAUDE_CODE_OAUTH_TOKEN', 'CLAUDE_CODE_API_KEY_HELPER_TTL_MS'],
  codex: ['OPENAI_API_KEY', 'CODEX_API_KEY', 'CODEX_ACCESS_TOKEN', 'OPENAI_BASE_URL', 'CODEX_AUTH_JSON', 'CODEX_AUTH_PROVIDER'],
  'antigravity-cli': ['GEMINI_API_KEY', 'GOOGLE_API_KEY', 'GOOGLE_APPLICATION_CREDENTIALS', 'GOOGLE_GENAI_USE_VERTEXAI', 'ANTIGRAVITY_API_KEY', 'ANTIGRAVITY_BASE_URL'],
};
const dangerousKeys: Record<ClientId, Set<string>> = {
  'claude-code': new Set(['apiKeyHelper', 'apiKey', 'primaryApiKey', 'anthropicApiKey', 'ANTHROPIC_API_KEY', 'ANTHROPIC_AUTH_TOKEN', 'ANTHROPIC_BASE_URL', 'CLAUDE_CODE_USE_BEDROCK', 'CLAUDE_CODE_USE_VERTEX', 'CLAUDE_CODE_USE_FOUNDRY']),
  codex: new Set(['env_key', 'api_key', 'api_key_env_var', 'bearer_token', 'base_url', 'experimental_bearer_token', 'auth_token', 'OPENAI_API_KEY']),
  'antigravity-cli': new Set(['apiKey', 'geminiApiKey', 'apiEndpoint', 'baseUrl', 'GEMINI_API_KEY', 'GOOGLE_API_KEY', 'gcp']),
};
function active(value: unknown): boolean { return value !== undefined && value !== null && value !== false && value !== ''; }
function inspectConfiguration(client: ClientId, value: unknown): boolean {
  const config = object(value);
  for (const [key, item] of Object.entries(config)) {
    if (dangerousKeys[client].has(key) && active(item)) return true;
    if (client === 'codex' && key === 'model_provider' && active(item) && item !== 'openai') return true;
    if (client === 'codex' && key === 'forced_login_method' && active(item) && item !== 'chatgpt') return true;
    if (client === 'antigravity-cli' && key === 'modelProvider' && active(item)) return true;
    if (typeof item === 'object' && item !== null && (Array.isArray(item) ? item.some(v => inspectConfiguration(client, v)) : inspectConfiguration(client, item))) return true;
  }
  return false;
}
export function clientHome(client: ClientId, options: ProbeOptions = {}): string {
  const env = options.environment ?? process.env, home = options.homeDirectory ?? (process.platform === 'win32' ? env.USERPROFILE ?? env.HOME : env.HOME) ?? homedir();
  return resolve(client === 'codex' ? env.CODEX_HOME ?? join(home, '.codex') : client === 'claude-code' ? env.CLAUDE_CONFIG_DIR ?? join(home, '.claude') : join(home, '.gemini'));
}
export async function configurationConflicts(client: ClientId, options: ProbeOptions, additionalPaths: string[] = []): Promise<string[]> {
  const environment = options.environment ?? process.env, home = options.homeDirectory ?? (process.platform === 'win32' ? environment.USERPROFILE ?? environment.HOME : environment.HOME) ?? homedir(), root = clientHome(client, options);
  const conflicts: string[] = [];
  for (const name of providerEnvironment[client]) if (active(environment[name])) conflicts.push(`environment:${name}`);
  const paths = client === 'claude-code'
    ? [join(root, 'settings.json'), join(root, 'settings.local.json'), join(root, '.credentials.json'), join(home, '.claude.json'), '/etc/claude-code/managed-settings.json']
    : client === 'codex' ? [join(root, 'config.toml'), '/etc/codex/config.toml', '/etc/codex/requirements.toml']
    : [join(root, 'antigravity-cli', 'settings.json'), join(root, 'settings.json'), join(root, 'config', 'settings.json')];
  for (const path of [...paths, ...additionalPaths]) {
    try {
      const bytes = await readBounded(path, 4 * 1024 * 1024);
      const data = path.endsWith('.toml') ? parseToml(bytes.toString('utf8')) : parseJsonStrict(bytes);
      if (inspectConfiguration(client, data)) conflicts.push('configuration:provider_override');
    } catch (error) {
      if (object(error).code !== 'ENOENT') conflicts.push('configuration:unreadable');
    }
  }
  return [...new Set(conflicts)];
}
const flags: Record<ClientId, string[]> = {
  'claude-code': ['--include-hook-events', '--forward-subagent-text', '--session-id', '--effort', '--settings', '--resume'],
  codex: ['--json', '--model', '--sandbox'],
  'antigravity-cli': ['--output-format', '--conversation', '--effort', '--settings', '--input-format'],
};
export async function probeClient(client: ClientId, options: ProbeOptions = {}, execute = probeCommand): Promise<ClientCapabilities> {
  const environment = options.environment ?? process.env, executable = options.executable ?? await resolveClientExecutable(client, environment);
  const result: ClientCapabilities = {
    client, version: 'unknown', adapter_version: adapterVersion(client), executable, supported: false,
    authentication: { client, provider: null, account_mode: 'unknown', source: 'unavailable', included_plan_declared: options.includedPlanDeclared ?? false, evidence: null },
    capabilities: [], blockers: [],
  };
  const block = (code: string, message: string, next_action: string) => result.blockers.push({ code, message, next_action });
  const version = await execute(executable, ['--version'], environment);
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
  const help = await execute(executable, client === 'codex' ? ['exec', '--help'] : ['--help'], environment);
  const advertised = new Set((help.stdout + help.stderr).match(/--[a-z][\w-]*/g) ?? []);
  const required = [...flags[client]];
  if (client === 'claude-code' && result.version !== PINNED_CLIENTS[client]) {
    required.push('--print','--input-format','--output-format','--verbose','--model','--permission-mode');
  }
  const missing = required.filter(flag => !advertised.has(flag));
  if (!help.complete || help.code !== 0 || missing.length) {
    block('CLIENT_CAPABILITIES_MISSING', missing.length ? 'Missing native CLI options: ' + missing.join(', ') : 'The native CLI help check did not complete.',
      'Check the selected executable. Keep your installation and select another compatible CLI only with permission.');
    return result;
  }
  if (client === 'codex' && result.version !== PINNED_CLIENTS.codex) {
    for (const args of [['debug','prompt-input','--help'], ['app-server','--help']]) {
      const probe = await execute(executable, args, environment);
      if (!probe.complete || probe.code !== 0 || !probe.stdout.includes(args.at(-2)!)) {
        block('CLIENT_CAPABILITIES_MISSING', 'Cannot inspect the native Codex prompt or skill catalog.',
          'Select a CLI supporting debug prompt-input and app-server. Context isolation is required before launch.');
        return result;
      }
    }
  }
  const conflicts = await configurationConflicts(client, options);
  if (conflicts.length) block('AUTH_MODE_CONFLICT', 'Provider credentials or unreadable configuration prevent verifying subscription-only execution.', `Review these configuration sources without sharing credentials: ${conflicts.join(', ')}.`);
  if (!result.blockers.length) {
    const auth = await execute(executable, client === 'claude-code' ? ['auth', 'status', '--json'] : client === 'codex' ? ['login', 'status'] : ['usage', '--json'], environment);
    if (client === 'claude-code') {
      let data: JsonObject = {}; try { data = object(parseJsonStrict(Buffer.from(auth.stdout))); } catch { /* no claimed auth observation */ }
      if (auth.complete && auth.code === 0 && data.loggedIn === true && data.authMethod === 'claude.ai' && data.apiProvider === 'firstParty') result.authentication = { ...result.authentication, provider: 'anthropic', account_mode: 'subscription', source: 'native' };
    } else if (client === 'codex') {
      if (auth.complete && auth.code === 0 && /^Logged in using ChatGPT\s*$/m.test(auth.stdout + auth.stderr)) result.authentication = { ...result.authentication, provider: 'openai', account_mode: 'subscription', source: 'native' };
    } else if (auth.complete && auth.code === 0 && options.includedPlanDeclared) {
      // Usage availability proves a cached account works, not its plan or billing eligibility.
      try { parseJsonStrict(Buffer.from(auth.stdout)); result.authentication = { ...result.authentication, provider: 'google', account_mode: 'subscription', source: 'declared' }; } catch { /* unknown native output stays unknown */ }
    }
    if (result.authentication.account_mode !== 'subscription') block('SUBSCRIPTION_SIGN_IN_REQUIRED', 'Subscription authentication is missing or cannot be verified.', client === 'antigravity-cli' ? 'Sign in through interactive agy using your Google account and declare eligible included-plan use.' : `Sign in through ${client === 'codex' ? 'codex login' : 'claude auth login'} with your subscription.`);
  }
  result.capabilities = [
    { id: 'native-evidence', available: true, assurance: 'evidenced' },
    { id: 'native-stream', available: !result.blockers.length, assurance: 'evidenced' },
    { id: 'native-transcripts', available: true, assurance: 'evidenced' },
    { id: 'subagents', available: true, assurance: 'evidenced' },
    { id: 'fresh-session', available: true, assurance: 'enforced' },
    { id: 'exact-session-resume', available: true, assurance: 'enforced' },
    { id: 'runtime-effort-observation', available: client === 'codex', assurance: 'evidenced' },
  ];
  result.supported = result.blockers.length === 0;
  return result;
}
