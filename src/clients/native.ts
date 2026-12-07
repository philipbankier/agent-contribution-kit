import type { ClientId, CommonEventKind, JsonObject, JsonValue, TerminationReason } from '../contracts/types.js';
import { object, string } from './probe.js';

export interface NativeFact {
  type: string; kind: CommonEventKind; session: string | null; parent: string | null; at: string | null;
  model: string | null; modelPointer: string | null; effort: string | null; effortPointer: string | null;
  seedPointer: string | null; responsePointer: string | null; terminal: TerminationReason | null;
  transcript: string | null; child: string | null; childTranscript: string | null;
  spawnCall: string | null; resultCall: string | null; resume: boolean; idle: boolean | null;
  alias: string | null; forkedFrom: string | null; beginsOwnContext: boolean;
  children: { id: string; transcript: string | null }[];
  spawnCalls: string[];
}
function parsedObject(value: JsonValue | undefined): JsonObject {
  if (typeof value !== 'string') return object(value);
  try { return object(JSON.parse(value)); } catch { return {}; }
}
/** Explicit version-specific mappings. Unknown records survive in native bytes and normalize as unknown. */
export function nativeFact(client: ClientId, raw: JsonValue, format: string): NativeFact {
  const envelope = object(raw), hook = format.endsWith(':hooks');
  const item = hook ? object(envelope.payload) : envelope;
  const base = hook ? '/payload' : '';
  const type = string(item.type) ?? string(item.hook_event_name) ?? string(item.event) ?? 'unknown';
  const fact: NativeFact = {
    type, kind: 'unknown', session: string(item.session_id) ?? string(item.conversationId), parent: null,
    at: string(item.timestamp) ?? (hook ? string(envelope.received_at) : null),
    model: null, modelPointer: null, effort: null, effortPointer: null, seedPointer: null, responsePointer: null,
    terminal: null, transcript: null, child: null, childTranscript: null, spawnCall: null, resultCall: null, resume: false, idle: null, alias: null, forkedFrom: null, beginsOwnContext: false, children: [], spawnCalls: [],
  };
  const model = (value: unknown, pointer: string) => { const text = string(value); if (text) { fact.model = text; fact.modelPointer = pointer; } };
  const effort = (value: unknown, pointer: string) => { const text = string(value); if (text) { fact.effort = text; fact.effortPointer = pointer; } };
  if (hook) {
    fact.type = string(item.hook_event_name) ?? string(item.hookEventName) ?? string(item.event) ?? type;
    fact.transcript = string(item.transcript_path) ?? string(item.transcriptPath);
    model(item.model ?? item.modelName, `${base}/${item.model !== undefined ? 'model' : 'modelName'}`);
    if (client === 'claude-code') effort(object(item.effort).level, `${base}/effort/level`);
    else effort(item.effort, `${base}/effort`);
    const mapping: Record<string, CommonEventKind> = { SessionStart: 'session_start', UserPromptSubmit: 'user_input', PreInvocation: 'user_input', PreModelRequest: 'model_observation', PostModelRequest: 'model_observation', PreToolUse: 'tool_call', PostToolUse: 'tool_result', SubagentStart: 'agent_spawn', SubagentStop: 'terminal_observation', Stop: 'terminal_observation', SessionEnd: 'context_change', Interrupt: 'context_change', PostInvocation: 'context_change' };
    fact.kind = mapping[fact.type] ?? 'unknown';
    if (fact.type === 'UserPromptSubmit' && typeof item.prompt === 'string') fact.seedPointer = `${base}/prompt`;
    if (client === 'antigravity-cli' && fact.type === 'PreInvocation' && typeof item.lastUserInput === 'string') fact.seedPointer = `${base}/lastUserInput`;
    if (client === 'codex' && typeof item.agent_id === 'string') {
      // Codex session_id identifies the root even for nested descendants. It
      // does not prove the immediate parent; owning session_meta does that.
      if (fact.type === 'SubagentStart') { fact.childTranscript = fact.transcript; fact.transcript = null; }
      else if (fact.type === 'SubagentStop') fact.transcript = null;
      else fact.session = item.agent_id;
    }
    if (fact.type === 'SubagentStart' || fact.type === 'SubagentStop') {
      fact.child = string(item.agent_id); fact.childTranscript = string(item.agent_transcript_path) ?? fact.childTranscript;
      if (fact.type === 'SubagentStop') fact.idle = true;
    }
    if (fact.type === 'SessionStart') fact.resume = item.source === 'resume' || item.source === 'fork';
    if (fact.type === 'Stop') fact.idle = typeof item.fullyIdle === 'boolean' ? item.fullyIdle : null;
    if (client === 'antigravity-cli') {
      const call = object(item.toolCall);
      if (fact.type === 'PreToolUse' && call.name === 'invoke_subagent') { fact.kind = 'agent_spawn'; fact.spawnCall = string(call.id); }
      if (fact.type === 'PostToolUse' && call.name === 'invoke_subagent') {
        fact.resultCall = string(call.id);
        if (typeof item.result === 'string') for (const match of item.result.matchAll(/Created the following subagent:\n(\{[\s\S]*?\n\})\n/g)) {
          const result = parsedObject(match[1]); const id = string(result.conversationId);
          if (id) fact.children.push({ id, transcript: string(result.logAbsoluteUri) });
        }
      }
      if (fact.type === 'Stop' && item.fullyIdle === true && item.continuationActive === false && item.error === '' && item.terminationReason === 'NO_TOOL_CALL') fact.terminal = 'completed';
    }
    // Stop hooks may still force continuation; only the final native turn event establishes termination.
    return fact;
  }
  if (client === 'codex') {
    const payload = object(item.payload), payloadType = string(payload.type);
    if (type === 'thread.started') { fact.session = string(item.thread_id); fact.kind = 'session_start'; }
    if (type === 'turn.completed') { fact.kind = 'terminal_observation'; fact.terminal = 'completed'; }
    if (type === 'turn.failed') { fact.kind = 'context_change'; } // Provider errors are not task-quality failures.
    if (type === 'session_meta') {
      fact.session = string(payload.id); fact.kind = 'session_start';
      const subagent = object(object(payload.source).subagent);
      fact.parent = string(subagent.parent_thread_id) ?? string(object(subagent.thread_spawn).parent_thread_id);
      fact.alias = string(object(subagent.thread_spawn).agent_path); fact.forkedFrom = string(payload.forked_from_id);
    }
    if (type === 'turn_context') { fact.kind = 'model_observation'; model(payload.model, '/payload/model'); effort(payload.effort, '/payload/effort'); }
    if (type === 'event_msg') {
      fact.type = `event_msg:${payloadType ?? 'unknown'}`;
      if (payloadType === 'user_message' && typeof payload.message === 'string') { fact.kind = 'user_input'; fact.seedPointer = '/payload/message'; }
      if (payloadType === 'agent_message') { fact.kind = 'assistant_output'; if (typeof payload.message === 'string') fact.responsePointer = '/payload/message'; }
      if (payloadType === 'task_complete') { fact.kind = 'terminal_observation'; fact.terminal = 'completed'; }
      if (payloadType === 'turn_aborted') { fact.kind = 'context_change'; }
      if (payloadType === 'thread_settings_applied') { fact.kind = 'context_change'; fact.session = string(payload.thread_id); fact.beginsOwnContext = fact.session !== null; }
    }
    if (type === 'response_item') {
      fact.type = `response_item:${payloadType ?? 'unknown'}`;
      if (payloadType === 'function_call' || payloadType === 'custom_tool_call') {
        fact.responsePointer = '/payload';
        fact.kind = 'tool_call';
        if (payload.name === 'spawn_agent' || payload.name === 'collaboration.spawn_agent') { fact.kind = 'agent_spawn'; fact.spawnCall = string(payload.call_id); }
      }
      if (payloadType === 'function_call_output') {
        fact.kind = 'tool_result'; fact.resultCall = string(payload.call_id);
        const output = parsedObject(payload.output); fact.child = string(output.agent_id) ?? string(output.task_name);
      }
      if (payloadType === 'message' && payload.role === 'assistant') { fact.kind = 'assistant_output'; fact.responsePointer = '/payload/content'; }
      if (payloadType === 'agent_message') fact.kind = 'agent_message';
      if (payloadType === 'custom_tool_call_output') fact.kind = 'tool_result';
    }
    if (type.startsWith('item.')) {
      const child = object(item.item); fact.type = `${type}:${string(child.type) ?? 'unknown'}`;
      if (child.type === 'agent_message') { fact.kind = 'assistant_output'; fact.responsePointer = '/item/text'; }
      if (child.type === 'command_execution' || child.type === 'mcp_tool_call' || child.type === 'file_change' || child.type === 'web_search') fact.kind = type === 'item.completed' ? 'tool_result' : 'tool_call';
      if (child.type === 'collab_tool_call') {
        fact.kind = child.tool === 'spawn_agent' ? 'agent_spawn' : 'agent_message';
        if (child.tool === 'spawn_agent') { fact.spawnCall = string(child.id); const ids = child.receiver_thread_ids; if (Array.isArray(ids) && ids.length === 1) fact.child = string(ids[0]); }
      }
    }
  } else if (client === 'claude-code') {
    const message = object(item.message), subtype = string(item.subtype);
    if (type === 'system' && subtype === 'init') { fact.kind = 'session_start'; model(item.model, '/model'); }
    if (type === 'assistant') { fact.kind = 'assistant_output'; model(message.model, '/message/model'); fact.responsePointer = '/message/content'; }
    if (type === 'user') {
      const content = message.content;
      const toolResult = Array.isArray(content) && content.some(part => object(part).type === 'tool_result');
      fact.kind = toolResult ? 'tool_result' : 'user_input';
      if (!toolResult && content !== undefined) fact.seedPointer = '/message/content';
    }
    if (type === 'result') {
      fact.kind = 'terminal_observation';
      fact.terminal = subtype === 'success' && item.is_error !== true ? 'completed' : null;
      if (typeof item.result === 'string') fact.responsePointer = '/result';
    }
    // Native child transcripts have agentId; hooks bind that ID to its parent.
    if (typeof item.agentId === 'string') fact.session = item.agentId;
    if (type === 'assistant' && Array.isArray(message.content)) {
      const calls = message.content.map(object).filter(p => p.type === 'tool_use');
      if (calls.length) fact.kind = 'tool_call';
      for (const spawn of calls.filter(p => p.name === 'Agent' || p.name === 'Task')) {
        fact.kind = 'agent_spawn'; const id = string(spawn.id); if (id) fact.spawnCalls.push(id);
      }
    }
  } else {
    if (format.endsWith(':transcript')) {
      fact.at = string(item.created_at);
      model(item.model, '/model');
      if (type === 'USER_INPUT') fact.kind = 'user_input';
      else if (type === 'PLANNER_RESPONSE') {
        fact.kind = Array.isArray(item.tool_calls) && item.tool_calls.length ? 'tool_call' : 'assistant_output';
        if (typeof item.content === 'string' && item.content.length) fact.responsePointer = '/content';
        else if (Array.isArray(item.tool_calls) && item.tool_calls.length) fact.responsePointer = '/tool_calls';
      } else if (type === 'GENERIC') fact.kind = 'tool_result';
      else if (type === 'SYSTEM_MESSAGE') fact.kind = 'agent_message';
    }
    fact.session = string(item.conversation_id) ?? fact.session;
    if (type === 'init') { fact.kind = 'session_start'; model(object(item.init).model, '/init/model'); }
    if (type === 'result') {
      const result = object(item.result); fact.session = string(result.conversation_id) ?? fact.session;
      fact.kind = 'terminal_observation';
      fact.terminal = result.status === 'SUCCESS' ? 'completed' : null;
      if (typeof result.response === 'string' && result.response.length) fact.responsePointer = '/result/response';
    }
    if (type === 'step_update') {
      const step = object(item.step_update), info = object(step.subagent_info);
      fact.session = string(step.conversation_id) ?? fact.session;
      fact.child = string(info.conversation_id); fact.childTranscript = string(info.log_uri);
      if (Array.isArray(info.subagents)) for (const value of info.subagents) { const child = object(value), id = string(child.conversation_id); if (id) fact.children.push({ id, transcript: string(child.log_uri) }); }
      if (fact.child || fact.children.length || step.step_type === 'subagent') fact.kind = 'agent_spawn';
      else if (step.step_type === 'tool') fact.kind = step.state === 'DONE' ? 'tool_result' : 'tool_call';
      else if (step.step_type === 'agent_response') { fact.kind = 'assistant_output'; fact.responsePointer = '/step_update/text_delta'; }
      model(step.model, '/step_update/model');
    }
    if (type === 'user' && typeof object(item.message).content === 'string') { fact.kind = 'user_input'; fact.seedPointer = '/message/content'; }
    if (type === 'assistant') { fact.kind = 'assistant_output'; fact.responsePointer = '/content'; model(item.model, '/model'); }
  }
  return fact;
}
