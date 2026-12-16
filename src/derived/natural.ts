import { canonicalJson, DEFAULT_LIMITS } from '../contracts/index.js';
import type { NormalizedEvidence } from '../contracts/types.js';
import type { EvidenceSource } from '../core/client.js';
import type { RecorderInspection } from '../core/recorder.js';
import { readNdjson, type NdjsonItem } from '../evidence/ndjson.js';
import { CODEX_WEB_INTERPRETATION, readCodexWebSource, type CodexWebCompatibility } from '../clients/codex-web.js';
import { derivedFailure } from './proof.js';
import type { DerivedNaturalCompletion, NaturalWitness } from './types.js';

const object = (value: unknown): Record<string, unknown> => value !== null && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : {};
const witness = (source: EvidenceSource, line: NdjsonItem): NaturalWitness => {
  if (!line.sha256) derivedFailure('natural terminal has no exact raw record digest');
  return { source_id: source.id, artifact_sha256: source.sha256, record_ordinal: line.ordinal, offset: line.offset, length: line.length, sha256: line.sha256 };
};

/** Narrow historical adapter-1.1 ending proof. It does not mutate a run, invent
 * a terminal record, or turn an unknown process exit into successful delivery.
 * All four sources have already been hash-checked by proveLegacyWebDelta.
 */
export async function proveNaturalCompletion(old: NormalizedEvidence, sources: EvidenceSource[], report: CodexWebCompatibility, recorder: RecorderInspection, segmentId: string): Promise<DerivedNaturalCompletion> {
  if (report.interpretation !== CODEX_WEB_INTERPRETATION || !report.turn_id || !report.pairs.length || report.rejected.length || old.sessions.length !== 1 || !old.sessions[0]!.terminal_observed) derivedFailure('natural completion requires the fixed current-root compatibility profile');
  const root = old.root_session_id, turn = report.turn_id;
  if (root === null) derivedFailure('natural completion requires a real native root identity');
  const contextMatches = (value: Record<string, unknown>) =>
    ['thread_id', 'session_id'].every(key => value[key] === undefined || value[key] === root) &&
    ['turn_id', 'root_turn_id'].every(key => value[key] === undefined || value[key] === turn);
  const oneSource = (format: string) => { const found = sources.filter(s => s.format === format); if (found.length !== 1) derivedFailure('natural completion requires unique raw sources'); return found[0]!; };
  const stream = oneSource('codex:stream'), transcript = oneSource('codex:transcript'), hooks = oneSource('codex:hooks');
  const limits = { maxLineBytes: DEFAULT_LIMITS.ndjson_line_bytes, maxTotalBytes: DEFAULT_LIMITS.native_export_bytes };
  let streamTerminal: NaturalWitness | null = null, transcriptTerminal: NaturalWitness | null = null, stop: NaturalWitness | null = null, end: NaturalWitness | null = null;
  let streamCount = 0;
  for await (const line of readCodexWebSource(stream, report, limits)) {
    if (++streamCount > 100_000 || line.kind !== 'record') derivedFailure('natural stream contains unresolved parser loss');
    const value = object(line.value);
    if (['turn.started', 'turn.completed', 'turn.failed'].includes(String(value.type)) && !contextMatches(value)) derivedFailure('stream boundary contains a contradictory root or turn identity');
    if (streamTerminal || value.type === 'turn.failed') derivedFailure('natural terminal is contradicted by later stream work or failure');
    if (value.type === 'turn.completed') streamTerminal = witness(stream, line);
  }
  let active = false, starts = 0, transcriptCount = 0;
  for await (const line of readNdjson(transcript.path, limits)) {
    if (++transcriptCount > 100_000 || line.kind !== 'record') derivedFailure('natural transcript contains parser loss');
    const value = object(line.value), payload = object(value.payload);
    if (transcriptTerminal) derivedFailure('transcript continues after the natural terminal');
    if (line.ordinal === 0 && (value.type !== 'session_meta' || payload.id !== root || payload.cli_version !== '0.164.0')) derivedFailure('natural transcript is not owned by the historical root');
    if (value.type === 'event_msg' && payload.type === 'task_started') {
      if (++starts !== 1 || payload.turn_id !== turn || !contextMatches(payload)) derivedFailure('natural transcript has another root or turn');
      active = true;
    }
    if (value.type === 'event_msg' && payload.type === 'turn_aborted') derivedFailure('native turn was aborted');
    if (value.type === 'event_msg' && payload.type === 'task_complete') {
      if (!active || payload.turn_id !== turn || !contextMatches(payload)) derivedFailure('natural terminal belongs to another turn or root');
      transcriptTerminal = witness(transcript, line); active = false;
    }
  }
  let hookCount = 0;
  for await (const line of readNdjson(hooks.path, limits)) {
    if (++hookCount > 100_000 || line.kind !== 'record') derivedFailure('natural hooks contain parser loss');
    const value = object(line.value), payload = object(value.payload);
    if (value.sequence !== line.ordinal || payload.session_id !== root || payload.agent_id || payload.parent_agent_id) derivedFailure('natural hooks are not a single root sequence');
    if (end || stop && payload.hook_event_name !== 'SessionEnd') derivedFailure('hooks continue work after the natural stop');
    if (payload.hook_event_name === 'Stop') {
      if (stop || payload.turn_id !== turn || !contextMatches(payload) || payload.stop_hook_active !== false) derivedFailure('natural Stop is ambiguous or belongs to another turn');
      stop = witness(hooks, line);
    }
    if (payload.hook_event_name === 'SessionEnd') {
      if (!stop || end || !contextMatches(payload)) derivedFailure('natural SessionEnd is unbound');
      end = witness(hooks, line);
    }
  }
  if (!streamTerminal || !transcriptTerminal || !stop || !end || starts !== 1) derivedFailure('complete current-turn natural terminal witnesses are missing');
  // Historical normalization already saw this terminal. This profile repairs
  // only parser findings; it never repairs missing terminal evidence.
  if (canonicalJson(old.observations.terminal) !== canonicalJson({ artifact_sha256: transcript.sha256, record_ordinal: transcriptTerminal.record_ordinal, json_pointer: '' })) derivedFailure('historical terminal reference differs from the owning raw terminal');
  const oneEvent = (type: string) => { const found = recorder.events.filter(e => e.segment_id === segmentId && e.type === type); if (found.length !== 1) derivedFailure(`natural recorder ${type} is absent or ambiguous`); return found[0]!; };
  const exited = oneEvent('process_exited'), closed = oneEvent('capture_closed'), collected = oneEvent('evidence_collected');
  if (exited.payload.exit_code !== 0 || exited.payload.signal !== null || exited.payload.termination_reason !== 'unknown' || closed.payload.complete !== true || exited.seq >= closed.seq || closed.seq >= collected.seq || recorder.events.some(e => e.segment_id === segmentId && ['capture_gap', 'interrupted'].includes(e.type))) derivedFailure('historical exit/capture cannot prove natural completion');
  return {
    historical_segment_termination_reason: 'unknown', recorded_process_termination_reason: 'unknown', derived_segment_termination_reason: 'completed', root_session_id: root, turn_id: turn,
    process_exited: { seq: exited.seq, event_sha256: exited.event_sha256 }, capture_closed: { seq: closed.seq, event_sha256: closed.event_sha256 },
    stream_terminal: streamTerminal, transcript_terminal: transcriptTerminal, stop_hook: stop, session_end_hook: end,
  };
}
