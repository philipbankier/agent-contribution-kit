import { mkdir, lstat } from 'node:fs/promises';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { canonicalJson, parseJsonStrict, recordDigest, sha256Bytes } from '../contracts/index.js';
import type { ClientId, JsonObject, TaskV1, TerminationReason } from '../contracts/types.js';
import type { ClientAdapter, LaunchOptions, LaunchSpec, PrepareRequest, ProbeOptions, ResumeRequest } from '../core/client.js';
import { participationPolicy, participationProblems } from '../core/participation.js';
import { launchProcess } from '../core/process.js';
import { readNdjson } from '../evidence/ndjson.js';
import { ContributeError } from '../shared/errors.js';
import { readBounded, writeAtomic } from '../shared/io.js';
import { collectEvidence, normalizeEvidence } from './evidence.js';
import { hookDefinition, hookDefinitionDigest, installWorkspaceHooks, recorderHookCommand } from './hooks.js';
import { claudeSubscriptionEnvironment, dedicatedEnvironment, verifyDedicatedProfile } from './dedicated.js';
import { codexSkillDiscovery, codexTrialEnvironment, nativeRecorderTrusted } from './codex-skills.js';
import { withoutSubmissionCredentials } from './discovery.js';
import { CLIENT_EFFORTS, compatibleClient } from './compatibility.js';
import { codexProviderFailure } from './provider-failure.js';
import { nativeFact } from './native.js';
import { claudeTrialEnvironment, configurationConflicts, probeClient, probeCommand, object } from './probe.js';

const modes: Record<ClientId, string[]> = { 'claude-code': ['native', 'default', 'acceptEdits', 'auto', 'plan'], codex: ['native', 'read-only', 'workspace-write', 'danger-full-access'], 'antigravity-cli': ['accept-edits', 'auto', 'plan'] };
function assertSelection(client: ClientId, request: PrepareRequest): void {
  if (!/^[a-zA-Z0-9][a-zA-Z0-9._:/-]{0,199}$/.test(request.configuration.model)) throw new ContributeError('MODEL_REQUIRED', 'Choose an explicit native model identifier.', 3, 'Use the model identifier available in your signed-in client.');
  if (request.configuration.effort !== null && !CLIENT_EFFORTS[client].includes(request.configuration.effort)) throw new ContributeError('EFFORT_UNSUPPORTED', 'The selected reasoning effort is not supported by this client adapter.', 3, `Choose one of: ${CLIENT_EFFORTS[client].join(', ')}.`);
  if (!modes[client].includes(request.accessMode) || !request.task.condition.allowed_access.includes(request.accessMode)) throw new ContributeError('ACCESS_MODE_UNSUPPORTED', 'This task does not permit the selected native execution mode.', 3, 'Choose a native mode listed in the task condition.');
  if (!request.capabilities.supported || request.capabilities.client !== client || !compatibleClient(client, request.capabilities.version, request.capabilities.adapter_version)) throw new ContributeError('CLIENT_NOT_READY', 'The native client has not passed readiness checks.', 3, 'Run doctor and resolve the listed blockers.');
}
function clientEnvironment(client: ClientId, options: ProbeOptions, source: NodeJS.ProcessEnv): NodeJS.ProcessEnv {
  if (options.participation?.setup === 'dedicated') {
    if (!options.profileDirectory) throw new ContributeError('DEDICATED_PROFILE_REQUIRED',
      'The selected dedicated profile is missing.', 3, 'Pass the directory returned by create-profile.');
    return dedicatedEnvironment(options.profileDirectory, client, source);
  }
  if (options.profileDirectory) throw new ContributeError('UNEXPECTED_PROFILE',
    'An existing setup cannot use a dedicated directory.', 3, 'Use --setup dedicated with this profile.');
  return client === 'codex' ? codexTrialEnvironment(source) : client === 'claude-code' ? claudeTrialEnvironment(source) : withoutSubmissionCredentials(source);
}

function explicitClaudeTools(request: PrepareRequest, dedicated: boolean): string[] {
  const allowed = new Set(request.task.condition.allowed_tools);
  const tools = ['Read', 'Glob', 'Grep'], grants = [...tools];
  if (allowed.has('filesystem')) { tools.push('Write', 'Edit'); grants.push('Write', 'Edit'); }
  if (allowed.has('shell')) {
    tools.push('Bash');
    grants.push('Bash(git status *)', 'Bash(git rev-parse *)', 'Bash(git ls-files *)', 'Bash(python3 *)');
    const upstream = participationPolicy(request.task)?.upstream;
    if (allowed.has('network') && upstream) {
      grants.push('Bash(git clone ' + upstream + ')', 'Bash(git clone ' + upstream + ' *)');
    }
    if (allowed.has('blender')) grants.push('Bash(blender *)');
    for (const name of ['ffmpeg','ffprobe']) {
      if (request.task.prerequisites.commands.some(c => c.executable === name)) grants.push('Bash(' + name + ' *)');
    }
  }
  if (allowed.has('network')) { tools.push('WebFetch', 'WebSearch'); grants.push('WebFetch', 'WebSearch'); }
  if (!dedicated) return ['--allowedTools', ...grants];
  return ['--restricted', '--strict-mcp-config', '--disable-slash-commands',
    '--tools', tools.join(','), '--allowedTools', ...grants];
}

/** Explicit native /hooks review, not a bypass or substitute for observed hook events. */
export async function acknowledgeHookReview(runDirectory: string, segmentId: string, reviewer: 'donor' | 'setup-agent' = 'donor'): Promise<void> {
  if (!/^segment-[1-9]\d*$/.test(segmentId) || !['donor','setup-agent'].includes(reviewer)) throw new ContributeError('INVALID_HOOK_REVIEW', 'The hook review needs a prepared segment and the identity of its actual reviewer.', 2, 'Select the prepared segment and either donor or setup-agent.');
  const path = join(runDirectory, 'private', 'client', segmentId, 'launch.json');
  const spec = object(parseJsonStrict(await readBounded(path, 4 * 1024 * 1024)));
  const metadata = object(spec.metadata);
  if (metadata.client !== 'codex' || typeof metadata.hooks_path !== 'string' || typeof metadata.hooks_sha256 !== 'string') throw new ContributeError('HOOK_REVIEW_NOT_REQUIRED', 'This segment has no pending Codex hook review.', 3, 'Inspect the prepared run.');
  const digest = sha256Bytes(await readBounded(metadata.hooks_path, 2 * 1024 * 1024));
  if (digest !== metadata.hooks_sha256) throw new ContributeError('HOOK_CONFIG_CHANGED', 'The recorder configuration changed after preparation.', 3, 'Prepare again and review the current exact hook definition.');
  await writeAtomic(join(runDirectory, 'private', 'client', segmentId, 'hook-review.json'), `${JSON.stringify({ basis: 'review_declaration', reviewer, reviewed_at: new Date().toISOString(), hooks_sha256: digest, definition_sha256: hookDefinitionDigest('codex') })}\n`);
}
export class NativeClientAdapter implements ClientAdapter {
  private readonly preparedSpecs = new WeakMap<LaunchSpec,string>();
  private readonly verifiedSkillPolicy = new WeakMap<LaunchSpec,string>();
  private readonly runPolicies = new Map<string, 'reviewed' | 'strict'>();
  private readonly options: ProbeOptions;
  constructor(readonly id: ClientId, options: ProbeOptions = {}) {
    const environment = { ...(options.environment ?? process.env) };
    if (options.homeDirectory) { environment.HOME = options.homeDirectory; if (process.platform === 'win32') environment.USERPROFILE = options.homeDirectory; }
    this.options = { ...options, ...(options.participation ? { participation: { ...options.participation } } : {}),
      ...(options.profileDirectory ? { homeDirectory: options.profileDirectory } : {}),
      environment: clientEnvironment(id, options, environment) };
  }
  probe(options: ProbeOptions = {}) {
    if (options.environment && !sameEnvironment(clientEnvironment(this.id, this.options, options.environment), this.options.environment!)) throw new ContributeError('ENVIRONMENT_CHANGED', 'Readiness and execution must use the same environment.', 3, 'Construct a new adapter with the intended environment before preparing a trial.');
    if ((options.participation && canonicalJson(options.participation) !== canonicalJson(this.options.participation ?? null)) ||
        (options.profileDirectory !== undefined && options.profileDirectory !== this.options.profileDirectory)) {
      throw new ContributeError('PARTICIPATION_CHANGED', 'The selected profile or permissions changed.', 3, 'Prepare with the original setup.');
    }
    if (options.homeDirectory !== undefined && options.homeDirectory !== this.options.homeDirectory) throw new ContributeError('ENVIRONMENT_CHANGED', 'Readiness cannot switch the native account home after adapter creation.', 3, 'Construct a new adapter with the intended account home.');
    if (options.configurationProfile !== undefined && options.configurationProfile !== this.options.configurationProfile) throw new ContributeError('ENVIRONMENT_CHANGED', 'Readiness cannot select a different native configuration profile.', 3, 'Construct a new adapter with the intended configuration profile.');
    return probeClient(this.id, { ...this.options, ...options, environment: this.options.environment! });
  }
  async prepare(request: PrepareRequest): Promise<LaunchSpec> { return this.prepareSpec(request, null); }
  async initializeWorkspace(workspace: string, task?: TaskV1): Promise<void> {
    if (this.id === 'codex') {
      const repository = await lstat(join(workspace, '.git')).catch(() => null);
      if (!repository) {
        const environment = { ...Object.fromEntries(Object.entries(this.options.environment ?? {}).filter(([name]) => !name.startsWith('GIT_'))), GIT_CONFIG_NOSYSTEM: '1', GIT_CONFIG_GLOBAL: process.platform === 'win32' ? 'NUL' : '/dev/null' };
        const initialized = await probeCommand('git', ['-c', 'init.templateDir=', '-c', 'core.hooksPath=', 'init', '--quiet', workspace], environment);
        if (initialized.code !== 0 || !initialized.complete) throw new ContributeError('WORKSPACE_GIT_REQUIRED', 'Codex needs a Git workspace for this trial.', 3, 'Install Git and prepare the workspace again.');
      } else if (!repository.isDirectory() || repository.isSymbolicLink()) throw new ContributeError('WORKSPACE_GIT_UNSAFE', 'The workspace Git metadata must be its own directory.', 3, 'Prepare a fresh isolated workspace.');
    }
    if (this.id !== 'claude-code' && task?.extensions?.evidence_policy !== 'reviewed' && this.options.evidencePolicy !== 'reviewed') await installWorkspaceHooks(this.id, workspace);
  }
  async resume(request: ResumeRequest): Promise<LaunchSpec> {
    if (request.task.execution.continuation_policy !== 'same_session' || request.previousClientVersion !== request.capabilities.version || canonicalJson(request.previousConfiguration) !== canonicalJson(request.configuration)) throw new ContributeError('RESUME_CONDITION_CHANGED', 'Continuation requires the exact native session, client version and configuration.', 3, 'Start a separately labeled trial for changed conditions.');
    if (!/^[a-zA-Z0-9_-]{8,128}$/.test(request.nativeSessionId)) throw new ContributeError('SESSION_ID_INVALID', 'The exact native session ID is missing or invalid.', 3, 'Recover the ID from the recorded segment; never use the most recent session.');
    return this.prepareSpec({ ...request, seedPath: request.continuationPromptPath }, request.nativeSessionId);
  }
  private async prepareSpec(request: PrepareRequest, resumeId: string | null): Promise<LaunchSpec> {
    assertSelection(this.id, request);
    const reviewed = request.task.extensions?.evidence_policy === 'reviewed';
    const advertised = request.capabilities.recording?.flags;
    const supports = (flag: string) => !reviewed || !advertised || advertised.includes(flag);
    if (resumeId && this.id !== 'codex' && !supports(this.id === 'claude-code' ? '--resume' : '--conversation')) throw new ContributeError('RESUME_UNSUPPORTED', 'This client cannot resume the exact native session.', 3, 'Keep the saved attempt. A separate attempt must start a fresh session.');
    const mode = this.options.participation;
    const problems = participationProblems(request.task, mode, this.id, 'cli', request.capabilities.version, request.configuration.model);
    if (problems.length || (mode ? request.accessMode !== mode.access : request.accessMode === 'native')) {
      throw new ContributeError('PARTICIPATION_CHANGED', 'The client setup and permissions differ from the task.', 3, 'Prepare with the original setup and access mode.');
    }
    if (mode?.setup === 'dedicated') await verifyDedicatedProfile(this.options.profileDirectory!, this.id);
    const paths = this.id === 'codex' ? [join(request.workspace, '.codex', 'config.toml')] : this.id === 'claude-code' ? [join(request.workspace, '.claude', 'settings.json'), join(request.workspace, '.claude', 'settings.local.json')] : [join(request.workspace, '.gemini', 'settings.json')];
    if ((await configurationConflicts(this.id, { ...this.options, clientVersion: request.capabilities.version }, paths)).length) throw new ContributeError('AUTH_MODE_CONFLICT', 'Workspace or account configuration can override subscription execution.', 3, 'Review provider settings and run doctor again.');
    const privateDirectory = join(request.runDirectory, 'private', 'client', request.segmentId), hookDirectory = join(request.runDirectory, 'private', 'hooks', request.segmentId);
    await mkdir(privateDirectory, { recursive: true, mode: 0o700 }); await mkdir(hookDirectory, { recursive: true, mode: 0o700 });
    let previous: LaunchSpec | null = null;
    try { previous = parseJsonStrict(await readBounded(join(privateDirectory, 'launch.json'), 4 * 1024 * 1024)) as unknown as LaunchSpec; }
    catch (error) { if (object(error).code !== 'ENOENT') throw error; }
    const metadata: JsonObject = { client: this.id, version: request.capabilities.version, hook_definition_sha256: hookDefinitionDigest(this.id), evidence_policy: reviewed ? 'reviewed' : 'strict', memory_control: this.id === 'antigravity-cli' ? 'declared-rules-and-skills-inventory' : 'disabled-cross-trial-memory', original_seed_sha256: sha256Bytes(await readBounded(request.seedPath, 16 * 1024 * 1024)), resume: resumeId !== null };
    if (mode) metadata.participation = { ...mode };
    if (mode?.setup === 'dedicated') metadata.profile_sha256 = sha256Bytes(this.options.profileDirectory!);
    if (mode?.setup === 'existing') metadata.memory_control = 'existing-profile';
    let argv: string[], input = request.seedPath, sessionId = resumeId ?? previous?.native_session_id ?? null;
    const env: Record<string, string> = { CONTRIBUTE_HOOK_DIRECTORY: hookDirectory };
    const effort = request.configuration.effort;
    if (this.id === 'claude-code') {
      if (supports('--session-id')) sessionId ??= randomUUID();
      const settingsPath = join(privateDirectory, 'settings.json');
      await writeAtomic(settingsPath, `${JSON.stringify({ ...(reviewed ? {} : hookDefinition(this.id)),
        ...(mode?.setup === 'existing' ? {} : { autoMemoryEnabled: false }),
        ...(mode?.setup === 'dedicated' ? { claudeMdExcludes: ['**/CLAUDE.md', '**/CLAUDE.local.md', '**/.claude/rules/**'] } : {}),
        switchModelsOnFlag: false, fallbackModel: [] })}\n`);
      argv = ['-p', '--input-format', 'text', '--model', request.configuration.model];
      // Claude's print-mode stream-json requires --verbose. If either recorder
      // option is missing, retain ordinary print execution and collect what exists.
      if (supports('--output-format') && supports('--verbose')) argv.push('--output-format', 'stream-json');
      if (supports('--verbose')) argv.push('--verbose');
      for (const flag of ['--include-hook-events','--forward-subagent-text']) if (supports(flag)) argv.push(flag);
      if (resumeId) argv.push('--resume', resumeId);
      else if (sessionId !== null && supports('--session-id')) argv.push('--session-id', sessionId);
      if (request.accessMode !== 'native') argv.push('--permission-mode', request.accessMode);
      if (mode?.access === 'acceptEdits') argv.push(...explicitClaudeTools(request, mode.setup === 'dedicated'));
      argv.push('--settings', settingsPath);
      if (mode) metadata.settings_sha256 = sha256Bytes(await readBounded(settingsPath, 1024 * 1024));
      if (effort !== null) argv.push('--effort', effort);
      if (mode?.setup !== 'existing') env.CLAUDE_CODE_DISABLE_AUTO_MEMORY = '1';
    } else if (this.id === 'codex') {
      await this.initializeWorkspace(request.workspace, request.task);
      metadata.task_skill_paths = request.task.instructions.skills.map(s => s.path);
      metadata.codex_access_mode = request.accessMode;
      metadata.task_instruction_hashes = request.task.instructions.scoped_files.map(s => s.sha256);
      if (!reviewed) {
        const hooks = await installWorkspaceHooks(this.id, request.workspace); metadata.hooks_path = hooks.path; metadata.hooks_sha256 = hooks.sha256; metadata.hook_review_required = true; metadata.hook_review_path = join(privateDirectory, 'hook-review.json');
      } else metadata.hook_review_required = false;
      argv = ['exec'];
      if (supports('--json')) argv.push('--json');
      if (supports('--color')) argv.push('--color', 'never');
      if (this.options.configurationProfile) argv.push('--profile', this.options.configurationProfile);
      argv.push('--model', request.configuration.model, '-c', 'model_provider="openai"', '-c', 'forced_login_method="chatgpt"');
      if (request.accessMode !== 'native') argv.push('--sandbox', request.accessMode);
      if (mode?.setup !== 'existing') argv.push('-c', 'memories.use_memories=false', '-c', 'memories.generate_memories=false');
      if (mode && request.accessMode === 'workspace-write') argv.push('-c', 'sandbox_workspace_write.network_access=' + String(mode.network));
      if (effort !== null) argv.push('-c', `model_reasoning_effort=${JSON.stringify(effort)}`);
      if (resumeId) argv.push('resume', resumeId);
      argv.push('-');
    } else {
      const hooks = await installWorkspaceHooks(this.id, request.workspace); metadata.hooks_path = hooks.path; metadata.hooks_sha256 = hooks.sha256;
      const settingsPath = join(privateDirectory, 'settings.json');
      await writeAtomic(settingsPath, `${JSON.stringify({ useG1Credits: false, modelProvider: '' })}\n`);
      // Native streaming input preserves the exact prompt string without exposing it in process argv.
      const bytes = await readBounded(request.seedPath, 16 * 1024 * 1024), text = bytes.toString('utf8');
      if (!Buffer.from(text).equals(bytes)) throw new ContributeError('SEED_ENCODING_INVALID', 'Antigravity requires a UTF-8 seed.', 3, 'Publish the seed as valid UTF-8.');
      input = join(privateDirectory, 'input.ndjson'); await writeAtomic(input, `${JSON.stringify({ event: 'user', message: { content: text } })}\n`);
      argv = ['--input-format', 'stream-json', '--output-format', 'stream-json', '--model', request.configuration.model, '--mode', request.accessMode, '--settings', settingsPath];
      if (effort !== null) argv.push('--effort', effort);
      if (resumeId) argv.push('--conversation', resumeId);
      metadata.input_encoding = 'native-stream-json-single-user-message'; metadata.additional_ai_credits = false;
    }
    const spec: LaunchSpec = { executable: request.capabilities.executable, argv, cwd: request.workspace, stdin_path: input, set_environment: env, unset_environment: this.id === 'claude-code' ? ['CLAUDE_CODE_SESSION_ID', 'CLAUDECODE'] : [], selected_configuration: request.configuration, native_session_id: sessionId, declaration_sha256: request.declarationDigest, metadata };
    if (previous && canonicalJson(previous) !== canonicalJson(spec)) throw new ContributeError('PREPARED_LAUNCH_CHANGED', 'The prepared native launch differs from this request.', 3, 'Restore the original configuration or prepare a new trial.');
    if (!previous) await writeAtomic(join(privateDirectory, 'launch.json'), `${JSON.stringify(spec, null, 2)}\n`);
    this.runPolicies.set(request.runId, reviewed ? 'reviewed' : 'strict');
    if (mode) this.preparedSpecs.set(spec, recordDigest(spec));
    return spec;
  }
  async assertLaunchReady(spec: LaunchSpec): Promise<void> {
    const selected = this.options.participation;
    // Pin every argument and environment override, not just the first matching
    // flag. A second option can otherwise silently override the displayed mode.
    if (canonicalJson(spec.metadata.participation ?? null) !== canonicalJson(selected ?? null) ||
        (selected && this.preparedSpecs.get(spec) !== recordDigest(spec))) {
      throw new ContributeError('PARTICIPATION_CHANGED', 'The prepared native setup changed.', 3, 'Restore the declared client, permissions and profile.');
    }
    if (this.id === 'claude-code' && selected &&
        sha256Bytes(await readBounded(spec.argv[spec.argv.indexOf('--settings') + 1]!, 1024 * 1024)) !== spec.metadata.settings_sha256) {
      throw new ContributeError('HOOK_CONFIG_CHANGED', 'The prepared Claude settings changed.', 3, 'Prepare the original settings again.');
    }
    const current = await this.probe({ executable: spec.executable, evidencePolicy: spec.metadata.evidence_policy === 'reviewed' ? 'reviewed' : 'strict', configuration: spec.selected_configuration });
    if (!current.supported || current.version !== spec.metadata.version) throw new ContributeError('CLIENT_READINESS_CHANGED', 'The native client changed or lost subscription readiness before launch.', 3, 'Run doctor again before using any model capacity.');
    if (this.id === 'codex') {
      if (spec.metadata.hook_review_required !== false) {
      const path = typeof spec.metadata.hook_review_path === 'string' ? spec.metadata.hook_review_path : '';
      let review: JsonObject = {}; try { review = object(parseJsonStrict(await readBounded(path, 16 * 1024))); } catch { /* explicit review required */ }
      const hooksPath = spec.metadata.hooks_path;
      if (typeof hooksPath !== 'string' || sha256Bytes(await readBounded(hooksPath, 2 * 1024 * 1024)) !== spec.metadata.hooks_sha256) {
        throw new ContributeError('HOOK_CONFIG_CHANGED', 'The recorder configuration changed before launch.', 3, 'Prepare and review the current hook configuration before starting.');
      }
      const reviewed = review.basis === 'review_declaration' && ['donor','setup-agent'].includes(String(review.reviewer)) &&
        review.hooks_sha256 === spec.metadata.hooks_sha256 && review.definition_sha256 === hookDefinitionDigest('codex');
      const trusted = !reviewed && selected && await nativeRecorderTrusted(spec.executable, spec.cwd, this.options.environment!,
        hooksPath, recorderHookCommand(), current.version, this.options.configurationProfile);
      if (!reviewed && !trusted) throw new ContributeError('HOOK_REVIEW_REQUIRED', 'The prepared Codex recorder hooks need native review before the trial.', 3, 'Open the selected Codex executable in the prepared workspace. Inspect the installed recorder command in /hooks, then exit without sending a prompt. Acknowledge the review using the actual reviewer.', { executable: spec.executable, workspace: spec.cwd, hooks_file: spec.metadata.hooks_path, hooks_sha256: spec.metadata.hooks_sha256 });
      }
      if (this.verifiedSkillPolicy.get(spec) !== recordDigest(spec)) {
        const declared = spec.metadata.task_skill_paths;
        if (!Array.isArray(declared) || !declared.every((path): path is string => typeof path === 'string') || spec.metadata.codex_skill_discovery !== undefined) throw new ContributeError('CODEX_SKILL_DISCOVERY_CHANGED', 'The prepared native skill policy is missing or changed.', 3, 'Prepare a fresh launch from the original declaration.');
        const instructionHashes = spec.metadata.task_instruction_hashes;
        if (!Array.isArray(instructionHashes) || !instructionHashes.every((hash): hash is string => typeof hash === 'string')) {
          throw new ContributeError('CODEX_INSTRUCTIONS_CHANGED', 'Prepared instruction digests are missing.', 3, 'Check the approved task materials.');
        }
        const mode = spec.metadata.codex_access_mode;
        if (typeof mode !== 'string' || !modes.codex.includes(mode) || (mode === 'native' ? spec.argv.includes('--sandbox') : spec.argv[spec.argv.indexOf('--sandbox') + 1] !== mode)) {
          throw new ContributeError('CODEX_SANDBOX_CHANGED', 'The sandbox does not match the prepared Codex launch.', 3, 'Check the original access mode.');
        }
        const policy = await codexSkillDiscovery(spec.executable, spec.cwd, declared, this.options.environment!,
          { ...spec.selected_configuration, accessMode: mode, instructionHashes, ...(selected ? { participation: selected } : {}), ...(this.options.configurationProfile ? { configurationProfile: this.options.configurationProfile } : {}) });
        spec.argv.splice(1, 0, ...policy.argv);
        spec.metadata.codex_skill_discovery = policy.summary;
        this.verifiedSkillPolicy.set(spec, recordDigest(spec));
        if (selected) this.preparedSpecs.set(spec, recordDigest(spec));
      }
    }
  }
  async launch(spec: LaunchSpec, options: LaunchOptions) {
    if (options.environment && !sameEnvironment(clientEnvironment(this.id, this.options, options.environment), this.options.environment!)) throw new ContributeError('ENVIRONMENT_CHANGED', 'The launch environment differs from readiness checks.', 3, 'Prepare the trial with one explicit environment.');
    await this.assertLaunchReady(spec);
    const environment = { ...this.options.environment, ...spec.set_environment };
    for (const name of spec.unset_environment) delete environment[name];
    if ((await configurationConflicts(this.id, { ...this.options, environment, clientVersion: String(spec.metadata.version) })).length) throw new ContributeError('AUTH_MODE_CONFLICT', 'The effective launch environment can override subscription execution.', 3, 'Remove provider overrides and prepare again.');
    let childEnvironment = this.options.environment!;
    if (this.options.participation?.setup === 'dedicated') {
      await verifyDedicatedProfile(this.options.profileDirectory!, this.id);
      if (this.id === 'claude-code') {
        const authenticated = await claudeSubscriptionEnvironment(childEnvironment);
        if (!authenticated) throw new ContributeError('SUBSCRIPTION_SIGN_IN_REQUIRED',
          'Dedicated Claude sign-in is unavailable.', 3, 'Renew the setup token using login-profile.');
        childEnvironment = authenticated;
      }
    }
    const running = await launchProcess(spec, { ...options, environment: childEnvironment });
    const finished = running.finished.then(async result => {
      if (result.termination_reason !== 'unknown' || !result.capture_complete) return result;
      let terminal: TerminationReason = 'unknown';
      let providerFailure: ReturnType<typeof codexProviderFailure> = null;
      for await (const line of readNdjson(result.stdout_path, { maxTotalBytes: options.maxCaptureBytes })) {
        // Capture completeness describes preserved bytes, not JSON semantics.
        // The full cross-source interpretation happens during collection; an
        // opaque stream here cannot establish a natural terminal by itself.
        if (line.kind === 'gap') return result;
        const fact = nativeFact(this.id, line.value, `${this.id}:stream`);
        if (this.id === 'codex' && fact.type === 'turn.failed') providerFailure = codexProviderFailure(line.value);
        if (['turn.started', 'turn.completed', 'thread.started'].includes(fact.type)) providerFailure = null;
        if (fact.terminal) terminal = fact.terminal;
        else if (['turn.started', 'turn.failed', 'result'].includes(fact.type) || ['session_start', 'user_input', 'tool_call', 'agent_spawn', 'assistant_output', 'context_change'].includes(fact.kind)) terminal = 'unknown';
      }
      if (providerFailure?.code === 'usage_limit_reached') return { ...result, termination_reason: 'quota_exhausted' as const };
      return { ...result, termination_reason: result.exit_code === 0 ? terminal : terminal === 'failed' ? 'failed' as const : 'unknown' as const };
    });
    return { ...running, finished };
  }
  collect(request: Parameters<ClientAdapter['collect']>[0]) { return collectEvidence(this.id, request, { ...this.options, evidencePolicy: this.runPolicies.get(request.runId) ?? this.options.evidencePolicy ?? 'strict' }); }
  normalize(inventory: Parameters<ClientAdapter['normalize']>[0]) { return normalizeEvidence(this.id, inventory); }
}
function sameEnvironment(a: NodeJS.ProcessEnv, b: NodeJS.ProcessEnv): boolean {
  const keys = new Set([...Object.keys(a), ...Object.keys(b)]);
  return [...keys].every(key => a[key] === b[key]);
}
export function createClientAdapter(client: ClientId, options: ProbeOptions = {}): ClientAdapter { return new NativeClientAdapter(client, options); }
