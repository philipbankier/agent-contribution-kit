#!/usr/bin/env node
import { participationPolicy, runProbe } from './core/participation.js';
import type { NativeParticipation, ProbeOptions } from './core/client.js';
import { createDedicatedProfile, dedicatedEnvironment, dedicatedLogin, removeDedicatedProfile } from './clients/dedicated.js';
import { prepareDesktop, collectDesktop } from './desktop/index.js';
import { validateSealedReceipt } from './shared/sealed-receipt.js';
import { previewSubmission } from './shared/package.js';
import { readContributorNote } from './shared/submit-preview.js';
import { Command, Option } from 'commander';
import { readFileSync } from 'node:fs';
import { resolve, join } from 'node:path';
import { ContributeError, errorResult, success } from './shared/errors.js';
import { loadSelectedTask, type SelectedTask } from './shared/project.js';
import { readBounded, resolveWithin } from './shared/io.js';
import { parseJsonStrict } from './contracts/index.js';
import type { ClientId, ReportedOutcome } from './contracts/types.js';
import { NativeClientAdapter, acknowledgeHookReview } from './clients/adapter.js';
import { doctor, prepareRun, startRun, resumeRun, stopRun, recoverRun, getRun, sealRun, setRunOutcome } from './core/index.js';
import type { PrepareRunOptions, RunState } from './core/types.js';
import { auditCodexContext } from './evidence/codex-context.js';
import { codexSkillDiscovery } from './clients/codex-skills.js';
import { verifyPreparedWorkspace } from './core/workspace.js';
import { lastCodexProviderFailure } from './clients/provider-failure.js';
import { assertPublicationPrivacy, readRedactionRules, reviewPrivacy } from './evidence/privacy-review.js';
import { exportEvidence } from './evidence/export.js';
import { createOpenPopHardwareCheck, extractOpenPopBaseline, inventoryFingerprint, type OpenPopEnvironment } from './profiles/openpop/preparation.js';
import { createOpenPopWorkspacePreparation } from './profiles/openpop/materializer.js';
import { packageRun, readLocalPackage, validateLocalPackage, reviewLocalPackage, submitPackage, type DeliveryMetadata } from './shared/package.js';
import { GitHubClient, GitHubRestApi, githubCliSessionToken } from './github/index.js';
import { registerCreatorCommands } from './shared/creator-commands.js';
import { registerWorkerCommand } from './shared/worker-command.js';
import { registerDerivedCommands } from './shared/derived-commands.js';
import { registerHandCommands } from './shared/hand-commands.js';

import { activeCodexExecutable, macToolPath } from './clients/discovery.js';

if (process.platform === 'darwin') {
  const path = await macToolPath(process.env);
  if (path) process.env.PATH = path;
}

const pkg = JSON.parse(readFileSync(new URL('../../package.json', import.meta.url), 'utf8')) as { version: string };
export const program = new Command()
  .name('contribute')
  .description('Contribute recorded agent trials and reviewed improvements using your own subscription.')
  .version(pkg.version)
  .option('--json', 'Print structured results')
  .exitOverride()
  .showHelpAfterError();
if (process.argv.includes('--json')) program.configureOutput({ writeErr: () => undefined });

let structuredOutput: { ok: boolean; code: string; message: string; data: unknown; next_action: string | null } | undefined;
function output(data: unknown, message: string, next: string | null = null): void {
  if (program.opts().json) structuredOutput = { ...success(data, message), next_action: next };
  else { process.stdout.write(`${message}\n${JSON.stringify(data, null, 2)}\n`); if (next) process.stdout.write(`Next: ${next}\n`); }
}
function runSummary(run: RunState) {
  return { run_id: run.run_id, run_directory: run.run_directory, workspace: run.workspace, lifecycle: run.lifecycle, task: `${run.task.id}@${run.task.revision}`, condition: run.task.condition.id, client: run.capabilities.client, configuration: run.configuration, participation: run.execution_declaration.extensions?.participation, limit: run.execution_declaration.limit, segments: run.segments.map(s => ({ id: s.id, native_session_id: s.native_session_id, started_at: s.started_at, ended_at: s.ended_at, terminal_reason: s.terminal_reason, evidence_complete: s.evidence_complete })), outcome: run.outcome, sealed_at: run.sealed_at, blockers: run.blockers };
}
async function statusSummary(run: RunState) {
  const summary = runSummary(run);
  const segments = await Promise.all(summary.segments.map(async segment => {
    const captured = run.segments.find(s => s.id === segment.id)?.process;
    const failure = run.capabilities.client === 'codex' && captured && (captured.exit_code !== 0 || ['unknown','quota_exhausted'].includes(segment.terminal_reason))
      ? await resolveWithin(run.run_directory, `private/captures/${segment.id}/stdout.ndjson`).then(path => lastCodexProviderFailure(path, run.limits.native_export_bytes)).catch(() => null) : null;
    return { ...segment, provider_failure: failure };
  }));
  const audit = run.capabilities.client === 'codex' && run.segments.length && !['running','launching'].includes(run.lifecycle)
    ? await auditCodexContext(run) : undefined;
  return { ...summary, segments, ...(audit ? { codex_context: audit } : {}) };
}
const clientOption = () => new Option('--agent <client>', 'Your signed-in native agent').choices(['claude-code', 'codex', 'antigravity-cli']);
function commonTask(command: Command): Command {
  return command.requiredOption('--project <url-or-path>', 'Public repository URL or local contribution project')
    .requiredOption('--task <id@revision>', 'Exact published task revision').addOption(clientOption().makeOptionMandatory())
    .addOption(new Option('--setup <setup>', 'Your existing setup or an isolated profile').choices(['existing','dedicated']))
    .addOption(new Option('--surface <surface>', 'Use desktop for a fresh Claude app session').choices(['cli','desktop']))
    .option('--profile <path>', 'Private directory from create-profile')
    .option('--model <identifier>', 'Explicit native model identifier').option('--effort <level>', 'Native reasoning effort, including persistent on supported Codex models')
    .option('--mode <mode>', 'Task-permitted native access mode').option('--client-executable <path>', 'Path to your existing CLI (otherwise detected automatically)')
    .option('--included-plan', 'Declare use of your own included subscription allowance')
    .option('--acknowledge-setup', 'Confirm the displayed account and license setup steps are complete')
    .option('--input <id=path...>', 'Local copies of pinned inputs').option('--workspace-root <path>', 'Fresh workspaces volume')
    .option('--environment <path>', 'Local OpenPop editor, SDK and readiness configuration JSON')
    .option('--openpop-baseline <path>', 'Verified extracted OpenPop baseline outside the trial workspace')
    .option('--run-root <path>', 'Private run records directory').option('--limit-seconds <seconds>', 'Elapsed limit declared before execution');
}
interface TaskOptions { setup?: NativeParticipation['setup']; surface?: NativeParticipation['surface']; profile?: string; project: string; task: string; agent: ClientId; model?: string; effort?: string; mode?: string; clientExecutable?: string; includedPlan?: boolean; acknowledgeSetup?: boolean; input?: string[]; workspaceRoot?: string; runRoot?: string; limitSeconds?: string; confirmRun?: boolean; prepareOnly?: boolean; environment?: string; openpopBaseline?: string }
async function hardwareChecks(path?: string): Promise<PrepareRunOptions['hardwareChecks']> {
  if (!path) return undefined;
  const value = parseJsonStrict(await readBounded(resolve(path), 64 * 1024));
  const stringKeys = ['unityExecutable', 'androidSdk', 'workspaceVolume', 'pythonExecutable'], boolKeys = ['unityLicenseConfirmed', 'graphicsConfirmed'];
  if (!value || typeof value !== 'object' || Array.isArray(value) || stringKeys.some(key => typeof value[key] !== 'string' || !value[key]) || boolKeys.some(key => typeof value[key] !== 'boolean') || Object.keys(value).some(key => ![...stringKeys, ...boolKeys, 'compilerExecutable', 'minimumFreeBytes', 'adbExecutable', 'questSerial'].includes(key))) throw new ContributeError('ENVIRONMENT_CONFIG_INVALID', 'OpenPop environment configuration is incomplete or has unsupported fields.', 2, 'Use the local environment format documented in docs/openpop.md.');
  for (const key of ['compilerExecutable', 'adbExecutable', 'questSerial']) if (value[key] !== undefined && typeof value[key] !== 'string') throw new ContributeError('ENVIRONMENT_CONFIG_INVALID', 'An optional tool path or device serial is not text.', 2, 'Correct the local environment configuration.');
  if (value.minimumFreeBytes !== undefined && (!Number.isSafeInteger(value.minimumFreeBytes) || Number(value.minimumFreeBytes) < 1)) throw new ContributeError('ENVIRONMENT_CONFIG_INVALID', 'The disk reserve must be a positive whole number of bytes.', 2, 'Correct the local environment configuration.');
  return { 'openpop-environment-v1': createOpenPopHardwareCheck(value as unknown as OpenPopEnvironment & { adbExecutable?: string; questSerial?: string }) };
}
async function preparation(options: TaskOptions): Promise<PrepareRunOptions & Pick<SelectedTask, 'project'>> {
  const selected = await loadSelectedTask(options.project, options.task);
  const inputPaths: Record<string, string> = Object.create(null) as Record<string, string>;
  for (const entry of options.input ?? []) {
    const match = /^([a-z0-9]+(?:[-_][a-z0-9]+)*)=(.+)$/.exec(entry);
    if (!match || inputPaths[match[1]!] || !selected.task.inputs.some(input => input.id === match[1])) throw new ContributeError('INPUT_ARGUMENT_INVALID', 'Supply each published input ID once with its local path.', 2, 'Use --input input-id=/absolute/path.');
    inputPaths[match[1]!] = resolve(match[2]!);
  }
  const configuration = options.model ? { model: options.model, effort: options.effort ?? null } : selected.task.condition.fixed_configuration ?? { model: 'select-before-start', effort: null };
  const defaults: Record<ClientId, string> = { 'claude-code': 'acceptEdits', codex: 'workspace-write', 'antigravity-cli': 'accept-edits' };
  const policy = participationPolicy(selected.task);
  if (!policy && (options.setup || options.surface || options.profile)) throw new ContributeError('FROZEN_CONDITION', 'This revision uses its original setup.', 3, 'Select a participation-enabled task or omit the new setup flags.');
  const setup = options.setup ?? (policy && !policy.setups.includes('existing') ? 'dedicated' : 'existing');
  if ((setup === 'dedicated') !== !!options.profile) throw new ContributeError('PROFILE_REQUIRED', 'A dedicated setup needs a private profile. Existing setups use no profile flag.', 3, 'Use create-profile and supply --setup dedicated --profile <path>.');
  const accessMode = options.mode ?? (policy && ['claude-code','codex'].includes(options.agent) && setup === 'existing' && selected.task.condition.allowed_access.includes('native') ? 'native' : defaults[options.agent]);
  if (!selected.task.condition.allowed_access.includes(accessMode)) throw new ContributeError('ACCESS_MODE_UNSUPPORTED', 'The task does not permit this access mode.', 3, `Select --mode from: ${selected.task.condition.allowed_access.join(', ')}.`);
  const seconds = options.limitSeconds === undefined ? null : Number(options.limitSeconds);
  if (seconds !== null && (!Number.isSafeInteger(seconds) || seconds < 1)) throw new ContributeError('INVALID_LIMIT', 'The elapsed limit must be a positive whole number of seconds.', 2, 'Use --limit-seconds 3600, or omit a limit.');
  const executable = options.clientExecutable ?? (policy && setup === 'existing' && options.agent === 'codex'
    ? await activeCodexExecutable(process.env) : undefined);
  const probeOptions: ProbeOptions = {
    ...(policy ? { participation: { setup, surface: options.surface ?? 'cli', access: accessMode, network: selected.task.condition.allowed_tools.includes('network') } } : {}),
    ...(options.profile ? { profileDirectory: resolve(options.profile) } : {}), includedPlanDeclared: options.includedPlan === true, ...(executable ? { executable } : {}) };
  const checks = await hardwareChecks(options.environment);
  const workspacePreparation = createOpenPopWorkspacePreparation(selected.task, options.openpopBaseline ? resolve(options.openpopBaseline) : '');
  if (workspacePreparation && !options.openpopBaseline) throw new ContributeError('OPENPOP_BASELINE_REQUIRED', 'OpenPop needs its verified extracted baseline before a fresh trial can be prepared.', 3, 'Run contribute prepare-openpop --cache <pinned-inputs-directory> --out <new-baseline-directory>, then add --openpop-baseline with that directory.');
  return { ...selected, adapter: new NativeClientAdapter(options.agent, probeOptions), configuration, accessMode, inputPaths, limits: selected.project.limits, probeOptions, acknowledgedHumanSteps: options.acknowledgeSetup === true, limit: seconds === null ? { kind: 'none' } : { kind: 'elapsed_wall_time', seconds }, ...(checks ? { hardwareChecks: checks } : {}), ...(workspacePreparation ? { workspacePreparation } : {}), ...(options.workspaceRoot ? { workspaceRoot: resolve(options.workspaceRoot) } : {}), ...(options.runRoot ? { runRoot: resolve(options.runRoot) } : {}) };
}
async function runPath(value: string, project?: string): Promise<string> {
  if (/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(value)) return resolveWithin(resolve(project ?? '.'), `.contribute/runs/${value}`);
  return resolve(value);
}
function runCommand(name: string, description: string): Command { return program.command(name).description(description).requiredOption('--run <id-or-path>', 'Run UUID in the current project or absolute run directory').option('--project <path>', 'Local contribution project for a run UUID'); }
function adapterFor(run: RunState) { return new NativeClientAdapter(run.capabilities.client, runProbe(run)); }
async function executePrepared(run: RunState, resume: boolean, environment?: string): Promise<void> {
  const adapter = adapterFor(run);
  const checks = await hardwareChecks(environment);
  try {
    const final = await (resume ? resumeRun : startRun)({ runDirectory: run.run_directory, adapter, ...(checks ? { hardwareChecks: checks } : {}), onStarted: started => { process.stderr.write(`Recording run ${started.run_id}. Status: contribute status --run ${started.run_directory}\n`); } });
    output(await statusSummary(final), 'Execution ended; task outcome and evidence still need review.', `Review the run, record its outcome, then seal the selected artifacts.`);
  } catch (error) {
    if (error instanceof ContributeError) {
      const reviewArgs = [process.execPath, resolve(process.argv[1]!), 'review-hooks', '--run', run.run_directory, '--reviewed', '--reviewer', '<donor-or-setup-agent>'];
      const profile = run.profile_directory ? ' Use this private profile for native review only: HOME=' + JSON.stringify(run.profile_directory) + ' CODEX_HOME=' + JSON.stringify(join(run.profile_directory, '.codex')) + '.' : '';
      const next = error.code === 'HOOK_REVIEW_REQUIRED' ? `${error.nextAction} Executable: ${run.capabilities.executable}. Workspace: ${run.workspace}.${profile} Acknowledgement argument list: ${JSON.stringify(reviewArgs)}. Then use ${resume ? 'resume' : 'launch'} --run with this same run directory and --confirm-run.` : error.nextAction;
      throw new ContributeError(error.code, error.message, error.exitCode, next, { run: runSummary(await getRun(run.run_directory)), details: error.details });
    }
    throw error;
  }
}
async function submissionReadiness(repository: string) {
  if (repository.startsWith('example/')) return { ready: false, repository, reason: 'Local example only.' };
  try {
    const client = new GitHubClient(new GitHubRestApi({ token: githubCliSessionToken() }));
    const user = await client.user();
    const own = repository.split('/')[0]?.toLowerCase() === user.login.toLowerCase();
    const project = await client.repository(repository);
    return { ready: !project.private, repository, contributor: user.login,
      reason: own ? 'The owner can submit through a contribution branch in this repository.' :
        project.private ? 'A public destination is required.' : 'GitHub identity and public destination verified. Write access remains untested.' };
  } catch {
    return { ready: false, repository, reason: 'GitHub identity or destination could not be verified. Check gh auth status before a public contribution. Local trials remain available.' };
  }
}
program.command('create-profile').description('Create a private dedicated profile').addOption(clientOption().makeOptionMandatory())
  .action(async o => output({ profile: await createDedicatedProfile(o.agent) }, 'Private profile created.', 'Use login-profile only if sign-in is needed.'));
program.command('login-profile').description('Sign in interactively using your native subscription').addOption(clientOption().makeOptionMandatory())
  .requiredOption('--profile <path>').option('--client-executable <path>').action(async o => {
    await dedicatedLogin(o.agent, resolve(o.profile), o.clientExecutable);
    output({ agent: o.agent }, 'Native sign-in step ended. Check the dedicated setup with doctor.');
  });
program.command('remove-profile').description('Delete only a kit-created disposable profile after evidence is secured')
  .requiredOption('--profile <path>').requiredOption('--confirm-delete').action(async o => {
    await removeDedicatedProfile(resolve(o.profile)); output({}, 'Disposable profile removed.');
  });
commonTask(program.command('doctor').description('Check setup and pinned inputs without running a model')).action(async (options: TaskOptions) => {
  const prepared = await preparation(options), report = await doctor(prepared);
  const submission = prepared.probeOptions?.participation ? await submissionReadiness(prepared.project.repository) : undefined;
  const next = report.checks.find(check => check.status === 'fail')?.next_action ??
    (report.ready && prepared.configuration.model !== 'select-before-start' ? null : 'Choose the model and access mode before starting.');
  output({ ...report, ...(prepared.probeOptions?.participation ? {
    participation: prepared.probeOptions.participation, submission
  } : {}), repository: prepared.project.repository, destination_kind: prepared.project.repository.startsWith('example/') ? 'local-example-placeholder' : 'configured', task: `${prepared.task.id}@${prepared.task.revision}`, human_steps: prepared.task.prerequisites.human_steps, input_requirements: prepared.task.inputs }, report.ready ? (submission && !submission.ready ? 'Local checks passed. GitHub submission needs attention.' : 'Setup checks passed.') : 'Setup needs attention.', next);
  if (!report.ready) process.exitCode = 3;
});
program.command('prepare-openpop').description('Verify the complete pinned OpenPop archives and extract a reusable baseline')
  .requiredOption('--cache <path>', 'Directory containing both source ZIPs and CHECKSUMS.sha256').requiredOption('--out <path>', 'New baseline directory outside the contribution project')
  .action(async options => {
    const inventory = await extractOpenPopBaseline(resolve(options.cache), resolve(options.out));
    output({ directory: resolve(options.out), input_archives: inventory.input_archives, files: inventory.files.length, size_bytes: inventory.files.reduce((sum, file) => sum + file.size_bytes, 0), inventory_sha256: inventoryFingerprint(inventory) }, 'Pinned OpenPop baseline verified and extracted; no model has run.', 'Supply this path with --openpop-baseline when preparing a trial.');
  });
commonTask(program.command('start').description('Prepare a fresh whole trial and run the exact seed'))
  .option('--confirm-run', 'Confirm the shown task, model, effort, access and elapsed limit')
  .option('--prepare-only', 'Prepare the workspace without invoking a model')
  .action(async (options: TaskOptions) => {
    const prepared = await preparation(options);
    if (prepared.configuration.model === 'select-before-start') throw new ContributeError('MODEL_REQUIRED', 'Choose the model for this trial.', 2, 'Add --model with an identifier available in your native client.');
    if (!options.confirmRun && !options.prepareOnly) {
      const report = await doctor(prepared);
      output({ ready: report.ready, client_version: report.capabilities?.version, repository: prepared.project.repository, destination_kind: prepared.project.repository.startsWith('example/') ? 'local-example-placeholder' : 'configured', model_access: report.model_access, checks: report.checks, task: `${prepared.task.id}@${prepared.task.revision}`, condition: prepared.task.condition, configuration: prepared.configuration, access_mode: prepared.accessMode, limit: prepared.limit, human_steps: prepared.task.prerequisites.human_steps }, 'Review this trial before spending your allowance.', 'Resolve setup checks, then repeat with --confirm-run; use --prepare-only to prepare without inference.');
      if (!report.ready) process.exitCode = 3; return;
    }
    if (prepared.probeOptions?.participation?.surface === 'desktop') {
      if (!options.prepareOnly) throw new ContributeError('APP_PREPARATION_REQUIRED', 'The Claude app starts its own session.', 2, 'Use --prepare-only and open the exact workspace in a fresh Code tab.');
      const {run, seed, background, reply} = await prepareDesktop(prepared);
      output({ ...runSummary(run), seed, background, reply }, 'Ready for one fresh Claude app session.', 'Use this folder directly with the exact background and seed. Only use the published reply for creative questions. Stop for sign-in, payments, permissions or data sharing. Run collect after the session ends.');
      return;
    }
    const run = await prepareRun(prepared);
    if (options.prepareOnly) {
      output(runSummary(run), 'Fresh workspace prepared; no model has run.', run.capabilities.client === 'codex' && run.task.extensions?.evidence_policy !== 'reviewed'
        ? `Run contribute check-context --run "${run.run_directory}" before hook review and launch.`
        : `Run contribute launch --run "${run.run_directory}" --confirm-run.`);
      return;
    }
    await executePrepared(run, false, options.environment);
  });
runCommand('collect', 'Capture the completed Claude app trial from its exact project folder')
  .option('--transcript <path>', 'Explicit native session JSONL').option('--session-id <id>', 'Specific native session UUID')
  .action(async o => {
    const run = await collectDesktop({ runDirectory: await runPath(o.run, o.project), ...(o.transcript ? { transcript: resolve(o.transcript) } : {}), ...(o.sessionId ? {sessionId: o.sessionId} : {}) });
    output(runSummary(run), 'Desktop evidence captured. Review the original outputs and record the outcome.');
  });
runCommand('check-context', 'Inspect the selected Codex skill catalog and rendered prompt without inference')
  .action(async options => {
    const run = await getRun(await runPath(options.run, options.project));
    if (run.capabilities.client !== 'codex' || run.lifecycle !== 'ready' || run.segments.length || run.sealed_at) {
      throw new ContributeError('CONTEXT_PREPARATION_REQUIRED', 'This check requires a newly prepared Codex workspace.', 3,
        'Use start --prepare-only first. Inspect completed trials with status or review-privacy.');
    }
    await verifyPreparedWorkspace(run);
    const caps = await adapterFor(run).probe({ configuration: run.configuration });
    // A clean account directory can be inspected before sign-in. This command
    // cannot launch, and the execution path still requires subscription readiness.
    if (caps.blockers.some(b => b.code !== 'SUBSCRIPTION_SIGN_IN_REQUIRED') ||
        caps.version !== run.capabilities.version || caps.adapter_version !== run.capabilities.adapter_version) {
      throw new ContributeError('CLIENT_READINESS_CHANGED', 'The selected Codex client changed or lost readiness.', 3, 'Check doctor before starting.');
    }
    const result = await codexSkillDiscovery(caps.executable, run.workspace,
      run.task.instructions.skills.map(s => s.path), run.profile_directory ? dedicatedEnvironment(run.profile_directory, 'codex', process.env) : process.env, { ...run.configuration, accessMode: run.access_mode,
        ...(runProbe(run).participation ? { participation: runProbe(run).participation! } : {}),
        instructionHashes: run.task.instructions.scoped_files.map(s => s.sha256) });
    output({ ...result.summary, client_ready: caps.supported }, 'Native skill catalog and prompt inspection complete. No model request was made.',
      caps.supported ? 'Launch checks native trust and repeats the context check.'
        : 'The context check passed without sign-in. Sign in natively and repeat doctor and context review before launch.');
  });
runCommand('launch', 'Start an already prepared trial').requiredOption('--confirm-run', 'Confirm the prepared conditions').option('--environment <path>', 'Local readiness configuration').action(async options => executePrepared(await getRun(await runPath(options.run, options.project)), false, options.environment));
runCommand('resume', 'Continue only the exact recorded native session').requiredOption('--confirm-run', 'Confirm continuation under the original conditions').option('--environment <path>', 'Local readiness configuration').action(async options => executePrepared(await getRun(await runPath(options.run, options.project)), true, options.environment));
runCommand('status', 'Show lifecycle, evidence coverage and outcome').action(async options => output(await statusSummary(await getRun(await runPath(options.run, options.project))), 'Current run state.'));
runCommand('stop', 'Interrupt the recorded process group and preserve evidence').action(async options => output(await stopRun(await runPath(options.run, options.project)), 'Stop request checked.'));
runCommand('recover', 'Recover bookkeeping after the original controller has stopped').action(async options => output(runSummary(await recoverRun(await runPath(options.run, options.project))), 'Recovery checked; missing evidence remains disclosed.'));
runCommand('review-hooks', 'Acknowledge native Codex recorder review').requiredOption('--reviewed', 'Declare that you reviewed this recorder in native /hooks').option('--segment <id>', 'Prepared segment ID').addOption(new Option('--reviewer <identity>', 'Who actually reviewed the recorder in native /hooks').choices(['donor', 'setup-agent']).default('donor')).action(async options => {
  const path = await runPath(options.run, options.project), run = await getRun(path), segment = options.segment ?? `segment-${run.segments.length + 1}`;
  await acknowledgeHookReview(path, segment, options.reviewer); output({ run_id: run.run_id, segment_id: segment, reviewer: options.reviewer }, 'Native hook review acknowledgement recorded.');
});
runCommand('outcome', 'Record task quality separately from execution completion').requiredOption('--report <path>', 'Reviewed outcome JSON').action(async options => {
  const report = parseJsonStrict(await readBounded(resolve(options.report), 1024 * 1024)) as unknown as ReportedOutcome;
  output(runSummary(await setRunOutcome(await runPath(options.run, options.project), report)), 'Task outcome recorded.');
});
runCommand('seal', 'Freeze selected original output files and evidence').requiredOption('--artifacts <path>', 'JSON array of {id,role,path} relative to the task workspace').action(async options => {
  const selected = parseJsonStrict(await readBounded(resolve(options.artifacts), 1024 * 1024));
  if (!Array.isArray(selected) || selected.some(value => value === null || typeof value !== 'object' || Array.isArray(value) || Object.keys(value).sort().join(',') !== 'id,path,role' || ['id', 'path', 'role'].some(key => typeof value[key] !== 'string'))) throw new ContributeError('ARTIFACT_SELECTION_INVALID', 'Artifact selection must list exact original workspace files.', 2, 'Use an array of objects containing id, role and path.');
  output(runSummary(await sealRun({ runDirectory: await runPath(options.run, options.project), artifactPaths: selected as { id: string; role: string; path: string }[] })), 'Selected outputs and evidence sealed.');
});
program.command('review-privacy').description('Privately inventory sealed originals or the proposed upload and locate possible redaction fields without printing their values')
  .option('--run <path>', 'Sealed run directory').option('--package <path>', 'Reviewed package directory')
  .option('--rules-out <new-file>', 'Save proposed rules privately for the original run only; review each before use')
  .action(async options => {
    const review = await reviewPrivacy(options);
    const blocked = review.source === 'package-export' && review.publication_blockers.length > 0;
    output(review, blocked ? 'Private fields remain in the proposed package. Publication is blocked.'
      : 'Local privacy inventory. Review the listed files and recorded context before upload.',
      blocked ? 'Choose redactions from the original seal and repackage in a new directory.' : null);
  });
runCommand('export', 'Create reviewed public evidence derivatives').requiredOption('--out <path>', 'New export directory').requiredOption('--reviewed', 'Confirm review of the selected evidence and generated files').option('--redactions <path>', 'Private JSON selection of evidence fields to redact').action(async options => output(await exportEvidence({ runDirectory: await runPath(options.run, options.project), outputDirectory: resolve(options.out), reviewed: options.reviewed === true, rules: await readRedactionRules(options.redactions) }), 'Reviewed export created; required evidence gaps remain visible.'));
runCommand('package', 'Create resumable chunks from the reviewed sealed trial').requiredOption('--out <path>', 'New package directory').option('--reviewed', 'Confirm local file review (required only for historical or strict tasks)').option('--redactions <path>', 'Private JSON selection of evidence fields to redact').option('--exclude-output <id...>', 'Withhold optional generated artifact IDs; required outputs and execution evidence remain included').option('--share-skills <path>', 'Reviewed list of exact SKILL.md paths and digests to include').option('--metadata <path>', 'Rebuild and improvement metadata JSON').action(async options => {
  const metadata = options.metadata ? parseJsonStrict(await readBounded(resolve(options.metadata), 1024 * 1024)) as unknown as DeliveryMetadata : undefined;
  const bundle = await packageRun({ ...(options.shareSkills ? { shareSkillsPath: resolve(options.shareSkills) } : {}), ...(options.excludeOutput ? { excludeOutputIds: options.excludeOutput } : {}), runDirectory: await runPath(options.run, options.project), outputDirectory: resolve(options.out), reviewed: options.reviewed === true, rules: await readRedactionRules(options.redactions), ...(metadata ? { metadata } : {}) });
  output({ run_id: bundle.run_id, repository: bundle.project.repository, package_directory: resolve(options.out), artifacts: bundle.artifacts.map(({ parts, ...artifact }) => ({ ...artifact, parts: parts.length })), ...(bundle.excluded_output_ids?.length ? { withheld_optional_outputs: bundle.excluded_output_ids } : {}), evidence_status: bundle.admission }, 'Local package created; nothing has been uploaded.', 'Review the destination and run check-package before submitting.');
});
const checkPackage = program.command('check-package').description('Check a reviewed package or a private sealed run without uploading')
  .addOption(new Option('--package <path>', 'Existing local package directory').conflicts(['sealedRun', 'expectSealSha256']))
  .option('--sealed-run <path>', 'Read the original private run directory in place without packaging or exporting')
  .option('--expect-seal-sha256 <sha256>', 'Require this recorded seal digest with --sealed-run')
  .action(async options => {
    if (options.sealedRun !== undefined) {
      if (!options.sealedRun) throw new ContributeError('INVALID_ARGUMENT', 'A private run path is required.', 2, 'Supply --sealed-run <path>.');
      const receipt = await validateSealedReceipt(options.sealedRun, options.expectSealSha256);
      output(receipt, `Private seal verified. Evidence is ${receipt.admission} (${receipt.evidence_coverage}). No package or publication checks performed.`);
      if (receipt.admission !== 'eligible') process.exitCode = 6;
      return;
    }
    if (!options.package || options.expectSealSha256 !== undefined) throw new ContributeError('INVALID_ARGUMENT', 'Choose one input.', 2, 'Supply --package <path> or --sealed-run <path>.');
    const bundle = await readLocalPackage(options.package);
    await assertPublicationPrivacy(await getRun(bundle.run_directory), bundle);
    const verdict = await validateLocalPackage(bundle, 'local-review');
    output(verdict, verdict.admission === 'eligible' ? `Local checks passed (${verdict.evidence_coverage} evidence).` : 'The package has blocking findings.');
    if (verdict.admission !== 'eligible') process.exitCode = 6;
  });
program.command('review-package').description('Review saved public files and evidence labels locally; GitHub is not required').requiredOption('--package <path>', 'Local package directory').action(async options => output(await reviewLocalPackage(resolve(options.package)), 'Local publication preview; nothing has been uploaded.'));
program.command('preview-submit').description('Show exact public payloads, donor, destination and disclosure without uploading')
  .requiredOption('--package <path>', 'Reviewed local package directory').option('--note <path>', 'Optional plain-text contributor note')
  .action(async options => {
    const note = await readContributorNote(options.note);
    const client = new GitHubClient(new GitHubRestApi({ token: githubCliSessionToken() }));
    const preview = await previewSubmission(client, { packageDirectory: resolve(options.package), ...(note !== undefined ? { note } : {}) });
    output(preview, 'Review the outbound files, manifest fields, note and public destinations.', 'Submit with --review-sha256 using this review and --publish-reviewed-files.');
  });
program.command('submit').description('Upload reviewed files and create or update the run’s one PR').requiredOption('--package <path>', 'Reviewed local package directory').requiredOption('--publish-reviewed-files', 'Confirm public upload of this reviewed package').option('--review-sha256 <sha256>', 'Require the exact preview-submit digest').option('--note <path>', 'Optional plain-text contributor note').action(async options => {
  const note = await readContributorNote(options.note);
  const client = new GitHubClient(new GitHubRestApi({ token: githubCliSessionToken() }));
  output(await submitPackage(client, { packageDirectory: resolve(options.package), ...(options.reviewSha256 !== undefined ? { reviewSha256: options.reviewSha256 } : {}), ...(note !== undefined ? { note } : {}) }), 'Submission PR is ready for trusted validation and creator review.');
});

registerCreatorCommands(program, output);
registerWorkerCommand(program, output);
registerHandCommands(program, output);
registerDerivedCommands(program, output);
try {
  await program.parseAsync(process.argv);
  if (structuredOutput) {
    const exit = Number(process.exitCode ?? 0);
    const codes: Record<string, string> = { doctor:'READINESS_FAILED', start:'READINESS_FAILED', 'check-package':'PACKAGE_INELIGIBLE', 'check-derived-package':'PACKAGE_INELIGIBLE' };
    if (exit) {
      structuredOutput.ok = false;
      structuredOutput.code = checkPackage.opts().sealedRun !== undefined
        ? 'SEALED_EVIDENCE_INELIGIBLE' : codes[program.args[0] ?? ''] ?? 'CHECK_FAILED';
    }
    process.stdout.write(`${JSON.stringify(structuredOutput)}\n`);
  }
}
catch (error) {
  const commanderCode = (error as { code?: string }).code;
  if (commanderCode === 'commander.helpDisplayed' || commanderCode === 'commander.version') process.exitCode = 0;
  else {
    const mapped = commanderCode?.startsWith('commander.')
      ? new ContributeError('INVALID_ARGUMENT', 'The command or its options are invalid.', 2, 'Run contribute --help.') : error;
    if (process.argv.includes('--json')) process.stdout.write(`${JSON.stringify(errorResult(mapped))}\n`);
    else {
      const safe = errorResult(mapped); process.stderr.write(`${safe.message}\n${safe.next_action}\n`);
      if (mapped instanceof ContributeError && mapped.code.startsWith('WORKER_')) {
        const data = mapped.details as { private_job?: { job_id?: unknown; job_directory?: unknown } } | null;
        const job = data?.private_job;
        if (typeof job?.job_id === 'string' && typeof job.job_directory === 'string') process.stderr.write(`Private worker job ${JSON.stringify(job.job_id)}: ${JSON.stringify(job.job_directory)}\n`);
      }
    }
    process.exitCode = mapped instanceof ContributeError ? mapped.exitCode : 9;
  }
}
