import { basename, dirname, relative, resolve } from 'node:path';
import { parseJsonStrict, parseRecord, sha256Bytes, type JsonObject, type JsonValue } from '../contracts/index.js';
import { hashFile } from '../core/files.js';
import { validateEvidenceInventory } from '../core/inventory.js';
import { verifyRunSeal } from '../core/seal.js';
import type { RunState } from '../core/types.js';
import { readBounded, resolveWithin } from '../shared/io.js';
import { readNdjson } from './ndjson.js';

function emptyCounts() {
  return {
    transcripts: 0, incomplete_sources: 0, missing_session_transcripts: 0, opaque_records: 0,
    host_plugin_skills_listed: 0, other_non_task_skills_listed: 0, task_skills_listed: 0,
    local_instruction_blocks: 0, task_instruction_blocks: 0,
    skill_read_attempts: 0, confirmed_skill_reads: 0, host_plugin_skill_read_attempts: 0, confirmed_host_plugin_skill_reads: 0,
    task_skill_read_attempts: 0, confirmed_task_skill_reads: 0,
    instruction_read_attempts: 0, confirmed_instruction_reads: 0,
    task_instruction_read_attempts: 0, confirmed_task_instruction_reads: 0,
  };
}
type Counts = ReturnType<typeof emptyCounts>;
export interface CodexContextAudit {
  status: 'not_applicable' | 'unavailable' | 'review_required' | 'no_indicators_observed';
  source: 'sealed' | 'captured' | 'none';
  counts: Counts;
  findings: string[];
}

const indexLimit = 16 * 1024 * 1024;
const object = (value: JsonValue | undefined): JsonObject =>
  value && typeof value === 'object' && !Array.isArray(value) ? value : {};
const text = (value: JsonValue | undefined) => typeof value === 'string' ? value : '';
const plugin = (path: string) => /[/\\](?:\.codex[/\\]plugins|plugins[/\\]cache)[/\\]/i.test(path);
const skill = (path: string) => /(?:^|[/\\])SKILL\.md$/i.test(path);
const instruction = (path: string) => /(?:^|[/\\])AGENTS(?:\.override)?\.md$/i.test(path);

/** Limit the scan to the collector's indexed Codex transcripts. No account history or live workspace reads. */
async function* transcripts(run: RunState, counts: Counts) {
  const readIndex = async (path: string) => readBounded(await resolveWithin(run.run_directory, path), indexLimit);
  if (run.sealed_at) {
    await verifyRunSeal(run);
    const normalized = run.sealed_files.find(file => file.id === 'normalized' && file.role === 'normalized-evidence');
    if (!normalized) return;
    const evidence = parseRecord('normalized-evidence', await readIndex(normalized.path));
    if (evidence.run_id !== run.run_id) return;
    const transcriptIds = new Set(evidence.sources.filter(item => item.format === 'codex:transcript').map(item => item.id));
    counts.missing_session_transcripts += evidence.sessions.filter(session => !session.source_ids.some(id => transcriptIds.has(id))).length;
    for (const source of evidence.sources.filter(item => item.format === 'codex:transcript')) {
      const file = run.sealed_files.find(item => item.id === source.artifact_id && item.role === 'native-evidence');
      if (!file || source.sha256 !== file.sha256) { counts.incomplete_sources++; continue; }
      if (!source.complete) counts.incomplete_sources++;
      yield await resolveWithin(run.run_directory, file.path);
    }
    return;
  }
  for (const segment of run.segments) {
    if (!segment.inventory_path || !segment.normalized_path) { counts.incomplete_sources++; continue; }
    const evidence = parseRecord('normalized-evidence', await readIndex(segment.normalized_path));
    const inventory = validateEvidenceInventory(parseJsonStrict(await readIndex(segment.inventory_path), { maxBytes: indexLimit }),
      evidence, { runDirectory: run.run_directory, runId: run.run_id, segmentId: segment.id });
    const captured = inventory.sources.filter(item => item.format === 'codex:transcript');
    const transcriptIds = new Set(captured.map(item => item.id));
    counts.missing_session_transcripts += inventory.sessions.filter(session => !session.source_ids.some(id => transcriptIds.has(id))).length;
    for (const source of captured) {
      const path = await resolveWithin(run.run_directory, relative(run.run_directory, source.path).replaceAll('\\', '/'));
      if ((await hashFile(path, run.limits.native_export_bytes)).sha256 !== source.sha256) { counts.incomplete_sources++; continue; }
      if (!source.complete) counts.incomplete_sources++;
      yield path;
    }
  }
}

function parseObject(value: string): JsonObject {
  try { return object(parseJsonStrict(value, { maxBytes: indexLimit })); }
  catch { return {}; }
}

// Only direct reader commands can confirm a read. A reference in a prompt, listing,
// search pattern or echoed command gives no evidence that file contents were opened.
export function readerPath(command: string): string | undefined {
  const match = /^\s*(?:\S*[/\\])?(?:cat|head|tail|more|less|type|get-content|sed)\s+([^|;&<>\n]+)$/i.exec(command);
  if (!match) return;
  const args = match[1]!.trim().match(/"[^"]*"|'[^']*'|\S+/g);
  return args?.at(-1)?.replace(/^(['"])(.*)\1$/, '$2');
}
function callPath(payload: JsonObject): string | undefined {
  const args = parseObject(text(payload.arguments));
  if (/^(?:read_file|read)$/i.test(text(payload.name))) return text(args.path) || text(args.file_path);
  const command = text(args.cmd) || text(args.command);
  if (command) return readerPath(command);
  // Codex also emits a custom exec wrapper containing a literal tools.exec_command({cmd: ...}).
  const match = /\bexec_command\s*\(\s*\{[^{}]*?["']?cmd["']?\s*:\s*("(?:\\.|[^"\\])*"|'[^']*')/.exec(text(payload.input));
  if (!match) return;
  const literal = match[1]!;
  return readerPath(literal.startsWith("'") ? literal.slice(1, -1) : text(parseObject('{"cmd":' + literal + '}').cmd));
}
function successfulOutput(value: JsonValue | undefined): boolean {
  const parts = Array.isArray(value) ? value.map(item => text(object(item).text)) : [text(value)];
  let results = 0, succeeded = false;
  for (const part of parts) {
    const result = parseObject(part);
    if (typeof result.exit_code === 'number') {
      results++;
      succeeded = result.exit_code === 0 && Boolean(text(result.output).trim());
    } else if (/^(?:Chunk ID: [^\n]*\n)?(?:Wall time: [^\n]*\n)?Process exited with code 0\r?\n(?:Original token count: \d+\r?\n)?Output:\s*\S/.test(part)) {
      results++;
      succeeded = true;
    }
  }
  return results === 1 && succeeded;
}

interface Attempt { path: string; confirmed: boolean; executionSeen: boolean }

/** Return evidence classifications only. A catalog entry does not establish execution or influence. */
export async function auditCodexContext(run: RunState, observed?: {
  tool(name: string): void; skill(name: string): void; catalog(): void;
}): Promise<CodexContextAudit> {
  const counts = emptyCounts();
  const findings: string[] = [];
  if (run.capabilities.client !== 'codex') return { status: 'not_applicable', source: 'none', counts, findings };
  const source = run.sealed_at ? 'sealed' : 'captured';
  const task = run.task.instructions;
  const skills = new Set(task.skills.map(file => resolve(run.workspace, file.path)));
  const instructions = new Set(task.scoped_files.map(file => resolve(run.workspace, file.path)));
  const approved = new Set(task.scoped_files.map(file => file.sha256));
  const listed = new Set<string>(), seen = new Set<string>();
  const attempts: Attempt[] = [];

  function observeMessage(message: string) {
    if (!message || sha256Bytes(message) === run.seed_sha256) return;
    if (/<skills_instructions>|^#{1,6} Available skills\s*$/im.test(message)) {
      observed?.catalog();
      const roots = new Map<string, string>();
      for (const match of message.matchAll(/^- [\x60]?(r\d+)[\x60]?\s*=\s*[\x60]([^\x60\r\n]+)[\x60]/gm)) roots.set(match[1]!, match[2]!);
      for (const item of message.matchAll(/^[ \t]*[-*] [^\n]*?\(file:\s*([^)\n]*?SKILL\.md)\)/gim)) {
        const location = item[1]!.replace(/^(r\d+)(?=[/\\])/, alias => roots.get(alias) ?? alias);
        listed.add(resolve(run.workspace, location));
      }
    }
    for (const block of message.matchAll(/<(INSTRUCTIONS|user_instructions)>([\s\S]*?)<\/\1>/gi)) {
      const body = block[2]!.replace(/^\r?\n/, '');
      if ([body, body.replace(/\r?\n$/, '')].some(content => approved.has(sha256Bytes(content)))) counts.task_instruction_blocks++;
      else counts.local_instruction_blocks++;
    }
  }

  function attempt(path: string | undefined, cwd: string): Attempt | undefined {
    if (!path) return;
    const full = resolve(cwd, path);
    if (!skill(full) && !instruction(full) && !skills.has(full) && !instructions.has(full)) return;
    const row = { path: full, confirmed: false, executionSeen: false };
    attempts.push(row);
    return row;
  }

  try {
    for await (const path of transcripts(run, counts)) {
      counts.transcripts++;
      const pending = new Map<string, Attempt>();
      let session = '', cwd = run.workspace, observedMessage = false;
      for await (const line of readNdjson(path, { maxLineBytes: run.limits.ndjson_line_bytes, maxTotalBytes: run.limits.native_export_bytes })) {
        if (line.kind === 'gap') { counts.opaque_records++; continue; }
        const record = object(line.value), payload = object(record.payload);
        if (record.type === 'session_meta') { session = text(payload.id); cwd = text(payload.cwd) || cwd; }
        if (record.type === 'turn_context') cwd = text(payload.cwd) || cwd;
        const item = object(payload.item);
        const commandEvent = record.type === 'event_msg' && payload.type === 'item_completed' && item.type === 'CommandExecution';
        if (!commandEvent && record.type !== 'response_item') continue;
        if (payload.type === 'message') observedMessage = true;
        // Resumed sessions may include an earlier prefix. Do not double-count the same native event.
        const identity = [session, payload.type, text(item.id) || text(payload.id) || line.sha256].join(':');
        if (seen.has(identity)) continue;
        seen.add(identity);
        const callId = text(payload.call_id);
        if (payload.type === 'message' && ['system', 'developer', 'user'].includes(text(payload.role)) && Array.isArray(payload.content)) {
          for (const part of payload.content) observeMessage(text(object(part).text));
        } else if (payload.type === 'function_call' || payload.type === 'custom_tool_call') {
          observed?.tool(text(payload.name));
          const row = attempt(callPath(payload), cwd);
          if (row && callId) pending.set(callId, row);
        } else if (payload.type === 'web_search_call') {
          observed?.tool('web_search');
        } else if (commandEvent) {
          observed?.tool('shell');
          const commands = Array.isArray(item.parsed_cmd) ? item.parsed_cmd.map(object) : [];
          for (const command of commands) {
            if (command.type !== 'read' || !text(command.path)) continue;
            const full = resolve(text(item.cwd) || cwd, text(command.path));
            const row = [...pending.values()].find(candidate => !candidate.executionSeen && candidate.path === full) ?? attempt(full, cwd);
            if (!row) continue;
            row.executionSeen = true;
            row.confirmed = commands.length === 1 && item.status === 'completed' && item.exit_code === 0 && Boolean(text(item.aggregated_output).trim());
          }
        } else if (payload.type === 'function_call_output' || payload.type === 'custom_tool_call_output') {
          const row = pending.get(callId);
          if (row && !row.executionSeen) row.confirmed = successfulOutput(payload.output);
          pending.delete(callId);
        }
      }
      if (!session || !observedMessage) counts.incomplete_sources++;
    }
  } catch {
    return { source, status: 'unavailable', counts, findings: ['transcript_verification_failed'] };
  }
  if (!counts.transcripts) return { source, status: 'unavailable', counts, findings: ['transcript_unavailable'] };
  for (const path of listed) {
    if (skills.has(path)) counts.task_skills_listed++;
    else if (plugin(path)) counts.host_plugin_skills_listed++;
    else counts.other_non_task_skills_listed++;
  }
  for (const row of attempts) {
    if (skills.has(row.path) || skill(row.path)) {
      counts.skill_read_attempts++;
      if (row.confirmed) {
        counts.confirmed_skill_reads++;
        observed?.skill(basename(dirname(row.path)));
      }
      if (skills.has(row.path)) {
        counts.task_skill_read_attempts++;
        if (row.confirmed) counts.confirmed_task_skill_reads++;
      } else if (plugin(row.path)) {
        counts.host_plugin_skill_read_attempts++;
        if (row.confirmed) counts.confirmed_host_plugin_skill_reads++;
      }
    } else {
      counts.instruction_read_attempts++;
      if (row.confirmed) counts.confirmed_instruction_reads++;
      if (instructions.has(row.path)) {
        counts.task_instruction_read_attempts++;
        if (row.confirmed) counts.confirmed_task_instruction_reads++;
      }
    }
  }
  if (counts.opaque_records || counts.incomplete_sources || counts.missing_session_transcripts) findings.push('incomplete_transcript');
  if (counts.host_plugin_skills_listed) findings.push('host_plugin_skills_listed');
  if (counts.other_non_task_skills_listed) findings.push('other_non_task_skills_listed');
  if (counts.local_instruction_blocks) findings.push('local_instructions_observed');
  if (counts.skill_read_attempts > counts.task_skill_read_attempts) findings.push('non_task_skill_read_attempted');
  if (counts.confirmed_skill_reads > counts.confirmed_task_skill_reads) findings.push('non_task_skill_read_confirmed');
  if (counts.instruction_read_attempts > counts.task_instruction_read_attempts) findings.push('non_task_instruction_read_attempted');
  if (counts.confirmed_instruction_reads > counts.confirmed_task_instruction_reads) findings.push('non_task_instruction_read_confirmed');
  return { source, status: findings.length ? 'review_required' : 'no_indicators_observed', counts, findings };
}
