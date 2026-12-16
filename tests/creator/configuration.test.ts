/** Local A01 controls. The client and release pin are synthetic; no model or provider is contacted. */
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, readFile, writeFile, rm, access, readdir, realpath } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { spawnSync } from 'node:child_process';
import { chromium, expect } from '@playwright/test';
import { parseRecord, sha256Bytes } from '../../src/contracts/index.js';
import type { InitOptions, InitPlan } from '../../src/creator/init.js';
import type { DoctorReport, RunState } from '../../src/core/types.js';
import { PINNED_CLIENTS } from '../../src/clients/probe.js';
import { pin } from '../site/fixtures.js';
import { policy } from '../github/fixture.js';

const kit = resolve('.');
interface Envelope<T> { ok: boolean; code: string; message: string; next_action: string | null; data: T }
async function windowsProbeFixture(root: string): Promise<string> {
  // Windows spawn(shell:false) needs a native executable, not a Unix shebang or .cmd shim.
  const source = join(root, 'native probe fixture.cs'), executable = join(root, 'native probe fixture.exe');
  await writeFile(source, String.raw`using System;
using System.IO;
class NativeProbeFixture {
  static string Quote(string value) {
    return "\"" + value.Replace("\\", "\\\\").Replace("\"", "\\\"").Replace("\r", "\\r").Replace("\n", "\\n").Replace("\t", "\\t") + "\"";
  }
  static int Main(string[] args) {
    string encoded = "[" + String.Join(",", Array.ConvertAll(args, Quote)) + "]";
    File.AppendAllText(Environment.GetEnvironmentVariable("ACK_FIXTURE_CALLS"), encoded + "\n");
    if (args.Length == 1 && args[0] == "--version") Console.WriteLine(Environment.GetEnvironmentVariable("ACK_FIXTURE_VERSION"));
    else if (args.Length == 2 && args[0] == "exec" && args[1] == "--help") Console.WriteLine("--json --model --sandbox");
    else if (args.Length == 2 && args[0] == "login" && args[1] == "status") Console.WriteLine("Logged in using ChatGPT");
    else { File.WriteAllText(Environment.GetEnvironmentVariable("ACK_FIXTURE_FORBIDDEN"), encoded); return 90; }
    return 0;
  }
}
`);
  const compiler = join(root, 'compile probe fixture.ps1');
  await writeFile(compiler, 'param([string]$SourcePath, [string]$OutputPath)\n$ErrorActionPreference = "Stop"\nAdd-Type -TypeDefinition ([System.IO.File]::ReadAllText($SourcePath)) -Language CSharp -OutputAssembly $OutputPath -OutputType ConsoleApplication\n');
  const compiled = spawnSync('powershell.exe', ['-NoLogo', '-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', compiler, source, executable], { encoding: 'utf8', timeout: 30_000, maxBuffer: 1024 * 1024, windowsHide: true });
  assert.equal(compiled.error, undefined); assert.equal(compiled.status, 0, compiled.stderr);
  await access(executable);
  return executable;
}
async function setup(t: { after(fn: () => Promise<void>): void }) {
  const root = await realpath(await mkdtemp(join(tmpdir(), 'creator configuration with spaces ')));
  t.after(() => rm(root, { recursive: true, force: true }));
  const home = join(root, 'isolated home'), workspaceRoot = join(root, 'fresh workspaces'), runRoot = join(root, 'private runs');
  await mkdir(home);
  const calls = join(root, 'native probe calls.ndjson'), forbidden = join(root, 'forbidden inference attempt');
  const executable = process.platform === 'win32' ? await windowsProbeFixture(root) : join(root, 'native probe fixture.cjs');
  // Log every invocation, accept only read-only probes, and refuse any attempt
  // to cross the inference boundary. This is not a native-client certification.
  if (process.platform !== 'win32') await writeFile(executable, `#!/usr/bin/env node
const fs = require('node:fs');
const args = process.argv.slice(2);
fs.appendFileSync(process.env.ACK_FIXTURE_CALLS, JSON.stringify(args) + '\\n');
if (args.length === 1 && args[0] === '--version') console.log(process.env.ACK_FIXTURE_VERSION);
else if (JSON.stringify(args) === '["exec","--help"]') console.log('--json --model --sandbox');
else if (JSON.stringify(args) === '["login","status"]') console.log('Logged in using ChatGPT');
else { fs.writeFileSync(process.env.ACK_FIXTURE_FORBIDDEN, JSON.stringify(args)); process.exitCode = 90; }
`, { mode: 0o700 });
  const environment: NodeJS.ProcessEnv = {
    PATH: process.env.PATH, HOME: home, USERPROFILE: home, CODEX_HOME: join(home, '.codex'),
    ...(process.platform === 'win32' ? { SystemRoot: process.env.SystemRoot, WINDIR: process.env.WINDIR, TEMP: root, TMP: root } : {}),
    ACK_FIXTURE_CALLS: calls, ACK_FIXTURE_FORBIDDEN: forbidden, ACK_FIXTURE_VERSION: PINNED_CLIENTS.codex,
  };
  const invoke = (script: string, args: string[], env = environment) => {
    const result = spawnSync(process.execPath, [script, ...args], { cwd: root, env, encoding: 'utf8', timeout: 30_000, maxBuffer: 4 * 1024 * 1024 });
    assert.equal(result.error, undefined);
    return result;
  };
  const cli = <T>(args: string[], env = environment) => {
    const result = invoke(join(kit, 'dist/src/cli.js'), ['--json', ...args], env);
    assert(result.stdout.trim(), result.stderr);
    return { status: result.status, body: JSON.parse(result.stdout) as Envelope<T> };
  };
  const docs = await readFile(join(kit, 'docs/creator.md'), 'utf8');
  const recipe = async (name: string) => {
    const body = docs.split(`<!-- ${name}-recipe:start -->`)[1]?.split(`<!-- ${name}-recipe:end -->`)[0]?.match(/```js\n([\s\S]*?)\n```/)?.[1];
    assert(body, `Missing documented ${name} recipe`);
    const path = join(root, `${name} recipe.mjs`); await writeFile(path, body); return path;
  };
  const projectDirectory = join(root, 'unrelated museum project'), configPath = join(root, 'creator config.json');
  const pinPath = join(root, 'synthetic release pin.json'), policyPath = join(root, 'synthetic workflow policy.json');
  await writeFile(pinPath, JSON.stringify(pin));
  await writeFile(policyPath, JSON.stringify({ ...policy, repository: 'another-maker/museum-label-lab' }));
  const generated = invoke(await recipe('configuration'), [kit, projectDirectory, 'another-maker/museum-label-lab', 'another-maker', pinPath, policyPath, configPath]);
  assert.equal(generated.status, 0, generated.stderr);
  const configuration = JSON.parse(await readFile(configPath, 'utf8')) as InitOptions;
  assert.equal(configuration.readiness.redistribution_confirmed, false, 'The recipe must not manufacture a rights acknowledgement.');
  configuration.readiness.redistribution_confirmed = true; // Explicit fixture creator decision.
  // The generated reviewed task accepts any platform that passes required checks.
  // Keep the fixture's declared platform explicit as well.
  assert(['linux', 'darwin', 'win32'].includes(process.platform)); assert(['x64', 'arm64'].includes(process.arch));
  configuration.tasks[0]!.definition.prerequisites.platforms = [{ os: process.platform as 'linux'|'darwin'|'win32', arch: process.arch as 'x64'|'arm64' }];
  await writeFile(configPath, JSON.stringify(configuration));
  const initialize = async () => {
    const preview = cli<InitPlan>(['init', '--config', configPath]);
    assert.equal(preview.status, 0, JSON.stringify(preview.body));
    assert.deepEqual(preview.body.data.conflicts, []);
    await assert.rejects(access(projectDirectory), { code: 'ENOENT' });
    const applied = cli<{ status: string; created: string[] }>(['init', '--config', configPath, '--apply', preview.body.data.plan_sha256]);
    assert.equal(applied.status, 0, JSON.stringify(applied.body));
    assert.equal(applied.body.data.status, 'configured_not_verified');
    return preview.body.data;
  };
  const argumentsForTask = ['--project', projectDirectory, '--task', 'museum-labels@v1', '--agent', 'codex', '--model', 'probe-only-fixture', '--included-plan', '--acknowledge-setup', '--client-executable', executable, '--workspace-root', workspaceRoot, '--run-root', runRoot];
  const assertNoInference = async () => {
    await assert.rejects(access(forbidden), { code: 'ENOENT' });
    const seen = (await readFile(calls, 'utf8')).trim().split('\n').map(line => JSON.parse(line) as string[]);
    assert(seen.length > 0);
    assert(seen.every(args => JSON.stringify(args) === '["--version"]' || JSON.stringify(args) === '["exec","--help"]' || JSON.stringify(args) === '["login","status"]'));
    return seen;
  };
  return { root, configuration, configPath, projectDirectory, workspaceRoot, runRoot, environment, initialize, cli, invoke, recipe, argumentsForTask, assertNoInference };
}

test('documented configuration initializes, prepares and renders an unrelated task using real local CLI and paths with spaces', async t => {
  const f = await setup(t), preview = await f.initialize();
  assert(preview.files.some(file => file.path === 'tasks/museum-labels/v1/style.md' && file.action === 'create'));
  for (const file of preview.files) assert.equal(sha256Bytes(await readFile(join(f.projectDirectory, file.path))), file.sha256, file.path);
  const project = parseRecord('project', await readFile(join(f.projectDirectory, 'project.json')));
  assert.equal(project.id, 'museum-label-lab'); assert.equal(project.repository, 'another-maker/museum-label-lab');
  const definition = parseRecord('task', await readFile(join(f.projectDirectory, project.tasks[0]!)));
  assert.equal(definition.condition.id, 'museum-writing-local-v1');
  assert.equal(definition.extensions?.evidence_policy,'reviewed');
  assert.deepEqual(definition.condition.required_capabilities,['fresh-session']);
  assert.equal(f.configuration.policy.acceptance_mode,'reviewed');
  assert.equal(definition.deliverables[0]!.role, 'labels'); assert.deepEqual(definition.condition.hardware, []);
  const doctor = f.cli<DoctorReport>(['doctor', ...f.argumentsForTask]);
  assert.equal(doctor.status, 0, JSON.stringify(doctor.body)); assert.equal(doctor.body.data.ready, true);
  const prepared = f.cli<{ lifecycle: string; run_directory: string; workspace: string; segments: unknown[] }>(['start', ...f.argumentsForTask, '--prepare-only']);
  assert.equal(prepared.status, 0, JSON.stringify(prepared.body)); assert.equal(prepared.body.data.lifecycle, 'ready'); assert.deepEqual(prepared.body.data.segments, []);
  const run = JSON.parse(await readFile(join(prepared.body.data.run_directory, 'run.json'), 'utf8')) as RunState;
  assert.equal(run.first_process_started_at, null);
  assert.equal(await readFile(join(run.workspace, 'seed.txt'), 'utf8'), f.configuration.tasks[0]!.seed);
  assert.equal(sha256Bytes(await readFile(join(run.workspace, 'style.md'))), definition.instructions.scoped_files[0]!.sha256);
  assert(!((await readdir(run.workspace)).includes('JOIN.md')));
  await f.assertNoInference();
  const output = join(f.root, 'task page preview');
  const rendered = f.invoke(await f.recipe('preview'), [kit, f.configPath, output]);
  assert.equal(rendered.status, 0, rendered.stderr);
  const result = JSON.parse(rendered.stdout) as { accepted_runs: number; eligible_runs: number; status: string };
  assert.equal(result.status, 'local_configuration_preview'); assert.equal(result.accepted_runs, 0); assert.equal(result.eligible_runs, 0);
  const browser = await chromium.launch({ headless: true }); t.after(() => browser.close());
  const page = await browser.newPage(); await page.goto(pathToFileURL(join(output, 'index.html')).href);
  await expect(page.getByRole('heading', { level: 1 })).toHaveText(project.title);
  await expect(page.getByRole('heading', { name: definition.title })).toBeVisible();
  await page.getByText('Read the exact seed', { exact: true }).click();
  await expect(page.locator('.task-card pre')).toHaveText(f.configuration.tasks[0]!.seed.trim());
  assert.match(await page.getByLabel(`Joining prompt for ${definition.title}`, { exact: true }).inputValue(), /museum-labels@v1/);
  assert.equal(await page.locator('[data-trial]').count(), 0);
  assert(!/APK|Quest|Unity|headset/.test(await page.locator('.task-card').innerText()));
});

test('documented readiness blocks a missing prerequisite before creating a run or invoking inference', async t => {
  const f = await setup(t);
  (f.configuration.tasks[0]!.definition.extensions!.participation as {optional_commands:string[]}).optional_commands=[];
  f.configuration.tasks[0]!.definition.prerequisites.commands = [{ id: 'missing-writer', executable: join(f.root, 'not installed writer'), version_range: '>=1.0.0' }];
  await writeFile(f.configPath, JSON.stringify(f.configuration)); await f.initialize();
  const doctor = f.cli<DoctorReport>(['doctor', ...f.argumentsForTask]);
  assert.equal(doctor.status, 3);
  const failed = doctor.body.data.checks.find(check => check.id === 'command-missing-writer');
  assert.equal(failed?.status, 'fail'); assert.match(failed?.next_action ?? '', /Use a tool matching the published requirement/i);
  const start = f.cli<{ checks: DoctorReport['checks'] }>(['start', ...f.argumentsForTask, '--prepare-only']);
  assert.equal(start.status, 3); assert.equal(start.body.code, 'READINESS_FAILED'); assert.match(start.body.next_action ?? '', /Use a tool matching the published requirement/i);
  await assert.rejects(access(f.runRoot), { code: 'ENOENT' }); await f.assertNoInference();
});

test('unsupported client version blocks the same documented flow before auth or inference', async t => {
  const f = await setup(t); await f.initialize();
  const environment = { ...f.environment, ACK_FIXTURE_VERSION: '99.0.0' };
  const doctor = f.cli<DoctorReport>(['doctor', ...f.argumentsForTask], environment);
  assert.equal(doctor.status, 3); assert.equal(doctor.body.data.ready, false);
  assert(doctor.body.data.capabilities!.blockers.some(blocker => blocker.code === 'CLIENT_VERSION_UNSUPPORTED'));
  const start = f.cli<{ checks: DoctorReport['checks'] }>(['start', ...f.argumentsForTask, '--prepare-only'], environment);
  assert.equal(start.status, 3); assert.equal(start.body.code, 'READINESS_FAILED'); assert.match(start.body.next_action ?? '', /exact version/i);
  await assert.rejects(access(f.runRoot), { code: 'ENOENT' });
  const calls = await f.assertNoInference(); assert(calls.every(args => JSON.stringify(args) === '["--version"]'));
});

test('documented reviewed defaults keep optional missing tools advisory and preserve local preparation',async t=>{
 const f=await setup(t),definition=f.configuration.tasks[0]!.definition;
 definition.prerequisites.commands=[{id:'optional-writer',executable:join(f.root,'not installed optional writer'),version_range:'>=1.0.0'}];
 (definition.extensions!.participation as {optional_commands:string[]}).optional_commands=['optional-writer'];
 await writeFile(f.configPath,JSON.stringify(f.configuration));await f.initialize();
 const doctor=f.cli<DoctorReport>(['doctor',...f.argumentsForTask]);
 assert.equal(doctor.status,0,JSON.stringify(doctor.body));assert.equal(doctor.body.data.ready,true);
 assert.equal(doctor.body.data.checks.find(check=>check.id==='command-optional-writer')?.status,'advisory');
 const prepared=f.cli<{lifecycle:string}>(['start',...f.argumentsForTask,'--prepare-only']);
 assert.equal(prepared.status,0,JSON.stringify(prepared.body));assert.equal(prepared.body.data.lifecycle,'ready');
 await f.assertNoInference();
});
