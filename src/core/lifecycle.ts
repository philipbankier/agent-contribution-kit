import { mkdir, open, chmod, readFile, unlink, realpath } from 'node:fs/promises';
import { join, dirname, relative, resolve, basename, isAbsolute } from 'node:path';
import { randomUUID } from 'node:crypto';
import { assertRecord, assertSafeRelativePath, canonicalJson, DEFAULT_LIMITS, parseJsonStrict, parseRecord, recordDigest } from '../contracts/index.js';
import type { ExecutionDeclarationV1, JsonObject, NormalizedEvidence, ReportedOutcome, TerminationReason } from '../contracts/types.js';
import { ContributeError } from '../shared/errors.js';
import { readBounded, resolveWithin, withFileLock, writeAtomic } from '../shared/io.js';
import { doctor, defaultRunRoot, defaultWorkspaceRoot } from './readiness.js';
import { copyVerifiedFile, hashFile } from './files.js';
import { getRun, updateRun, verifySealedDefinitions, runIdentity } from './state.js';
import { matchesProcess, processIdentity } from './process-identity.js';
import { inspectRecorder, Recorder } from './recorder.js';
import { snapshotWorkspace, verifyPreparedWorkspace } from './workspace.js';
import { validateEvidenceInventory } from './inventory.js';
import type { ClientAdapter, ClientCapabilities, LaunchSpec, RunningSession } from './client.js';
import type { PrepareRunOptions, ResumeRunOptions, RunSegment, RunState, StartRunOptions } from './types.js';

export const CONTINUATION_PROMPT = 'Continue this same trial under the original task, model, tools and declared conditions. Do not treat this continuation as a new task or change the original instructions.\n';
import { installDesktopHooks } from '../desktop/capabilities.js';
import { runProbe } from './participation.js';

async function immutable(path: string, contents: string): Promise<void> {
  const file = await open(path, 'wx', 0o600); try { await file.writeFile(contents); await file.sync(); } finally { await file.close(); }
  await chmod(path, 0o400);
}
/** A readiness pause can leave pre-launch files behind. Reuse only identical bytes. */
async function preparedFile(path: string, contents: string): Promise<void> {
  try { await immutable(path, contents); }
  catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error;
    const expected = Buffer.from(contents);
    const existing = await readBounded(path, expected.length);
    if (!existing.equals(expected)) failure('PREPARED_EXECUTION_CHANGED', 'The saved pre-launch file differs from this exact continuation.', 'Preserve the changed preparation; do not replace its instructions or start another session under this run.', 7);
  }
}
function failure(code: string, message: string, action: string, exit: 3 | 5 | 6 | 7 | 8 = 6): never { throw new ContributeError(code, message, exit, action); }
export async function prepareRun(options: PrepareRunOptions): Promise<RunState> {
  // Freeze caller-owned data before asynchronous probes can observe later mutations.
  const task = parseRecord('task', canonicalJson(options.task));
  const limits = { ...(options.limits ?? DEFAULT_LIMITS) }; assertRecord('task', task, { limits });
  const configuration = parseJsonStrict(canonicalJson(options.configuration)) as unknown as PrepareRunOptions['configuration'];
  const mode = options.probeOptions?.participation;
  if (mode && !options.probeOptions?.includedPlanDeclared) failure('INCLUDED_PLAN_REQUIRED', 'Preparing a trial requires included subscription use.', 'Declare --included-plan for the selected account. Do not enable paid overflow.', 3);
  const prepared = await doctor({ ...options, task, configuration });
  if (!prepared.ready || !prepared.capabilities) throw new ContributeError('READINESS_FAILED', 'The trial cannot start yet.', 3, prepared.checks.find(c => c.status === 'fail')?.next_action ?? 'Run doctor and resolve its checks.', { checks: prepared.checks });
  const root = resolve(options.runRoot ?? defaultRunRoot(options.projectDirectory));
  const workspaceRoot = resolve(options.workspaceRoot ?? defaultWorkspaceRoot());
  await mkdir(root, { recursive: true, mode: 0o700 }); await mkdir(workspaceRoot, { recursive: true, mode: 0o700 });
  const id = randomUUID(), directory = join(await realpath(root), id), workspace = join(await realpath(workspaceRoot), id);
  await mkdir(directory, { mode: 0o700 }); await mkdir(join(directory, 'private'), { mode: 0o700 });
  const now = new Date().toISOString();
  const declaration: ExecutionDeclarationV1 = { schema_version: 1, sealed_at: now, task_definition_sha256: prepared.task_sha256, limit: options.limit ?? { kind: 'none' }, continuation_policy: task.execution.continuation_policy, model_switch_policy: task.execution.model_switch_policy, selected_configuration: configuration,
    ...(mode ? { extensions: { participation: { ...mode }, environment: {
      os: process.platform, arch: process.arch, capabilities: Object.fromEntries(prepared.checks
        .filter(c => /^(?:command-|upstream$|image-generation$|native-permissions$)/.test(c.id)).map(c => [c.id, c.status])) } } } : {}) };
  assertRecord('execution-declaration', declaration);
  const state: RunState = { schema_version: 1, ...(options.probeOptions?.profileDirectory ? { profile_directory: options.probeOptions.profileDirectory } : {}), run_id: id, lifecycle: 'preparing', revision: 0, created_at: now, updated_at: now, project_directory: await realpath(options.projectDirectory), task_directory: await realpath(options.taskDirectory), run_directory: directory, workspace, task, limits, task_sha256: prepared.task_sha256, seed_sha256: task.seed.sha256, input_paths: Object.fromEntries(task.inputs.flatMap(input => { const f = prepared.files.find(file => file.role === 'input' && file.path === input.filename); return f ? [[input.id, f.source]] : []; })), prepared_files: prepared.files, inputs: prepared.inputs, capabilities: prepared.capabilities, configuration, access_mode: options.accessMode, execution_declaration: declaration, execution_declaration_sha256: recordDigest(declaration), segments: [], outcome: null, first_process_started_at: null, last_observed_at: now, process_identity: null, controller_identity: null, control_nonce: randomUUID(), sealed_at: null, sealed_files: [], seal_sha256: null, submission: null, blockers: [] };
  try {
    await immutable(join(directory, 'task.json'), canonicalJson(task)); await immutable(join(directory, 'declaration.json'), canonicalJson(declaration));
    if (options.workspacePreparation) await options.workspacePreparation.materialize({ destination: workspace, task, inputs: prepared.files.filter(file => file.role === 'input').map(file => ({ ...file })) });
    else await mkdir(workspace, { mode: 0o700 });
    for (const file of prepared.files) if (!options.workspacePreparation || file.role !== 'input') await copyVerifiedFile(file.source, await resolveWithin(workspace, file.path, true), file);
    if (mode?.surface === 'desktop') { if (task.extensions?.evidence_policy !== 'reviewed') await installDesktopHooks(workspace, directory); }
    else await options.adapter.initializeWorkspace?.(workspace, task);
    {
      const inventory = await snapshotWorkspace(workspace, options.workspacePreparation?.id ?? 'pinned-files-v1');
      const path = 'private/workspace-inventory.json'; await immutable(join(directory, path), canonicalJson(inventory));
      state.workspace_snapshot = { implementation_id: inventory.implementation_id, inventory_path: path, sha256: recordDigest(inventory), file_count: inventory.files.length, total_bytes: inventory.total_bytes };
    }
    const seed = prepared.files.find(file => file.role === 'seed')!;
    await copyVerifiedFile(seed.source, join(directory, 'private', 'seed.txt'), seed); await chmod(join(directory, 'private', 'seed.txt'), 0o400);
    await immutable(join(directory, 'readiness.json'), canonicalJson(prepared));
    state.lifecycle = 'ready';
  } catch (error) {
    state.lifecycle = 'blocked'; state.blockers.push({ code: 'PREPARATION_FAILED', message: 'Pinned inputs could not be prepared without a change or I/O error.', next_action: 'Preserve this setup record and begin a fresh preparation.' });
    await immutable(join(directory, 'identity.json'), canonicalJson(runIdentity(state))); await writeAtomic(join(directory, 'run.json'), canonicalJson(state)); throw error;
  }
  await immutable(join(directory, 'identity.json'), canonicalJson(runIdentity(state))); await writeAtomic(join(directory, 'run.json'), canonicalJson(state)); return state;
}
async function recheck(run: RunState, adapter: ClientAdapter, execution: StartRunOptions): Promise<ClientCapabilities> {
  await verifySealedDefinitions(run);
  if (runProbe(run).participation?.surface === 'desktop') failure('APP_SESSION_REQUIRED', 'This trial belongs to the Claude app.', 'Use the prepared workspace in the app and then collect the session.', 3);
  if (adapter.id !== run.capabilities.client) failure('CLIENT_CHANGED', 'This run belongs to another native client.', 'Use the original client for this run.', 7);
  const readiness = await doctor({ projectDirectory: run.project_directory, taskDirectory: run.task_directory, task: run.task, adapter, configuration: run.configuration, accessMode: run.access_mode, inputPaths: run.input_paths, limits: run.limits, workspaceRoot: dirname(run.workspace), limit: run.execution_declaration.limit, acknowledgedHumanSteps: true, probeOptions: { ...execution.probeOptions, ...runProbe(run) }, ...(execution.hardwareChecks ? { hardwareChecks: execution.hardwareChecks } : {}) });
  if (!readiness.ready || !readiness.capabilities) failure('READINESS_CHANGED', 'A prerequisite changed since this run was prepared.', readiness.checks.find(c => c.status === 'fail')?.next_action ?? 'Restore the original prerequisites.', 7);
  const caps = readiness.capabilities;
  if (!caps.supported || caps.blockers.length || caps.version !== run.capabilities.version || caps.adapter_version !== run.capabilities.adapter_version || caps.authentication.account_mode !== 'subscription' || !caps.authentication.included_plan_declared || caps.authentication.source === 'unavailable') failure('CLIENT_CONDITION_CHANGED', 'The client version, account mode or required capabilities changed.', 'Restore the original supported configuration, or begin a new trial.', 7);
  for (const required of run.task.condition.required_capabilities) if (!caps.capabilities.some(c => c.id === required && c.available)) failure('CLIENT_CONDITION_CHANGED', 'A required client capability is unavailable.', 'Restore the declared capability or begin a new trial.', 7);
  const currentTask = join(run.task_directory, 'task.json');
  try { const current = parseRecord('task', await readBounded(currentTask, 16 * 1024 * 1024)); if (recordDigest(current) !== run.task_sha256) failure('TASK_CHANGED', 'The published task definition changed after preparation.', 'Begin a fresh trial under the new revision.', 7); }
  catch (error) { if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error; /* programmatic callers can supply a validated task without a source task.json */ }
  for (const file of run.prepared_files) { const actual = await hashFile(file.source, file.size_bytes); if (actual.sha256 !== file.sha256 || actual.size_bytes !== file.size_bytes) failure('INPUT_CHANGED', 'A pinned initial input changed after preparation.', 'Restore the original input or begin a new trial.', 7); }
  return caps;
}
function validateLaunch(run: RunState, spec: LaunchSpec, resume: boolean): void {
  if (resolve(spec.cwd) !== resolve(run.workspace) || spec.declaration_sha256 !== run.execution_declaration_sha256 || canonicalJson(spec.selected_configuration) !== canonicalJson(run.configuration)) failure('LAUNCH_CONDITION_MISMATCH', 'The native launch does not match the sealed declaration.', 'Correct the adapter configuration before launching.', 7);
  if (spec.argv.some(arg => arg === '--last' || arg === '--continue' || arg === '-c' && run.capabilities.client === 'claude-code')) failure('AMBIGUOUS_SESSION', 'The launch attempts to select an implicit previous session.', 'Use the exact recorded native session ID.', 8);
  if (!resume && spec.argv.some(arg => arg === '--resume' || arg === 'resume' || arg === '--conversation')) failure('NON_FRESH_START', 'A new trial cannot resume or fork an existing session.', 'Prepare a new native root session.', 8);
  if (resume && spec.native_session_id !== run.segments.at(-1)!.native_session_id) failure('RESUME_SESSION_MISMATCH', 'The adapter did not select the exact original native session.', 'Use the recorded session ID.', 7);
}
function completeEvidence(evidence: NormalizedEvidence): boolean {
  return evidence.sessions.length > 0 && evidence.sources.length > 0 && evidence.sessions.every(s => s.terminal_observed) && evidence.sources.every(s => s.complete) && !evidence.gaps.some(g => g.required) && evidence.observations.seed !== null && evidence.observations.response !== null && evidence.observations.terminal !== null && evidence.observations.model.some(o => o.source === 'native' && o.value !== null && o.evidence !== null);
}
async function execute(options: StartRunOptions | ResumeRunOptions, resume: boolean): Promise<RunState> {
  const directory = await realpath(options.runDirectory);
  return withFileLock(join(directory, '.execution.lock'), async () => {
    let run = await getRun(directory);
    if (run.sealed_at !== null || (resume ? !['stopped', 'interrupted'].includes(run.lifecycle) : run.lifecycle !== 'ready')) failure('RUN_STATE_CONFLICT', 'This lifecycle state cannot start an execution segment.', 'Use the existing run state or prepare a new trial.', 7);
    try { await readBounded(join(directory, 'seal-plan.json'), 16 * 1024 * 1024); failure('SEAL_IN_PROGRESS', 'Sealing has started; further inference would change the trial boundary.', 'Finish the existing seal or begin a new trial.', 7); } catch (error) { if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error; }
    if (resume && (run.execution_declaration.continuation_policy !== 'same_session' || !run.segments.at(-1)?.native_session_id)) failure('RESUME_UNSUPPORTED', 'The task or captured evidence does not permit an exact-session continuation.', 'Start a new trial and preserve this run’s evidence.', 3);
    const capabilities = await recheck(run, options.adapter, options);
    const priorCaptures = [];
    if (resume) for (const earlier of run.segments) {
      if (!earlier.inventory_path || !earlier.normalized_path) continue;
      const evidence = parseRecord('normalized-evidence', await readBounded(await resolveWithin(directory, earlier.normalized_path), 16 * 1024 * 1024));
      const inventory = validateEvidenceInventory(parseJsonStrict(await readBounded(await resolveWithin(directory, earlier.inventory_path), 16 * 1024 * 1024), { maxBytes: 16 * 1024 * 1024 }), evidence, { runId: run.run_id, segmentId: earlier.id, runDirectory: directory });
      if (inventory.rootSessionId !== run.segments.at(-1)!.native_session_id) failure('EVIDENCE_RUN_MISMATCH', 'Earlier evidence does not belong to this exact native root.', 'Preserve the original captures and inspect the mismatch.', 7);
      for (const source of inventory.sources) {
        const path = await resolveWithin(directory, relative(directory, source.path).split('\\').join('/'));
        if ((await hashFile(path, run.limits.native_export_bytes)).sha256 !== source.sha256) failure('EVIDENCE_SOURCE_CHANGED', 'An earlier native capture changed before continuation.', 'Preserve the original captured bytes.', 7);
      }
      priorCaptures.push(inventory);
    }
    if (!resume) await verifyPreparedWorkspace(run);
    const now = new Date().toISOString();
    if (Date.parse(now) < Date.parse(run.last_observed_at)) failure('CLOCK_REVERSED', 'The recovery UTC clock is earlier than the last recorded observation.', 'Preserve the run; its time limit cannot be certified.', 6);
    let remaining: number | null = null;
    if (run.execution_declaration.limit.kind === 'elapsed_wall_time') {
      const elapsed = run.first_process_started_at ? Date.parse(now) - Date.parse(run.first_process_started_at) : 0;
      remaining = run.execution_declaration.limit.seconds * 1000 - elapsed;
      if (remaining <= 0) failure('LIMIT_ELAPSED', 'The original wall-time limit has elapsed, including downtime.', 'Preserve this ending or begin a new trial with a newly declared limit.', 3);
    }
    const segmentId = `segment-${run.segments.length + 1}`; const segmentDirectory = join(directory, 'private', 'segments', segmentId); await mkdir(segmentDirectory, { recursive: true, mode: 0o700 });
    const seedPath = join(directory, 'private', 'seed.txt');
    if ((await hashFile(seedPath)).sha256 !== run.seed_sha256) failure('SEALED_SEED_CHANGED', 'The private prompt bytes differ from the sealed seed.', 'Restore the original prompt or begin a new trial.', 7);
    const request = { task: run.task, taskDigest: run.task_sha256, runId: run.run_id, segmentId, workspace: run.workspace, runDirectory: directory, seedPath, configuration: run.configuration, capabilities, accessMode: run.access_mode, declarationDigest: run.execution_declaration_sha256 };
    let spec: LaunchSpec;
    if (resume) {
      const continuationPath = join(segmentDirectory, 'continuation.txt'); await preparedFile(continuationPath, CONTINUATION_PROMPT);
      spec = await options.adapter.resume({ ...request, nativeSessionId: run.segments.at(-1)!.native_session_id!, previousClientVersion: run.capabilities.version, previousConfiguration: run.configuration, continuationPromptPath: continuationPath });
    } else spec = await options.adapter.prepare(request);
    validateLaunch(run, spec, resume);
    if (options.adapter.assertLaunchReady) await options.adapter.assertLaunchReady(spec);
    await preparedFile(join(segmentDirectory, 'launch.json'), canonicalJson(spec));
    const recorder = await Recorder.open(directory, run.run_id, segmentId);
    const segment: RunSegment = { id: segmentId, native_session_id: spec.native_session_id, started_at: null, ended_at: null, declaration_sha256: run.execution_declaration_sha256, recorder_seq_start: recorder.nextSequence, recorder_seq_end: null, process: null, terminal_reason: 'unknown', normalized_path: null, inventory_path: null, evidence_complete: false };
    let poll: NodeJS.Timeout | null = null; let activeSession: RunningSession | null = null;
    try {
      await recorder.append('prepared', { declaration_sha256: run.execution_declaration_sha256, task_sha256: run.task_sha256, seed_sha256: run.seed_sha256, launch_sha256: recordDigest(spec), ...(spec.metadata.codex_skill_discovery ? { codex_skill_discovery: spec.metadata.codex_skill_discovery } : {}), continuation: resume, original_native_session_id: resume ? run.segments.at(-1)!.native_session_id : null, utc_recovery_observation: now, remaining_wall_time_ms: remaining, workspace_preparation: run.workspace_snapshot ? { implementation_id: run.workspace_snapshot.implementation_id, inventory_sha256: run.workspace_snapshot.sha256, file_count: run.workspace_snapshot.file_count, total_bytes: run.workspace_snapshot.total_bytes } : null });
      run = await updateRun(directory, r => { r.lifecycle = 'running'; r.segments.push(segment); r.controller_identity = null; r.last_observed_at = now; r.outcome = null; });
      const session = activeSession = await options.adapter.launch(spec, { runDirectory: directory, segmentId, recorder, maxCaptureBytes: run.limits.native_export_bytes, remainingWallTimeMs: remaining });
      const childIdentity = await processIdentity(session.pid), controllerIdentity = await processIdentity(process.pid);
      run = await updateRun(directory, r => { r.process_identity = childIdentity; r.controller_identity = controllerIdentity; r.segments.at(-1)!.started_at = new Date().toISOString(); r.first_process_started_at ??= r.segments.at(-1)!.started_at; });
      if (options.onStarted) await options.onStarted(run);
      let polling = false;
      poll = setInterval(() => {
        if (polling) return; polling = true;
        void (async () => {
          try {
            const request = parseJsonStrict(await readBounded(join(directory, 'stop-request.json'), 4096));
            if (request && typeof request === 'object' && !Array.isArray(request) && request.nonce === run.control_nonce && request.run_id === run.run_id) { session.stop('user_stopped'); await unlink(join(directory, 'stop-request.json')).catch(() => undefined); }
          } catch { /* absent or malformed stop file does not control this session */ }
          finally { polling = false; }
        })();
      }, 200); poll.unref();
      const result = await session.finished; activeSession = null;
      if (poll) { clearInterval(poll); poll = null; }
      let evidenceComplete = false, nativeSessionId = spec.native_session_id, inventoryPath: string | null = null, normalizedPath: string | null = null;
      try {
        const inventory = await options.adapter.collect({ clientVersion: run.capabilities.version, runId: run.run_id, segmentId, runDirectory: directory, workspace: run.workspace, nativeSessionId: spec.native_session_id, process: result, maxExportBytes: run.limits.native_export_bytes, maxLineBytes: run.limits.ndjson_line_bytes, priorCaptures });
        if (inventory.runId !== run.run_id || inventory.segmentId !== segmentId) failure('EVIDENCE_RUN_MISMATCH', 'The adapter returned evidence from another run.', 'Preserve this capture as incomplete.');
        for (const source of inventory.sources) {
          const local = relative(directory, resolve(source.path)).split('\\').join('/'); assertSafeRelativePath(local);
          const sourcePath = await resolveWithin(directory, local); if (!local.startsWith('private/')) failure('EVIDENCE_SOURCE_NOT_PRIVATE', 'A source is outside this run’s private capture directory.', 'Copy only this run’s linked sources into private capture.');
          if ((await hashFile(sourcePath, run.limits.native_export_bytes)).sha256 !== source.sha256) failure('EVIDENCE_SOURCE_CHANGED', 'A captured source changed before normalization.', 'Preserve this capture as incomplete.');
        }
        const normalized = await options.adapter.normalize(inventory); assertRecord('normalized-evidence', normalized);
        if (normalized.run_id !== run.run_id || normalized.root_session_id !== inventory.rootSessionId) failure('EVIDENCE_RUN_MISMATCH', 'Normalized evidence does not match the captured root.', 'Preserve this capture as incomplete.');
        if (resume && normalized.root_session_id !== run.segments.at(-2)!.native_session_id) failure('RESUME_SESSION_MISMATCH', 'Continuation evidence belongs to a different native root.', 'Preserve this as a separate incomplete condition.');
        nativeSessionId = normalized.root_session_id; evidenceComplete = result.capture_complete && completeEvidence(normalized);
        // A byte-complete stream may need cross-source interpretation before
        // its natural ending is established. The recorder retains its original
        // process reason; only fully corroborated current native evidence can
        // refine unknown to completed here (never an exit-code-only success).
        if (run.capabilities.client === 'codex' && normalized.extensions?.codex_web_compatibility && evidenceComplete && result.termination_reason === 'unknown' && result.exit_code === 0 && result.signal === null && normalized.observations.terminal) result.termination_reason = 'completed';
        inventoryPath = `private/segments/${segmentId}/inventory.json`; normalizedPath = `private/segments/${segmentId}/normalized.json`;
        await immutable(join(directory, inventoryPath), canonicalJson(inventory)); await immutable(join(directory, normalizedPath), canonicalJson(normalized));
        await recorder.append('evidence_collected', { root_session_id: nativeSessionId, normalized_sha256: recordDigest(normalized), complete: evidenceComplete, required_gaps: normalized.gaps.filter(g => g.required).length });
      } catch (error) {
        await recorder.append('capture_gap', { source: 'collection', reason: 'evidence_collection_or_normalization_failed' });
        const missingCapture = ['ENOENT', 'EACCES', 'NATIVE_EVIDENCE_UNAVAILABLE', 'MISSING_EVIDENCE'].includes((error as NodeJS.ErrnoException)?.code ?? '');
        if (run.task.extensions?.evidence_policy === 'reviewed' && missingCapture) {
          // Preserve the actual local process/output. A missing capture is not a native session or model observation.
          const gap = { code: 'native-capture-unavailable', description: 'Native collection or normalization was unavailable; local execution was recorded.', session_id: null, source_id: null, required: true };
          const normalized = { schema_version: 2 as const, run_id: run.run_id, root_session_id: null, sessions: [], sources: [], events: [], gaps: [gap], observations: { model: [], effort: [], seed: null, response: null, terminal: null } };
          const inventory = { clientVersion: run.capabilities.version, runId: run.run_id, segmentId, rootSessionId: null, sources: [], sessions: [], gaps: [gap] };
          nativeSessionId = null;
          inventoryPath = `private/segments/${segmentId}/inventory.json`; normalizedPath = `private/segments/${segmentId}/normalized.json`;
          await immutable(join(directory, inventoryPath), canonicalJson(inventory)); await immutable(join(directory, normalizedPath), canonicalJson(normalized));
        }
      }
      const interrupted = ['quota_exhausted', 'user_stopped', 'process_killed', 'recorder_failed', 'permission_denied'].includes(result.termination_reason) || !evidenceComplete;
      run = await updateRun(directory, r => {
        const current = r.segments.at(-1)!; current.process = result; current.started_at = result.started_at; current.ended_at = result.ended_at; current.native_session_id = nativeSessionId; current.terminal_reason = result.termination_reason; current.inventory_path = inventoryPath; current.normalized_path = normalizedPath; current.evidence_complete = evidenceComplete; current.recorder_seq_end = recorder.nextSequence - 1;
        r.first_process_started_at = r.segments[0]!.started_at; r.last_observed_at = result.ended_at; r.lifecycle = interrupted ? 'interrupted' : 'stopped'; r.process_identity = null; r.controller_identity = null;
        if (!evidenceComplete) r.blockers.push({ code: 'INCOMPLETE_EVIDENCE', message: 'This segment lacks complete native or descendant evidence.', next_action: 'Preserve the capture and inspect its gaps before submitting.' });
      });
      return run;
    } catch (error) {
      if (activeSession) { activeSession.stop('recorder_failed'); await activeSession.finished.catch(() => undefined); }
      await recorder.append('interrupted', { reason: 'controller_or_recorder_failure' }).catch(() => undefined);
      await updateRun(directory, r => { r.lifecycle = 'interrupted'; r.last_observed_at = new Date().toISOString(); r.blockers.push({ code: 'EXECUTION_INTERRUPTED', message: 'Execution or capture ended without a complete finalization.', next_action: 'Inspect status and preserve the partial evidence.' }); }).catch(() => undefined);
      throw error;
    } finally { if (poll) clearInterval(poll); await recorder.close().catch(() => undefined); }
  });
}
export function startRun(options: StartRunOptions): Promise<RunState> { return execute(options, false); }
export function resumeRun(options: ResumeRunOptions): Promise<RunState> { return execute(options, true); }
export async function stopRun(runDirectory: string): Promise<{ requested: boolean; message: string }> {
  const run = await getRun(runDirectory);
  if (run.lifecycle !== 'running') return { requested: false, message: 'The run is not currently running.' };
  if (!(await matchesProcess(run.controller_identity)) || !(await matchesProcess(run.process_identity))) failure('PROCESS_IDENTITY_UNVERIFIED', 'The recorded process identity is no longer verifiable.', 'Inspect the original terminal and recovery state; no reused PID will be signaled.', 5);
  await writeAtomic(join(run.run_directory, 'stop-request.json'), canonicalJson({ run_id: run.run_id, nonce: run.control_nonce, requested_at: new Date().toISOString() }));
  return { requested: true, message: 'Stop requested for the verified process group. Detached third-party descendants are not guaranteed to stop.' };
}
export async function setRunOutcome(runDirectory: string, outcome: ReportedOutcome): Promise<RunState> {
  const statuses = ['produced', 'failed', 'refused', 'limit_reached', 'interrupted'];
  const reasons = ['completed', 'failed', 'refused', 'wall_time_limit', 'quota_exhausted', 'user_stopped', 'process_killed', 'recorder_failed', 'permission_denied', 'unknown'];
  if (!outcome || !statuses.includes(outcome.status) || !reasons.includes(outcome.terminal_reason) || Object.keys(outcome).some(k => !['status', 'terminal_reason', 'missing_deliverables', 'observed_violations'].includes(k)) || !Array.isArray(outcome.missing_deliverables) || outcome.missing_deliverables.length > 128 || outcome.missing_deliverables.some(m => !m || typeof m.role !== 'string' || !/^[a-z0-9]+(?:[-_][a-z0-9]+)*$/.test(m.role) || typeof m.reason !== 'string' || m.reason.length === 0 || m.reason.length > 4096 || Object.keys(m).some(k => !['role', 'reason'].includes(k))) || !Array.isArray(outcome.observed_violations) || outcome.observed_violations.length > 256 || outcome.observed_violations.some(v => typeof v !== 'string' || !v || v.length > 4096)) failure('INVALID_OUTCOME', 'The reported outcome is malformed.', 'Supply the documented task outcome separately from process exit.', 3);
  return updateRun(runDirectory, async run => {
    if (!['stopped', 'interrupted'].includes(run.lifecycle) || run.sealed_at !== null) failure('RUN_STATE_CONFLICT', 'The outcome can only be declared after execution and before sealing.', 'Preserve the sealed record or start a new trial.', 7);
    const last = run.segments.at(-1); if (!last || (!last.process && !(runProbe(run).participation?.surface === 'desktop' && last.ended_at && (last.evidence_complete || run.task.extensions?.evidence_policy === 'reviewed')))) failure('MISSING_EXECUTION_END', 'The run has no complete execution-ending record.', 'Inspect recovery before declaring an outcome.');
    if (last.terminal_reason !== outcome.terminal_reason) failure('TERMINAL_MISMATCH', 'The reported ending contradicts the captured native or process fact.', 'Keep the original ending reason.');
    if (outcome.status === 'limit_reached') {
      const declaration = run.execution_declaration;
      if (declaration.limit.kind !== 'elapsed_wall_time' || last.terminal_reason !== 'wall_time_limit' || !last.process?.capture_complete || !run.first_process_started_at || Date.parse(last.process.ended_at) - Date.parse(run.first_process_started_at) < declaration.limit.seconds * 1000) failure('UNPROVED_LIMIT', 'The recorder cannot establish the predeclared limit ending.', 'Report the interruption or unresolved timing honestly.');
    }
    if (outcome.terminal_reason === 'quota_exhausted' && outcome.status !== 'interrupted') failure('QUOTA_OUTCOME', 'Quota exhaustion is an interruption.', 'Keep the quota interruption separate from a declared wall-time limit.');
    if (outcome.status === 'limit_reached' && !(await inspectRecorder(join(run.run_directory, 'recorder.ndjson'), run.run_id)).complete) failure('UNPROVED_LIMIT', 'The recorder has contradictory or incomplete timing evidence.', 'Preserve the timing gap rather than certifying a limit ending.');
    run.outcome = parseJsonStrict(canonicalJson(outcome)) as unknown as ReportedOutcome;
  });
}
