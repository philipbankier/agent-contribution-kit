import { writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { userInfo } from 'node:os';
import { parseJsonStrict, parseRecord, canonicalJson } from '../contracts/index.js';
import type { JsonValue } from '../contracts/types.js';
import { getRun } from '../core/state.js';
import { verifyRunSeal } from '../core/seal.js';
import { readBounded, resolveWithin } from '../shared/io.js';
import { readLocalPackage } from '../shared/package.js';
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
  return rules as unknown as RedactionRule[];
}

export async function reviewPrivacy(options: { run?: string; package?: string; rulesOut?: string }) {
  if (Boolean(options.run) === Boolean(options.package) || (options.rulesOut && !options.run)) {
    throw new ContributeError('INVALID_ARGUMENT', 'Choose either a sealed run or a reviewed package. A new rules file must refer to original run records.', 2, 'Use --run before redaction. Use --package to inspect the actual export afterward.');
  }
  const bundle = options.package ? await readLocalPackage(options.package) : null;
  const run = await getRun(bundle?.run_directory ?? options.run!);
  await verifyRunSeal(run);
  const root = bundle?.export_directory ?? run.run_directory;
  const exported = bundle ? parseJsonStrict(await readBounded(await resolveWithin(root, 'export.json'), 16 * 1024**2)) as unknown as EvidenceExport : null;
  const files = exported ? [...exported.files, ...bundle!.artifacts.filter(a => a.id === 'redactions').map(a => ({ ...a, path: 'redactions.json' }))] : run.sealed_files;
  const norm = files.find(f => f.id === 'normalized');
  const evidence = norm ? parseRecord('normalized-evidence', await readBounded(await resolveWithin(root, norm.path), 16 * 1024**2)) : null;
  let localAccount: string | null = null;
  try { localAccount = userInfo().username; } catch { /* Some minimal hosts have no user database. */ }
  const rules: RedactionRule[] = [];
  const inventory = [];
  for (const file of files) {
    const counts: Record<string, number> = {};
    let opaqueRecords = 0;
    const role = file.role, format = evidence?.sources.find(s => s.artifact_id === file.id)?.format;
    const structured = role === 'native-evidence' || role === 'recorder';
    const skillCalls = new Set<string>();
    const add = (ordinal: number, pointer: string, category: RedactionRule['category']) => {
      counts[category] = (counts[category] ?? 0) + 1;
      if (rules.length >= 100_000) throw new ContributeError('PRIVACY_REVIEW_LIMIT', 'The scan exceeded its bounded number of findings.', 8, 'Inspect the sealed files locally before considering an export.');
      rules.push({ artifact_id:file.id, record_ordinal:ordinal, json_pointer:pointer, category });
    };
    const path = await resolveWithin(root, file.path);
    if (structured) for await (const line of readNdjson(path, { includeRaw:true, maxLineBytes:run.limits.ndjson_line_bytes, maxTotalBytes:run.limits.native_export_bytes })) {
      if (line.kind === 'gap') {
        if (format?.endsWith(':stderr') && line.raw) {
          const text = line.raw.toString('utf8');
          if (!/^(?:\[REDACTED:[a-z_]+\]\s*)+$/.test(text)) add(line.ordinal, '', homePath.test(text) ? 'home_path' : evidenceNeedsPrivacyChange(text) ? 'secret' : 'other');
        } else opaqueRecords++;
        continue;
      }
      const record = obj(line.value), payload = obj(record.payload);
      const call = typeof payload.call_id === 'string' ? payload.call_id : null;
      const args = typeof payload.arguments === 'string' ? payload.arguments : typeof payload.input === 'string' ? payload.input : '';
      if (call && (payload.type === 'function_call' || payload.type === 'custom_tool_call') && skillFile.test(args)) skillCalls.add(call);
      function visit(value: JsonValue, pointer: string, key: string, parent: Record<string,JsonValue>) {
        if (value === null || value === '' || typeof value === 'string' && /^\[REDACTED:[a-z_]+\]$/.test(value)) return;
        let category: RedactionRule['category'] | undefined;
        if (typeof value === 'object' && !Object.keys(value).length) return;
        if (accountField.test(key)) category = 'account';
        else if (pointer.startsWith('/payload/') && record.type === 'session_meta' && ['cwd','git','originator','source'].includes(key)) category = 'unrelated';
        else if (record.type === 'turn_context' && key === 'cwd' || payload.type === 'additional_tools' && key === 'tools') category = 'unrelated';
        else if (['reasoning','Reasoning'].includes(String(parent.type)) && ['raw_content','summary_text','summary'].includes(key)) category = 'unrelated';
        else if (privateContext.has(key) || ['system','developer'].includes(String(parent.role)) && ['content','text'].includes(key)) category = 'unrelated';
        else if (call && skillCalls.has(call) && (key === 'output' || key === 'arguments' || key === 'input')) category = 'unrelated';
        else if (key === 'aggregated_output' && skillFile.test(JSON.stringify(parent.command ?? ''))) category = 'unrelated';
        else if (typeof value === 'string') {
          if (ambientText.test(value) || skillFile.test(value)) category = 'unrelated';
          else if (homePath.test(value) || value.includes(run.workspace) || value.includes(run.run_directory)) category = 'home_path';
          else if (localAccount && localAccount.length >= 3 && ['aggregated_output','output','text'].includes(key) && value.split(/[^a-zA-Z0-9_.-]+/).includes(localAccount)) category = 'account';
          else if (evidenceNeedsPrivacyChange(value) || /^(?:api[_-]?key|access[_-]?token|refresh[_-]?token|authorization|password|private[_-]?key)$/i.test(key)) category = 'secret';
        }
        if (category) { add(line.ordinal, pointer, category); return; }
        if (Array.isArray(value)) value.forEach((v, i) => visit(v, pointer + '/' + i, String(i), {}));
        else if (typeof value === 'object') for (const [k,v] of Object.entries(value)) visit(v, pointer + '/' + escapePointer(k), k, value);
      }
      visit(line.value, '', '', {});
    }
    inventory.push({ id:file.id, role, name:file.name, path:file.path, size_bytes:file.size_bytes, sha256:file.sha256,
      scan:structured ? 'native-record-markers' : 'manual-file-review', marker_counts:counts, opaque_records:opaqueRecords });
  }
  if (options.rulesOut) await writeFile(resolve(options.rulesOut), canonicalJson(rules), { flag:'wx', mode:0o600 });
  return { run_id:run.run_id, destination:bundle?.project.repository ?? null, local_root:root, files:inventory,
    source:bundle ? 'package-export' : 'sealed-originals', marker_findings:rules.length,
    required_evidence_redacted:exported?.redaction_manifest.required_evidence_redacted ?? null,
    redaction_changes:exported?.redaction_manifest.files.reduce((sum,f) => sum + f.changes.length, 0) ?? null,
    suggested_rules_file:options.rulesOut ? resolve(options.rulesOut) : null,
    review_required:'Open every listed file locally. Marker counts are incomplete. Check tool calls and results for personal instructions or skill reads, disclose any use, and review generated files and opaque records. Removing required evidence creates an admission gap.' };
}
