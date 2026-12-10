/**
 * Run after npm run build, with trusted native binaries. Only runs doctor.
 * Exit 0 means client and task compatibility matched, even on a signed-out
 * Mac with no Blender or too little free disk. Inspect readiness separately.
 */
import { spawnSync } from 'node:child_process';
import { accessSync, constants, mkdirSync, mkdtempSync, realpathSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { parseArgs } from 'node:util';

const { values } = parseArgs({ options: {
  claude: { type: 'string' }, codex: { type: 'string' }, help: { type: 'boolean' },
} });
if (values.help || !(values.claude || values.codex)) {
  console.log('Usage: node scripts/check-mac-clients.mjs [--claude /path/to/claude] [--codex /path/to/codex]');
  console.log('Supply one or both native CLIs. Checks isolated profiles without sign-in or inference.');
  process.exit(values.help ? 0 : 2);
}
if (process.platform !== 'darwin' || !['arm64', 'x64'].includes(process.arch))
  throw new Error('Run this check on an Apple silicon or Intel Mac.');

const root = resolve(import.meta.dirname, '..');
const cli = join(root, 'dist/src/cli.js');
accessSync(cli, constants.R_OK);
const clients = [
  ['claude-code', values.claude, 'haiku', 'acceptEdits'],
  ['codex', values.codex, 'gpt-6.1-sol', 'workspace-write'],
];
const tasks = [
  ['starter', 'impossible-sculpture@desktop-v2', 'pass'],
  ['hand', 'cagematch-hand@original-seed-v2', 'pass'],
  ['hand', 'cagematch-hand@video-required-v2', 'pass'],
  ['hand', 'cagematch-hand@original-seed-v1', 'fail'],
  ['hand', 'cagematch-hand@video-required-v1', 'fail'],
];

function inspect(client, scenario, home) {
  const [agent, path, model, mode] = client;
  const [project, task, expectedPlatform] = scenario;
  const executable = resolve(path);
  const args = [cli, '--json', 'doctor', '--project', join(root, 'examples', project),
    '--task', task, '--agent', agent, '--model', model, '--mode', mode,
    '--client-executable', executable, '--workspace-root', join(home, 'workspaces'),
    '--run-root', join(home, 'runs')];
  // Do not forward the caller's account, provider or desktop session settings.
  const env = { PATH: process.env.PATH, LANG: process.env.LANG, TMPDIR: process.env.TMPDIR,
    HOME: home, CLAUDE_CONFIG_DIR: join(home, '.claude'), CODEX_HOME: join(home, '.codex') };
  for (const dir of [env.CLAUDE_CONFIG_DIR, env.CODEX_HOME]) mkdirSync(dir);
  const child = spawnSync(process.execPath, args, { cwd: root, env, encoding: 'utf8', timeout: 90_000 });
  if (child.error) throw child.error;
  const { code, data } = JSON.parse(child.stdout);
  if (child.status !== 0 && !(child.status === 3 && code === 'READINESS_FAILED'))
    throw new Error(`${agent} ${task}: doctor exited ${child.status} (${code})`);
  const checks = Object.fromEntries(data.checks.map(check => [check.id, check.status]));
  const caps = data.capabilities;
  const matched = checks.client === 'pass' && checks.platform === expectedPlatform &&
    checks.seed === 'pass' && caps?.client === agent && caps.executable === executable;
  return { agent, version: caps?.version, task, expectedPlatform, matched, ready: data.ready,
    blockers: caps?.blockers.map(blocker => blocker.code), checks };
}

process.umask(0o077);
const results = [];
for (const client of clients) {
  const [, path] = client;
  if (!path) continue;
  accessSync(resolve(path), constants.X_OK);
  for (const scenario of tasks) {
    const home = mkdtempSync(join(realpathSync(tmpdir()), 'ack-mac-'));
    try {
      results.push(inspect(client, scenario, home));
    } finally {
      rmSync(home, { recursive: true, force: true });
    }
  }
}
const compatible = results.every(result => result.matched);
console.log(JSON.stringify({ arch: process.arch, compatible, results }, null, 2));
if (!compatible) process.exitCode = 1;
