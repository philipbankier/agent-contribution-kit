import { desktopProtocol } from '../desktop/capabilities.js';
import { verifyDerivedHistory } from '../derived/proof.js';
import { DEFAULT_LIMITS, canonicalJson, recordDigest } from '../contracts/index.js';
import type { NormalizedEvidenceV1, TerminationReason } from '../contracts/types.js';
import { inspectRecorder, type RecorderInspection } from '../core/recorder.js';
import { proveRecorderLimit, addRecorderLimitTerminal, type RecorderLimitContext } from '../core/limit.js';
import { resolveResumedRootTerminals } from '../core/continuation.js';
import type { EvidenceInventory } from '../core/client.js';
import { hashFile } from '../artifacts/index.js';
import { object } from './shared.js';
import type { EvidenceOptions } from './types.js';
import type { EvidenceIssueSink } from './findings.js';
import type { RedactionEvidence } from './redaction.js';

export async function verifyRecordedBoundaries(options: EvidenceOptions, records: { segmentId: string; evidence: NormalizedEvidenceV1 }[], inventories: { segmentId: string; inventory: EvidenceInventory }[], merged: NormalizedEvidenceV1, missing: EvidenceIssueSink, redactions: RedactionEvidence, recorder: RecorderInspection | null): Promise<void> {
  const { submission, task, artifacts } = options;
  const file = artifacts.find(artifact => artifact.id === submission.evidence.recorder);
  if (!file || !recorder || !recorder.complete || recorder.index_truncated) return;
  let derived: Awaited<ReturnType<typeof verifyDerivedHistory>> = null;
  try { derived = await verifyDerivedHistory(options, recorder); }
  catch { missing('The explicit derived evidence history is unsupported, altered or unproved.'); return; }
  const allowed = new Set(['completed', 'failed', 'refused', 'wall_time_limit', 'quota_exhausted', 'user_stopped', 'process_killed', 'recorder_failed', 'permission_denied', 'unknown']);
  const proof: RecorderLimitContext = { task, outcome: submission.outcome, execution_declaration: submission.execution_declaration, execution_declaration_sha256: submission.execution_declaration_sha256, segments: [] };
  const incompleteCollections = new Set<string>();
  let boundariesValid = true;
  const invalid: EvidenceIssueSink = (message, kind = 'integrity_violation', code = 'recorder-boundary-contradiction') => { boundariesValid = false; missing(message, kind, code); };
  const redactedSources = redactions.artifactIds;
  if (submission.harness.surface === 'desktop') {
    // An app run records preparation and collection. A synthetic process exit,
    // stdout stream, deadline, continuation or extra app session is never proof.
    const [prepared, collected, sealed] = recorder.events;
    const segment = submission.segments[0]!, desktop = object(merged.extensions?.desktop);
    if (derived || !desktop || recorder.count !== 3 || !prepared || !collected || !sealed ||
        recorder.events.some(event => event.segment_id !== segment.id) ||
        prepared.type !== 'prepared' || prepared.seq !== segment.recorder_seq_start ||
        prepared.payload.surface !== 'desktop' || prepared.payload.declaration_sha256 !== submission.execution_declaration_sha256 ||
        prepared.payload.task_sha256 !== submission.execution_declaration.task_definition_sha256 ||
        prepared.payload.seed_sha256 !== submission.seed_sha256 || prepared.payload.protocol_sha256 !== recordDigest(desktopProtocol(task)) ||
        collected.type !== 'desktop_collected' || collected.seq !== segment.recorder_seq_end ||
        collected.payload.declaration_sha256 !== submission.execution_declaration_sha256 ||
        collected.payload.native_session_id !== segment.native_session_id ||
        collected.payload.started_at !== segment.started_at || collected.payload.ended_at !== segment.ended_at ||
        canonicalJson(collected.payload.desktop ?? null) !== canonicalJson(desktop) ||
        typeof desktop.earliest !== 'string' || typeof desktop.latest !== 'string' ||
        Date.parse(prepared.timestamp) < Date.parse(submission.execution_declaration.sealed_at) ||
        Date.parse(desktop.earliest) < Date.parse(prepared.timestamp) || Date.parse(desktop.latest) > Date.parse(collected.timestamp) ||
        segment.termination_reason !== 'completed' || submission.outcome.terminal_reason !== 'completed' ||
        sealed.type !== 'checkpoint' || sealed.payload.stage !== 'sealing' || sealed.payload.native_descendants_settled !== true ||
        sealed.payload.outcome_sha256 !== recordDigest(submission.outcome))
      missing('App preparation, prompt, timing, native collection or sealing records contradict the trial.');
    return;
  }
  for (const segment of submission.segments) {
    if (segment.native_session_id === null || segment.recorder_seq_start === null || segment.recorder_seq_end === null) { invalid(`Recorder or native identity is unavailable for ${segment.id}.`, 'missing_evidence', 'recorder-range-unavailable'); continue; }
    const events = recorder.events.filter(event => event.segment_id === segment.id);
    const one = (type: string) => { const found = events.filter(event => event.type === type); return found.length === 1 ? found[0] : undefined; };
    const prepared = one('prepared'), started = one('process_started'), ended = one('process_exited'), closed = one('capture_closed'), collected = one('evidence_collected');
    const declared = submission.execution_declaration_sha256;
    if (!prepared || !started || !ended || !closed) { invalid(`Recorder boundaries are missing for segment ${segment.id}.`, 'missing_evidence', 'recorder-boundaries-unavailable'); continue; }
    if (closed.payload.complete !== true) { invalid(`Recorder capture is incomplete for segment ${segment.id}.`, 'missing_evidence', 'recorder-capture-incomplete'); continue; }
    if ( prepared.payload.declaration_sha256 !== declared || started.payload.declaration_sha256 !== declared || prepared.payload.task_sha256 !== submission.execution_declaration.task_definition_sha256 || prepared.payload.seed_sha256 !== submission.seed_sha256 || segment.launch_configuration_sha256 !== declared || prepared.seq !== segment.recorder_seq_start || closed.seq > segment.recorder_seq_end || prepared.seq >= started.seq || started.seq >= ended.seq || ended.seq >= closed.seq || closed.payload.complete !== true || started.payload.started_at !== segment.started_at || ended.payload.ended_at !== segment.ended_at || started.payload.pid !== ended.payload.pid || typeof started.payload.pid !== 'number' || !Number.isSafeInteger(started.payload.pid) || started.payload.pid < 1 || typeof ended.payload.termination_reason !== 'string' || !allowed.has(ended.payload.termination_reason) || Date.parse(submission.execution_declaration.sealed_at) > Date.parse(segment.started_at)) {
      invalid(`Recorder boundaries do not match segment ${segment.id}.`); continue;
    }
    if (prepared.payload.continuation !== (segment !== submission.segments[0]) || segment !== submission.segments[0] && prepared.payload.original_native_session_id !== submission.segments[0]!.native_session_id) invalid(`Continuation boundary changed the original native root in ${segment.id}.`);
    const native = records.find(record => record.segmentId === segment.id)?.evidence;
    if (!native) { invalid(`Native evidence could not be normalized for ${segment.id}.`, 'missing_evidence', 'native-normalization-unavailable'); continue; }
    if (!collected) invalid(`The native collection boundary is missing in ${segment.id}.`, 'missing_evidence', 'native-collection-boundary-unavailable');
    else if (collected.seq !== segment.recorder_seq_end || collected.seq <= closed.seq || collected.payload.root_session_id !== segment.native_session_id || typeof collected.payload.complete !== 'boolean' || typeof collected.payload.required_gaps !== 'number' || !Number.isSafeInteger(collected.payload.required_gaps) || collected.payload.required_gaps < 0) invalid(`The native collection boundary is missing or contradictory in ${segment.id}.`);
    else {
      if (collected.payload.complete === false) incompleteCollections.add(segment.id);
      if (collected.payload.required_gaps > native.gaps.filter(gap => gap.required).length + (derived?.segment_id === segment.id && derived.collection_event_sha256 === collected.event_sha256 ? derived.resolved_parser_gaps : 0)) invalid(`The recorder reports additional native coverage loss not recoverable from the exported sources in ${segment.id}.`, 'missing_evidence', 'native-coverage-loss');
    }
    const nativeTerminal = native.observations.terminal !== null && native.sessions.find(session => session.id === native.root_session_id)?.terminal_observed;
    const claimedReason = segment.termination_reason, recordedReason = ended.payload.termination_reason;
    if (claimedReason === 'completed' || claimedReason === 'failed' || claimedReason === 'refused') {
      if (!nativeTerminal) invalid(`The final native ending is not established for ${segment.id}.`, 'missing_evidence', 'native-terminal-unavailable');
      if (ended.payload.exit_code !== 0 || ended.payload.signal !== null || recordedReason !== 'unknown' && recordedReason !== claimedReason) invalid(`The claimed completed ending contradicts the process result for ${segment.id}.`);
      // A naturally completed response can describe poor task results; generic provider failure is never this proof.
      if (claimedReason !== 'completed') invalid(`The claimed ${claimedReason} native ending has no tested version-specific terminal mapping.`, 'missing_evidence', 'native-terminal-mapping-unavailable');
    } else if (claimedReason !== recordedReason) invalid(`The process termination reason contradicts the recorder in ${segment.id}.`);
    if (events.some(event => event.type === 'capture_gap' || event.type === 'interrupted')) invalid(`Recorder capture lost evidence in ${segment.id}.`, 'missing_evidence', 'recorder-capture-incomplete');
    const offsets = new Map<string, number>();
    for (const event of events.filter(event => event.type === 'native_record')) {
      const source = event.payload.source, offset = event.payload.offset, length = event.payload.length;
      if (typeof source !== 'string' || ![`private/captures/${segment.id}/stdout.ndjson`, `private/captures/${segment.id}/stderr.bin`].includes(source) || typeof offset !== 'number' || !Number.isSafeInteger(offset) || offset !== (offsets.get(source) ?? 0) || typeof length !== 'number' || !Number.isSafeInteger(length) || length < 1) { invalid(`Native capture byte ranges are inconsistent in ${segment.id}.`); continue; }
      offsets.set(source, offset + length);
    }
    for (const [suffix, format] of [['stdout.ndjson', 'stream'], ['stderr.bin', 'stderr']] as const) {
      const nativeSources = native.sources.filter(source => source.format === `${submission.harness.client}:${format}`);
      if (nativeSources.length !== 1) { invalid(`Segment ${segment.id} has no unique captured ${format} source.`, nativeSources.length === 0 ? 'missing_evidence' : 'integrity_violation', 'captured-source-count'); continue; }
      const artifact = artifacts.find(item => item.id === `${segment.id}-${nativeSources[0]!.artifact_id}`)!;
      if (!artifact || !redactedSources.has(artifact.id) && artifact.size_bytes !== (offsets.get(`private/captures/${segment.id}/${suffix}`) ?? 0)) invalid(`Captured ${format} length differs from the recorder in ${segment.id}.`);
    }
    proof.segments.push({ id: segment.id, native_session_id: segment.native_session_id, declaration_sha256: declared, terminal_reason: claimedReason, process: { pid: started.payload.pid, capture_complete: true, started_at: segment.started_at, ended_at: segment.ended_at, termination_reason: claimedReason as TerminationReason } });
  }
  if (!boundariesValid || proof.segments.length !== submission.segments.length) return;
  await resolveResumedRootTerminals({ ...proof, limits: DEFAULT_LIMITS }, records, inventories, merged);
  const resumed = merged.extensions?.resumed_root_terminals;
  if (Array.isArray(resumed)) for (const resolution of resumed) {
    const value = object(resolution); if (!value || !Array.isArray(value.coverage)) continue;
    if (value.coverage.some(raw => { const pair = object(raw); return artifacts.some(artifact => redactedSources.has(artifact.id) && (artifact.sha256 === pair?.earlier_sha256 || artifact.sha256 === pair?.later_sha256)); })) {
      if (typeof value.merged_gap_index === 'number' && merged.gaps[value.merged_gap_index]) merged.gaps[value.merged_gap_index]!.required = true;
      missing('A resumed-transcript prefix proof crosses privacy-modified source bytes.', 'missing_evidence', 'continuation-proof-redacted');
    }
  }
  const limit = proveRecorderLimit(proof, merged, recorder);
  if (submission.outcome.status === 'limit_reached') {
    if (limit.proved) addRecorderLimitTerminal(merged, limit, file.sha256, recorder.count);
    else {
      const coverage = ['capture-or-recorder-incomplete', 'unresolved-descendant-or-source', 'other-required-evidence-gap', 'model-inference-not-observed'].includes(limit.reason);
      const timingAbsent = limit.reason === 'monotonic-boundary-unavailable' && recorder.events.some(event => event.type === 'process_started' && (event.payload.started_monotonic_ms === undefined || event.payload.started_monotonic_ms === null) || event.type === 'process_exited' && (event.payload.ended_monotonic_ms === undefined || event.payload.ended_monotonic_ms === null));
      missing(`The predeclared elapsed limit is not proved: ${limit.reason}.`, coverage || timingAbsent ? 'missing_evidence' : 'integrity_violation', coverage || timingAbsent ? 'elapsed-limit-unproved' : 'elapsed-limit-contradiction');
    }
  }
  for (const id of incompleteCollections) {
    const historical = records.find(record => record.segmentId === id)!.evidence;
    const onlyRootAbsence = historical.gaps.length > 0 && historical.gaps.every(gap => gap.required && gap.session_id === historical.root_session_id && gap.source_id === null && ['session-not-settled', 'native-terminal-not-observed', 'terminal-not-observed'].includes(gap.code));
    const resolvedResume = Array.isArray(merged.extensions?.resumed_root_terminals) && merged.extensions.resumed_root_terminals.some(raw => object(raw)?.earlier_segment_id === id);
    const resolvedLimit = limit.proved && id === submission.segments.at(-1)!.id;
    // A separate natural profile reconciles only the exact recorder-bound
    // historical parser findings. It cannot settle an absent terminal or retain
    // any independently rederived required gap. Ordinary collections still use
    // the existing resume/elapsed-limit rules.
    const resolvedNatural = derived?.natural_completion === true && derived.segment_id === id &&
      !historical.gaps.some(gap => gap.required) && historical.observations.terminal !== null &&
      historical.sessions.length === 1 && historical.sessions[0]!.id === historical.root_session_id && historical.sessions[0]!.terminal_observed &&
      submission.segments.find(segment => segment.id === id)?.termination_reason === 'completed';
    if (!resolvedNatural && (!onlyRootAbsence || !resolvedResume && !resolvedLimit)) missing(`The recorder explicitly reports incomplete native collection in ${id}.`, 'missing_evidence', 'native-collection-incomplete');
  }
}


/** Retained contradictory facts must be checked even when another boundary is
 * absent, a capture is incomplete, or normalization later cannot finish. */
export async function verifySubmittedRecorder(options: EvidenceOptions, problem: EvidenceIssueSink): Promise<RecorderInspection | null> {
  const { submission, artifacts } = options;
  const file = artifacts.find(artifact => artifact.id === submission.evidence.recorder);
  if (!file || file.role !== 'recorder') { problem('The external recorder is missing.', submission.evidence.recorder === null ? 'missing_evidence' : 'integrity_violation', 'recorder-unavailable'); return null; }
  await hashFile(file.path, { expectedSha256: file.sha256, expectedSizeBytes: file.size_bytes, maxBytes: DEFAULT_LIMITS.native_export_bytes });
  const recorder = await inspectRecorder(file.path, submission.run_id, { includeNativeRecords: true, maxIndexedBytes: 64 * 1024 * 1024 });
  if (!recorder.complete || recorder.index_truncated) {
    const lossOnly = recorder.gaps.every(code => ['unterminated_line', 'invalid_json', 'line_too_large'].includes(code));
    problem('The external recorder has missing sequence, clock contradiction, truncation, or an unsupported index size.', lossOnly ? 'missing_evidence' : 'integrity_violation', lossOnly ? 'recorder-coverage-incomplete' : 'recorder-integrity');
  }
  const mismatch = (message: string) => problem(message, 'integrity_violation', 'retained-recorder-contradiction');
  const expected = (payload: Record<string, unknown>, key: string, value: unknown) => {
    if (Object.hasOwn(payload, key) && canonicalJson(payload[key]) !== canonicalJson(value)) mismatch(`Retained recorder ${key} contradicts the declared trial.`);
  };
  for (const event of recorder.events) {
    const segment = submission.segments.find(item => item.id === event.segment_id);
    if (!segment) { mismatch('A retained recorder event belongs to an undeclared execution segment.'); continue; }
    if (event.type === 'prepared' || event.type === 'process_started' || event.type === 'desktop_collected') expected(event.payload, 'declaration_sha256', submission.execution_declaration_sha256);
    if (event.type === 'prepared') {
      expected(event.payload, 'task_sha256', submission.execution_declaration.task_definition_sha256);
      expected(event.payload, 'seed_sha256', submission.seed_sha256);
      if (segment.recorder_seq_start !== null && event.seq !== segment.recorder_seq_start) mismatch('The retained prepared event contradicts the declared recorder range.');
      if (submission.harness.surface !== 'desktop') expected(event.payload, 'continuation', segment !== submission.segments[0]);
      if (segment !== submission.segments[0] && submission.segments[0]!.native_session_id !== null) expected(event.payload, 'original_native_session_id', submission.segments[0]!.native_session_id);
    }
    if (event.type === 'process_started') expected(event.payload, 'started_at', segment.started_at);
    if (event.type === 'process_exited') {
      expected(event.payload, 'ended_at', segment.ended_at);
      const start = recorder.events.find(item => item.segment_id === segment.id && item.type === 'process_started');
      if (start && start.payload.pid !== undefined && event.payload.pid !== undefined && start.payload.pid !== event.payload.pid) mismatch('Retained start and end records identify different processes.');
      const reason = event.payload.termination_reason;
      if (reason !== undefined && reason !== 'unknown' && segment.termination_reason !== 'unknown' && reason !== segment.termination_reason) mismatch('The retained process ending contradicts the claimed termination reason.');
      if (['completed', 'failed', 'refused'].includes(segment.termination_reason) && (event.payload.exit_code !== undefined && event.payload.exit_code !== 0 || event.payload.signal !== undefined && event.payload.signal !== null)) mismatch('The claimed completed ending contradicts the retained process exit.');
      if (start && typeof start.payload.started_monotonic_ms === 'number' && typeof event.payload.ended_monotonic_ms === 'number' && event.payload.ended_monotonic_ms < start.payload.started_monotonic_ms) mismatch('Retained monotonic process timestamps are reversed.');
    }
    if (event.type === 'evidence_collected' && segment.native_session_id !== null && event.payload.root_session_id !== null) expected(event.payload, 'root_session_id', segment.native_session_id);
    if (event.type === 'desktop_collected') {
      expected(event.payload, 'native_session_id', segment.native_session_id);
      expected(event.payload, 'started_at', segment.started_at); expected(event.payload, 'ended_at', segment.ended_at);
    }
  }
  for (const segment of submission.segments) for (const type of ['prepared', 'process_started', 'process_exited', 'capture_closed', 'evidence_collected', 'desktop_collected']) if (recorder.events.filter(event => event.segment_id === segment.id && event.type === type).length > 1) mismatch(`More than one retained ${type} boundary exists for ${segment.id}.`);
  return recorder;
}
