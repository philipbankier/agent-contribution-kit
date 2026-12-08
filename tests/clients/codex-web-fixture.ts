/** Synthetic public test records, never copied private native history. */
import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { sha256Bytes } from '../../src/contracts/index.js';
import type { EvidenceInventory } from '../../src/core/client.js';

export const ROOT = '11111111-1111-4111-8111-111111111111', TURN = '22222222-2222-4222-8222-222222222222';
export const EXEC = 'exec-33333333-3333-4333-8333-333333333333', PROMPT = 'Synthetic exact web task.';
export const line = (v: unknown) => `${JSON.stringify(v)}\n`;
export function webRecord(completed = false, transport = 'item_1', exec = EXEC, action: unknown = { type: 'search', queries: ['café'] }, results: unknown[] = [{ url: 'https://example.test/', title: 'Synthetic', snippet: 'Synthetic answer.' }]) {
  return `{"type":"item.${completed ? 'completed' : 'started'}","item":{"id":${JSON.stringify(transport)},"type":"web_search","id":${JSON.stringify(exec)},"query":${JSON.stringify(completed ? 'café' : '')},"action":${JSON.stringify(completed ? action : { type: 'other' })}${completed ? `,"results":${JSON.stringify(results)}` : ''}}}\n`;
}
export function webBodies(prompt = PROMPT, terminal = true): Record<string, string> {
  const at = '2025-01-01T00:00:00.000Z';
  return {
    stream: line({ type: 'thread.started', thread_id: ROOT }) + line({ type: 'turn.started' }) + webRecord() + webRecord(true) + (terminal ? line({ type: 'turn.completed' }) : ''),
    hooks: [
      { hook_event_name: 'SessionStart', session_id: ROOT, transcript_path: `/fixture/${ROOT}.jsonl` },
      { hook_event_name: 'UserPromptSubmit', session_id: ROOT, turn_id: TURN, prompt },
      { hook_event_name: 'PreModelRequest', session_id: ROOT, turn_id: TURN },
    ].map((payload, sequence) => line({ sequence, received_at: at, payload })).join(''),
    transcript: [
      { type: 'session_meta', payload: { id: ROOT, cli_version: '0.164.0' } },
      { type: 'event_msg', payload: { type: 'task_started', turn_id: TURN } },
      { type: 'turn_context', payload: { turn_id: TURN, model: 'example-model' } },
      { type: 'event_msg', payload: { type: 'thread_settings_applied', thread_id: ROOT } },
      { type: 'event_msg', payload: { type: 'user_message', message: prompt } },
      { type: 'event_msg', payload: { type: 'item_completed', thread_id: ROOT, turn_id: TURN, item: { type: 'Extension', kind: 'web.search', id: EXEC, query: 'café', action: { type: 'search', queries: ['café'], query: null }, results: [{ url: 'https://example.test/', title: 'Synthetic', snippet: 'Synthetic answer.' }] } } },
      { type: 'event_msg', payload: { type: 'agent_message', message: 'The result is incomplete.' } },
      ...(terminal ? [{ type: 'event_msg', payload: { type: 'task_complete' } }] : []),
    ].map(line).join(''), stderr: '',
  };
}
/** The other observed native scalar-search serialization, still entirely synthetic. */
export function scalarWebBodies(prompt = PROMPT, terminal = true): Record<string, string> {
  const bodies = webBodies(prompt, terminal);
  bodies.stream = bodies.stream!.replace('"action":{"type":"search","queries":["café"]}', '"action":{"type":"search","query":"café"}');
  bodies.transcript = bodies.transcript!.replace('"action":{"type":"search","queries":["café"],"query":null}', '"action":{"type":"search","query":"café","queries":null}');
  return bodies;
}
export async function webFixture(directory: string, bodies = webBodies()): Promise<EvidenceInventory> {
  const sources = [];
  for (const [format, body] of Object.entries(bodies)) {
    const path = join(directory, format); await writeFile(path, body);
    sources.push({ id: format, artifact_id: format, path, sha256: sha256Bytes(body), format: `codex:${format}`, complete: format !== 'stream' });
  }
  return { clientVersion: '0.164.0', runId: '44444444-4444-4444-8444-444444444444', segmentId: 'segment-1', rootSessionId: ROOT, sources, sessions: [{ id: ROOT, parent_id: null, source_ids: sources.map(s => s.id), terminal_observed: true }], gaps: [{ code: 'native-parse-gap', description: 'Native records include invalid_json.', source_id: 'stream', session_id: ROOT, required: true }] };
}
