import type { NormalizedEvidenceV1 } from '../contracts/types.js';
import { recordDigest } from '../contracts/index.js';
import type { RecorderEvent, RecorderInspection } from './recorder.js';
import type { RunState } from './types.js';

export interface LimitProof { proved: boolean; reason: string; terminal_event: RecorderEvent | null; elapsed_ms: number | null }
export type RecorderLimitContext = Pick<RunState, 'outcome' | 'execution_declaration' | 'execution_declaration_sha256' | 'task'> & {
  segments: { id: string; native_session_id: string | null; declaration_sha256: string; terminal_reason: RunState['segments'][number]['terminal_reason']; process: Pick<NonNullable<RunState['segments'][number]['process']>, 'pid' | 'capture_complete' | 'started_at' | 'ended_at' | 'termination_reason'> | null }[];
};
/** Consistency proof from local recorded facts, never external timing/provider attestation. */
export function proveRecorderLimit(run: RecorderLimitContext, evidence: NormalizedEvidenceV1, recorder: RecorderInspection): LimitProof {
  const no = (reason: string): LimitProof => ({ proved: false, reason, terminal_event: null, elapsed_ms: null });
  if (run.outcome?.status !== 'limit_reached' || run.outcome.terminal_reason !== 'wall_time_limit' || run.execution_declaration.limit.kind !== 'elapsed_wall_time' || recordDigest(run.execution_declaration) !== run.execution_declaration_sha256 || !run.task.execution.allowed_terminal_reasons.includes('wall_time_limit')) return no('not-an-allowed-predeclared-limit');
  if (!recorder.complete || recorder.index_truncated || !run.segments.length || run.segments.some(s => !s.process?.capture_complete)) return no('capture-or-recorder-incomplete');
  if (evidence.sources.some(s => !s.complete) || evidence.sessions.some(s => s.id !== evidence.root_session_id && (!s.terminal_observed || s.source_ids.length === 0))) return no('unresolved-descendant-or-source');
  const nativeTerminalGap = (gap: NormalizedEvidenceV1['gaps'][number]) => gap.session_id === evidence.root_session_id && gap.source_id === null && ['session-not-settled', 'native-terminal-not-observed', 'terminal-not-observed'].includes(gap.code);
  if (evidence.gaps.some(g => g.required && !nativeTerminalGap(g))) return no('other-required-evidence-gap');
  if (!evidence.observations.seed || !evidence.observations.response || !evidence.observations.model.some(o => o.source === 'native' && o.value !== null && o.evidence !== null)) return no('model-inference-not-observed');
  let elapsed = 0, previousEnd: string | null = null; let terminal: RecorderEvent | null = null;
  for (const segment of run.segments) {
    const prepared = recorder.events.find(e => e.segment_id === segment.id && e.type === 'prepared');
    const start = recorder.events.find(e => e.segment_id === segment.id && e.type === 'process_started');
    const end = recorder.events.find(e => e.segment_id === segment.id && e.type === 'process_exited');
    const closed = recorder.events.find(e => e.segment_id === segment.id && e.type === 'capture_closed');
    if (!prepared || !start || !end || !closed || !segment.process || prepared.payload.declaration_sha256 !== run.execution_declaration_sha256 || start.payload.declaration_sha256 !== run.execution_declaration_sha256 || closed.payload.complete !== true || start.clock_id !== end.clock_id || start.payload.pid !== segment.process.pid || start.payload.started_at !== segment.process.started_at || end.payload.ended_at !== segment.process.ended_at || end.payload.pid !== segment.process.pid || (end.payload.termination_reason !== segment.process.termination_reason && !(end.payload.termination_reason === 'unknown' && segment.id !== run.segments.at(-1)!.id))) return no('process-recorder-mismatch');
    const began = start.payload.started_monotonic_ms, finished = end.payload.ended_monotonic_ms;
    if (typeof began !== 'number' || typeof finished !== 'number' || !Number.isFinite(began) || !Number.isFinite(finished) || finished < began || start.seq >= end.seq || end.seq >= closed.seq) return no('monotonic-boundary-unavailable');
    const utcElapsed = Date.parse(segment.process.ended_at) - Date.parse(segment.process.started_at);
    if (utcElapsed < 0 || Math.abs(utcElapsed - (finished - began)) > 2000) return no('clock-contradiction');
    if (previousEnd !== null) { const downtime = Date.parse(segment.process.started_at) - Date.parse(previousEnd); if (downtime < 0) return no('recovery-clock-reversed'); elapsed += downtime; }
    elapsed += finished - began; previousEnd = segment.process.ended_at; terminal = end;
  }
  const last = run.segments.at(-1)!;
  if (last.terminal_reason !== 'wall_time_limit' || last.process?.termination_reason !== 'wall_time_limit' || terminal?.payload.termination_reason !== 'wall_time_limit') return no('ending-was-not-recorder-limit');
  if (elapsed + 1 < run.execution_declaration.limit.seconds * 1000) return no('declared-ceiling-not-reached');
  return { proved: true, reason: 'recorded-wall-time-limit', terminal_event: terminal, elapsed_ms: elapsed };
}

export function addRecorderLimitTerminal(evidence: NormalizedEvidenceV1, proof: LimitProof, recorderSha256: string, recorderCount: number): void {
  if (!proof.proved || !proof.terminal_event) return;
  const terminal = proof.terminal_event;
  // Preserve the missing native boundary explicitly; only its role as a required ending proof is replaced.
  for (const gap of evidence.gaps) if (gap.session_id === evidence.root_session_id && gap.source_id === null && ['session-not-settled', 'native-terminal-not-observed', 'terminal-not-observed'].includes(gap.code)) gap.required = false;
  evidence.gaps.push({ code: 'native-terminal-absent-recorder-limit', description: 'No natural native completion is claimed. A predeclared wall-time ending is supported by the external recorder.', session_id: evidence.root_session_id, source_id: null, required: false });
  const sourceId = 'recorder-limit-source';
  evidence.sources.push({ id: sourceId, artifact_id: 'recorder', sha256: recorderSha256, format: 'kit:recorder', record_count: recorderCount, complete: true });
  const root = evidence.sessions.find(s => s.id === evidence.root_session_id)!; root.terminal_observed = true; root.source_ids.push(sourceId);
  const reference = { artifact_sha256: recorderSha256, record_ordinal: terminal.seq, json_pointer: '/payload/termination_reason' };
  evidence.events.push({ run_id: evidence.run_id, segment_id: terminal.segment_id, source_id: sourceId, ordinal: terminal.seq, received_at: terminal.timestamp, native_at: null, actor_id: evidence.root_session_id, parent_id: null, native_type: 'recorder.process_exited', kind: 'terminal_observation', reference, model: null, effort: null, related_session_id: null });
  evidence.observations.terminal = reference;
  evidence.extensions = { ...evidence.extensions, recorder_limit: { elapsed_ms: proof.elapsed_ms, assurance: 'local-recorder-consistency', natural_native_completion: false } };
}
