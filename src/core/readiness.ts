import { execFile } from 'node:child_process';
import { statfs, stat, realpath } from 'node:fs/promises';
import { homedir } from 'node:os';
import { dirname, isAbsolute, join, resolve } from 'node:path';
import { promisify } from 'node:util';
import { assertRecord, assertSafeRelativePath, assertUniquePaths, canonicalJson, recordDigest } from '../contracts/index.js';
import { resolveWithin } from '../shared/io.js';
import { desktopCapabilities } from '../desktop/capabilities.js';
import { probeCodexGit } from '../clients/probe.js';
import { participationPolicy, participationProblems } from './participation.js';
import { CLIENT_EFFORTS, PINNED_CLIENTS } from '../clients/compatibility.js';
import { ContributeError } from '../shared/errors.js';
import { hashFile } from './files.js';
import type { ClientCapabilities } from './client.js';
import type { DoctorReport, PrepareRunOptions, PreparedFile } from './types.js';

const execFileAsync = promisify(execFile);
export function defaultWorkspaceRoot(): string { return join(homedir(), '.local', 'share', 'agent-contribution-kit', 'workspaces'); }
export function defaultRunRoot(projectDirectory: string): string { return join(projectDirectory, '.contribute', 'runs'); }
function compareVersions(a: string, b: string): number {
  const parse = (v: string) => /^v?(\d+)\.(\d+)\.(\d+)(.*)$/.exec(v);
  const x = parse(a), y = parse(b); if (!x || !y) return a === b ? 0 : Number.NaN;
  for (let i = 1; i <= 3; i++) { const delta = Number(x[i]) - Number(y[i]); if (delta) return Math.sign(delta); }
  return x[4] === y[4] ? 0 : x[4] === '' ? 1 : y[4] === '' ? -1 : x[4]!.localeCompare(y[4]!);
}
/** Deliberately small version grammar: exact, comparator ranges, ^/~ and ||. Unknown syntax fails closed. */
export function versionMatches(version: string, range: string): boolean {
  return range.split('||').some(branch => {
    const terms = branch.trim().split(/\s+/); if (!terms.length || terms.some(t => !t)) return false;
    return terms.every(term => {
      const match = /^(>=|<=|>|<|==|=|\^|~)?(v?\d+\.\d+\.\d+[A-Za-z0-9.+-]*)$/.exec(term); if (!match) return false;
      const operator = match[1] ?? '=', required = match[2]!; const comparison = compareVersions(version, required);
      if (!Number.isFinite(comparison)) return false;
      if (operator === '^' || operator === '~') {
        const base = required.replace(/^v/, '').split('.').map(Number); const current = version.replace(/^v/, '').split('.').map(Number);
        if (comparison < 0 || !base.slice(0, 3).every(Number.isFinite) || !current.slice(0, 3).every(Number.isFinite)) return false;
        if (operator === '~') return current[0] === base[0] && current[1] === base[1];
        return current[0] === base[0] && (base[0] !== 0 || (current[1] === base[1] && (base[1] !== 0 || current[2] === base[2])));
      }
      return operator === '>=' ? comparison >= 0 : operator === '<=' ? comparison <= 0 : operator === '>' ? comparison > 0 : operator === '<' ? comparison < 0 : comparison === 0;
    });
  });
}
async function freeBytes(path: string): Promise<number> {
  let current = resolve(path);
  while (true) {
    try { const fs = await statfs(current, { bigint: true }); const bytes = fs.bavail * fs.bsize; return Number(bytes > BigInt(Number.MAX_SAFE_INTEGER) ? BigInt(Number.MAX_SAFE_INTEGER) : bytes); }
    catch (error) { if ((error as NodeJS.ErrnoException).code !== 'ENOENT' || dirname(current) === current) throw error; current = dirname(current); }
  }
}

async function canonicalFuturePath(path: string): Promise<string> {
  let current = resolve(path); const suffix: string[] = [];
  while (true) {
    try { return join(await realpath(current), ...suffix.reverse()); }
    catch (error) { if ((error as NodeJS.ErrnoException).code !== 'ENOENT' || dirname(current) === current) throw error; suffix.push(current.slice(dirname(current).length + 1)); current = dirname(current); }
  }
}
function excluded(path: string, pattern: string): boolean {
  let expression = '^';
  for (let i = 0; i < pattern.length; i++) { const c = pattern[i]!; if (c === '*' && pattern[i + 1] === '*') { expression += '.*'; i++; } else if (c === '*') expression += '[^/]*'; else if (c === '?') expression += '[^/]'; else expression += c.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'); }
  return new RegExp(`${expression}$`).test(path);
}

function safeCapabilities(capabilities: ClientCapabilities): ClientCapabilities {
  return {
    client: capabilities.client, version: capabilities.version, adapter_version: capabilities.adapter_version,
    executable: capabilities.executable, supported: capabilities.supported,
    authentication: { client: capabilities.authentication.client, provider: capabilities.authentication.provider, account_mode: capabilities.authentication.account_mode, source: capabilities.authentication.source, included_plan_declared: capabilities.authentication.included_plan_declared, evidence: capabilities.authentication.evidence },
    capabilities: capabilities.capabilities.map(c => ({ id: c.id, available: c.available, assurance: c.assurance })),
    blockers: capabilities.blockers.map(b => ({ code: b.code, message: b.message, next_action: b.next_action })),
    ...(capabilities.recording ? { recording: { flags: [...capabilities.recording.flags], limitations: [...capabilities.recording.limitations] } } : {}),
  };
}
export async function doctor(options: PrepareRunOptions): Promise<DoctorReport> {
  assertRecord('task', options.task, options.limits ? { limits: options.limits } : {});
  const task = options.task;
  const policy = participationPolicy(task), mode = options.probeOptions?.participation;
  const desktop = mode?.surface === 'desktop';
  const report: DoctorReport = { model_access: { model: options.configuration.model, verification: 'unverified', guidance: 'Select a model shown by this selected signed-in native client. This local check makes no inference and cannot verify model entitlement or remaining allowance.' }, ready: false, checks: [], capabilities: null, task_sha256: recordDigest(task), files: [], inputs: [], available_bytes: null };
  const check = (id: string, ok: boolean, message: string, next: string) => report.checks.push({ id, status: ok ? 'pass' : 'fail', message, next_action: ok ? null : next });
  const note = (id: string, message: string) => report.checks.push({ id, status: 'advisory', message, next_action: null });
  const file = async (source: string, path: string, sha256: string | null, expectedBytes: number | null, role: PreparedFile['role']) => {
    assertSafeRelativePath(path);
    const actual = await hashFile(source);
    if ((sha256 !== null && sha256 !== actual.sha256) || (expectedBytes !== null && expectedBytes !== actual.size_bytes)) throw new ContributeError('INPUT_HASH_MISMATCH', 'A required starting file differs from the published input.', 3, 'Download or restore the pinned input and retry.');
    report.files.push({ source, path, ...actual, role });
    return actual;
  };
  check('platform', policy?.platforms === 'any' || task.prerequisites.platforms.some(p => p.os === process.platform && p.arch === process.arch), 'Operating system and architecture checked.', 'Use one of the task’s published supported environments.');
  const skipped = (id: string) => report.checks.push({ id, status: 'not_run', message: 'Skipped because the client check did not pass.', next_action: null });
  try {
    const caps = safeCapabilities(desktop ? desktopCapabilities(options) : await options.adapter.probe({ ...options.probeOptions, evidencePolicy: task.extensions?.evidence_policy === 'reviewed' ? 'reviewed' : 'strict', configuration: options.configuration })); report.capabilities = caps;
    const authCodes = new Set(['AUTH_MODE_CONFLICT', 'SUBSCRIPTION_SIGN_IN_REQUIRED']);
    const blocker = caps.blockers.find(b => !authCodes.has(b.code));
    const usable = caps.client === options.adapter.id && !blocker && (caps.supported || caps.blockers.some(b => authCodes.has(b.code)));
    const advisory = caps.version === PINNED_CLIENTS[caps.client] ? '' : ' Compatibility is based on native interface checks. Live evidence must still pass validation.';
    check('client', usable, blocker?.message ?? (desktop ? 'Claude app protocol checked. The transcript supplies the version at collection.' : caps.client + ' ' + caps.version + ' CLI checked.' + advisory),
      blocker?.next_action ?? 'Check the installed CLI and choose a supported executable.');
    const authProblem = caps.blockers.find(b => authCodes.has(b.code));
    if (!usable) skipped('subscription');
    else {
      const eligible = caps.authentication.client === options.adapter.id && caps.authentication.account_mode === 'subscription' && caps.authentication.source !== 'unavailable';
      if (mode && !caps.authentication.included_plan_declared && (eligible || desktop))
        note('subscription', desktop ? 'The helper must use the signed-in app subscription. CLI login is independent.' : 'Signed in. Declare included-plan use when preparing the trial.');
      else check('subscription', caps.supported && eligible && caps.authentication.included_plan_declared,
        authProblem?.message ?? (desktop && eligible ? 'Included app access declared by contributor.' : eligible ? 'Subscription sign-in checked.' : 'Could not confirm native subscription sign-in.'),
        authProblem?.next_action ?? (eligible ? 'Confirm included-plan use with --included-plan after reviewing your allowance.' : 'Sign in through the selected native client with your own subscription.'));
    }
    for (const required of task.condition.required_capabilities) {
      if (!usable) skipped('capability-' + required);
      else check('capability-' + required, caps.capabilities.some(c => c.id === required && c.available), 'Required client capability checked.', 'Choose a client supporting ' + required + '.');
    }
    if (task.extensions?.evidence_policy === 'reviewed') for (const limitation of caps.recording?.limitations ?? []) note('recording-' + report.checks.length, limitation + ' The attempt can continue with limited evidence.');
  } catch {
    check('client', false, 'The selected client could not be checked safely.', 'Check the selected CLI path and permissions, then retry doctor.');
    skipped('subscription');
    for (const required of task.condition.required_capabilities) skipped('capability-' + required);
  }
  const surface = mode?.surface ?? 'cli';
  check('surface', task.condition.allowed_surfaces.includes(surface), 'Selected agent surface checked.', 'Choose a permitted surface.');
  if (policy || mode) {
    const errors = participationProblems(task, mode, options.adapter.id, surface, report.capabilities?.version ?? '', options.configuration.model, true);
    if (mode?.access !== options.accessMode || (mode?.setup === 'dedicated') !== !!options.probeOptions?.profileDirectory) errors.push('Setup, profile and access must agree.');
    check('participation', !errors.length, errors.join(' ') || 'Setup and creator restrictions checked.', 'Choose a published setup, client and model.');
    if (task.condition.allowed_tools.includes('image-generation'))
      note('image-generation', 'Record actual availability and use in the scorecard. Missing access counts. Never enable paid overflow.');
    if (options.adapter.id === 'claude-code' && task.condition.allowed_tools.includes('shell'))
      note('native-permissions', 'Claude may decline shell or network operations. Record any denial. A version check cannot establish permission.');
    if (policy?.upstream && mode?.network && options.adapter.id === 'codex' && report.capabilities?.supported) {
      const reachable = await probeCodexGit(report.capabilities.executable, options.probeOptions ?? {}, policy.upstream).catch(() => false);
      if (reachable) check('upstream', true, 'Git reached the published upstream in the selected Codex sandbox.', '');
      else note('upstream', 'The Codex sandbox could not read the published upstream. Record this limitation if it persists.');
    }
  }
  check('configuration', task.condition.settings !== 'fixed' || canonicalJson(task.condition.fixed_configuration) === canonicalJson(options.configuration), 'Selected model and effort match the task policy.', 'Use the task’s published model and effort.');
  if (!desktop && options.configuration.effort !== null) {
    const efforts = CLIENT_EFFORTS[options.adapter.id];
    check('adapter-effort', efforts.includes(options.configuration.effort), 'Checked the native adapter’s reasoning effort options.', 'Choose a supported effort from ' + efforts.join(', ') + '.');
  }
  const limit = options.limit ?? { kind: 'none' as const };
  check('limit', limit.kind === 'none' || (task.execution.limit.donor_selectable && Number.isSafeInteger(limit.seconds) && limit.seconds > 0 && (task.execution.limit.min_seconds === null || limit.seconds >= task.execution.limit.min_seconds) && (task.execution.limit.max_seconds === null || limit.seconds <= task.execution.limit.max_seconds)), 'Run limit checked before execution.', 'Choose a wall-time limit allowed by the task, or select no limit.');
  check('human-steps', !task.prerequisites.human_steps.length || options.acknowledgedHumanSteps === true, 'Account and license setup acknowledgement checked.', 'Complete the displayed account/license steps and acknowledge them before starting.');
  try {
    const source = await resolveWithin(options.taskDirectory, task.seed.path); await file(source, task.seed.path, task.seed.sha256, null, 'seed'); check('seed', true, 'Exact seed bytes verified.', 'Restore the published seed.');
  } catch { check('seed', false, 'The exact published seed could not be verified.', 'Restore the published seed in the task directory.'); }
  for (const input of task.inputs) {
    try {
      let source = options.inputPaths?.[input.id];
      if (!source && input.locator.provider === 'local') source = await resolveWithin(options.projectDirectory, input.locator.path);
      if (!source) { if (!input.required) continue; throw new Error('not downloaded'); }
      source = resolve(source);
      const actual = await file(source, input.filename, input.sha256, input.size_bytes, 'input'); report.inputs.push({ id: input.id, sha256: actual.sha256, eligibility: 'eligible' });
      check(`input-${input.id}`, true, 'Pinned input size and SHA-256 verified.', 'Restore the pinned input.');
    } catch { check(`input-${input.id}`, false, 'An input is missing, unsafe, changing, or has a different digest.', 'Download the pinned input and supply its local path.'); }
  }
  for (const [role, materials] of [['skill', task.instructions.skills], ['instruction', task.instructions.scoped_files]] as const) {
    for (const material of materials) try {
      await file(await resolveWithin(options.taskDirectory, material.path), material.path, material.sha256, null, role); check(`${role}-${report.files.length}`, true, 'Approved instruction bytes verified.', 'Restore the pinned instruction.');
    } catch { check(`${role}-${report.files.length}`, false, 'An approved instruction file could not be verified.', 'Restore the approved skill/instruction version.'); }
  }
  // Stock references must be pinned through the task input set, never copied recursively from a result gallery.
  for (const reference of task.instructions.allowed_stock_references) {
    check(`stock-${report.checks.length}`, report.files.some(f => f.path === reference) || task.inputs.some(input => input.extraction_root !== null && (reference === input.extraction_root || reference.startsWith(`${input.extraction_root}/`))), 'Stock reference is covered by a pinned file.', 'Declare the stock reference as a pinned input or instruction file.');
  }
  check('excluded-materials', !report.files.some(file => task.instructions.excluded_previous_submissions.some(pattern => excluded(file.path, pattern))), 'Prepared materials exclude previous submissions.', 'Remove prior-result materials from the prepared task inputs.');
  try { assertUniquePaths(report.files.map(f => f.path)); check('workspace-paths', true, 'Prepared paths are distinct.', 'Use distinct input filenames.'); }
  catch { check('workspace-paths', false, 'Prepared input paths collide.', 'Give the task inputs distinct portable paths.'); }
  for (const command of task.prerequisites.commands) {
    const observe = (ok: boolean, message: string) => {
      if (!ok && policy?.optional_commands?.includes(command.id)) note('command-' + command.id, message + ' Continue and record the limitation.');
      else check('command-' + command.id, ok, message, 'Use a tool matching the published requirement.');
    };
    try {
      const media = ['ffmpeg','ffprobe'].includes(command.executable);
      const { stdout } = await execFileAsync(command.executable, [media ? '-version' : '--version'], { cwd: options.taskDirectory, timeout: 10_000, maxBuffer: 64 * 1024, windowsHide: true, env: options.probeOptions?.environment ?? process.env });
      const reported = media ? /^(?:ffmpeg|ffprobe) version n?(\d+\.\d+(?:\.\d+)?)/m.exec(stdout)?.[1] : undefined;
      const observed = reported ? (reported.split('.').length === 2 ? reported + '.0' : reported) : /\bv?(\d+\.\d+\.\d+[A-Za-z0-9.+-]*)\b/.exec(stdout)?.[1];
      const matches = observed !== undefined && versionMatches(observed, command.version_range);
      observe(matches, matches ? 'Tool version verified: ' + observed : 'Tool version unavailable or outside the requested range.');
    } catch { observe(false, 'Tool unavailable or version unknown.'); }
  }
  for (const hardware of task.prerequisites.hardware_checks) {
    const implementation = options.hardwareChecks?.[hardware.implementation_id];
    try { const result = implementation ? await implementation(hardware.parameters) : { ok: false, message: 'This hardware checker is unavailable.' }; check(`hardware-${hardware.id}`, result.ok, result.message, 'Connect the required hardware or choose a different task condition.'); }
    catch { check(`hardware-${hardware.id}`, false, 'The hardware requirement could not be verified.', 'Check the required hardware and retry.'); }
  }
  try {
    const root = options.workspaceRoot ?? defaultWorkspaceRoot();
    const bytes = await freeBytes(root); report.available_bytes = bytes;
    const needed = report.files.reduce((n, f) => n + f.size_bytes, task.prerequisites.disk_reserve_bytes);
    check('disk', Number.isSafeInteger(needed) && bytes >= needed, 'Available bytes ' + bytes + ', required bytes ' + needed + '.', 'Choose a workspace volume with at least ' + Math.ceil(needed / 1048576) + ' MiB free, including the task reserve.');
    const project = await realpath(options.projectDirectory); const canonicalRoot = await canonicalFuturePath(root);
    const relative = canonicalRoot.slice(project.length);
    check('separate-workspace', canonicalRoot !== project && !(canonicalRoot.startsWith(project) && (relative.startsWith('/') || relative.startsWith('\\'))), 'Task workspace is separate from the contribution repository.', 'Choose a workspace root outside the contribution repository.');
  } catch { check('disk', false, 'Available disk space could not be determined.', 'Choose a writable local workspace volume.'); }
  try { check('directories', (await stat(options.projectDirectory)).isDirectory() && (await stat(options.taskDirectory)).isDirectory(), 'Project and task directories checked.', 'Use an existing project and task directory.'); } catch { check('directories', false, 'A project or task directory is unavailable.', 'Use an existing project and task directory.'); }
  report.ready = report.checks.every(c => c.status === 'pass' || c.status === 'advisory'); return report;
}
