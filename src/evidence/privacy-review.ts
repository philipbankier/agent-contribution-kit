import { writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { parseRecord, canonicalJson, sha256Bytes } from '../contracts/index.js';
import type { JsonValue } from '../contracts/types.js';
import { getRun } from '../core/state.js';
import { verifyRunSeal } from '../core/seal.js';
import { readBounded, readJson, resolveWithin } from '../shared/io.js';
import type { LocalPackage } from '../shared/package.js';
import type { RunState } from '../core/types.js';
import { isPublicTool, observedUsage } from './usage.js';
import { auditCodexContext } from './codex-context.js';
import { ContributeError } from '../shared/errors.js';
import { accountNames, emailAddress, evidenceNeedsPrivacyChange, hasHomePath, localGuidance, maskGuidance, sensitiveEnv, type EvidenceExport, type RedactionRule } from './export.js';
import { readNdjson } from './ndjson.js';

const categories = ['secret', 'account', 'home_path', 'unrelated', 'other'] as const;
// Mounted workspaces and local tools can live outside a user's home. Match local
// path boundaries, not a path component inside an upstream HTTPS URL.
const localMountPath = /(?<![a-z0-9./])\/(?:mnt|media|srv|opt|tmp|private|var)\/[^\s]/i;
const skillFile = /(?:^|[\\/])SKILL\.md\b/i;
const ambientText = /<user_instructions>|<environment_context>|<app-context>|<skills_instructions>|# AGENTS\.md instructions|<developer_instructions>/i;
// Direct quotes and copied instruction blocks still withhold the whole field, including closing fields.
const instructionMaterial = /<(?:INSTRUCTIONS|system-reminder)>|(?:SKILL|CLAUDE(?:\.local)?|AGENTS(?:\.override)?)\.md(?:[`"']?\s*(?:says?|states?|instructs?|requires?|contains?)\b|[`"']?\s*(?:(?:contents?|rules?|instructions?)\s*)?[:=]\s*(?:\n|[>"'`]))/i;
const privateCatalog = new Set(['tools','skills','agents','slash_commands','mcp_servers','plugins','mcpServers','dynamic_tools','tool_definitions','installed_plugins','active_plugins','user_instructions','memory','plugin_metadata','customInstructions','instructions','permission_suggestions','permissions','permission_denials','systemPrompt','system_prompt']);
const accountField = /^(?:creator_(?:user|account)_id|account_id|user_email|email_address)$/i;
const privateContext = new Set(['base_instructions','developer_instructions','system_instructions','internal_chat_message_metadata_passthrough','runtime_workspace_roots','turn_attribution','disabled_plugin_ids','rate_limits','permission_profile','sandbox_policy','file_system_sandbox_policy','collaboration_mode','encrypted_content','reasoning_content','cyber_access_program']);
/** The fields a Claude trial needs from each transcript, live log and hook record. Around the task, Claude Code also
 * writes attached context, hook output, request copies, account links and the names of skills, plugins and
 * connectors, in kinds that change between versions. Every other record, message and content kind stays private,
 * including kinds this version does not know. */
const claudeFields = new Set(['type','subtype','uuid','parentUuid','sessionId','session_id','agentId','timestamp','received_at','version','claude_code_version',
  'entrypoint','requestId','request_id','promptId','parent_tool_use_id','sourceToolAssistantUUID','leafUuid','hook_id','hook_event','outcome','operation',
  'model','effort','permissionMode','promptSource','cwd','background']);
const claudeTurnFields = new Set([...claudeFields, 'message', 'toolUseResult']);
const claudeResultFields = new Set([...claudeFields, 'is_error', 'result', 'stop_reason', 'terminal_reason', 'usage', 'modelUsage', 'fast_mode_state']);
const claudeHookFields = new Set(['hook_event_name','session_id','prompt_id','agent_id','permission_mode','cwd','model','effort','source','reason','prompt',
  'tool_name','tool_input','tool_use_id','last_assistant_message']);
const claudeMessageFields = new Set(['id','type','role','model','content','stop_reason','stop_sequence','usage']);
const claudeContent = new Set(['text','thinking','redacted_thinking','tool_use','tool_result']);
const claudeBlockFields = new Set(['type','id','text','name','input','caller','tool_use_id','content']);
const attachmentFields = new Set(['type','hookEvent','toolUseID']);
/** Fields of any client that hold prose, output or commands, where the account name can appear as a word. */
const freeText = new Set(['text','message','last_agent_message','last_assistant_message','result','content','output','aggregated_output','prompt','command','description','query']);
/** Built-in tools whose input names the person's own skills or connectors. */
const setupTools = new Set(['Skill','ToolSearch','ListMcpResourcesTool','ReadMcpResourceTool']);
const builtInAgents = new Set(['general-purpose','Explore','Plan','claude','claude-code-guide','statusline-setup','output-style-setup','fork','worker']);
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
  const rules = await readJson(resolve(path), 16 * 1024 * 1024);
  const seen = new Set<string>();
  if (!Array.isArray(rules) || rules.length > 100_000 || rules.some(item => {
    const rule = obj(item), id = JSON.stringify([rule.artifact_id, rule.record_ordinal, rule.json_pointer]);
    if (seen.has(id)) return true;
    seen.add(id);
    return Object.keys(rule).some(k => !['artifact_id','record_ordinal','json_pointer','category','required','mask'].includes(k)) ||
      typeof rule.artifact_id !== 'string' || !Number.isSafeInteger(rule.record_ordinal) || Number(rule.record_ordinal) < 0 ||
      typeof rule.json_pointer !== 'string' || !/^(?:\/(?:[^~]|~[01])*)*$/.test(rule.json_pointer) ||
      !categories.some(c => c === rule.category) || [rule.required, rule.mask].some(flag => flag !== undefined && typeof flag !== 'boolean');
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

/** Select deterministic redactions privately before constructing the one publication preview.
 * This is not publication approval: the caller must still verify and show the exact exported bytes.
 * Only pointers and categories leave this helper; private instruction values stay in the sealed files. */
export async function suggestPrivacyRedactions(runDirectory: string): Promise<RedactionRule[]> {
  const run = await getRun(runDirectory);
  await verifyRunSeal(run);
  return (await scanPrivacy(run, null)).rules;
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
  const usage = bundle?.usage ?? await observedUsage(run);
  const shared_skills = (bundle?.artifacts ?? []).filter(file => file.role === 'shared-skill').map(({ id, size_bytes, sha256 }) => ({ id, size_bytes, sha256 }));
  return { ...report, codex_context, usage, shared_skills, suggested_rules_file:options.rulesOut ? resolve(options.rulesOut) : null };
}

/** Run on verified derivative bytes before either a remote preview or an upload. */
export async function assertPublicationPrivacy(run: RunState, bundle: ScanPackage): Promise<void> {
  const { report } = await scanPrivacy(run, bundle);
  if (report.publication_blockers.length) {
    throw new ContributeError('PRIVACY_REVIEW_REQUIRED', 'The proposed public evidence still includes private workstation, account or credential fields.', 3,
      'Prepare a fresh local package with the suggested redactions, then review its publication preview. Withheld execution proof must remain disclosed as missing evidence.',
      { publication_blockers: report.publication_blockers });
  }
}

async function scanPrivacy(run: RunState, bundle: ScanPackage | null, originalScan = false) {
  const root = bundle?.export_directory ?? run.run_directory;
  const exported = bundle ? await readJson(await resolveWithin(root, 'export.json'), 16 * 1024**2) as unknown as EvidenceExport : null;
  const participation = Boolean(run.task.extensions?.participation);
  // Claude Code loads the person's own setup for every task, including older ones without this extension.
  const claudeRun = run.capabilities.client === 'claude-code', detailed = participation || claudeRun;
  const files = exported ? [...exported.files, ...bundle!.artifacts.filter(a => a.id === 'redactions' || (participation && a.role === 'shared-skill')).map(a => ({ ...a, path: a.id === 'redactions' ? 'redactions.json' : a.name }))] : run.sealed_files;
  const norm = files.find(f => f.id === 'normalized');
  const evidence = norm ? parseRecord('normalized-evidence', await readBounded(await resolveWithin(root, norm.path), 16 * 1024**2)) : null;
  const names = accountNames();
  const protocol = obj(run.task.extensions?.participation);
  const publicText = (value: JsonValue) => typeof value === 'string' &&
    (sha256Bytes(value) === run.seed_sha256 || value === protocol.desktop_reply || value === protocol.desktop_background);
  const rules: RedactionRule[] = [];
  const blockers: PrivacyBlocker[] = [];
  const inventory = [];
  for (const file of files) {
    const counts: Record<string, number> = {};
    let opaqueRecords = 0;
    const role = file.role, format = evidence?.sources.find(s => s.artifact_id === file.id)?.format;
    const structured = role === 'native-evidence' || role === 'recorder';
    const skillCalls = new Set<string>(), childCalls = new Set<string>();
    const privacy = detailed && role === 'native-evidence';
    const claude = claudeRun && role === 'native-evidence';
    const closing = [evidence?.observations.response, evidence?.observations.terminal].filter(r => r?.artifact_sha256 === file.sha256);
    const add = (ordinal: number, pointer: string, category: RedactionRule['category'], reason?: BlockerReason, passage = false) => {
      counts[category] = (counts[category] ?? 0) + 1;
      if (rules.length >= 100_000) throw new ContributeError('PRIVACY_REVIEW_LIMIT', 'The scan exceeded its bounded number of findings.', 8, 'Inspect the sealed files locally before considering an export.');
      const target = { artifact_id:file.id, record_ordinal:ordinal, json_pointer:pointer };
      const mask = (category === 'home_path' || category === 'account' || passage) && closing.some(r => r!.record_ordinal === ordinal && (pointer + '/').startsWith(r!.json_pointer + '/'));
      rules.push({ ...target, category, ...(mask ? { mask } : {}) });
      if (reason) blockers.push({ ...target, reason });
    };
    // A native map can use a filename, account or connector as a JSON key. Never
    // name that key in a rule: the public redaction manifest would disclose it.
    // Select its containing object before descending, keeping surrounding event IDs.
    const privateKey = (key: string): { category: RedactionRule['category']; reason: BlockerReason } | null => {
      if (evidenceNeedsPrivacyChange(key) || sensitiveEnv.test(key)) return { category: 'secret', reason: 'secret' };
      if (emailAddress.test(key)) return { category: 'account', reason: 'account_identifier' };
      if (hasHomePath(key) || key.includes(run.workspace) || key.includes(run.run_directory) ||
          /^(?:[\\/]|[a-z]:[\\/]|~[\\/]|(?:file|smb|afp|nfs|cifs|sftp|ssh):\/\/)/i.test(key))
        return { category: 'home_path', reason: 'workstation_state' };
      if (/^(?:mcp__|plugin:\/\/|app:\/\/)/i.test(key)) return { category: 'unrelated', reason: 'private_instructions' };
      return null;
    };
    const path = await resolveWithin(root, file.path);
    if (structured) for await (const line of readNdjson(path, { includeRaw:true, maxLineBytes:run.limits.ndjson_line_bytes, maxTotalBytes:run.limits.native_export_bytes })) {
      if (line.kind === 'gap') {
        if (format?.endsWith(':stderr') && line.raw) {
          const text = line.raw.toString('utf8');
          if (redacted.test(text)) continue;
          if (evidenceNeedsPrivacyChange(text)) add(line.ordinal, '', 'secret', 'secret');
          else add(line.ordinal, '', hasHomePath(text) ? 'home_path' : 'other', privacy ? 'workstation_state' : undefined);
        } else opaqueRecords++;
        continue;
      }
      const record = obj(line.value), payload = obj(record.payload);
      const worldSnapshot = [record.type, payload.type].some(type => type === 'world_state' || type === 'worldState');
      const call = typeof payload.call_id === 'string' ? payload.call_id : null;
      const args = typeof payload.arguments === 'string' ? payload.arguments : typeof payload.input === 'string' ? payload.input : '';
      const privateCall = (name: JsonValue | undefined, input: JsonValue | undefined) =>
        (typeof name === 'string' && (setupTools.has(name) || !isPublicTool(name))) || localGuidance.test(JSON.stringify(input ?? ''));
      if (call && (payload.type === 'function_call' || payload.type === 'custom_tool_call') &&
          (skillFile.test(args) || (privacy && privateCall(payload.name, args)))) skillCalls.add(call);
      if (call && (payload.name === 'spawn_agent' || payload.name === 'collaboration.spawn_agent')) childCalls.add(call);
      const message = obj(record.message);
      if (claude && record.type === 'assistant' && Array.isArray(message.content)) for (const value of message.content) {
        const part = obj(value);
        if (part.type === 'tool_use' && typeof part.id === 'string' && privateCall(part.name, part.input)) skillCalls.add(part.id);
      }
      const privateResult = claude && Array.isArray(message.content) && message.content.some(value => {
        const part = obj(value);
        return part.type === 'tool_result' && typeof part.tool_use_id === 'string' && skillCalls.has(part.tool_use_id);
      });
      const hook = format?.endsWith(':hooks') ? payload : record;
      const privateHook = privacy && typeof hook.tool_name === 'string' && privateCall(hook.tool_name, hook.tool_input);
      const closes = (pointer: string) => closing.some(r => r!.record_ordinal === line.ordinal && (pointer + '/').startsWith(r!.json_pointer + '/'));
      function hidePrivateKeys(fields: Record<string,JsonValue>, pointer: string): boolean {
        const found = Object.keys(fields).map(privateKey).find(value => value !== null);
        if (!found) return false;
        add(line.ordinal, pointer, found.category, found.reason);
        return true;
      }
      function visit(value: JsonValue, pointer: string, key: string, parent: Record<string,JsonValue>) {
        if (value !== null && typeof value === 'object' && !Array.isArray(value) && hidePrivateKeys(value, pointer)) return;
        if (value === null || value === '' || typeof value === 'string' && redacted.test(value)) return;
        if (['text','message','content','prompt','background'].includes(key) && publicText(value)) return;
        if (claude && pointer === '/toolUseResult' && typeof value === 'object' && !Array.isArray(value)) {
          const answers = obj(value.answers);
          if (Object.keys(value).length === 1 && Object.keys(answers).length && typeof protocol.desktop_reply === 'string' &&
              Object.entries(answers).every(([name,answer],i) => name === '[REDACTED:unrelated]#' + i && answer === protocol.desktop_reply)) return;
        }
        if (privacy && key === 'cwd' && typeof value === 'string') {
          if (value !== '[REDACTED:home_path]/' + run.run_id) add(line.ordinal, pointer, 'home_path', 'workstation_state');
          return;
        }
        // Keep every user text block, session ID, tool ID and ordering witness intact.
        // Only mask private tool arguments, responses and duplicate metadata.
        const toolBlock = parent.type === 'tool_use' || parent.type === 'function_call' || parent.type === 'custom_tool_call';
        const privateName = privacy && ((key === 'name' && toolBlock) || key === 'tool_name') &&
          typeof value === 'string' && !isPublicTool(value);
        const privateInput = claude && parent.type === 'tool_use' && key === 'input' && privateCall(parent.name, value);
        // Output can be a nested text block, indirect shell read, a multiline script's
        // result, or a duplicate carried by hooks. Its content need not mention the
        // source file at all. Preserve IDs and tool-result structure, not these bytes.
        const privateOutput = privacy && (
          (claude && ((parent.type === 'tool_result' && key === 'content') ||
            ['toolUseResult','tool_use_result'].includes(key) || (privateResult && key === 'result'))) ||
          (format?.endsWith(':hooks') && ['tool_response','tool_result'].includes(key)) ||
          (run.capabilities.client === 'codex' && (
            (['function_call_output','custom_tool_call_output'].includes(String(parent.type)) &&
              key === 'output' && !(call && childCalls.has(call))) ||
            ['aggregated_output','stdout','stderr','formatted_output'].includes(key) ||
            (['exec_command_end','command_execution','CommandExecution'].includes(String(parent.type)) && key === 'output'))));
        const privateMetadata = privacy && (privateCatalog.has(key) || ['gitBranch','userType','account','organization','userId','email','apiKeySource',
          'projectPath','transcript_path','transcriptPath','agent_transcript_path','projectDirectory','assistantSettings','thinking','signature',
          'customTitle','summary','lastPrompt','fileHistorySnapshot','snapshot','mcp_server','server_name'].includes(key) ||
          (parent.type === 'mcp_tool_call' && ['server','tool','arguments','result','error'].includes(key)) ||
          (privateHook && ['tool_input','tool_response','tool_result'].includes(key)) ||
          (parent.type === 'command_execution' && ['command','aggregated_output'].includes(key) && localGuidance.test(JSON.stringify(parent.command ?? ''))) ||
          (key === 'aggregated_output' && localGuidance.test(JSON.stringify(parent.command ?? ''))) ||
          (claude && key === 'subagent_type' && typeof value === 'string' && !builtInAgents.has(value)) ||
          (typeof value === 'string' && localGuidance.test(value) && !(closes(pointer) && !instructionMaterial.test(value) && maskGuidance(value) === value) && (claude || (key !== 'prompt' && parent.role !== 'user' && record.type !== 'user'))));
        if (privateInput || privateName || privateOutput || privateMetadata) {
          if (hasContent(value)) add(line.ordinal, pointer, 'unrelated', 'private_instructions', typeof value === 'string' && localGuidance.test(value) && !instructionMaterial.test(value) && !ambientText.test(value));
          return;
        }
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
        if (privacy && /^(?:[A-Za-z0-9_]+_)?(?:access_token|auth_token|api_key|oauth_token|private_key|client_secret|password)$/i.test(key)) category = 'secret';
        else if (accountField.test(key)) category = 'account';
        else if (pointer.startsWith('/payload/') && record.type === 'session_meta' && ['cwd','git','originator','source'].includes(key)) category = 'unrelated';
        else if (record.type === 'turn_context' && key === 'cwd') category = 'unrelated';
        else if (['reasoning','Reasoning'].includes(String(parent.type)) && ['raw_content','summary_text','summary'].includes(key)) category = 'unrelated';
        else if (privateContext.has(key)) category = 'unrelated';
        else if (typeof value === 'string') {
          if (privacy && (sensitiveEnv.test(value) || evidenceNeedsPrivacyChange(value))) category = 'secret';
          else if (privacy && emailAddress.test(value)) category = 'account';
          else if (skillFile.test(value) && !freeText.has(key)) category = 'unrelated';
          else if (hasHomePath(value) || localMountPath.test(value) || value.includes(run.workspace) || value.includes(run.run_directory)) category = 'home_path';
          else if (freeText.has(key) && value.search(names) !== -1 && !publicText(value)) category = 'account';
          else if (evidenceNeedsPrivacyChange(value) || /^(?:api[_-]?key|access[_-]?token|refresh[_-]?token|authorization|password|private[_-]?key)$/i.test(key)) category = 'secret';
        }
        if (category) {
          if (!hasContent(value)) return;
          let reason: BlockerReason | undefined;
          if (category === 'secret') reason = 'secret';
          if (category === 'account' && (privacy || accountField.test(key))) reason = 'account_identifier';
          if (privacy && category === 'home_path') reason = 'workstation_state';
          add(line.ordinal, pointer, category, reason);
          return;
        }
        if (Array.isArray(value)) value.forEach((v, i) => visit(v, pointer + '/' + i, String(i), {}));
        else if (typeof value === 'object') for (const [k,v] of Object.entries(value)) visit(v, pointer + '/' + escapePointer(k), k, value);
      }
      // A skill, hook, summary or notice that Claude Code adds as a user turn keeps its place, not its text.
      const origin = obj(record.origin).kind;
      const injected = record.type === 'user' && ((origin !== undefined && origin !== 'human') ||
        [record.isMeta, record.isSynthetic, record.isCompactSummary, record.isVisibleInTranscriptOnly].includes(true));
      /** Numbers, flags, public task text and the "{}" of a hook with nothing to say are not private. */
      function hide(value: JsonValue, pointer: string) {
        if (typeof value === 'string' ? hasContent(value) && value.trim() !== '{}' && !publicText(value) : value !== null && typeof value === 'object' && Object.keys(value).length)
          add(line.ordinal, pointer, 'unrelated', 'private_instructions');
      }
      /** Check the listed fields and hide every other one. */
      function visitListed(fields: Record<string,JsonValue>, pointer: string, listed: Set<string>) {
        if (hidePrivateKeys(fields, pointer)) return;
        const event = fields.hook_event ?? fields.hookEvent;
        for (const [k,v] of Object.entries(fields)) {
          const at = pointer + '/' + escapePointer(k), nested = obj(v) === v ? obj(v) : null;
          if (nested && at === '/attachment') visitListed(nested, at, attachmentFields);
          else if (nested && at === '/payload' && format?.endsWith(':hooks')) visitListed(nested, at, claudeHookFields);
          else if (nested && at === '/message' && listed.has(k)) visitListed(nested, at, claudeMessageFields);
          else if (nested && at === '/payload/effort') visitListed(nested, at, new Set(['level']));
          else if (at === '/message/content' && Array.isArray(v)) {
            // Keep a list a list: evidence checks read a plain string here as the first prompt. Text beside a
            // tool result is added by Claude Code too, because nobody types in the middle of a tool call.
            const result = v.some(part => obj(part).type === 'tool_result');
            v.forEach((part, i) => {
              const block = obj(part), kind = String(block.type);
              if (injected || !claudeContent.has(kind) || (result && kind === 'text')) hide(part, at + '/' + i);
              else visitListed(block, at + '/' + i, claudeBlockFields);
            });
          }
          // "PreToolUse:Bash" says no more than the event and a built-in tool.
          else if ((k === 'hook_name' || k === 'hookName') && typeof v === 'string' && typeof event === 'string' &&
            (v === event || (v.startsWith(event + ':') && isPublicTool(v.slice(event.length + 1))))) continue;
          else if (listed.has(k) && !(injected && at === '/message/content')) visit(v, at, k, fields);
          else hide(v, at);
        }
      }
      if (!claude) visit(line.value, '', '', {});
      else if (record !== line.value) hide(line.value, '');
      else visitListed(record, '', record.type === 'result' ? claudeResultFields : record.type === 'user' || record.type === 'assistant' ? claudeTurnFields : claudeFields);
    }
    inventory.push({ id:file.id, role, name:file.name, path:file.path, size_bytes:file.size_bytes, sha256:file.sha256,
      scan:structured ? 'native-record-markers' : 'manual-file-review', marker_counts:counts, opaque_records:opaqueRecords });
  }
  if (!originalScan && detailed && exported && bundle) {
    // Masking a call's name or arguments can make its result look harmless on
    // a second scan. Require coverage for the original findings as well. Never
    // disclose the original values or paths, even when reporting a missing rule.
    const original: { report: { publication_blockers: PrivacyBlocker[] } } = await scanPrivacy(run, null, true);
    const changed = new Set<string>();
    for (const file of exported.redaction_manifest.files) for (const change of file.changes)
      changed.add(JSON.stringify([file.artifact_id, change.record_ordinal, change.json_pointer]));
    const identified = new Set(blockers.map(item => JSON.stringify([item.artifact_id, item.record_ordinal, item.json_pointer])));
    for (const item of original.report.publication_blockers) {
      const identity = (pointer: string) => JSON.stringify([item.artifact_id, item.record_ordinal, pointer]);
      if (identified.has(identity(item.json_pointer))) continue;
      let pointer = item.json_pointer;
      while (pointer && !changed.has(identity(pointer))) pointer = pointer.slice(0, pointer.lastIndexOf('/'));
      if (!changed.has(identity(pointer))) blockers.push(item);
    }
  }
  const report = { run_id:run.run_id, destination:bundle?.project.repository ?? null, local_root:root, files:inventory,
    source:bundle ? 'package-export' : 'sealed-originals', marker_findings:rules.length,
    required_evidence_redacted:exported?.redaction_manifest.required_evidence_redacted ?? null,
    redaction_changes:exported?.redaction_manifest.files.reduce((sum,f) => sum + f.changes.length, 0) ?? null,
    publication_blockers:blockers,
    review_required:'Review the proposed public files before approving submission. Automated scans cannot identify every private detail: check generated files, opaque records and any quoted private context. Withheld execution proof is disclosed separately from the task outcome.' };
  return { report, rules };
}
