import { basename, dirname } from 'node:path';
import { parseRecord, type JsonObject, type JsonValue } from '../contracts/index.js';
import type { RunState } from '../core/types.js';
import { readBounded, resolveWithin } from '../shared/io.js';
import { auditCodexContext, readerPath } from './codex-context.js';
import { readNdjson } from './ndjson.js';

export type UsageSummary = {
  coverage: 'observed' | 'partial' | 'unavailable';
  tools_used: string[]; skills_used: string[];
  tools_available: number | null; skills_available: number | null; instructions_observed: number | null;
  hidden_tool_names: number; hidden_skill_names: number;
};

// Public vocabulary only. A plausible-looking custom tool name can still be a
// customer's name, a server URL or a credential. Never infer consent from syntax.
const publicTools = new Set([
  'Bash','Read','Write','Edit','MultiEdit','Glob','Grep','NotebookEdit','WebSearch','WebFetch','Skill','Task','Agent',
  'TaskCreate','TaskGet','TaskList','TaskUpdate','TaskStop','TaskOutput','TodoWrite','AskUserQuestion','ToolSearch',
  'EnterPlanMode','ExitPlanMode','EnterWorktree','ExitWorktree','ListMcpResourcesTool','ReadMcpResourceTool',
  'exec','functions.exec','exec_command','apply_patch','read_file','list_dir','grep_files','write_stdin','shell','shell_command',
  'web_search','view_image','imagegen','image_generation','spawn_agent','wait','send_input','close_agent','update_plan',
  'request_user_input','list_mcp_resources','list_mcp_resource_templates','read_mcp_resource',
]);
const publicSkills = new Set(['imagegen','openai-docs','skill-creator','skill-installer','pdf','docx','pptx','xlsx','playwright','frontend-design','canvas-design','contribute-join','contribute-setup']);
export function isPublicTool(name: string): boolean { return publicTools.has(name); }
const object = (value: JsonValue | undefined): JsonObject => value && typeof value === 'object' && !Array.isArray(value) ? value : {};
const text = (value: JsonValue | undefined) => typeof value === 'string' ? value : '';

/** Read only the verified run's indexed sources. Catalogs establish availability,
 * tool calls establish attempted use, and successful skill loads establish reads.
 * This deliberately says nothing about causal influence or undisclosed helpers. */
export async function observedUsage(run: RunState): Promise<UsageSummary> {
  const tools = new Set<string>(), skills = new Set<string>(), privateTools = new Set<string>(), privateSkills = new Set<string>();
  const summary: UsageSummary = { coverage: 'unavailable', tools_used: [], skills_used: [], tools_available: null,
    skills_available: null, instructions_observed: null, hidden_tool_names: 0, hidden_skill_names: 0 };
  function tool(name: string) {
    if (!name) return;
    if (isPublicTool(name)) tools.add(name);
    else { privateTools.add(name); if (/^(?:mcp__|mcp[.:])/i.test(name)) tools.add('MCP'); }
  }
  function skill(name: string) {
    if (!name) return;
    if (publicSkills.has(name)) skills.add(name); else privateSkills.add(name);
  }
  if (run.capabilities.client === 'codex') {
    let catalog = false;
    const audit = await auditCodexContext(run, { tool, skill, catalog: () => { catalog = true; } });
    if (audit.status === 'unavailable') return summary;
    const c = audit.counts;
    summary.coverage = c.incomplete_sources || c.opaque_records || c.missing_session_transcripts ? 'partial' : 'observed';
    if (catalog) summary.skills_available = c.task_skills_listed + c.host_plugin_skills_listed + c.other_non_task_skills_listed;
    summary.instructions_observed = c.local_instruction_blocks + c.task_instruction_blocks + c.confirmed_instruction_reads;
  } else if (run.capabilities.client === 'claude-code') {
    const index = run.sealed_files.find(file => file.id === 'normalized');
    if (!index) return summary;
    const evidence = parseRecord('normalized-evidence', await readBounded(await resolveWithin(run.run_directory, index.path), 16 * 1024 * 1024));
    if (evidence.run_id !== run.run_id) return summary;
    let seen = false, incomplete = false;
    const confirmed = new Set<string>(), calls = new Map<string, { skill?: string; instruction?: boolean }>();
    const catalog = { tools: new Set<string>(), skills: new Set<string>() };
    const noteCall = (id: string, name: string, input: JsonObject) => {
      tool(name);
      if (!id) return;
      const path = name === 'Read' ? text(input.file_path) : name === 'Bash' ? readerPath(text(input.command)) : null;
      if (name === 'Skill' && text(input.skill)) calls.set(id, { skill: text(input.skill) });
      else if (path && /(?:^|[/\\])SKILL\.md$/i.test(path)) calls.set(id, { skill: basename(dirname(path)) });
      else if (path && /(?:^|[/\\])(?:CLAUDE(?:\.local)?|AGENTS(?:\.override)?)\.md$/i.test(path)) calls.set(id, { instruction: true });
    };
    for (const source of evidence.sources.filter(item => /:(?:transcript|stream|hooks)$/.test(item.format))) {
      const file = run.sealed_files.find(item => item.id === source.artifact_id && item.role === 'native-evidence');
      if (!file || file.sha256 !== source.sha256) { incomplete = true; continue; }
      if (!source.complete) incomplete = true;
      for await (const line of readNdjson(await resolveWithin(run.run_directory, file.path), { maxLineBytes: run.limits.ndjson_line_bytes, maxTotalBytes: run.limits.native_export_bytes })) {
        if (line.kind === 'gap') { incomplete = true; continue; }
        const outer = object(line.value), record = source.format.endsWith(':hooks') ? object(outer.payload) : outer;
        const message = object(record.message);
        if (record.type === 'system' && record.subtype === 'init') {
          for (const key of ['tools','skills'] as const) if (Array.isArray(record[key])) {
            for (const value of record[key]) {
              const name = text(value) || text(object(value).name);
              if (name) catalog[key].add(name); else incomplete = true;
            }
            summary[key === 'tools' ? 'tools_available' : 'skills_available'] = catalog[key].size;
          }
        }
        if (record.type === 'assistant') seen = true;
        if (Array.isArray(message.content)) for (const raw of message.content) {
          const part = object(raw);
          if (record.type === 'assistant' && part.type === 'tool_use') noteCall(text(part.id), text(part.name), object(part.input));
          if (record.type === 'user' && part.type === 'tool_result' && !part.is_error && part.content) confirmed.add(text(part.tool_use_id));
        }
        if (['PreToolUse','PostToolUse'].includes(text(record.hook_event_name))) {
          const id = text(record.tool_use_id);
          noteCall(id, text(record.tool_name), object(record.tool_input));
          if (id && record.hook_event_name === 'PostToolUse' && record.tool_response && !object(record.tool_response).is_error) confirmed.add(id);
        }
      }
    }
    if (seen) summary.coverage = incomplete ? 'partial' : 'observed';
    for (const [id, row] of calls) if (confirmed.has(id)) {
      if (row.skill) skill(row.skill);
      if (row.instruction) summary.instructions_observed = (summary.instructions_observed ?? 0) + 1;
    }
  }
  summary.tools_used = [...tools].sort();
  summary.skills_used = [...skills].sort();
  summary.hidden_tool_names = privateTools.size;
  summary.hidden_skill_names = privateSkills.size;
  return summary;
}
