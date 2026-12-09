import { writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { userInfo } from 'node:os';
import { parseJsonStrict, parseRecord, canonicalJson } from '../contracts/index.js';
import type { JsonValue } from '../contracts/types.js';
import { getRun } from '../core/state.js';
import { verifyRunSeal } from '../core/seal.js';
import { readBounded, resolveWithin } from '../shared/io.js';
import type { LocalPackage } from '../shared/package.js';
import type { RunState } from '../core/types.js';
import { auditCodexContext } from './codex-context.js';
import { ContributeError } from '../shared/errors.js';
import { evidenceNeedsPrivacyChange, type EvidenceExport, type RedactionRule } from './export.js';
import { readNdjson } from './ndjson.js';

const categories = ['secret', 'account', 'home_path', 'unrelated', 'other'] as const;
const homePath = /(?:\/(?:Users|home)\/[^/\s"']+\/|[a-z]:[\\/]+Users[\\/][^\\/\s"']+[\\/]|~\/[.](?:codex|agents)\/)/i;
const skillFile = /(?:^|[\\/])SKILL\.md\b/i;
const ambientText = /<user_instructions>|<environment_context>|<app-context>|<skills_instructions>|# AGENTS\.md instructions|<developer_instructions>/i;
const accountField = /^(?:creator_(?:user|account)_id|account_id|user_email|email_address)$/i;
const privateContext = new Set(['base_instructions','developer_instructions','system_instructions','internal_chat_message_metadata_passthrough','runtime_workspace_roots','turn_attribution','disabled_plugin_ids','rate_limits','permission_profile','sandbox_policy','file_system_sandbox_policy','collaboration_mode','encrypted_content','reasoning_content','cyber_access_program']);
const escapePointer = (key: string) => key.replaceAll('~', '~0').replaceAll('/', '~1');
const obj = (v: JsonValue | undefined) => v && typeof v === 'object' && !Array.isArray(v) ? v : {};

const redacted = /^\s*(?:\[REDACTED:(?:secret|account|home_path|unrelated|other)\]\s*)+$/;
type ScanPackage = Pick<LocalPackage, 'artifacts' | 'export_directory' | 'project'>;
type BlockerReason = 'workstation_state' | 'command_authorizations' | 'private_instructions' | 'account_identifier' | 'secret';
type PrivacyBlocker = Pick<RedactionRule, 'artifact_id' | 'record_ordinal' | 'json_pointer'> & { reason: BlockerReason };

// A permissions snapshot can contain command history, approval prefixes, local tools and
// unrelated instructions even when none of its individual strings resembles a home path.
function workstationField(key: string, pointer: string, worldSnapshot: boolean): BlockerReason | undefined {
  const name = key.replaceAll('_', '').replaceAll('-', '').toLowerCase();
  if (name === 'worldstate' || (name === 'state' && worldSnapshot)) return 'workstation_state';
  if (['internalchatmessagemetadatapassthrough','runtimeworkspaceroots'].includes(name)) return 'workstation_state';
  if (/^(?:(?:approved|allowed|trusted)commandprefix(?:es)?|approvedcommands|execpolicyamendments?)$/.test(name) ||
      name === 'commandprefixes' && pointer.includes('/permissions/')) return 'command_authorizations';
  if (['hostskills','agentsmd','manageddeveloperinstructions','baseinstructions','developerinstructions','systeminstructions'].includes(name)) return 'private_instructions';
  return undefined;
}

function hasContent(value: JsonValue): boolean {
  if (value === null || value === '' || typeof value === 'boolean') return false;
  if (typeof value === 'string') return !redacted.test(value);
  if (typeof value === 'object') return Object.values(value).some(hasContent);
  return true;
}

export async function readRedactionRules(path?: string): Promise<RedactionRule[]> {
  if (!path) return [];
  const rules = parseJsonStrict(await readBounded(resolve(path), 16 * 1024 * 1024));
  const seen = new Set<string>();
  if (!Array.isArray(rules) || rules.length > 100_000 || rules.some(item => {
    const rule = obj(item), id = JSON.stringify([rule.artifact_id, rule.record_ordinal, rule.json_pointer]);
    if (seen.has(id)) return true;
    seen.add(id);
    return Object.keys(rule).some(k => !['artifact_id','record_ordinal','json_pointer','category','required'].includes(k)) ||
      typeof rule.artifact_id !== 'string' || !Number.isSafeInteger(rule.record_ordinal) || Number(rule.record_ordinal) < 0 ||
      typeof rule.json_pointer !== 'string' || !/^(?:\/(?:[^~]|~[01])*)*$/.test(rule.json_pointer) ||
      !categories.some(c => c === rule.category) || (rule.required !== undefined && typeof rule.required !== 'boolean');
  })) throw new ContributeError('INVALID_REDACTION', 'The local selection is not an array of distinct supported redaction rules.', 2, 'Review the private rules file produced by review-privacy --run, then pass it with --redactions.');
  const selected = rules as unknown as RedactionRule[];
  for (const rule of selected) {
    // Look for complete pointer components, independent of input order. A parent
    // replacement would otherwise hide its selected children from the exporter.
    const parts = rule.json_pointer.split('/');
    if (parts.length > 65) throw new ContributeError('INVALID_REDACTION', 'A pointer exceeds the supported evidence depth.', 2, 'Check the selected JSON pointer.');
    while (parts.length > 1) {
      parts.pop();
      if (seen.has(JSON.stringify([rule.artifact_id, rule.record_ordinal, parts.join('/')]))) {
        throw new ContributeError('INVALID_REDACTION', 'Overlapping parent and child redaction rules target one source record.', 2, 'Choose the whole private structure or its individual fields, then remove the overlapping rules.');
      }
    }
  }
  return selected;
}

export async function reviewPrivacy(options: { run?: string; package?: string; rulesOut?: string }) {
  if (Boolean(options.run) === Boolean(options.package) || (options.rulesOut && !options.run)) {
    throw new ContributeError('INVALID_ARGUMENT', 'Choose either a sealed run or a reviewed package. A new rules file must refer to original run records.', 2, 'Use --run before redaction. Use --package to inspect the actual export afterward.');
  }
  // Resolve the CLI's package reader only here. The publication path below
  // already has a verified bundle and never consults the private context audit.
  let bundle: LocalPackage | null = null;
  if (options.package) {
    const { readLocalPackage } = await import('../shared/package.js');
    bundle = await readLocalPackage(options.package);
  }
  const run = await getRun(bundle?.run_directory ?? options.run!);
  await verifyRunSeal(run);
  const { report, rules } = await scanPrivacy(run, bundle);
  const codex_context = await auditCodexContext(run);
  if (options.rulesOut) await writeFile(resolve(options.rulesOut), canonicalJson(rules), { flag:'wx', mode:0o600 });
  return { ...report, codex_context, suggested_rules_file:options.rulesOut ? resolve(options.rulesOut) : null };
}

/** Run on verified derivative bytes before either a remote preview or an upload. */
export async function assertPublicationPrivacy(run: RunState, bundle: ScanPackage): Promise<void> {
  const { report } = await scanPrivacy(run, bundle);
  if (report.publication_blockers.length) {
    throw new ContributeError('PRIVACY_REVIEW_REQUIRED', 'The proposed public evidence still includes private workstation, account or credential fields.', 3,
      'Run review-privacy against the original seal. Review its suggested rules and package into a fresh directory using --redactions. Keep the trial private if required evidence would be lost.',
      { publication_blockers: report.publication_blockers });
  }
}

async function scanPrivacy(run: RunState, bundle: ScanPackage | null) {
  const root = bundle?.export_directory ?? run.run_directory;
  const exported = bundle ? parseJsonStrict(await readBounded(await resolveWithin(root, 'export.json'), 16 * 1024**2)) as unknown as EvidenceExport : null;
  const files = exported ? [...exported.files, ...bundle!.artifacts.filter(a => a.id === 'redactions').map(a => ({ ...a, path: 'redactions.json' }))] : run.sealed_files;
  const norm = files.find(f => f.id === 'normalized');
  const evidence = norm ? parseRecord('normalized-evidence', await readBounded(await resolveWithin(root, norm.path), 16 * 1024**2)) : null;
  let localAccount: string | null = null;
  try { localAccount = userInfo().username; } catch { /* Some minimal hosts have no user database. */ }
  const rules: RedactionRule[] = [];
  const blockers: PrivacyBlocker[] = [];
  const inventory = [];
  for (const file of files) {
    const counts: Record<string, number> = {};
    let opaqueRecords = 0;
    const role = file.role, format = evidence?.sources.find(s => s.artifact_id === file.id)?.format;
    const structured = role === 'native-evidence' || role === 'recorder';
    const skillCalls = new Set<string>();
    const add = (ordinal: number, pointer: string, category: RedactionRule['category'], reason?: BlockerReason) => {
      counts[category] = (counts[category] ?? 0) + 1;
      if (rules.length >= 100_000) throw new ContributeError('PRIVACY_REVIEW_LIMIT', 'The scan exceeded its bounded number of findings.', 8, 'Inspect the sealed files locally before considering an export.');
      const target = { artifact_id:file.id, record_ordinal:ordinal, json_pointer:pointer };
      rules.push({ ...target, category });
      if (reason) blockers.push({ ...target, reason });
    };
    const path = await resolveWithin(root, file.path);
    if (structured) for await (const line of readNdjson(path, { includeRaw:true, maxLineBytes:run.limits.ndjson_line_bytes, maxTotalBytes:run.limits.native_export_bytes })) {
      if (line.kind === 'gap') {
        if (format?.endsWith(':stderr') && line.raw) {
          const text = line.raw.toString('utf8');
          if (redacted.test(text)) continue;
          if (evidenceNeedsPrivacyChange(text)) add(line.ordinal, '', 'secret', 'secret');
          else add(line.ordinal, '', homePath.test(text) ? 'home_path' : 'other');
        } else opaqueRecords++;
        continue;
      }
      const record = obj(line.value), payload = obj(record.payload);
      const worldSnapshot = [record.type, payload.type].some(type => type === 'world_state' || type === 'worldState');
      const call = typeof payload.call_id === 'string' ? payload.call_id : null;
      const args = typeof payload.arguments === 'string' ? payload.arguments : typeof payload.input === 'string' ? payload.input : '';
      if (call && (payload.type === 'function_call' || payload.type === 'custom_tool_call') && skillFile.test(args)) skillCalls.add(call);
      function visit(value: JsonValue, pointer: string, key: string, parent: Record<string,JsonValue>) {
        if (value === null || value === '' || typeof value === 'string' && redacted.test(value)) return;
        const privateMessage = (parent.role === 'system' || parent.role === 'developer') && (key === 'content' || key === 'text');
        const privateTools = payload.type === 'additional_tools' && key === 'tools';
        const privateGuidance = typeof value === 'string' && ambientText.test(value);
        const skillMaterial = (call && skillCalls.has(call) && ['output','arguments','input'].includes(key)) ||
          (key === 'aggregated_output' && skillFile.test(JSON.stringify(parent.command ?? '')));
        const workstation = privateMessage || privateTools || privateGuidance || skillMaterial ? 'private_instructions' : workstationField(key, pointer, worldSnapshot);
        if (workstation) {
          if (hasContent(value)) add(line.ordinal, pointer, 'unrelated', workstation);
          return; // Propose one whole structure, never a mixture of parent and child rules.
        }
        let category: RedactionRule['category'] | undefined;
        if (typeof value === 'object' && !Object.keys(value).length) return;
        if (accountField.test(key)) category = 'account';
        else if (pointer.startsWith('/payload/') && record.type === 'session_meta' && ['cwd','git','originator','source'].includes(key)) category = 'unrelated';
        else if (record.type === 'turn_context' && key === 'cwd') category = 'unrelated';
        else if (['reasoning','Reasoning'].includes(String(parent.type)) && ['raw_content','summary_text','summary'].includes(key)) category = 'unrelated';
        else if (privateContext.has(key)) category = 'unrelated';
        else if (typeof value === 'string') {
          if (skillFile.test(value)) category = 'unrelated';
          else if (homePath.test(value) || value.includes(run.workspace) || value.includes(run.run_directory)) category = 'home_path';
          else if (localAccount && localAccount.length >= 3 && ['aggregated_output','output','text'].includes(key) && value.split(/[^a-zA-Z0-9_.-]+/).includes(localAccount)) category = 'account';
          else if (evidenceNeedsPrivacyChange(value) || /^(?:api[_-]?key|access[_-]?token|refresh[_-]?token|authorization|password|private[_-]?key)$/i.test(key)) category = 'secret';
        }
        if (category) {
          if (!hasContent(value)) return;
          let reason: BlockerReason | undefined;
          if (category === 'secret') reason = 'secret';
          if (category === 'account' && accountField.test(key)) reason = 'account_identifier';
          add(line.ordinal, pointer, category, reason);
          return;
        }
        if (Array.isArray(value)) value.forEach((v, i) => visit(v, pointer + '/' + i, String(i), {}));
        else if (typeof value === 'object') for (const [k,v] of Object.entries(value)) visit(v, pointer + '/' + escapePointer(k), k, value);
      }
      visit(line.value, '', '', {});
    }
    inventory.push({ id:file.id, role, name:file.name, path:file.path, size_bytes:file.size_bytes, sha256:file.sha256,
      scan:structured ? 'native-record-markers' : 'manual-file-review', marker_counts:counts, opaque_records:opaqueRecords });
  }
  const report = { run_id:run.run_id, destination:bundle?.project.repository ?? null, local_root:root, files:inventory,
    source:bundle ? 'package-export' : 'sealed-originals', marker_findings:rules.length,
    required_evidence_redacted:exported?.redaction_manifest.required_evidence_redacted ?? null,
    redaction_changes:exported?.redaction_manifest.files.reduce((sum,f) => sum + f.changes.length, 0) ?? null,
    publication_blockers:blockers,
    review_required:'Open every listed file locally. Marker counts are incomplete. Check tool calls and results for personal instructions or skill reads, disclose any use, and review generated files and opaque records. Removing required evidence creates an admission gap.' };
  return { report, rules };
}
