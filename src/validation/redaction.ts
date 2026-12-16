import { DEFAULT_LIMITS } from '../contracts/index.js';
import type { SourceReference } from '../contracts/types.js';
import { hashFile } from '../artifacts/index.js';
import { readJson } from '../shared/io.js';
import { object } from './shared.js';
import type { EvidenceOptions } from './types.js';
import type { EvidenceIssueSink } from './findings.js';

export interface RedactionEvidence { artifactIds: Set<string>; references: SourceReference[] }
export function referenceWasRedacted(redactions: RedactionEvidence, reference: SourceReference | null): boolean {
  return reference !== null && redactions.references.some(change => change.artifact_sha256 === reference.artifact_sha256 && change.record_ordinal === reference.record_ordinal && (change.json_pointer === '' || change.json_pointer === reference.json_pointer || reference.json_pointer.startsWith(change.json_pointer + '/')));
}
/** Validate privacy declarations independently of recorder availability. */
export async function verifyPublicRedactions(options: EvidenceOptions, problem: EvidenceIssueSink): Promise<RedactionEvidence> {
  const { submission, artifacts } = options, result: RedactionEvidence = { artifactIds: new Set(), references: [] };
  if (submission.evidence.redaction_manifest === null) return result;
  const redaction = artifacts.find(artifact => artifact.id === submission.evidence.redaction_manifest);
  if (!redaction || redaction.role !== 'redaction-manifest') { problem('The declared redaction manifest is absent.', 'integrity_violation', 'redaction-manifest-missing'); return result; }
  await hashFile(redaction.path, { expectedSha256: redaction.sha256, expectedSizeBytes: redaction.size_bytes, maxBytes: 16 * 1024 * 1024 });
  let manifest;
  try { manifest = object(await readJson(redaction.path, 16 * 1024 * 1024)); }
  catch { problem('The public redaction manifest is malformed.', 'integrity_violation', 'redaction-manifest-invalid'); return result; }
  if (!manifest || Object.keys(manifest).sort().join(',') !== 'files,required_evidence_redacted,run_id,schema_version' || manifest.schema_version !== 1 || manifest.run_id !== submission.run_id || typeof manifest.required_evidence_redacted !== 'boolean' || !Array.isArray(manifest.files) || manifest.files.length > DEFAULT_LIMITS.artifact_count) { problem('The public redaction manifest is malformed.', 'integrity_violation', 'redaction-manifest-invalid'); return result; }
  const seen = new Set<string>();
  for (const raw of manifest.files) {
    const entry = object(raw), artifact = artifacts.find(item => item.id === entry?.artifact_id);
    if (!entry || !artifact || Object.keys(entry).sort().join(',') !== 'artifact_id,changes,sha256,size_bytes' || entry.sha256 !== artifact.sha256 || entry.size_bytes !== artifact.size_bytes || !Array.isArray(entry.changes) || entry.changes.length > 100_000 || seen.has(artifact.id)) { problem('A redaction record is unbound to the exported artifact.', 'integrity_violation', 'redaction-source-unbound'); continue; }
    seen.add(artifact.id); if (entry.changes.length) result.artifactIds.add(artifact.id);
    for (const rawChange of entry.changes) {
      const change = object(rawChange);
      if (!change || Object.keys(change).sort().join(',') !== 'affects_required_evidence,category,json_pointer,record_ordinal' || typeof change.record_ordinal !== 'number' || !Number.isSafeInteger(change.record_ordinal) || change.record_ordinal < 0 || typeof change.json_pointer !== 'string' || !/^(?:\/(?:[^~]|~[01])*)*$/.test(change.json_pointer) || typeof change.affects_required_evidence !== 'boolean' || !['secret', 'account', 'home_path', 'unrelated', 'other'].includes(String(change.category))) { problem('A redaction change is malformed.', 'integrity_violation', 'redaction-change-invalid'); continue; }
      result.references.push({ artifact_sha256: artifact.sha256, record_ordinal: change.record_ordinal, json_pointer: change.json_pointer });
      if (change.affects_required_evidence) problem('A required evidence field was redacted.', 'missing_evidence', 'required-evidence-redacted');
    }
  }
  if (manifest.required_evidence_redacted) problem('Required evidence was removed during privacy export.', 'missing_evidence', 'required-evidence-redacted');
  return result;
}
