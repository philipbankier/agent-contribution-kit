import { corroborateCodexWeb, readCodexWebSource, decodeCodex164WebRecord } from '../clients/codex-web.js';
import type { EvidenceSource } from '../core/client.js';
import { mkdir, open, chmod } from 'node:fs/promises';
import { join } from 'node:path';
import { assertRecord, canonicalJson, DEFAULT_LIMITS, parseJsonStrict, parseRecord, recordDigest, sha256Bytes } from '../contracts/index.js';
import type { JsonValue, NormalizedEvidenceV1, SourceReference } from '../contracts/types.js';
import { ContributeError } from '../shared/errors.js';
import { readBounded, resolveWithin, writeAtomic } from '../shared/io.js';
import { getRun } from '../core/state.js';
import { verifyRunSeal } from '../core/seal.js';
import { hashFile, copyVerifiedFile } from '../core/files.js';
import type { RunState, SealedFile } from '../core/types.js';
import { readNdjson } from './ndjson.js';

export interface RedactionRule { artifact_id: string; record_ordinal: number; json_pointer: string; category: 'secret' | 'account' | 'home_path' | 'unrelated' | 'other'; required?: boolean }
export interface RedactionChange { record_ordinal: number; json_pointer: string; category: RedactionRule['category']; affects_required_evidence: boolean }
export interface EvidenceExport {
  schema_version: 1; run_id: string; reviewed: true; admission: 'pending' | 'needs_evidence';
  files: { id: string; role: string; name: string; path: string; sha256: string; size_bytes: number }[];
  redaction_manifest: { schema_version: 1; run_id: string; files: { artifact_id: string; sha256: string; size_bytes: number; changes: RedactionChange[] }[]; required_evidence_redacted: boolean };
}
export interface ExportOptions {
  runDirectory: string; outputDirectory: string; reviewed: boolean; rules?: RedactionRule[];
  /** Exact secret values stay only in memory and the private original. They are never written into a manifest or hashed separately. */
  secretValues?: string[];
}
const secretKey = /^(?:api[_-]?key|access[_-]?token|refresh[_-]?token|id[_-]?token|authorization|password|client[_-]?secret|private[_-]?key)$/i;
const tokenPatterns = [ /\b(?:sk-[A-Za-z0-9_-]{16,}|gh[pousr]_[A-Za-z0-9]{20,}|github_pat_[A-Za-z0-9_]{20,}|AIza[A-Za-z0-9_-]{20,})\b/g, /\bBearer\s+[A-Za-z0-9._~+\/=\-]{12,}/gi, /-----BEGIN (?:RSA |EC |OPENSSH )?PRIVATE KEY-----[\s\S]*?-----END (?:RSA |EC |OPENSSH )?PRIVATE KEY-----/g ];
const escaped = (key: string) => key.replaceAll('~', '~0').replaceAll('/', '~1');
const overlaps = (a: string, b: string) => a === b || a.startsWith(`${b}/`) || b.startsWith(`${a}/`);
function criticalReferences(evidence: NormalizedEvidenceV1): SourceReference[] { return [...evidence.observations.model.flatMap(o => o.evidence ? [o.evidence] : []), ...evidence.observations.effort.flatMap(o => o.evidence ? [o.evidence] : []), ...[evidence.observations.seed, evidence.observations.response, evidence.observations.terminal].filter((r): r is SourceReference => r !== null)]; }
function cleanString(value: string, secrets: string[]): { value: string; changed: boolean } {
  let next = value;
  for (const pattern of tokenPatterns) next = next.replace(pattern, '[REDACTED:secret]');
  next = next.replace(/("(?:api_key|access_token|refresh_token|id_token|authorization|password|client_secret|private_key)"\s*:\s*")([^"\\]*(?:\\.[^"\\]*)*)(")/gi, '$1[REDACTED:secret]$3');
  next = next.replace(/\beyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\b/g, '[REDACTED:secret]');
  for (const secret of secrets) if (secret) next = next.split(secret).join('[REDACTED:secret]');
  return { value: next, changed: next !== value };
}
function redact(value: JsonValue, pointer: string, ordinal: number, rules: RedactionRule[], secrets: string[], required: (pointer: string) => boolean, changes: RedactionChange[], matched: Set<RedactionRule>, key = '', desktop?: Pick<RunState, 'workspace' | 'run_id' | 'task'>): JsonValue {
  const rule = rules.find(r => r.record_ordinal === ordinal && r.json_pointer === pointer);
  if (rule) { matched.add(rule); changes.push({ record_ordinal: ordinal, json_pointer: pointer, category: rule.category, affects_required_evidence: rule.required === true || required(pointer) });
    // Desktop admission binds the exact workspace to this run. Keep only the public run ID,
    // never a donor-supplied replacement or any private directory component.
    if (desktop && key === 'cwd' && rule.category === 'home_path' && value === desktop.workspace && desktop.workspace.endsWith('/' + desktop.run_id))
      return '[REDACTED:home_path]/' + desktop.run_id;
    // A structured Claude answer is needed for replay. Keep only the exact
    // published answer values, replacing question text and all other fields.
    if (desktop && pointer === '/toolUseResult' && rule.category === 'unrelated' &&
        value && typeof value === 'object' && !Array.isArray(value)) {
      const answers = value.answers, p = desktop.task.extensions?.participation;
      if (answers && typeof answers === 'object' && !Array.isArray(answers) && p && typeof p === 'object' && !Array.isArray(p) &&
          typeof p.desktop_reply === 'string' && Object.keys(answers).length &&
          Object.values(answers).every(answer => answer === p.desktop_reply))
        return { answers: Object.fromEntries(Object.values(answers).map((answer,i) => ['[REDACTED:unrelated]#' + i, answer])) };
    }
    return `[REDACTED:${rule.category}]`;
  }
  if (secretKey.test(key) && value !== null && value !== '') { changes.push({ record_ordinal: ordinal, json_pointer: pointer, category: 'secret', affects_required_evidence: required(pointer) }); return '[REDACTED:secret]'; }
  if (typeof value === 'string') {
    const cleaned = cleanString(value, secrets); if (cleaned.changed) changes.push({ record_ordinal: ordinal, json_pointer: pointer, category: 'secret', affects_required_evidence: required(pointer) }); return cleaned.value;
  }
  if (Array.isArray(value)) return value.map((entry, index) => redact(entry, `${pointer}/${index}`, ordinal, rules, secrets, required, changes, matched, '', desktop));
  if (value && typeof value === 'object') {
    const result: { [key: string]: JsonValue } = Object.create(null) as { [key: string]: JsonValue };
    for (const [name, entry] of Object.entries(value)) result[name] = redact(entry, `${pointer}/${escaped(name)}`, ordinal, rules, secrets, required, changes, matched, name, desktop);
    return result;
  }
  return value;
}
/** Conservative privacy probe shared by immutable derived exports. It never returns cleaned secrets. */
export function evidenceNeedsPrivacyChange(value: JsonValue, secretValues: string[] = []): boolean {
  const changes: RedactionChange[] = [];
  redact(value, '', 0, [], secretValues, () => true, changes, new Set());
  return changes.length > 0;
}
/** Export only sealed selected-run files after an explicit review. It never scans a client history directory. */
export async function exportEvidence(options: ExportOptions): Promise<EvidenceExport> {
  if (!options.reviewed) throw new ContributeError('EXPORT_REVIEW_REQUIRED', 'Review the selected files and redaction summary before export.', 3, 'Inspect the sealed bundle and confirm the export selection.');
  const run = await getRun(options.runDirectory); await verifyRunSeal(run);
  const normalizedFile = run.sealed_files.find(f => f.id === 'normalized'); if (!normalizedFile) throw new ContributeError('MISSING_EVIDENCE', 'The sealed bundle has no normalized index.', 6, 'Preserve the incomplete run.');
  const evidence = parseRecord('normalized-evidence', await readBounded(await resolveWithin(run.run_directory, normalizedFile.path), 16 * 1024 * 1024));
  const desktop = evidence.extensions?.desktop ? run : undefined;
  const nativeSources: EvidenceSource[] = [];
  for (const source of evidence.sources.filter(s => s.format !== 'kit:recorder')) {
    const file = run.sealed_files.find(f => f.id === source.artifact_id);
    if (file) nativeSources.push({ ...source, path: await resolveWithin(run.run_directory, file.path) });
  }
  const webReports = new Map<string, Awaited<ReturnType<typeof corroborateCodexWeb>>>();
  if (run.capabilities.client === 'codex') for (const segment of run.segments) {
    const sources = nativeSources.filter(source => source.id.startsWith(`${segment.id}-`) && source.artifact_id.startsWith(`${segment.id}-`));
    webReports.set(segment.id, await corroborateCodexWeb(sources, evidence.root_session_id, run.capabilities.version));
  }
  const critical = criticalReferences(evidence), rules = options.rules ?? [], secrets = options.secretValues ?? [], matched = new Set<RedactionRule>();
  const prefixHashes = new Set<string>();
  const prefixProofs = evidence.extensions?.resumed_root_terminals;
  if (Array.isArray(prefixProofs)) for (const proof of prefixProofs) if (proof && typeof proof === 'object' && !Array.isArray(proof) && Array.isArray(proof.coverage)) for (const pair of proof.coverage) if (pair && typeof pair === 'object' && !Array.isArray(pair)) for (const hash of [pair.earlier_sha256, pair.later_sha256]) if (typeof hash === 'string') prefixHashes.add(hash);
  if (secrets.some(s => typeof s !== 'string' || !s || s.length > 1024 * 1024) || rules.some(r => !run.sealed_files.some(f => f.id === r.artifact_id) || !Number.isSafeInteger(r.record_ordinal) || r.record_ordinal < 0 || !/^(?:\/(?:[^~]|~[01])*)*$/.test(r.json_pointer))) throw new ContributeError('INVALID_REDACTION', 'A redaction rule does not identify a selected field.', 2, 'Use a selected artifact ID, source ordinal and JSON pointer.');
  await mkdir(options.outputDirectory, { mode: 0o700 });
  const result: EvidenceExport = { schema_version: 1, run_id: run.run_id, reviewed: true, admission: 'pending', files: [], redaction_manifest: { schema_version: 1, run_id: run.run_id, files: [], required_evidence_redacted: false } };
  const digestMap = new Map<string, string>(), privateJournal: { artifact_id: string; original_sha256: string; exported_sha256: string }[] = [];
  for (const file of run.sealed_files.filter(f => f.id !== 'normalized')) {
    const source = await resolveWithin(run.run_directory, file.path), relativeOut = `${file.id}/${file.name}`;
    await mkdir(join(options.outputDirectory, file.id), { mode: 0o700 }); const destination = await resolveWithin(options.outputDirectory, relativeOut, true);
    const changes: RedactionChange[] = [], fileRules = rules.filter(r => r.artifact_id === file.id);
    if (file.role === 'native-evidence' || file.role === 'recorder') {
      const format = evidence.sources.find(s => s.artifact_id === file.id)?.format ?? '';
      const segment = run.segments.find(s => file.id.startsWith(`${s.id}-`));
      const web = segment ? webReports.get(segment.id) ?? null : null;
      const isStderr = format.endsWith(':stderr');
      const target = await open(destination, 'wx', 0o600);
      try {
        for await (const item of readCodexWebSource(nativeSources.find(s => s.artifact_id === file.id) ?? { id: file.id, artifact_id: file.id, path: source, sha256: file.sha256, format, complete: true }, web, { maxLineBytes: run.limits.ndjson_line_bytes, maxTotalBytes: run.limits.native_export_bytes, includeRaw: true })) {
          if (isStderr) {
            if (!item.raw) throw new ContributeError('UNSAFE_EVIDENCE_EXPORT', 'Stderr cannot be safely inspected within the supported text bounds.', 6, 'Keep binary or oversized stderr private and disclose its evidence gap.');
            let text: string; try { text = new TextDecoder('utf-8', { fatal: true }).decode(item.raw); } catch { throw new ContributeError('UNSAFE_EVIDENCE_EXPORT', 'Stderr contains unsupported binary bytes.', 6, 'Keep this source private and disclose its evidence gap.'); }
            if (fileRules.some(r => r.record_ordinal === item.ordinal && r.json_pointer !== '')) throw new ContributeError('INVALID_REDACTION', 'Plain-text stderr supports whole-line redaction only.', 2, 'Select the stderr line with an empty JSON pointer.');
            const cleaned = redact(text, '', item.ordinal, fileRules, secrets, () => false, changes, matched);
            await target.writeFile(typeof cleaned === 'string' ? cleaned : '[REDACTED:other]');
            continue;
          }
          if (item.kind === 'gap') throw new ContributeError('UNSAFE_EVIDENCE_EXPORT', 'A native source cannot be safely inspected for secrets within the supported parser bounds.', 6, 'Keep the original private and disclose the capture gap; do not truncate or publish it blindly.');
          const protectedWeb = !!web?.pairs.length && ['codex:stream', 'codex:hooks', 'codex:transcript'].includes(format);
          if (protectedWeb && web!.pairs.some(pair => [pair.started, pair.completed].some(ref => ref.artifact_sha256 === file.sha256 && ref.record_ordinal === item.ordinal))) {
            const lossless = decodeCodex164WebRecord(item.raw!, run.capabilities.version, run.limits.ndjson_line_bytes);
            if (evidenceNeedsPrivacyChange(lossless.id_occurrences.map(id => id.value), secrets)) throw new ContributeError('WEB_PROOF_REDACTION', 'Privacy review requires changing a duplicate ID witness.', 6, 'Keep this evidence private; its exact-byte compatibility proof is revoked.');
          }
          const required = (pointer: string) => file.role === 'recorder' || prefixHashes.has(file.sha256) || critical.some(r => r.artifact_sha256 === file.sha256 && r.record_ordinal === item.ordinal && overlaps(r.json_pointer, pointer));
          const beforeChanges = changes.length;
          const cleaned = redact(item.value, '', item.ordinal, fileRules, secrets, required, changes, matched, '', desktop);
          if (protectedWeb && changes.length !== beforeChanges) throw new ContributeError('WEB_PROOF_REDACTION', 'Privacy review requires changing a web compatibility source.', 6, 'Keep this evidence private; its exact-byte compatibility proof is revoked.');
          await target.writeFile(changes.length === beforeChanges ? item.raw! : `${JSON.stringify(cleaned)}\n`);
        }
        await target.sync();
      } finally { await target.close(); }
    } else {
      if (fileRules.length) throw new ContributeError('UNSUPPORTED_REDACTION', 'Structured redaction applies to evidence records, not generated artifacts.', 3, 'Review the generated file separately; do not edit model output during packaging.');
      await copyVerifiedFile(source, destination, file);
    }
    const facts = await hashFile(destination); digestMap.set(file.sha256, facts.sha256); privateJournal.push({ artifact_id: file.id, original_sha256: file.sha256, exported_sha256: facts.sha256 });
    result.files.push({ id: file.id, role: file.role, name: file.name, path: relativeOut, ...facts });
    result.redaction_manifest.files.push({ artifact_id: file.id, ...facts, changes });
    if (changes.some(c => c.affects_required_evidence)) result.redaction_manifest.required_evidence_redacted = true;
  }
  if (rules.some(rule => !matched.has(rule))) throw new ContributeError('REDACTION_TARGET_MISSING', 'A selected redaction field was not found.', 2, 'Review the exact source ordinal and pointer.');
  // Prefix proofs bind exact transcript bytes. Redacting either side revokes that resolution,
  // and its private original digests must not be left in the public extension.
  const resumed = evidence.extensions?.resumed_root_terminals;
  if (Array.isArray(resumed)) {
    evidence.extensions!.resumed_root_terminals = resumed.filter(resolution => {
      if (!resolution || typeof resolution !== 'object' || Array.isArray(resolution) || !Array.isArray(resolution.coverage)) return false;
      const affected = resolution.coverage.some(pair => pair && typeof pair === 'object' && !Array.isArray(pair) && [pair.earlier_sha256, pair.later_sha256].some(hash => typeof hash === 'string' && digestMap.has(hash) && digestMap.get(hash) !== hash));
      if (!affected) return true;
      if (typeof resolution.merged_gap_index === 'number' && evidence.gaps[resolution.merged_gap_index]) evidence.gaps[resolution.merged_gap_index]!.required = true;
      result.redaction_manifest.required_evidence_redacted = true;
      return false;
    });
  }
  const referenceRedacted = (reference: SourceReference | null) => reference !== null && result.redaction_manifest.files.some(file => { const original = run.sealed_files.find(f => f.id === file.artifact_id); return original?.sha256 === reference.artifact_sha256 && file.changes.some(change => change.record_ordinal === reference.record_ordinal && overlaps(change.json_pointer, reference.json_pointer)); });
  for (const observation of [...evidence.observations.model, ...evidence.observations.effort]) if (referenceRedacted(observation.evidence)) { observation.value = null; observation.source = 'unavailable'; observation.evidence = null; }
  for (const name of ['seed', 'response', 'terminal'] as const) if (referenceRedacted(evidence.observations[name])) evidence.observations[name] = null;
  for (const event of evidence.events) if (referenceRedacted(event.reference)) { event.model = null; event.effort = null; }
  const replaceReference = (reference: SourceReference | null) => { if (reference) reference.artifact_sha256 = digestMap.get(reference.artifact_sha256) ?? reference.artifact_sha256; };
  for (const source of evidence.sources) source.sha256 = digestMap.get(source.sha256) ?? source.sha256;
  for (const event of evidence.events) replaceReference(event.reference);
  for (const observation of [...evidence.observations.model, ...evidence.observations.effort]) replaceReference(observation.evidence);
  replaceReference(evidence.observations.seed); replaceReference(evidence.observations.response); replaceReference(evidence.observations.terminal);
  if (result.redaction_manifest.required_evidence_redacted) evidence.gaps.push({ code: 'required-evidence-redacted', description: 'Privacy export removed a field required to establish this trial.', session_id: null, source_id: null, required: true });
  result.admission = evidence.gaps.some(g => g.required) ? 'needs_evidence' : 'pending';
  assertRecord('normalized-evidence', evidence);
  const normalizedOut = 'normalized/normalized.json'; await mkdir(join(options.outputDirectory, 'normalized'), { mode: 0o700 });
  await writeAtomic(join(options.outputDirectory, normalizedOut), canonicalJson(evidence)); result.files.push({ id: 'normalized', role: 'normalized-evidence', name: 'normalized.json', path: normalizedOut, ...(await hashFile(join(options.outputDirectory, normalizedOut))) });
  await writeAtomic(join(options.outputDirectory, 'redactions.json'), canonicalJson(result.redaction_manifest));
  await writeAtomic(join(options.outputDirectory, 'export.json'), canonicalJson(result));
  // Private source digests do not appear in the public redaction manifest.
  // Regenerating an identical export must leave its existing journal intact.
  const journal = join(run.run_directory, 'private', `export-${recordDigest(result)}.json`);
  const bytes = Buffer.from(canonicalJson({ run_id: run.run_id, files: privateJournal }));
  try {
    const prior = await readBounded(journal, bytes.length);
    if (!prior.equals(bytes)) throw new ContributeError('EXPORT_JOURNAL_CHANGED', 'The export journal differs from the sealed source mapping.', 7, 'Preserve both records for review.');
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
    await writeAtomic(journal, bytes);
  }
  return result;
}
