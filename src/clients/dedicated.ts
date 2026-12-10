import { execFile, spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { lstat, mkdir, realpath, rm, writeFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { basename, dirname, join, resolve } from 'node:path';
import { promisify } from 'node:util';
import { parse as parseToml } from 'smol-toml';
import type { ClientId } from '../contracts/types.js';
import { ContributeError } from '../shared/errors.js';
import { readBounded, withFileLock } from '../shared/io.js';
import { resolveClientExecutable } from './discovery.js';

const profileKind = 'agent-contribution-kit/dedicated/1.6.0';
const profileMarker = '.contribute-profile.json';
const keychainAccount = ['-s', 'agent-contribution-kit.claude-subscription', '-a', 'claude-setup-token'];
const profileRoot = () => join(homedir(), '.local', 'share', 'agent-contribution-kit', 'profiles');
const unsafeProfile = () => new ContributeError('INVALID_DEDICATED_PROFILE',
  'This directory could not be verified as a private kit profile for the selected client.', 3,
  'Use the exact directory returned by create-profile for that client.');

async function privateDirectory(directory: string) {
  const info = await lstat(directory);
  if (!info.isDirectory() || info.uid !== process.getuid?.() || (info.mode & 0o077) !== 0 ||
      await realpath(directory) !== directory) throw unsafeProfile();
  return info;
}

export async function createDedicatedProfile(client: ClientId): Promise<string> {
  if (client === 'antigravity-cli' || process.platform === 'win32') throw unsafeProfile();
  const root = profileRoot();
  await mkdir(root, { mode: 0o700, recursive: true });
  await privateDirectory(root);
  const directory = join(root, randomUUID());
  await mkdir(directory, { mode: 0o700 });
  const { dev, ino } = await privateDirectory(directory);
  const marker = { kind: profileKind, client, dev, ino, directory };
  await writeFile(join(directory, profileMarker), JSON.stringify(marker), { mode: 0o600, flag: 'wx' });
  const config = join(directory, client === 'codex' ? '.codex' : '.claude');
  await mkdir(config, { mode: 0o700 });
  if (client === 'codex') {
    // Keep the sign-in inside this profile even if the normal client uses Keychain.
    await writeFile(join(config, 'config.toml'), 'cli_auth_credentials_store = "file"\n', { mode: 0o600, flag: 'wx' });
  }
  return directory;
}

export async function verifyDedicatedProfile(directory: string, client?: ClientId): Promise<void> {
  try {
    const root = profileRoot();
    if (dirname(directory) !== root || resolve(directory) !== directory || !/^[0-9a-f-]{36}$/.test(basename(directory))) throw unsafeProfile();
    await privateDirectory(root);
    const { dev, ino } = await privateDirectory(directory);
    const marker = JSON.parse((await readBounded(join(directory, profileMarker), 2048)).toString('utf8'));
    if (!['claude-code', 'codex'].includes(marker.client) || (client && client !== marker.client) ||
        marker.kind !== profileKind || marker.directory !== directory || marker.dev !== dev || marker.ino !== ino) throw unsafeProfile();
    const config = join(directory, marker.client === 'codex' ? '.codex' : '.claude');
    await privateDirectory(config);
    if (client === 'codex') {
      // Native login and /hooks can update this file. Never let a replaced
      // setting silently select the shared operating-system credential store.
      const settings = parseToml((await readBounded(join(config, 'config.toml'), 1024 * 1024)).toString('utf8'));
      if (settings.cli_auth_credentials_store !== 'file' || settings.mcp_servers || settings.model_providers ||
          settings.profiles || settings.profile || settings.developer_instructions) throw unsafeProfile();
    }
  } catch { throw unsafeProfile(); }
}

export async function removeDedicatedProfile(directory: string): Promise<void> {
  await verifyDedicatedProfile(directory);
  await withFileLock(join(profileRoot(), basename(directory) + '.lock'), async () => {
    await verifyDedicatedProfile(directory);
    await rm(directory, { recursive: true, force: false });
  });
}

/** Only the child process sees this temporary home. Shell profiles, helper
 * sessions, API credentials and the donor's personal config stay outside. */
export function dedicatedEnvironment(directory: string, client: ClientId, parent: NodeJS.ProcessEnv): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = {};
  for (const key of ['PATH', 'LANG', 'LC_ALL', 'LC_CTYPE', 'TERM', 'TMPDIR', 'TZ', 'SYSTEMROOT']) {
    if (parent[key]) env[key] = parent[key];
  }
  env.HOME = directory;
  if (client === 'codex') env.CODEX_HOME = join(directory, '.codex');
  else if (client === 'claude-code') {
    env.CLAUDE_CONFIG_DIR = join(directory, '.claude');
    env.CLAUDE_CODE_DISABLE_CLAUDE_MDS = '1';
    env.CLAUDE_CODE_DISABLE_AUTO_MEMORY = '1';
    env.CLAUDE_CODE_SUBPROCESS_ENV_SCRUB = '1';
  }
  else throw unsafeProfile();
  return env;
}

function interactive(executable: string, argv: string[], cwd: string, env: NodeJS.ProcessEnv): Promise<void> {
  return new Promise((resolveLogin, reject) => {
    const child = spawn(executable, argv, { stdio: 'inherit', cwd, env, shell: false });
    const failed = () => reject(new ContributeError('PROFILE_LOGIN_STOPPED', 'The interactive sign-in stopped.', 4,
      'Retry sign-in locally in your own terminal.'));
    child.once('error', failed);
    child.once('close', code => code === 0 ? resolveLogin() : failed());
  });
}

export async function dedicatedLogin(client: ClientId, directory: string, executable?: string): Promise<void> {
  await verifyDedicatedProfile(directory, client);
  await withFileLock(join(profileRoot(), basename(directory) + '.lock'), async () => {
    await verifyDedicatedProfile(directory, client);
    await interactiveLogin(client, directory, executable);
  });
}
async function interactiveLogin(client: ClientId, directory: string, executable?: string): Promise<void> {
  if (!process.stdin.isTTY || !process.stdout.isTTY || !process.stderr.isTTY) {
    throw new ContributeError('INTERACTIVE_LOGIN_REQUIRED', 'Dedicated login needs a private terminal.', 4,
      'Open a terminal locally. Keep credentials out of the setup chat and recordings.');
  }
  const run = executable ?? await resolveClientExecutable(client, process.env);
  const env = dedicatedEnvironment(directory, client, process.env);
  if (client === 'codex') return interactive(run, ['login'], directory, env);
  if (process.platform !== 'darwin') throw new ContributeError('KEYCHAIN_REQUIRED',
    'Reusable Claude setup tokens need macOS Keychain.', 3, 'Use the existing setup on this platform.');
  await interactive(run, ['setup-token'], directory, env);
  // -w must be the final argument: security prompts privately at the terminal.
  // No token is passed via argv, stdout capture, files or a shell.
  process.stderr.write('Paste the Claude setup token at the local Keychain password prompt.\n');
  await interactive('/usr/bin/security', ['add-generic-password', '-U', ...keychainAccount, '-w'], directory, env);
}

/** Resolve the token just in time for the subscription probe or the launch.
 * Keep it out of the prepared launch specification, metadata and diagnostics. */
export async function claudeSubscriptionEnvironment(environment: NodeJS.ProcessEnv): Promise<NodeJS.ProcessEnv | null> {
  if (process.platform !== 'darwin') return null;
  try {
    const { stdout } = await promisify(execFile)('/usr/bin/security', ['find-generic-password', ...keychainAccount, '-w'],
      { env: environment, timeout: 15_000, maxBuffer: 16 * 1024, encoding: 'utf8' });
    const token = stdout.trim();
    if (!token || /[\s\0]/.test(token)) return null;
    return { ...environment, CLAUDE_CODE_OAUTH_TOKEN: token };
  } catch { return null; }
}
