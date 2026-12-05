import type { JsonObject, NormalizedEvidenceV1 } from '../contracts/types.js';
import type { EvidenceInventory, EvidenceSource } from './client.js';
import type { RunState } from './types.js';
import { readNdjson } from '../evidence/ndjson.js';
import { hashFile } from './files.js';

const terminalAbsence = new Set(['session-not-settled', 'native-terminal-not-observed', 'terminal-not-observed']);
type SegmentEvidence = { segmentId: string; evidence: NormalizedEvidenceV1 };
type SegmentInventory = { segmentId: string; inventory: EvidenceInventory };

/** Compare exact bounded record bytes, including whitespace and newline bytes, without loading transcripts into memory. */
async function preservedPrefix(earlier: EvidenceSource, later: EvidenceSource, counts: { earlier: number; later: number }, run: RunState): Promise<{ bytes: number; records: number } | null> {
  if (counts.earlier < 1 || counts.later <= counts.earlier) return null;
  const options = { maxLineBytes: run.limits.ndjson_line_bytes, maxTotalBytes: run.limits.native_export_bytes };
  if ((await hashFile(earlier.path, run.limits.native_export_bytes)).sha256 !== earlier.sha256 || (await hashFile(later.path, run.limits.native_export_bytes)).sha256 !== later.sha256) return null;
  const first = readNdjson(earlier.path, options), second = readNdjson(later.path, options);
  let bytes = 0, records = 0, laterRecords = 0;
  try {
    for await (const before of first) {
      const next = await second.next();
      if (before.kind !== 'record' || next.done || next.value.kind !== 'record' || next.value.ordinal !== before.ordinal || next.value.sha256 !== before.sha256 || next.value.length !== before.length) return null;
      bytes += before.length; records++; laterRecords++;
    }
    for await (const after of second) { if (after.kind !== 'record') return null; laterRecords++; }
  } finally { await first.return(undefined); await second.return(undefined); }
  if (records !== counts.earlier || laterRecords !== counts.later || (await hashFile(earlier.path, run.limits.native_export_bytes)).sha256 !== earlier.sha256 || (await hashFile(later.path, run.limits.native_export_bytes)).sha256 !== later.sha256) return null;
  return { bytes, records };
}

/** Resolve only historical root-terminal absence, leaving the original segment indexes and all raw sources untouched. */
export async function resolveResumedRootTerminals(run: RunState, records: SegmentEvidence[], inventories: SegmentInventory[], merged: NormalizedEvidenceV1): Promise<void> {
  if (run.execution_declaration.continuation_policy !== 'same_session' || records.length < 2) return;
  const resolutions: JsonObject[] = []; let gapOffset = 0;
  for (let index = 0; index < records.length; index++) {
    const earlier = records[index]!, earlierRun = run.segments.find(segment => segment.id === earlier.segmentId)!;
    const gapIndexes = earlier.evidence.gaps.flatMap((gap, i) => gap.required && gap.session_id === merged.root_session_id && gap.source_id === null && terminalAbsence.has(gap.code) ? [i] : []);
    const previousOffset = gapOffset; gapOffset += earlier.evidence.gaps.length;
    if (!gapIndexes.length || resolutions.length + gapIndexes.length > 128 || !earlierRun?.process?.capture_complete || earlierRun.native_session_id !== merged.root_session_id || earlierRun.declaration_sha256 !== run.execution_declaration_sha256) continue;
    // Capture loss, parse loss and unresolved child history cannot be repaired by a later terminal event.
    if (earlier.evidence.sources.some(source => !source.complete) || earlier.evidence.gaps.some((gap, i) => gap.required && !gapIndexes.includes(i))) continue;
    const root = earlier.evidence.sessions.find(session => session.id === merged.root_session_id)!;
    const rootSources = earlier.evidence.sources.filter(source => root.source_ids.includes(source.id) && source.format.endsWith(':transcript'));
    if (!rootSources.length || rootSources.length > 128) continue;
    const earlierInventory = inventories.find(value => value.segmentId === earlier.segmentId)!.inventory;
    for (let laterIndex = records.length - 1; laterIndex > index; laterIndex--) {
      const later = records[laterIndex]!, laterRun = run.segments.find(segment => segment.id === later.segmentId)!, terminal = later.evidence.observations.terminal;
      const laterRoot = later.evidence.sessions.find(session => session.id === merged.root_session_id);
      if (!laterRun?.process?.capture_complete || laterRun.native_session_id !== merged.root_session_id || laterRun.declaration_sha256 !== run.execution_declaration_sha256 || !laterRoot?.terminal_observed || !terminal) continue;
      const terminalSource = later.evidence.sources.find(source => source.sha256 === terminal.artifact_sha256 && source.complete && source.format.endsWith(':transcript') && laterRoot.source_ids.includes(source.id));
      if (!terminalSource || !later.evidence.events.some(event => event.source_id === terminalSource.id && event.actor_id === merged.root_session_id && event.kind === 'terminal_observation' && event.reference.record_ordinal === terminal.record_ordinal)) continue;
      const laterInventory = inventories.find(value => value.segmentId === later.segmentId)!.inventory;
      const coverage: JsonObject[] = [];
      for (const priorSource of rootSources) {
        if (priorSource.format !== terminalSource.format || terminal.record_ordinal < priorSource.record_count) break;
        const prefix = await preservedPrefix(earlierInventory.sources.find(source => source.id === priorSource.id)!, laterInventory.sources.find(source => source.id === terminalSource.id)!, { earlier: priorSource.record_count, later: terminalSource.record_count }, run);
        if (!prefix) break;
        coverage.push({ earlier_source_id: `${earlier.segmentId}-${priorSource.id}`, earlier_sha256: priorSource.sha256, earlier_bytes: prefix.bytes, earlier_records: prefix.records, later_source_id: `${later.segmentId}-${terminalSource.id}`, later_sha256: terminalSource.sha256, later_records: terminalSource.record_count });
      }
      if (coverage.length !== rootSources.length) continue;
      for (const gapIndex of gapIndexes) {
        merged.gaps[previousOffset + gapIndex]!.required = false;
        resolutions.push({ earlier_segment_id: earlier.segmentId, later_segment_id: later.segmentId, session_id: merged.root_session_id, merged_gap_index: previousOffset + gapIndex, original_gap: { ...earlier.evidence.gaps[gapIndex]! }, method: 'exact-transcript-prefix', coverage, terminal: { ...terminal } });
      }
      break;
    }
  }
  if (resolutions.length) merged.extensions = { ...merged.extensions, resumed_root_terminals: resolutions };
}
