import { canonicalJson, DEFAULT_LIMITS, parseJsonStrict } from '../contracts/index.js';
import type { JsonObject, JsonValue } from '../contracts/types.js';
import type { EvidenceSource } from '../core/client.js';
import { hashFile } from '../artifacts/index.js';
import { readNdjson, type NdjsonItem, type NdjsonOptions } from '../evidence/ndjson.js';

export const CODEX_WEB_INTERPRETATION_V1 = 'codex-0.164.0-web-search-duplicate-id-v1';
export const CODEX_WEB_INTERPRETATION = 'codex-0.164.0-web-search-duplicate-id-v2';
export type CodexWebInterpretation = typeof CODEX_WEB_INTERPRETATION_V1 | typeof CODEX_WEB_INTERPRETATION;
const supportedInterpretation = (value: unknown): value is CodexWebInterpretation => value === CODEX_WEB_INTERPRETATION_V1 || value === CODEX_WEB_INTERPRETATION;
const VERSION = '0.164.0';
const uuid = '[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}';
const executionId = new RegExp(`^exec-${uuid}$`), turnId = new RegExp(`^${uuid}$`);
const object = (value: unknown): JsonObject => value !== null && typeof value === 'object' && !Array.isArray(value) ? value as JsonObject : {};
const same = (a: unknown, b: unknown) => canonicalJson(a) === canonicalJson(b);
const keys = (value: JsonObject) => Object.keys(value).sort().join(',');
function observedAction(value: JsonObject, transcript: boolean, interpretation: CodexWebInterpretation): boolean {
  if (value.type === 'search') {
    const arraySearch = keys(value) === (transcript ? 'queries,query,type' : 'queries,type') && Array.isArray(value.queries) && value.queries.every(query => typeof query === 'string') && (!transcript || value.query === null);
    const scalarSearch = interpretation === CODEX_WEB_INTERPRETATION && keys(value) === (transcript ? 'queries,query,type' : 'query,type') && typeof value.query === 'string' && (!transcript || value.queries === null);
    return arraySearch || scalarSearch;
  }
  return value.type === (transcript ? 'openPage' : 'open_page') && keys(value) === 'type,url' && typeof value.url === 'string';
}
interface Occurrence { occurrence: number; key_offset: number; value_offset: number; value_length: number; value: string }
export interface DecodedWebRecord { value: JsonObject; transport_id: string; execution_id: string; id_occurrences: Occurrence[] }

/** A grammar for ONE observed native envelope, not a duplicate-tolerant JSON parser.
 * Nested values still use the ordinary strict parser. Both literal id members
 * are retained with byte coordinates; the derived value deliberately has NO id
 * member, so an ambiguous /item/id can never serve as a source reference.
 */
export function decodeCodex164WebRecord(input: Uint8Array, version: string | undefined, maxBytes = DEFAULT_LIMITS.ndjson_line_bytes, interpretation: CodexWebInterpretation = CODEX_WEB_INTERPRETATION): DecodedWebRecord {
  if (!supportedInterpretation(interpretation) || version !== VERSION || !Number.isSafeInteger(maxBytes) || maxBytes < 1 || input.byteLength > maxBytes) throw new Error('Unsupported Codex web envelope');
  const text = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(input);
  let at = 0, nodes = 0;
  const fail = (): never => { throw new Error('Unsupported Codex web envelope'); };
  const ws = () => { while (/[\x20\x09\x0a\x0d]/.test(text[at] ?? '') && at < text.length) at++; };
  const token = (s: string) => { ws(); if (!text.startsWith(s, at)) fail(); at += s.length; };
  const scalarString = () => {
    ws(); const start = at; if (text[at++] !== '"') fail();
    while (at < text.length) { const c = text[at++]; if (c === '\\') at++; else if (c === '"') return { start, end: at }; }
    return fail();
  };
  // Scan a bounded value to its structural end. Its exact original bytes then
  // pass parseJsonStrict, including duplicate/Unicode/number validation.
  const scan = (depth: number): void => {
    if (++nodes > 200_000 || depth > 64) fail(); ws();
    const c = text[at];
    if (c === '"') { scalarString(); return; }
    if (c === '{' || c === '[') {
      at++; ws(); const end = c === '{' ? '}' : ']'; if (text[at] === end) { at++; return; }
      while (at < text.length) { if (c === '{') { scalarString(); token(':'); } scan(depth + 1); ws(); if (text[at] === end) { at++; return; } token(','); }
      fail();
    }
    const start = at; while (at < text.length && !/[\s,\]}]/.test(text[at]!)) at++; if (start === at) fail();
  };
  const value = (depth: number) => { ws(); const start = at; scan(depth); return parseJsonStrict(text.slice(start, at), { maxBytes, maxDepth: 64 - depth }); };
  const key = (name: string) => { ws(); const start = at; token(JSON.stringify(name)); token(':'); return start; };
  token('{'); key('type'); const type = value(1);
  if (type !== 'item.started' && type !== 'item.completed') fail();
  token(','); key('item'); token('{'); nodes += 2;
  const occurrences: Occurrence[] = [];
  const id = () => { const keyStart = key('id'); ws(); const start = at, v = value(2); if (typeof v !== 'string') return fail(); occurrences.push({ occurrence: occurrences.length, key_offset: Buffer.byteLength(text.slice(0, keyStart)), value_offset: Buffer.byteLength(text.slice(0, start)), value_length: Buffer.byteLength(text.slice(start, at)), value: v }); return v; };
  const transport = id(); token(','); key('type'); if (value(2) !== 'web_search') fail(); token(','); const execution = id();
  if (transport.length > 64 || !/^item_(?:0|[1-9][0-9]*)$/.test(transport) || !executionId.test(execution)) fail();
  token(','); key('query'); const query = value(2); if (typeof query !== 'string') fail();
  token(','); key('action'); const action = value(2); if (!action || Array.isArray(action) || typeof action !== 'object') fail();
  const item: JsonObject = { type: 'web_search', query, action };
  if (type === 'item.completed') { if (!observedAction(object(action), false, interpretation)) fail(); token(','); key('results'); const results = value(2); if (!Array.isArray(results)) fail(); item.results = results; }
  else if (query !== '' || !same(action, { type: 'other' })) fail();
  token('}'); token('}'); ws(); if (at !== text.length || nodes > 200_000) fail();
  return { value: { type, item }, transport_id: transport, execution_id: execution, id_occurrences: occurrences };
}

interface Location { source_id: string; artifact_sha256: string; record_ordinal: number; offset: number; length: number; sha256: string }
interface Candidate { source: EvidenceSource; line: NdjsonItem & { sha256: string }; decoded: DecodedWebRecord }
export interface CodexWebPair { transport_id: string; execution_id: string; started: Location & { id_occurrences: Occurrence[] }; completed: Location & { id_occurrences: Occurrence[] }; transcript: Location; prompt_hook: Location; request_hook: Location }
export interface CodexWebCompatibility {
  interpretation: CodexWebInterpretation; client_version: string | null; root_session_id: string; turn_id: string | null;
  pairs: CodexWebPair[]; rejected: string[];
}
const location = (source: EvidenceSource, line: NdjsonItem): Location => ({ source_id: source.id, artifact_sha256: source.sha256, record_ordinal: line.ordinal, offset: line.offset, length: line.length, sha256: line.sha256! });

/** Recomputed only from hash-checked raw sources. No normalized annotations are input.
 * This first interpretation supports a single current root turn, not descendants,
 * multi-turn stream reuse, or an unfinished web pair.
 */
export async function corroborateCodexWeb(sources: readonly EvidenceSource[], root: string, version: string | undefined, options: NdjsonOptions = {}, interpretation: CodexWebInterpretation = CODEX_WEB_INTERPRETATION): Promise<CodexWebCompatibility> {
  if (!supportedInterpretation(interpretation)) throw new Error('Unsupported Codex web interpretation');
  const result: CodexWebCompatibility = { interpretation, client_version: version ?? null, root_session_id: root, turn_id: null, pairs: [], rejected: [] };
  const reject = (why: string) => { if (!result.rejected.includes(why)) result.rejected.push(why); };
  const stream = sources.filter(s => s.format === 'codex:stream');
  if (stream.length !== 1) return result;
  const candidates: Candidate[] = [], regularIds = new Set<string>(); let indexedBytes = 0, startedTurns = 0, streamRoot: string | null = null, streamActive = false, streamEnded = false;
  for await (const line of readNdjson(stream[0]!.path, { ...options, includeRaw: true })) {
    if (line.ordinal >= 100_000) { reject('stream-record-limit'); break; }
    if (line.kind === 'record') {
      const v = object(line.value), item = object(v.item);
      if (v.type === 'thread.started') { if (streamRoot !== null || startedTurns) reject('multiple-stream-roots'); streamRoot = typeof v.thread_id === 'string' ? v.thread_id : null; }
      if (v.type === 'turn.started') { startedTurns++; if (streamRoot !== root || streamActive || streamEnded) reject('ambiguous-stream-turn'); streamActive = true; }
      if (v.type === 'turn.completed' || v.type === 'turn.failed') { if (!streamActive || streamEnded) reject('ambiguous-stream-terminal'); streamActive = false; streamEnded = true; }
      if (typeof item.id === 'string') regularIds.add(item.id);
      continue;
    }
    if (line.reason !== 'invalid_json' || !line.raw || !line.sha256) { reject('non-compatible-stream-gap'); continue; }
    if (candidates.length >= 2048 || (indexedBytes += line.length) > 64 * 1024 * 1024) { reject('compatibility-index-limit'); break; }
    try { const { raw, ...coordinates } = line; candidates.push({ source: stream[0]!, line: { ...coordinates, sha256: line.sha256 }, decoded: decodeCodex164WebRecord(raw, version, options.maxLineBytes, interpretation) }); if (!streamActive || streamRoot !== root) reject('web-record-outside-stream-turn'); }
    catch { reject('non-compatible-stream-gap'); }
  }
  if (!candidates.length) return result;
  if (version !== VERSION || streamRoot !== root || startedTurns !== 1) reject('unsupported-version-or-stream-context');
  const hooks = sources.filter(s => s.format === 'codex:hooks'), transcripts = sources.filter(s => s.format === 'codex:transcript');
  if (hooks.length !== 1) reject('unique-hook-source-required');
  // Verify source bytes even when called without the collector or admission layer.
  for (const source of sources.filter(s => ['codex:stream', 'codex:hooks', 'codex:transcript'].includes(s.format))) {
    try { await hashFile(source.path, { expectedSha256: source.sha256, maxBytes: options.maxTotalBytes ?? DEFAULT_LIMITS.native_export_bytes }); }
    catch { reject('source-hash-mismatch'); }
  }
  let promptHook: Location | null = null, requestHook: Location | null = null, prompt: string | null = null, sessionStart = false;
  if (hooks.length === 1) for await (const line of readNdjson(hooks[0]!.path, options)) {
    if (line.ordinal >= 100_000) { reject('hook-record-limit'); break; }
    if (line.kind !== 'record') { reject('hook-parse-gap'); continue; }
    const v = object(line.value), p = object(v.payload);
    if (v.sequence !== line.ordinal || typeof v.received_at !== 'string' || !Number.isFinite(Date.parse(v.received_at)) || p.session_id !== root) { reject('hook-identity-or-sequence'); continue; }
    if (p.hook_event_name === 'SessionStart' && !p.agent_id) sessionStart = true;
    if (p.hook_event_name === 'UserPromptSubmit' && !p.agent_id) {
      if (promptHook || !sessionStart || typeof p.turn_id !== 'string' || !turnId.test(p.turn_id) || typeof p.prompt !== 'string') { reject('ambiguous-current-prompt'); continue; }
      promptHook = location(hooks[0]!, line); result.turn_id = p.turn_id; prompt = p.prompt;
    }
    if (p.hook_event_name === 'PreModelRequest' && !p.agent_id && promptHook && p.turn_id === result.turn_id && !requestHook) requestHook = location(hooks[0]!, line);
    if (p.hook_event_name === 'PreModelRequest' && !p.agent_id && p.turn_id !== result.turn_id) reject('foreign-current-turn');
  }
  if (!promptHook || !requestHook || !sessionStart) reject('current-turn-hooks-required');
  const wantedIds = new Set(candidates.map(candidate => candidate.decoded.execution_id));
  const matches = new Map<string, { location: Location; item: JsonObject }[]>(); let rootTranscripts = 0;
  for (const source of transcripts) {
    let selected = false, own = false, currentTurn: string | null = null, matchingPrompt = false, seenCurrentTurn = false;
    for await (const line of readNdjson(source.path, options)) {
      if (line.ordinal >= 100_000) { reject('transcript-record-limit'); break; }
      if (line.kind !== 'record') { if (selected) reject('transcript-parse-gap'); continue; }
      const v = object(line.value), p = object(v.payload);
      if (line.ordinal === 0) {
        selected = v.type === 'session_meta' && p.id === root;
        if (!selected) break;
        rootTranscripts++;
        if (p.cli_version !== VERSION || p.parent_thread_id || p.forked_from_id || object(object(p.source).subagent).thread_spawn || object(object(p.source).subagent).parent_thread_id) reject('unsupported-owning-metadata');
      }
      if (!selected) continue;
      if (v.type === 'session_meta' && line.ordinal > 0) { own = false; currentTurn = null; matchingPrompt = false; reject('inherited-root-history'); }
      if (v.type === 'event_msg' && p.type === 'task_started') {
        currentTurn = typeof p.turn_id === 'string' ? p.turn_id : null; own = false; matchingPrompt = false;
        if (currentTurn === result.turn_id) { if (seenCurrentTurn) reject('duplicate-current-turn'); seenCurrentTurn = true; }
      }
      if (v.type === 'event_msg' && p.type === 'thread_settings_applied') own = p.thread_id === root && currentTurn === result.turn_id;
      if (own && v.type === 'response_item' && p.type === 'message' && p.role === 'user' && Array.isArray(p.content) && p.content.some(part => object(part).text === prompt)) matchingPrompt = true;
      if (own && v.type === 'event_msg' && p.type === 'user_message' && p.message === prompt) matchingPrompt = true;
      if (v.type === 'event_msg' && p.type === 'item_completed') {
        const item = object(p.item); if (item.type !== 'Extension' || item.kind !== 'web.search' || typeof item.id !== 'string' || !wantedIds.has(item.id)) continue;
        // Duplicate/foreign matches count as contradictions, not discarded alternatives.
        const list = matches.get(item.id) ?? [];
        if (!own || !matchingPrompt || currentTurn !== result.turn_id || p.thread_id !== root || p.turn_id !== result.turn_id) reject('web-completion-outside-current-owner-turn');
        if (list.length >= 2 || (indexedBytes += line.length) > 64 * 1024 * 1024) { reject('compatibility-index-limit'); continue; }
        list.push({ location: location(source, line), item }); matches.set(item.id, list);
      }
      if (v.type === 'event_msg' && ['task_complete', 'turn_aborted'].includes(String(p.type))) { own = false; currentTurn = null; }
    }
  }
  if (rootTranscripts !== 1) reject('unique-root-transcript-required');
  const groups = new Map<string, Candidate[]>(), transports = new Map<string, string>();
  for (const candidate of candidates) {
    const { transport_id: id, execution_id: exec } = candidate.decoded;
    if (regularIds.has(id) || regularIds.has(exec) || transports.has(id) && transports.get(id) !== exec) reject('web-id-reuse');
    transports.set(id, exec); const list = groups.get(exec) ?? []; list.push(candidate); groups.set(exec, list);
  }
  for (const [exec, group] of groups) {
    const [start, end] = group, match = matches.get(exec);
    if (group.length !== 2 || !start || !end || start.decoded.value.type !== 'item.started' || end.decoded.value.type !== 'item.completed' || start.decoded.transport_id !== end.decoded.transport_id || !match || match.length !== 1) { reject('unique-paired-web-completion-required'); continue; }
    const { type, kind, id, ...content } = match[0]!.item;
    const originalAction = object(content.action), action = { ...originalAction }, streamItem = object(end.decoded.value.item), streamAction = object(streamItem.action);
    if (!observedAction(originalAction, true, interpretation)) { reject('unsupported-web-action'); continue; }
    // Exact versioned transport conversions; no generic null/field filtering.
    if (action.type === 'openPage') action.type = 'open_page';
    if (action.type === 'search' && action.query === null && !Object.hasOwn(streamAction, 'query')) delete action.query;
    if (interpretation === CODEX_WEB_INTERPRETATION && action.type === 'search' && action.queries === null && !Object.hasOwn(streamAction, 'queries')) delete action.queries;
    if (!same({ type: 'web_search', ...content, action }, streamItem)) { reject('web-content-mismatch'); continue; }
    if (promptHook && requestHook) result.pairs.push({ transport_id: start.decoded.transport_id, execution_id: exec, started: { ...location(start.source, start.line), id_occurrences: start.decoded.id_occurrences }, completed: { ...location(end.source, end.line), id_occurrences: end.decoded.id_occurrences }, transcript: match[0]!.location, prompt_hook: promptHook, request_hook: requestHook });
  }
  if (result.rejected.length) result.pairs = [];
  return result;
}

export async function* readCodexWebSource(source: EvidenceSource, report: CodexWebCompatibility | null, options: NdjsonOptions = {}): AsyncGenerator<NdjsonItem> {
  const accepted = new Map((report?.pairs ?? []).flatMap(pair => [pair.started, pair.completed]).filter(ref => ref.source_id === source.id && ref.artifact_sha256 === source.sha256).map(ref => [ref.record_ordinal, ref]));
  for await (const line of readNdjson(source.path, { ...options, includeRaw: true })) {
    const ref = accepted.get(line.ordinal);
    if (line.kind === 'gap' && line.reason === 'invalid_json' && line.raw && ref && line.sha256 === ref.sha256 && line.offset === ref.offset && line.length === ref.length) {
      try { const decoded = decodeCodex164WebRecord(line.raw, report!.client_version ?? undefined, options.maxLineBytes, report!.interpretation); yield { kind: 'record', ordinal: line.ordinal, offset: line.offset, length: line.length, sha256: ref.sha256, value: decoded.value, ...(options.includeRaw ? { raw: line.raw } : {}) }; continue; } catch { /* Keep the original gap. */ }
    }
    yield line;
  }
}
