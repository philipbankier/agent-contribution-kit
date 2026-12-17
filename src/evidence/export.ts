import { corroborateCodexWeb, readCodexWebSource, decodeCodex164WebRecord } from '../clients/codex-web.js';
import type { EvidenceSource } from '../core/client.js';
import { mkdir, open, chmod } from 'node:fs/promises';
import { homedir, userInfo } from 'node:os';
import { basename, join } from 'node:path';
import { assertRecord, canonicalJson, DEFAULT_LIMITS, parseJsonStrict, parseRecord, recordDigest, sha256Bytes } from '../contracts/index.js';
import type { JsonValue, NormalizedEvidence, SourceReference } from '../contracts/types.js';
import { ContributeError } from '../shared/errors.js';
import { readBounded, resolveWithin, writeAtomic } from '../shared/io.js';
import { getRun } from '../core/state.js';
import { verifyRunSeal } from '../core/seal.js';
import { hashFile, copyVerifiedFile } from '../core/files.js';
import type { RunState, SealedFile } from '../core/types.js';
import { readNdjson } from './ndjson.js';

export interface RedactionRule { artifact_id: string; record_ordinal: number; json_pointer: string; category: 'secret' | 'account' | 'home_path' | 'unrelated' | 'other'; required?: boolean;
  /** In the closing message, mask private paths, account names and guidance passages. Otherwise remove the whole field. */
  mask?: boolean }
export interface RedactionChange { record_ordinal: number; json_pointer: string; category: RedactionRule['category']; affects_required_evidence: boolean }
export interface EvidenceExport {
  schema_version: 1; run_id: string;
  /** Private selection bound to the seal and export journal; contains IDs, never host paths. */
  excluded_output_ids?: string[];
  /** A private derivative has been prepared for privacy review; never a grant to publish it. */
  reviewed: true; admission: 'pending' | 'needs_evidence';
  files: { id: string; role: string; name: string; path: string; sha256: string; size_bytes: number }[];
  redaction_manifest: { schema_version: 1; run_id: string; files: { artifact_id: string; sha256: string; size_bytes: number; changes: RedactionChange[] }[]; required_evidence_redacted: boolean };
}
export interface ExportOptions {
  runDirectory: string; outputDirectory: string; reviewed: boolean; rules?: RedactionRule[];
  excludeOutputIds?: string[];
  /** Exact secret values stay only in memory and the private original. They are never written into a manifest or hashed separately. */
  secretValues?: string[];
}
/** Only sealed generated outputs may be withheld. Required roles and execution evidence stay intact. */
export function selectExportFiles(run: RunState, exclusions: unknown = []): { excludedOutputIds: string[]; files: SealedFile[] } {
  if (!Array.isArray(exclusions) || exclusions.some(id => typeof id !== 'string' || !/^[a-z0-9]+(?:[-_][a-z0-9]+)*$/.test(id)) || new Set(exclusions).size !== exclusions.length)
    throw new ContributeError('INVALID_OUTPUT_EXCLUSION', 'Withheld output IDs must be distinct artifact identifiers.', 2, 'Select exact optional generated artifact IDs from the sealed run.');
  const excludedOutputIds = [...exclusions].sort() as string[];
  for (const id of excludedOutputIds) {
    const file = run.sealed_files.find(entry => entry.id === id);
    if (!file) throw new ContributeError('UNKNOWN_OUTPUT_EXCLUSION', 'A withheld output ID is not in the sealed run.', 2, 'Select exact optional generated artifact IDs from the sealed run.');
    if (['native-evidence', 'recorder', 'normalized-evidence', 'shared-skill', 'redaction-manifest'].includes(file.role) ||
      !file.path.startsWith(`sealed/artifacts/${file.id}/`) || run.task.deliverables.some(deliverable => deliverable.role === file.role && deliverable.required_for_success))
      throw new ContributeError('OUTPUT_EXCLUSION_FORBIDDEN', 'Execution evidence and required deliverables cannot be withheld from a package.', 3, 'Only optional generated outputs can be excluded; keep required files and all evidence selected.');
  }
  return { excludedOutputIds, files: run.sealed_files.filter(file => !excludedOutputIds.includes(file.id)) };
}
/** Places that belong to one person: home folders, however they are written, and mounted drives. */
const homePath = /(?:\/(?:Users|home)\/[^/\s"']+\/|\/Volumes\/[^/\s"']|[a-z]:[\\/]+Users[\\/][^\\/\s"']+[\\/]|[\\/](?:[a-z]-)?-(?:Users|home)-[^\\/\s"']|(?:(?<![=\w])~|\$\{?HOME\}?|%USERPROFILE%|\$env:USERPROFILE)[\\/][\w.])/i;
/** The local home folder, and the folder name Claude Code makes from it, such as "-Users-name". A home one level
 * deep, such as "/root" in a container, names nobody and would match ordinary paths like "app/root.tsx". */
function homeNames(): string[] {
  const home = homedir();
  return /[\\/][^\\/]+[\\/][^\\/]/.test(home) ? [home, home.replace(/[^A-Za-z0-9]/g, '-')] : [];
}
export function hasHomePath(value: string): boolean { return homePath.test(value) || homeNames().some(name => value.includes(name)); }
const literal = (value: string) => value.replace(/[^A-Za-z0-9]/g, '\\$&');
/** Matches the local account and home folder names, also inside "name-mbp" but not inside a longer word, and computer names such as "name.local". */
export function accountNames(): RegExp {
  const names = new Set([basename(homedir())]);
  try { names.add(userInfo().username); } catch { /* Some minimal hosts have no user database. */ }
  const known = [...names].filter(name => name.length >= 3).sort((a, b) => b.length - a.length).map(literal);
  return new RegExp(`(?<![a-z])(?:${[...known, '[\\w-]{1,63}\\.local(?![\\w.-])'].join('|')})(?![a-z])`, 'gi');
}
/** The part before "@" is bounded, so a long unbroken text stays fast to check. */
export const emailAddress = /\b[^\s<>@]{1,64}@[^\s<>@]+\.[A-Za-z]{2,}\b/;
export const sensitiveEnv = /(?:^|\b)(?:ANTHROPIC_AUTH_TOKEN|ANTHROPIC_API_KEY|OPENAI_API_KEY|CLAUDE_CODE_OAUTH_TOKEN|CODEX_ACCESS_TOKEN|GITHUB_TOKEN|GH_TOKEN)\s*[=:]\s*["']?[^\s"'`]+/i;
const secretKey = /^(?:api[_-]?key|access[_-]?token|refresh[_-]?token|id[_-]?token|authorization|password|client[_-]?secret|private[_-]?key)$/i;
const tokenPatterns = [ /\b(?:sk-[A-Za-z0-9_-]{16,}|gh[pousr]_[A-Za-z0-9]{20,}|github_pat_[A-Za-z0-9_]{20,}|AIza[A-Za-z0-9_-]{20,})\b/g, /\bBearer\s+[A-Za-z0-9._~+\/=\-]{12,}/gi, /-----BEGIN (?:RSA |EC |OPENSSH )?PRIVATE KEY-----[\s\S]*?-----END (?:RSA |EC |OPENSSH )?PRIVATE KEY-----/g ];
const escaped = (key: string) => key.replaceAll('~', '~0').replaceAll('/', '~1');
const overlaps = (a: string, b: string) => a === b || a.startsWith(`${b}/`) || b.startsWith(`${a}/`);
function criticalReferences(evidence: NormalizedEvidence): SourceReference[] { return [...evidence.observations.model.flatMap(o => o.evidence ? [o.evidence] : []), ...evidence.observations.effort.flatMap(o => o.evidence ? [o.evidence] : []), ...[evidence.observations.seed, evidence.observations.response, evidence.observations.terminal].filter((r): r is SourceReference => r !== null)]; }
function cleanString(value: string, secrets: string[]): { value: string; changed: boolean } {
  let next = value;
  for (const pattern of tokenPatterns) next = next.replace(pattern, '[REDACTED:secret]');
  next = next.replace(/("(?:api_key|access_token|refresh_token|id_token|authorization|password|client_secret|private_key)"\s*:\s*")([^"\\]*(?:\\.[^"\\]*)*)(")/gi, '$1[REDACTED:secret]$3');
  next = next.replace(/\beyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\b/g, '[REDACTED:secret]');
  for (const secret of secrets) if (secret) next = next.split(secret).join('[REDACTED:secret]');
  return { value: next, changed: next !== value };
}
type MaskText = (pointer: string, value: string) => string | null;
/** The start of a path that is not one of this trial's own: private as above, absolute, parent-relative, a drive, a share or encoded. */
const otherPath = new RegExp([homePath.source, /%(?:2f|5c)/, /:\/\/file\//, /~(?:[a-z_][\w.-]*)?[\\/]/, /\.\.[\\/]/, /\b[a-z]:[\\/]/, /\\\\\w/, /file:\/\/(?!\[REDACTED)/, /\b(?:smb|afp|nfs|cifs|sftp|ssh):\/\//,
  /(?<![a-z0-9./]|\[REDACTED:home_path\])\/(?![\s/*>]|(?<=<\/)[a-z][\w-]*>)[^\s/]*\//].map(part => typeof part === 'string' ? part : part.source).join('|'), 'gi');
/** Hide each of those paths through to the end of its quotes, link or line, because a folder name can hold a space. */
function maskOtherPaths(line: string): string {
  const marker = '[REDACTED:home_path]', homes = homeNames();
  for (let from = 0; ;) {
    otherPath.lastIndex = from;
    const starts = [otherPath.exec(line)?.index ?? -1, ...homes.map(name => line.indexOf(name, from))].filter(at => at !== -1);
    if (!starts.length) return line;
    const start = Math.min(...starts), before = line.slice(0, start);
    const ends = [['`', '`'], ['"', '"'], ['(', ')'], ['<', '>']].map(([open, close]) =>
      (open === close ? before.split(open!).length % 2 === 0 : before.lastIndexOf(open!) > before.lastIndexOf(close!)) ? line.indexOf(close!, start) : -1).filter(at => at !== -1);
    line = before + marker + (ends.length ? line.slice(Math.min(...ends)) : ''); from = start + marker.length;
  }
}
/** The name of a file that holds a person's own instructions, or a block copied from one. */
export const localGuidance = /(?:^|[^a-z0-9_.-])(?:SKILL|CLAUDE(?:\.local)?|AGENTS(?:\.override)?)\.md\b|<(?:INSTRUCTIONS|system-reminder)>|[/\\]\.(?:codex|agents|claude)[/\\](?:plugins|skills|rules|memory)[/\\]/i;
// Only explicit acknowledgments are harmless. Stripping arbitrary filenames or accepting a
// vocabulary of common words would let directives such as "follow private-client.md" escape.
const guidanceFile = /`?(?:SKILL|CLAUDE(?:\.local)?|AGENTS(?:\.override)?)\.md`?/gi;
const guidanceSubject = '(?:(?:my|your|our|the|global|local|project) )*FILE';
const guidanceList = `${guidanceSubject}(?:(?:, | and )${guidanceSubject})*`;
const harmlessGuidance = [
  new RegExp(`^(?:I|we) (?:(?:have|already) )*(?:read|checked|consulted|loaded|applied|followed) ${guidanceList}[.!?;]?$`, 'i'),
  new RegExp(`^${guidanceList}(?: (?:instructions|rules|guidelines))? (?:(?:was|were|is|are|already|also) )*(?:read|checked|consulted|loaded|applied|followed)[.!?;]?$`, 'i'),
  new RegExp(`^see ${guidanceSubject} for (?:general|project|local) (?:guidance|setup)(?: and ${guidanceSubject} for (?:general|project|local) (?:guidance|setup))*[.!?;]?$`, 'i'),
];
function plainGuidanceReference(sentence: string): boolean {
  const named = sentence.trim().replace(guidanceFile, 'FILE');
  return harmlessGuidance.some(pattern => pattern.test(named));
}
const guidanceIntroduction = /(?:rules|instructions|guidelines|checklist|following)\s*:\s*$/i;
const guidanceDirective = /\b(?:always|never|must|should|do not|don't|avoid|prefer)\b|\b(?:that|those|these) (?:file|rules?|instructions?|guidance|convention)\b|^(?:use|keep|follow|include|exclude|lead|it|its|they|these|those|the (?:local )?(?:file|rules|instructions|guidance))\b/i;
const previousGuidance = /^(?:(?:that|this|those|these|both)(?: (?:instruction|rule|convention|detail|policy|requirement)s?)? (?:(?:came|comes|is|are|was|were) )?(?:from|in)\b|I (?:learned|took|got) that\b|(?:per|following|according to)\b[^\n]*\.md[`"']?[.!?;]?$)/i;
// Keep only explicit completion/output reports beside a guidance mention. A word-count or
// filename-presence heuristic would also keep private instructions such as "X uses output.txt".
const outputFile = /`?(?:\[REDACTED:home_path\](?:\/[\w./-]+)?|(?:[\w-]+\/)*[\w-]+\.[a-z][a-z0-9]{1,7})`?/gi;
const outputReports = [
  /^(?:(?:I|we) )?(?:created|wrote|saved|generated|rendered|exported|verified|checked|updated|built) FILE(?: and (?:checked|verified) it)?[.!?;]?$/i,
  /^(?:the )?(?:output|result|render|file) (?:is|was) (?:(?:saved|written|stored|exported) )?(?:as|in|to) FILE[.!?;]?$/i,
  /^(?:(?:the )?(?:output|result|work) is )?(?:ready|done|complete|completed|finished)[.!?;]?$/i,
];
function reportsWork(sentence: string): boolean {
  const report = maskOtherPaths(sentence.trim()).replace(outputFile, 'FILE');
  return outputReports.some(pattern => pattern.test(report));
}
/** Mask the rest of a named paragraph and attached blocks, keeping explicit output reports.
 * Unless a mention explicitly introduces following instructions, also hide earlier prose in
 * that paragraph: it may be a backward attribution. Unattributed, separate prose is not guessed
 * to be guidance. Fence state crosses blank lines so the whole private code block stays private. */
export function maskGuidance(text: string): string {
  const marker = '[REDACTED:unrelated]', listed = /^\s*(?:[-*+>\u2022]|\d+[.)]|["\u201c'|])/;
  const parts = text.split(/(\r?\n[ \t]*\r?\n[ \t]*)/);
  // Explicit backward attribution can also point across one paragraph break. Do not infer
  // that relationship for an ordinary mention, or suppress every preceding task result.
  const backwardParagraphs = new Set(parts.flatMap((part, index) => index >= 2 && index % 2 === 0 && localGuidance.test(part) && previousGuidance.test(part.trim()) ? [index - 2] : []));
  let after = false, pendingBody = false, fence: { character: string; length: number } | null = null;
  return parts.map((part, index) => {
    if (index % 2) return part;
    const named = localGuidance.test(part), hideBlock = pendingBody || (after && listed.test(part));
    pendingBody = false;
    let consumedBody = false, seen = false, backward = false;
    const preceding: { line: number; at: number; text: string }[] = [];
    const lines = part.split('\n').map((line, row) => {
      const delimiter = /^\s*(`{3,}|~{3,})(.*)$/.exec(line);
      if (fence) {
        if (delimiter && delimiter[1]![0] === fence.character && delimiter[1]!.length >= fence.length && !delimiter[2]!.trim()) fence = null;
        return [line.trim() ? marker : line];
      }
      if (delimiter && (after || named || hideBlock || backwardParagraphs.has(index))) {
        fence = { character: delimiter[1]![0]!, length: delimiter[1]!.length }; after = true;
        return [marker];
      }
      if (hideBlock || pendingBody || ((seen || backwardParagraphs.has(index)) && listed.test(line))) {
        consumedBody ||= Boolean(line.trim()); after = true;
        return [line.trim() ? marker : line];
      }
      // A redacted sentence no longer has its original punctuation. Treat its marker as a
      // boundary too, so re-scanning does not absorb a following harmless acknowledgment.
      return line.split(/(?<=[.!?;]|\[REDACTED:unrelated\])([ \t]+)/).map((sentence, at) => {
        if (at % 2 || !sentence.replaceAll(marker, '').trim()) return sentence;
        if (backwardParagraphs.has(index) && !localGuidance.test(sentence)) return reportsWork(sentence) ? sentence : marker;
        if (localGuidance.test(sentence)) {
          seen = after = true;
          backward ||= !/^(?:per|following|according to)\b.+\.md[`"']?\s*[:,—-]\s*\S/i.test(sentence.trim());
          if (plainGuidanceReference(sentence)) return sentence;
          pendingBody ||= guidanceIntroduction.test(sentence);
          return marker;
        }
        if (seen || (after && guidanceDirective.test(sentence.trim()))) {
          seen = true;
          pendingBody ||= guidanceIntroduction.test(sentence);
          return reportsWork(sentence) ? sentence : marker;
        }
        if (!named) after = false;
        else preceding.push({ line: row, at, text: sentence });
        return sentence;
      });
    });
    if (backward) for (const { line, at, text: sentence } of preceding) if (!reportsWork(sentence)) lines[line]![at] = marker;
    if (consumedBody) pendingBody = false;
    return lines.map(line => line.join('')).join('\n');
  }).join('');
}
/** A closing message usually names its files by full path. Hide private paths, names and guidance while keeping the response.
 * Returns null when nothing changed, or when an email address or a credential is left, so the caller removes the whole field. */
export function maskClosingText(value: string, folders: string[], secrets: string[] = []): string | null {
  // Preserve attribution while classifying guidance: path masking could otherwise erase the
  // only mention of /some/private/CLAUDE.md and leave its neighboring disclosure public.
  let next = maskGuidance(value);
  for (const folder of [...folders].sort((a, b) => b.length - a.length)) next = next.replace(new RegExp(`${literal(folder)}(?![\\w-]|\\.\\w)`, 'g'), '[REDACTED:home_path]');
  next = next.split('\n').map(maskOtherPaths).join('\n').replace(accountNames(), '[REDACTED:account]');
  if (!next.replace(/\[REDACTED:[a-z_]+\]/g, '').match(/[\p{L}\p{N}]/u)) return null;
  return next === value || hasHomePath(next) || emailAddress.test(next) || sensitiveEnv.test(next) || evidenceNeedsPrivacyChange(next, secrets) ? null : next;
}
function redact(value: JsonValue, pointer: string, ordinal: number, rules: RedactionRule[], secrets: string[], required: (pointer: string) => boolean, changes: RedactionChange[], matched: Set<RedactionRule>, key = '', desktop?: Pick<RunState, 'workspace' | 'run_id' | 'task'>, maskText?: MaskText, masked?: Set<RedactionChange>): JsonValue {
  const rule = rules.find(r => r.record_ordinal === ordinal && r.json_pointer === pointer);
  const kept = rule?.mask === true && rule.required !== true && typeof value === 'string' ? maskText?.(pointer, value) ?? null : null;
  if (rule && kept !== null) {
    const change: RedactionChange = { record_ordinal: ordinal, json_pointer: pointer, category: rule.category, affects_required_evidence: false };
    matched.add(rule); changes.push(change); masked?.add(change);
    return kept;
  }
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
  if (Array.isArray(value)) return value.map((entry, index) => redact(entry, `${pointer}/${index}`, ordinal, rules, secrets, required, changes, matched, '', desktop, maskText, masked));
  if (value && typeof value === 'object') {
    const result: { [key: string]: JsonValue } = Object.create(null) as { [key: string]: JsonValue };
    for (const [name, entry] of Object.entries(value)) result[name] = redact(entry, `${pointer}/${escaped(name)}`, ordinal, rules, secrets, required, changes, matched, name, desktop, maskText, masked);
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
/** Prepare a private derivative of only the sealed selected-run files after selecting redactions.
 * The caller must still show and approve the exact publication preview. This never scans client history. */
export async function exportEvidence(options: ExportOptions): Promise<EvidenceExport> {
  if (!options.reviewed) throw new ContributeError('EXPORT_REVIEW_REQUIRED', 'Select privacy redactions before preparing the local export.', 3, 'Use the suggested privacy redactions, then review the resulting publication preview.');
  const run = await getRun(options.runDirectory); await verifyRunSeal(run);
  const selection = selectExportFiles(run, options.excludeOutputIds);
  const normalizedFile = run.sealed_files.find(f => f.id === 'normalized'); if (!normalizedFile) throw new ContributeError('MISSING_EVIDENCE', 'The sealed bundle has no normalized index.', 6, 'Preserve the incomplete run.');
  const evidence = parseRecord('normalized-evidence', await readBounded(await resolveWithin(run.run_directory, normalizedFile.path), 16 * 1024 * 1024));
  const desktop = evidence.extensions?.desktop ? run : undefined;
  const nativeSources: EvidenceSource[] = [];
  for (const source of evidence.sources.filter(s => s.format !== 'kit:recorder')) {
    const file = run.sealed_files.find(f => f.id === source.artifact_id);
    if (file) nativeSources.push({ ...source, path: await resolveWithin(run.run_directory, file.path) });
  }
  const webReports = new Map<string, Awaited<ReturnType<typeof corroborateCodexWeb>>>();
  if (run.capabilities.client === 'codex' && evidence.root_session_id !== null) for (const segment of run.segments) {
    const sources = nativeSources.filter(source => source.id.startsWith(`${segment.id}-`) && source.artifact_id.startsWith(`${segment.id}-`));
    webReports.set(segment.id, await corroborateCodexWeb(sources, evidence.root_session_id, run.capabilities.version));
  }
  const critical = criticalReferences(evidence), rules = options.rules ?? [], secrets = options.secretValues ?? [], matched = new Set<RedactionRule>();
  const closing = [evidence.observations.response, evidence.observations.terminal], masked = new Set<RedactionChange>();
  // Claude's final record is referenced as a whole, but only these fields show which run ended, how, and what it said.
  // The rest, such as the inputs of denied tool calls, can be hidden without losing that proof.
  const endFields = run.capabilities.client === 'claude-code' && evidence.observations.terminal?.json_pointer === '' ? ['/type', '/subtype', '/session_id', '/is_error', '/result'] : null;
  const relies = (reference: SourceReference, pointer: string) => endFields && reference === evidence.observations.terminal
    ? endFields.some(field => overlaps(field, pointer)) : overlaps(reference.json_pointer, pointer);
  const prefixHashes = new Set<string>();
  const prefixProofs = evidence.extensions?.resumed_root_terminals;
  if (Array.isArray(prefixProofs)) for (const proof of prefixProofs) if (proof && typeof proof === 'object' && !Array.isArray(proof) && Array.isArray(proof.coverage)) for (const pair of proof.coverage) if (pair && typeof pair === 'object' && !Array.isArray(pair)) for (const hash of [pair.earlier_sha256, pair.later_sha256]) if (typeof hash === 'string') prefixHashes.add(hash);
  if (secrets.some(s => typeof s !== 'string' || !s || s.length > 1024 * 1024) || rules.some(r => !run.sealed_files.some(f => f.id === r.artifact_id) || !Number.isSafeInteger(r.record_ordinal) || r.record_ordinal < 0 || !/^(?:\/(?:[^~]|~[01])*)*$/.test(r.json_pointer))) throw new ContributeError('INVALID_REDACTION', 'A redaction rule does not identify a selected field.', 2, 'Use a selected artifact ID, source ordinal and JSON pointer.');
  await mkdir(options.outputDirectory, { mode: 0o700 });
  const result: EvidenceExport = { schema_version: 1, run_id: run.run_id, ...(selection.excludedOutputIds.length ? { excluded_output_ids: selection.excludedOutputIds } : {}), reviewed: true, admission: 'pending', files: [], redaction_manifest: { schema_version: 1, run_id: run.run_id, files: [], required_evidence_redacted: false } };
  const digestMap = new Map<string, string>(), privateJournal: { artifact_id: string; original_sha256: string; exported_sha256: string }[] = [];
  for (const file of selection.files.filter(f => f.id !== 'normalized')) {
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
          const witnessed = (pointer: string) => critical.filter(r => r.artifact_sha256 === file.sha256 && r.record_ordinal === item.ordinal && relies(r, pointer));
          const exactBytes = file.role === 'recorder' || prefixHashes.has(file.sha256);
          const required = (pointer: string) => exactBytes || witnessed(pointer).length > 0;
          const maskText: MaskText = (pointer, value) => { const proof = exactBytes ? [] : witnessed(pointer); return proof.length && proof.every(r => closing.includes(r)) ? maskClosingText(value, [run.workspace, run.run_directory], secrets) : null; };
          const beforeChanges = changes.length;
          const cleaned = redact(item.value, '', item.ordinal, fileRules.filter(r => r.record_ordinal === item.ordinal), secrets, required, changes, matched, '', desktop, maskText, masked);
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
  const referenceRedacted = (reference: SourceReference | null) => reference !== null && result.redaction_manifest.files.some(file => { const original = run.sealed_files.find(f => f.id === file.artifact_id); return original?.sha256 === reference.artifact_sha256 && file.changes.some(change => !masked.has(change) && change.record_ordinal === reference.record_ordinal && relies(reference, change.json_pointer)); });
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
  const bytes = Buffer.from(canonicalJson({ run_id: run.run_id, ...(selection.excludedOutputIds.length ? { excluded_output_ids: selection.excludedOutputIds } : {}), files: privateJournal }));
  try {
    const prior = await readBounded(journal, bytes.length);
    if (!prior.equals(bytes)) throw new ContributeError('EXPORT_JOURNAL_CHANGED', 'The export journal differs from the sealed source mapping.', 7, 'Preserve both records for review.');
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
    await writeAtomic(journal, bytes);
  }
  return result;
}
