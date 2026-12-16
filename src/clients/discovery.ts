import { constants } from 'node:fs';
import { access, readdir, realpath, stat } from 'node:fs/promises';
import { homedir } from 'node:os';
import { dirname, isAbsolute, join } from 'node:path';
import type { ClientId } from '../contracts/types.js';

export const EXECUTABLES = { 'claude-code': 'claude', codex: 'codex', 'antigravity-cli': 'agy' } as const;

/** Submission credentials belong to the helper, never the recorded child.
 * Do not mutate the helper environment used later for an approved upload. */
export function withoutSubmissionCredentials(environment: NodeJS.ProcessEnv): NodeJS.ProcessEnv {
  return Object.fromEntries(Object.entries(environment).filter(([name]) =>
    !/^(?:GH|GITHUB)_(?:ENTERPRISE_)?TOKEN$/i.test(name)));
}

// Resolve before spawning. Ignore empty and relative PATH entries, including
// the implicit current directory in PATH=:/usr/bin. Preserve executable links
// (some package managers use argv[0]) but check where they actually point.
async function usable(path: string, cwd: string): Promise<boolean> {
  try {
    const target = await realpath(path);
    if (dirname(target) === cwd || await realpath(dirname(path)) === cwd) return false;
    const info = await stat(target);
    if (!info.isFile() || (info.mode & 0o002) !== 0) return false;
    for (const directory of new Set([dirname(path), dirname(target)])) {
      if (((await stat(directory)).mode & 0o002) !== 0) return false;
    }
    await access(path, constants.X_OK);
    return true;
  } catch { return false; }
}

function macCodexPaths(home: string): string[] {
  const roots = ['/Applications'];
  if (isAbsolute(home)) roots.push(join(home, 'Applications'));
  return roots.flatMap(root => [
    'Codex.app/Contents/Resources/codex',
    'Codex.app/Contents/Resources/codex-cli/CodexCLI.app/Contents/MacOS/codex',
    'ChatGPT.app/Contents/Resources/codex-cli/CodexCLI.app/Contents/MacOS/codex',
  ].map(cli => join(root, cli)));
}

// Resolve the host's CLI before stripping session variables from the trial.
// Only accept paths that ordinary app discovery would also consider.
export async function activeCodexExecutable(environment: NodeJS.ProcessEnv): Promise<string | undefined> {
  const path = environment.CODEX_APP_RUNTIME_CLI_PATH;
  if (process.platform !== 'darwin' || !path || !macCodexPaths(environment.HOME || homedir()).includes(path)) return;
  if (await usable(path, await realpath(process.cwd()))) return path;
}

/** Only called when the donor did not supply --client-executable. No shell,
 * install, login, desktop UI launch or version selection by trial and error. */
export async function resolveClientExecutable(client: ClientId, environment: NodeJS.ProcessEnv): Promise<string> {
  const name = EXECUTABLES[client];
  if (process.platform !== 'darwin' || client === 'antigravity-cli') return name;
  const cwd = await realpath(process.cwd());
  const home = environment.HOME || homedir();
  const dirs = (environment.PATH ?? '').split(':').filter(isAbsolute);
  if (isAbsolute(home)) dirs.push(join(home, '.local/bin'));
  dirs.push('/opt/homebrew/bin', '/usr/local/bin');
  for (const dir of new Set(dirs)) {
    const path = join(dir, name);
    if (await usable(path, cwd)) return path;
  }

  if (client === 'codex') {
    for (const path of macCodexPaths(home)) {
      if (await usable(path, cwd)) return path;
    }
  } else if (isAbsolute(home)) {
    const standalone = join(home, '.local/share/claude/ClaudeCode.app/Contents/MacOS/claude');
    if (await usable(standalone, cwd)) return standalone;
    // The GUI executable is not a CLI. Claude Desktop maintains separate
    // versioned CLI bundles under its own application-support directory.
    const root = join(home, 'Library/Application Support/Claude/claude-code');
    const versions = (await readdir(root).catch(() => [] as string[]))
      .filter(v => /^\d+\.\d+\.\d+$/.test(v))
      .sort((a, b) => b.localeCompare(a, 'en', { numeric: true }));
    for (const version of versions) {
      const path = join(root, version, 'claude.app/Contents/MacOS/claude');
      if (await usable(path, cwd)) return path;
    }
  }
  // Keep the normal missing-client diagnostic without sending an unresolved
  // bare name back through spawn's search of the original, unsafe PATH.
  return join('/usr/bin', name);
}

// Only extend this CLI process. Finder-launched helpers often have no
// Homebrew path, and Blender.app has no system-wide CLI link by default.
export async function macToolPath(environment: NodeJS.ProcessEnv): Promise<string | undefined> {
  if (process.platform !== 'darwin') return environment.PATH;
  const dirs = new Set((environment.PATH ?? '/usr/bin:/bin').split(':').filter(isAbsolute));
  const cwd = await realpath(process.cwd());
  for (const root of [dirname(process.execPath), '/opt/homebrew/bin', '/usr/local/bin']) {
    if (await usable(join(root, 'node'), cwd) || await usable(join(root, 'ffmpeg'), cwd)) dirs.add(root);
  }
  for (const apps of ['/Applications', join(environment.HOME || homedir(), 'Applications')]) {
    const dir = join(apps, 'Blender.app/Contents/MacOS');
    if (isAbsolute(dir) && await usable(join(dir, 'Blender'), cwd)) dirs.add(dir);
  }
  return [...dirs].join(':');
}
