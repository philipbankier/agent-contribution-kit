import { mkdtemp, realpath } from 'node:fs/promises';
import { join, relative } from 'node:path';
import { canonicalJson, recordDigest, sha256Bytes } from '../contracts/index.js';
import { object } from '../clients/probe.js';
import type { EvidenceInventory, EvidenceSource } from '../core/client.js';
import { copyVerifiedFile, hashFile } from '../core/files.js';
import { prepareRun } from '../core/lifecycle.js';
import { inspectRecorder, Recorder } from '../core/recorder.js';
import { getRun, updateRun, verifySealedDefinitions } from '../core/state.js';
import type { PrepareRunOptions, RunState } from '../core/types.js';
import { ContributeError } from '../shared/errors.js';
import { readBounded, resolveWithin, withFileLock, writeAtomic } from '../shared/io.js';
import { desktopCapabilities, desktopProtocol } from './capabilities.js';
import { desktopError, inspectDesktopEvidence } from './evidence.js';
import { captureHooks, findTranscript, verifyDesktopCapture } from './snapshot.js';

const segmentId = 'segment-1';
export interface CollectDesktopOptions { runDirectory: string; transcript?: string; sessionId?: string }

async function sealedSeed(run: RunState) {
  const bytes = await readBounded(await resolveWithin(run.run_directory, 'private/seed.txt'), run.limits.native_export_bytes);
  if (sha256Bytes(bytes) !== run.seed_sha256 || !Buffer.from(bytes.toString('utf8')).equals(bytes))
    desktopError('The private copy no longer matches the exact published UTF-8 seed.');
  return bytes;
}

export async function prepareDesktop(options: PrepareRunOptions) {
  const capabilities = desktopCapabilities(options);
  const blocker = capabilities.blockers[0];
  if (blocker) throw new ContributeError(blocker.code, blocker.message, 3, blocker.next_action);
  if (!capabilities.authentication.included_plan_declared)
    throw new ContributeError('DESKTOP_SIGN_IN_REQUIRED', 'Confirm Claude app sign-in and included subscription access before preparation.', 3, 'Use --included-plan only after confirming the active account and allowance.');
  const run = await prepareRun(options);
  const seed = (await sealedSeed(run)).toString('utf8');
  const protocol = desktopProtocol(run.task);
  const recorder = await Recorder.open(run.run_directory, run.run_id, segmentId);
  try {
    await recorder.append('prepared', { surface: 'desktop', declaration_sha256: run.execution_declaration_sha256,
      task_sha256: run.task_sha256, seed_sha256: run.seed_sha256, protocol_sha256: recordDigest(protocol) });
  } finally { await recorder.close(); }
  return { run, seed, ...protocol };
}

export async function collectDesktop(options: CollectDesktopOptions): Promise<RunState> {
  const directory = await realpath(options.runDirectory);
  return withFileLock(join(directory, '.execution.lock'), async () => {
    const run = await getRun(directory);
    await verifySealedDefinitions(run);
    const mode = object(run.execution_declaration.extensions?.participation);
    if (run.lifecycle !== 'ready' || run.segments.length || run.outcome || run.sealed_at || run.capabilities.client !== 'claude-code' ||
        mode.surface !== 'desktop' || mode.setup !== 'existing' || mode.access !== 'native' || run.execution_declaration.limit.kind !== 'none')
      desktopError('Collection requires an unused Claude app preparation. An existing trial cannot be replaced.');
    const recorder = await inspectRecorder(join(directory, 'recorder.ndjson'), run.run_id);
    const prepared = recorder.events[0];
    if (!recorder.complete || recorder.count !== 1 || !prepared || prepared.type !== 'prepared' || prepared.segment_id !== segmentId ||
        prepared.payload.declaration_sha256 !== run.execution_declaration_sha256 || prepared.payload.seed_sha256 !== run.seed_sha256 ||
        prepared.payload.task_sha256 !== run.task_sha256 || prepared.payload.protocol_sha256 !== recordDigest(desktopProtocol(run.task)))
      desktopError('The original desktop preparation record is missing or inconsistent.');
    let native: Awaited<ReturnType<typeof findTranscript>>;
    try { native = await findTranscript(run, options); }
    catch (error) {
      if (run.task.extensions?.evidence_policy === 'reviewed' && !options.transcript && !options.sessionId && error instanceof ContributeError && error.code === 'DESKTOP_TRANSCRIPT_MISSING') return collectWithoutTranscript(run);
      throw error;
    }
    const facts = await hashFile(native.path, run.limits.native_export_bytes);
    const stage = await mkdtemp(join(await resolveWithin(directory, 'private'), 'desktop-'));
    const transcript: EvidenceSource = { id: 'transcript', artifact_id: 'transcript', path: native.path, sha256: facts.sha256,
      format: 'claude-code:transcript', complete: true };
    const hooks = await captureHooks(run, stage);
    const inventory: EvidenceInventory = { runId: run.run_id, segmentId, rootSessionId: native.id, sources: hooks ? [transcript, hooks] : [transcript], sessions: [], gaps: [] };
    const observed = await inspectDesktopEvidence({ task: run.task, seed: await sealedSeed(run), workspace: run.workspace, inventory });
    if (String(observed.desktop.earliest) < prepared.timestamp || Date.parse(String(observed.desktop.latest)) > Date.now())
      desktopError('Native session times must fall between preparation and collection.');
    inventory.sessions = observed.evidence.sessions;
    inventory.clientVersion = observed.version;
    transcript.path = join(stage, 'transcript.jsonl');
    await copyVerifiedFile(native.path, transcript.path, facts);
    await writeAtomic(join(stage, 'locator.json'), canonicalJson({ path: native.path }), 0o400);
    await verifyDesktopCapture(run, inventory);
    const inventoryPath = join(stage, 'inventory.json'), normalizedPath = join(stage, 'normalized.json');
    await writeAtomic(inventoryPath, canonicalJson(inventory), 0o400);
    await writeAtomic(normalizedPath, canonicalJson(observed.evidence), 0o400);
    const writer = await Recorder.open(directory, run.run_id, segmentId);
    try {
      if (writer.nextSequence !== 1) desktopError('The preparation recorder changed during collection.');
      await writer.append('desktop_collected', { declaration_sha256: run.execution_declaration_sha256, native_session_id: native.id,
        started_at: observed.first, ended_at: observed.last, desktop: observed.desktop });
    } finally { await writer.close(); }
    return updateRun(directory, current => {
      if (current.revision !== run.revision) desktopError('The run changed during app collection.');
      current.lifecycle = 'stopped';
      current.first_process_started_at = observed.first;
      current.last_observed_at = new Date().toISOString();
      current.segments.push({ id: segmentId, native_session_id: native.id, declaration_sha256: run.execution_declaration_sha256,
        started_at: observed.first, ended_at: observed.last, recorder_seq_start: 0, recorder_seq_end: 1, process: null,
        terminal_reason: 'completed', normalized_path: relative(directory, normalizedPath).split('\\').join('/'),
        inventory_path: relative(directory, inventoryPath).split('\\').join('/'), evidence_complete: true });
    });
  });
}

/** Collection records the contributor's completed attempt, not an invented native ending. */
async function collectWithoutTranscript(run: RunState): Promise<RunState> {
  const directory = run.run_directory, ended = new Date().toISOString();
  const gap = { code: 'native-transcript-unavailable', description: 'No native app transcript was available. Execution, model and timing remain contributor-declared; timestamps bound preparation and collection only.', session_id: null, source_id: null, required: true };
  const evidence = { schema_version: 2 as const, run_id: run.run_id, root_session_id: null, sessions: [], sources: [], events: [], gaps: [gap], observations: { model: [], effort: [], seed: null, response: null, terminal: null }, extensions: { execution_timing: 'preparation_to_collection' } };
  const inventory = { runId: run.run_id, segmentId, rootSessionId: null, sessions: [], sources: [], gaps: [gap] };
  const stage = await mkdtemp(join(await resolveWithin(directory,'private'),'desktop-unrecorded-'));
  const inventoryPath = join(stage,'inventory.json'), normalizedPath = join(stage,'normalized.json');
  await writeAtomic(inventoryPath,canonicalJson(inventory),0o400); await writeAtomic(normalizedPath,canonicalJson(evidence),0o400);
  const writer = await Recorder.open(directory,run.run_id,segmentId);
  try { await writer.append('capture_gap',{ source:'desktop',reason:'native-transcript-unavailable',timing_basis:'preparation_to_collection' }); }
  finally { await writer.close(); }
  return updateRun(directory,current=>{
    if(current.revision!==run.revision)desktopError('The run changed during app collection.');
    current.lifecycle='stopped'; current.first_process_started_at=run.created_at; current.last_observed_at=ended;
    current.segments.push({ id:segmentId,native_session_id:null,declaration_sha256:run.execution_declaration_sha256,
      started_at:run.created_at,ended_at:ended,recorder_seq_start:0,recorder_seq_end:1,process:null,terminal_reason:'unknown',
      normalized_path:relative(directory,normalizedPath).split('\\').join('/'),inventory_path:relative(directory,inventoryPath).split('\\').join('/'),evidence_complete:false });
  });
}
