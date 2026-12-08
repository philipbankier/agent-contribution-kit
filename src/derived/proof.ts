import { readdir } from 'node:fs/promises';
import { join, relative, sep } from 'node:path';
import { ContributeError } from '../shared/errors.js';
/** Fixed native interpretation. No donor-supplied resolved-gap counts or predicates. */
import { fileURLToPath } from 'node:url';
import { assertRecord, canonicalJson, parseJsonStrict, parseRecord, recordDigest, sha256Bytes, DEFAULT_LIMITS } from '../contracts/index.js';
import type { NormalizedEvidenceV1 } from '../contracts/types.js';
import type { EvidenceSource } from '../core/client.js';
import type { RecorderInspection } from '../core/recorder.js';
import { hashFile } from '../artifacts/index.js';
import { readBounded } from '../shared/io.js';
import { readNdjson } from '../evidence/ndjson.js';
import { corroborateCodexWeb, CODEX_WEB_INTERPRETATION, CODEX_WEB_INTERPRETATION_V1 } from '../clients/codex-web.js';
import type { EvidenceOptions } from '../validation/types.js';
import { proveNaturalCompletion } from './natural.js';
import { DERIVED_KIND, DERIVED_NATURAL_KIND, HISTORY_ID, PROOF_ID, type DerivedProof, type DerivedKind } from './types.js';
export function derivedFailure(message: string): never { throw new ContributeError('DERIVED_EVIDENCE_INVALID', `Derived evidence: ${message}`, 6, 'Preserve the immutable source and review the exact evidence discrepancy; no inference or source repair is performed.'); }
export const digestPattern = /^[a-f0-9]{64}$/;
export async function analysisImplementation(kind: DerivedKind = DERIVED_KIND): Promise<DerivedProof['analysis_implementation']> {
  const root = fileURLToPath(new URL('../', import.meta.url)), files: { path: string; sha256: string; size_bytes: number }[] = [];
  let bytes = 0;
  async function walk(directory: string): Promise<void> {
    const entries = (await readdir(directory, { withFileTypes: true })).sort((a, b) => a.name < b.name ? -1 : a.name > b.name ? 1 : 0);
    for (const entry of entries) {
      const path = join(directory, entry.name);
      if (entry.isSymbolicLink()) derivedFailure('installed analysis code contains a link');
      if (entry.isDirectory()) await walk(path);
      else if (entry.name.endsWith('.js')) {
        const file = await hashFile(path, { maxBytes: 16 * 1024 * 1024 }); bytes += file.size_bytes;
        if (files.length >= 4096 || bytes > 32 * 1024 * 1024) derivedFailure('installed analysis code exceeds supported inventory bounds');
        files.push({ path: relative(root, path).split(sep).join('/'), sha256: file.sha256, size_bytes: file.size_bytes });
      }
    }
  }
  await walk(root);
  return { id: kind, sha256: recordDigest(files) };
}
/** Reproduce the legacy strict-parser gap multiset, including each exact raw ordinal. */
export async function proveLegacyWebDelta(old: NormalizedEvidenceV1, sources: EvidenceSource[], kind: DerivedKind = DERIVED_KIND) {
  assertRecord('normalized-evidence', old);
  if (sources.length !== old.sources.length || sources.length !== 4 || new Set(sources.map(s => s.format)).size !== 4 || sources.some(s => !['codex:stream', 'codex:stderr', 'codex:transcript', 'codex:hooks'].includes(s.format))) derivedFailure('the fixed profile requires exactly one root stream, stderr, transcript and hooks source');
  const natural = kind === DERIVED_NATURAL_KIND;
  if (old.sessions.length !== 1 || old.sessions[0]!.id !== old.root_session_id || old.sessions[0]!.parent_id !== null || old.sessions[0]!.terminal_observed !== natural || (old.observations.terminal !== null) !== natural) derivedFailure('historical root ending or descendants differ from the selected fixed profile');
  const report = await corroborateCodexWeb(sources, old.root_session_id, '0.164.0', {}, natural ? CODEX_WEB_INTERPRETATION : CODEX_WEB_INTERPRETATION_V1);
  if (natural) {
    const legacy = await corroborateCodexWeb(sources, old.root_session_id, '0.164.0', {}, CODEX_WEB_INTERPRETATION_V1);
    if (legacy.pairs.length || canonicalJson([...legacy.rejected].sort()) !== canonicalJson(['non-compatible-stream-gap', 'unique-paired-web-completion-required'])) derivedFailure('frozen historical interpretation did not reproduce the scalar-query rejection');
  }
  if (!report.pairs.length || report.rejected.length) derivedFailure('raw web pairs did not corroborate');
  const stream = sources.find(s => s.format === 'codex:stream')!;
  const expectedOrdinals = new Set(report.pairs.flatMap(pair => [pair.started.record_ordinal, pair.completed.record_ordinal]));
  const actualOrdinals = new Set<number>();
  for (const source of sources) {
    const declared = old.sources.find(s => s.id === source.id);
    if (!declared || declared.artifact_id !== source.artifact_id || declared.sha256 !== source.sha256 || declared.format !== source.format || declared.complete !== (source !== stream)) derivedFailure('historical source identity/completeness differs');
    await hashFile(source.path, { expectedSha256: source.sha256, maxBytes: DEFAULT_LIMITS.native_export_bytes });
    if (source.format.endsWith(':stderr')) { if (declared.record_count !== 0) derivedFailure('stderr was misrepresented as JSON records'); continue; }
    let count = 0;
    for await (const line of readNdjson(source.path)) {
      count++;
      if (line.kind === 'gap') {
        if (source !== stream || line.reason !== 'invalid_json' || !expectedOrdinals.has(line.ordinal)) derivedFailure('an unrelated legacy parser gap remains');
        actualOrdinals.add(line.ordinal);
      }
    }
    if (count !== declared.record_count) derivedFailure('historical source record count differs');
  }
  if (actualOrdinals.size !== expectedOrdinals.size || actualOrdinals.size !== report.pairs.length * 2) derivedFailure('legacy parser failures differ from complete paired records');
  const collector = { code: 'native-parse-gap', description: 'Native records include invalid_json.', required: true, session_id: old.root_session_id, source_id: stream.id };
  const terminal = { code: 'session-not-settled', description: 'No terminal event or settled child hook was observed.', required: true, session_id: old.root_session_id, source_id: null };
  const parsed = { code: 'normalization-gap', description: 'Native source contains invalid_json.', required: true, session_id: old.root_session_id, source_id: stream.id };
  const multiset = (values: unknown[]) => values.map(canonicalJson).sort();
  if (canonicalJson(multiset(old.gaps)) !== canonicalJson(multiset([collector, ...(natural ? [] : [terminal]), ...Array.from(actualOrdinals, () => parsed)]))) derivedFailure('the historical gap multiset contains an unsupported finding');
  return report;
}
/** Called inside the ordinary recorder verifier. A returned event is justified by raw recomputation only. */
export async function verifyDerivedHistory(options: EvidenceOptions, recorder: RecorderInspection): Promise<{ segment_id: string; collection_event_sha256: string; resolved_parser_gaps: number; natural_completion: boolean } | null> {
  const candidates = options.artifacts.filter(a => a.id === PROOF_ID || a.role === 'derived-analysis');
  const historyCandidates = options.artifacts.filter(a => a.id === HISTORY_ID || a.role === 'historical-normalized');
  if (!candidates.length && !historyCandidates.length) return null;
  if (candidates.length !== 1 || historyCandidates.length !== 1 || candidates[0]!.id !== PROOF_ID || candidates[0]!.role !== 'derived-analysis' || historyCandidates[0]!.id !== HISTORY_ID || historyCandidates[0]!.role !== 'historical-normalized') derivedFailure('ambiguous proof/history artifacts');
  const { submission } = options, file = candidates[0]!, history = historyCandidates[0]!;
  await hashFile(file.path, { expectedSha256: file.sha256, expectedSizeBytes: file.size_bytes, maxBytes: 16 * 1024 * 1024 });
  await hashFile(history.path, { expectedSha256: history.sha256, expectedSizeBytes: history.size_bytes, maxBytes: 16 * 1024 * 1024 });
  const proof = parseJsonStrict(await readBounded(file.path, 16 * 1024 * 1024), { maxBytes: 16 * 1024 * 1024 }) as unknown as DerivedProof;
  const old = parseRecord('normalized-evidence', await readBounded(history.path, 16 * 1024 * 1024));
  const segment = submission.segments[0];
  const natural = proof?.kind === DERIVED_NATURAL_KIND, kind = natural ? DERIVED_NATURAL_KIND : DERIVED_KIND;
  if (proof?.kind !== kind || !segment || submission.segments.length !== 1 || submission.harness.client !== 'codex' || submission.harness.client_version !== '0.164.0' || submission.harness.adapter_version !== (natural ? '1.1.0' : '1.0.0') || old.run_id !== submission.run_id || old.root_session_id !== segment.native_session_id) derivedFailure('unsupported historical execution identity');
  if (natural ? !['produced', 'failed', 'refused'].includes(submission.outcome.status) || submission.outcome.terminal_reason !== 'completed' || segment.termination_reason !== 'completed' : submission.outcome.status !== 'limit_reached' || submission.outcome.terminal_reason !== 'wall_time_limit' || segment.termination_reason !== 'wall_time_limit') derivedFailure('reported outcome is inconsistent with the fixed historical profile');
  const collected = recorder.events.filter(e => e.type === 'evidence_collected' && e.segment_id === segment.id);
  const collection = collected[0];
  if (collected.length !== 1 || !collection || collection.seq !== segment.recorder_seq_end || collection.payload.root_session_id !== old.root_session_id || collection.payload.complete !== false || collection.payload.normalized_sha256 !== history.sha256 || collection.payload.required_gaps !== old.gaps.length || old.gaps.some(g => !g.required)) derivedFailure('original recorder does not bind the exact historical normalized bytes');
  const sources = old.sources.map(source => {
    const file = options.artifacts.find(a => a.id === `${segment.id}-${source.artifact_id}`);
    if (!file || file.role !== 'native-evidence' || file.sha256 !== source.sha256) derivedFailure('historical raw source changed or was omitted');
    return { id: source.id, artifact_id: source.artifact_id, path: file.path, sha256: source.sha256, format: source.format, complete: source.complete };
  });
  const compatibility = await proveLegacyWebDelta(old, sources, kind);
  const naturalCompletion = natural ? await proveNaturalCompletion(old, sources, compatibility, recorder, segment.id) : null;
  if (!proof?.historical || !digestPattern.test(proof.historical.private_inventory_sha256)) derivedFailure('historical inventory digest missing');
  const recorderFile = options.artifacts.find(a => a.id === submission.evidence.recorder)!;
  const normalizedFile = options.artifacts.find(a => a.id === submission.evidence.normalized)!;
  const selected = options.artifacts.filter(a => !['native-evidence', 'recorder', 'normalized-evidence', 'redaction-manifest', 'derived-analysis', 'historical-normalized'].includes(a.role)).map(({ path: _path, ...file }) => file);
  const expected: DerivedProof = {
    schema_version: 1, kind, interpretation: natural ? CODEX_WEB_INTERPRETATION : CODEX_WEB_INTERPRETATION_V1, analysis_implementation: await analysisImplementation(kind),
    run_id: submission.run_id, segment_id: segment.id,
    historical: { client: 'codex', client_version: '0.164.0', adapter_version: natural ? '1.1.0' : '1.0.0', outcome: null,
      task_sha256: recordDigest(options.task), seed_sha256: sha256Bytes(options.seed), declaration_sha256: submission.execution_declaration_sha256,
      private_inventory_sha256: proof.historical.private_inventory_sha256, inventory_assurance: 'private-source-binding-only', recorder_sha256: recorderFile.sha256, normalized_sha256: history.sha256,
      collection_seq: collection.seq, collection_event_sha256: collection.event_sha256 },
    compatibility, ...(naturalCompletion ? { natural_completion: naturalCompletion } : {}), reported_outcome: submission.outcome, derived_normalized_sha256: normalizedFile.sha256, selected_outputs: selected,
  };
  if (canonicalJson(proof) !== canonicalJson(expected)) derivedFailure('proof claims differ from independent interpretation or historical identity');
  // Exact old raw hashes are required, including stderr. A declared privacy modification invalidates this profile.
  if (submission.evidence.redaction_manifest) {
    const redactions = options.artifacts.find(a => a.id === submission.evidence.redaction_manifest);
    if (!redactions) derivedFailure('redaction manifest absent');
    const value = parseJsonStrict(await readBounded(redactions.path, 4 * 1024 * 1024)) as { files?: { changes?: unknown[] }[]; required_evidence_redacted?: boolean };
    if (value.required_evidence_redacted || value.files?.some(f => f.changes?.length)) derivedFailure('privacy modification revokes the historical proof');
  }
  return { segment_id: segment.id, collection_event_sha256: collection.event_sha256, resolved_parser_gaps: compatibility.pairs.length * 2 + 1, natural_completion: natural };
}
