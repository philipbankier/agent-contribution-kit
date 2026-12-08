import { getRun } from '../core/state.js';
import { mkdir, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { canonicalJson, parseJsonStrict, recordDigest } from '../contracts/index.js';
import { hashFile, snapshotFile } from '../artifacts/index.js';
import { readBounded, resolveWithin } from '../shared/io.js';
import { evidenceNeedsPrivacyChange, type RedactionRule } from '../evidence/export.js';
import { readCodexWebSource, decodeCodex164WebRecord } from '../clients/codex-web.js';
import { readNdjson } from '../evidence/ndjson.js';
import { derivedFailure } from './proof.js';
import { newExternalDirectory, readDerivedEvidenceView } from './analysis.js';
import type { DerivedEvidenceExport } from './types.js';
export async function exportDerivedEvidence(options: { analysisDirectory: string; outputDirectory: string; reviewed: boolean; rules?: RedactionRule[]; secretValues?: string[] }): Promise<DerivedEvidenceExport> {
  if (!options.reviewed) derivedFailure('explicit privacy/output review is required');
  if (options.rules?.length) derivedFailure('privacy redaction revokes this exact-source profile, including ambiguous duplicate ID pointers');
  const secrets = options.secretValues ?? [];
  if (secrets.some(s => typeof s !== 'string' || !s || s.length > 1024 * 1024)) derivedFailure('invalid in-memory secret');
  const view = await readDerivedEvidenceView(options.analysisDirectory), report = view.proof.compatibility;
  // Scan all evidence BEFORE creating a public candidate. No partial output of a detected secret.
  for (const file of view.files) {
    const path = await resolveWithin(view.analysis_directory, file.path);
    if (['normalized-evidence', 'historical-normalized', 'derived-analysis'].includes(file.role)) {
      if (evidenceNeedsPrivacyChange(parseJsonStrict(await readBounded(path, 16 * 1024 * 1024), { maxBytes: 16 * 1024 * 1024 }), secrets)) derivedFailure('historical or derived proof requires privacy modification');
    } else if (file.role === 'native-evidence' || file.role === 'recorder') {
      const historical = view.normalized.sources.find(s => s.artifact_id === file.id), format = historical?.format ?? 'kit:recorder';
      const originalId = historical?.id.slice(view.proof.segment_id.length + 1) ?? file.id;
      const source = { id: originalId, artifact_id: file.id, path, sha256: file.sha256, format, complete: true };
      for await (const line of format.endsWith(':stderr') ? readNdjson(path, { includeRaw: true, maxLineBytes: view.limits.ndjson_line_bytes, maxTotalBytes: view.limits.native_export_bytes }) : readCodexWebSource(source, report, { includeRaw: true, maxLineBytes: view.limits.ndjson_line_bytes, maxTotalBytes: view.limits.native_export_bytes })) {
        let value;
        if (format.endsWith(':stderr')) {
          if (!line.raw) derivedFailure('stderr exceeds privacy inspection bounds');
          value = new TextDecoder('utf-8', { fatal: true }).decode(line.raw);
        } else {
          if (line.kind !== 'record') derivedFailure('a raw record cannot be inspected losslessly');
          value = line.value;
          if (report.pairs.some(p => [p.started, p.completed].some(r => r.source_id === originalId && r.record_ordinal === line.ordinal))) {
            const decoded = decodeCodex164WebRecord(line.raw!, '0.164.0', view.limits.ndjson_line_bytes, report.interpretation);
            if (evidenceNeedsPrivacyChange(decoded.id_occurrences.map(id => id.value), secrets)) derivedFailure('duplicate ID witness needs privacy modification');
          }
        }
        if (evidenceNeedsPrivacyChange(value, secrets)) derivedFailure('privacy modification revokes bound original evidence');
      }
    }
  }
  const source = await readDerivedEvidenceView(options.analysisDirectory);
  const originalRun = await getRun(source.source_run_directory);
  const directory = await newExternalDirectory(options.outputDirectory, [source.analysis_directory, source.source_run_directory, originalRun.workspace]);
  const result: DerivedEvidenceExport = { schema_version: 1, kind: 'derived-evidence-export', analysis_sha256: recordDigest(source), run_id: source.run_id, reviewed: true, admission: 'pending', files: [], redaction_manifest: { schema_version: 1, run_id: source.run_id, files: [], required_evidence_redacted: false } };
  for (const file of source.files) {
    const path = `${file.id}/${file.name}`; await mkdir(dirname(join(directory, path)), { recursive: true, mode: 0o700 });
    await snapshotFile(await resolveWithin(source.analysis_directory, file.path), join(directory, path), { expectedSha256: file.sha256, expectedSizeBytes: file.size_bytes });
    result.files.push({ id: file.id, role: file.role, name: file.name, path, sha256: file.sha256, size_bytes: file.size_bytes });
    if (file.id !== 'normalized') result.redaction_manifest.files.push({ artifact_id: file.id, sha256: file.sha256, size_bytes: file.size_bytes, changes: [] });
  }
  await writeFile(join(directory, 'redactions.json'), canonicalJson(result.redaction_manifest), { flag: 'wx', mode: 0o400 });
  await writeFile(join(directory, 'export.json'), canonicalJson(result), { flag: 'wx', mode: 0o400 });
  if (recordDigest(await readDerivedEvidenceView(options.analysisDirectory)) !== result.analysis_sha256) derivedFailure('source changed during export');
  await hashFile(join(directory, 'export.json'));
  return result;
}
