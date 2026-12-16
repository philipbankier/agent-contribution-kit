import { isAbsolute, relative, resolve } from 'node:path';
import type { JsonValue, NormalizedEvidence } from '../contracts/types.js';
import { assertSafeRelativePath, canonicalJson } from '../contracts/index.js';
import { ContributeError } from '../shared/errors.js';
import type { EvidenceInventory, EvidenceSource } from './client.js';

export function assertEvidenceSlug(value: string): void {
  if (!/^[a-z0-9]+(?:[-_][a-z0-9]+)*$/.test(value) || value.length > 128) throw new ContributeError('INVALID_EVIDENCE_INDEX', 'An evidence identifier is not a safe bounded slug.', 6, 'Preserve the source inventory for review.');
}
/** Bind every private locator to the separately validated normalized source, without trusting a cast. */
export function validateEvidenceInventory(value: JsonValue, evidence: NormalizedEvidence, expected: { runId: string; segmentId: string; runDirectory: string }): EvidenceInventory {
  const fail = (): never => { throw new ContributeError('INVALID_EVIDENCE_INDEX', 'The private inventory does not exactly match its validated evidence sources.', 6, 'Preserve the captured files and inspect the source-index mismatch.'); };
  const object = (candidate: JsonValue | undefined): candidate is { [key: string]: JsonValue } => candidate !== null && typeof candidate === 'object' && !Array.isArray(candidate);
  assertEvidenceSlug(expected.segmentId);
  if (!object(value) || !['gaps,rootSessionId,runId,segmentId,sessions,sources', 'clientVersion,gaps,rootSessionId,runId,segmentId,sessions,sources'].includes(Object.keys(value).filter(key => key !== 'evidencePolicy').sort().join(',')) || value.evidencePolicy !== undefined && !['reviewed','strict'].includes(String(value.evidencePolicy)) || value.clientVersion !== undefined && (typeof value.clientVersion !== 'string' || value.clientVersion.length > 128) || value.runId !== expected.runId || value.segmentId !== expected.segmentId || value.rootSessionId !== evidence.root_session_id || evidence.run_id !== expected.runId || !Array.isArray(value.sources) || value.sources.length !== evidence.sources.length || !Array.isArray(value.gaps) || canonicalJson(value.sessions) !== canonicalJson(evidence.sessions)) return fail();
  const sources: EvidenceSource[] = [], seen = new Set<string>(), artifacts = new Set<string>(), paths = new Set<string>();
  for (const source of value.sources) {
    if (!object(source) || Object.keys(source).sort().join(',') !== 'artifact_id,complete,format,id,path,sha256' || typeof source.id !== 'string' || typeof source.artifact_id !== 'string' || typeof source.path !== 'string' || !isAbsolute(source.path) || source.path.includes('\0') || typeof source.complete !== 'boolean') return fail();
    assertEvidenceSlug(source.id); assertEvidenceSlug(source.artifact_id);
    const normalized = evidence.sources.find(item => item.id === source.id);
    if (!normalized || normalized.artifact_id !== source.artifact_id || normalized.sha256 !== source.sha256 || normalized.format !== source.format || (!source.complete && normalized.complete) || seen.has(source.id) || artifacts.has(source.artifact_id) || paths.has(resolve(source.path))) return fail();
    const local = relative(expected.runDirectory, resolve(source.path)).split('\\').join('/'); assertSafeRelativePath(local);
    if (!local.startsWith('private/')) return fail();
    seen.add(source.id); artifacts.add(source.artifact_id); paths.add(resolve(source.path));
    sources.push({ id: normalized.id, artifact_id: normalized.artifact_id, path: source.path, sha256: normalized.sha256, format: normalized.format, complete: source.complete });
  }
  // Normalization may add findings but cannot silently erase or rewrite the collector's findings.
  for (const gap of value.gaps) if (!evidence.gaps.some(item => canonicalJson(item) === canonicalJson(gap))) return fail();
  return { ...(value.evidencePolicy === 'reviewed' || value.evidencePolicy === 'strict' ? { evidencePolicy: value.evidencePolicy } : {}), ...(typeof value.clientVersion === 'string' ? { clientVersion: value.clientVersion } : {}), runId: expected.runId, segmentId: expected.segmentId, rootSessionId: evidence.root_session_id, sources, sessions: structuredClone(evidence.sessions), gaps: value.gaps.map(gap => structuredClone(evidence.gaps.find(item => canonicalJson(item) === canonicalJson(gap))!)) };
}
