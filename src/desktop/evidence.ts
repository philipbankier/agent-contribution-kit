import { nativeFact } from '../clients/native.js';
import { object } from '../clients/probe.js';
import { ADAPTER_VERSION, compatibleClient } from '../clients/compatibility.js';
import { assertRecord, DEFAULT_LIMITS } from '../contracts/index.js';
import type { JsonObject, NormalizedEvidence, SourceReference, TaskV1 } from '../contracts/types.js';
import type { EvidenceInventory } from '../core/client.js';
import { readNdjson } from '../evidence/ndjson.js';
import { ContributeError } from '../shared/errors.js';
import { desktopProtocol } from './capabilities.js';

export const sessionPattern = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i;
export function desktopError(message: string): never {
  throw new ContributeError('DESKTOP_EVIDENCE', message, 6, 'Keep the original files. Collect only after the prepared app session and its tools have stopped.');
}

interface Inspection {
  task: TaskV1;
  seed: Buffer;
  workspace?: string; // Omitted only at independent public verification, where the home can be redacted.
  inventory: EvidenceInventory;
}

function utc(value: unknown): string {
  if (typeof value !== 'string' || !/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d+)?Z$/.test(value) || !Number.isFinite(Date.parse(value)))
    desktopError('A native app turn has no valid UTC timestamp.');
  return new Date(value).toISOString();
}

/** Local collection and independent public validation both derive facts from native bytes.
 * No app launch, stdin/stdout or process exit is inferred from an imported transcript. */
export async function inspectDesktopEvidence({ task, seed, workspace, inventory }: Inspection) {
  const { runId, rootSessionId: root, segmentId, sources } = inventory;
  const { background, reply } = desktopProtocol(task);
  const transcript = sources.find(source => source.format === 'claude-code:transcript');
  const hooks = sources.find(source => source.format === 'claude-code:hooks');
  if (root === null || !sessionPattern.test(root) || !transcript || sources.length !== (hooks ? 2 : 1) || !sources.every(s => s.complete))
    desktopError('Expected one complete, uniquely identified root app transcript and at most one hook capture.');
  const evidence: NormalizedEvidence = {
    schema_version: 1, run_id: runId, root_session_id: root,
    sessions: [{ id: root, parent_id: null, source_ids: hooks ? [transcript.id, hooks.id] : [transcript.id], terminal_observed: true }],
    sources: [], events: [], gaps: [],
    observations: { seed: null, response: null, terminal: null, model: [], effort: [] },
  };
  let version = '', cwd = '', first = '', last = '', earliest = '', latest = '', backgroundObserved = false;
  let assistantText = false, hookStopped = false, hookPrompts = 0, lastTurnAt = '';
  const prompts: string[] = [], pending = new Set<string>(), used = new Set<string>(), questions = new Set<string>();
  let hookIndex = 0, answerCount = 0, nativeTerminal = false, modelOnAnswer = false;
  const observation = evidence.observations;
  function matchWorkspace(value: unknown) {
    if (typeof value !== 'string' || (workspace ? value !== workspace :
      value !== '[REDACTED:home_path]/' + runId && (!value.startsWith('/') || !value.endsWith('/' + runId))) || (cwd && value !== cwd))
      desktopError('Native evidence must identify the exact prepared folder, without a worktree or a directory switch.');
    cwd = value;
  }
  for (const source of hooks ? [transcript, hooks] : [transcript]) {
    let count = 0;
    const hook = source === hooks;
    if (hook) nativeTerminal = !!observation.terminal;
    for await (const line of readNdjson(source.path, { maxLineBytes: DEFAULT_LIMITS.ndjson_line_bytes, maxTotalBytes: DEFAULT_LIMITS.native_export_bytes })) {
      if (line.kind !== 'record') desktopError('The native transcript or hook capture has a missing, changing or malformed record.');
      const raw = object(line.value), row = hook ? object(raw.payload) : raw, msg = object(row.message);
      const fact = nativeFact('claude-code', raw, source.format);
      const ref = (json_pointer: string): SourceReference => ({ artifact_sha256: source.sha256, record_ordinal: line.ordinal, json_pointer });
      const turn = !hook && (row.type === 'user' || row.type === 'assistant');
      if (hook ? row.session_id !== root : ((turn || row.sessionId !== undefined) && row.sessionId !== root))
        desktopError('The app evidence mixes sessions or lacks its native session identity.');
      if ((turn && !first) || row.cwd !== undefined) matchWorkspace(row.cwd);
      if (!hook && (row.agentId || row.isSidechain === true || row.forkedFrom || row.isApiErrorMessage === true || row.is_error === true))
        desktopError('A fork, sidechain or provider error cannot establish a fresh, finished app trial.');
      if (fact.resume || fact.child || fact.spawnCalls.length || fact.type === 'SubagentStart' || fact.type === 'SubagentStop')
        desktopError('This app capture contains a resume or descendant without an independently linked and settled transcript.');
      if (!hook && row.version !== undefined) {
        if (typeof row.version !== 'string' || !compatibleClient('claude-code', row.version, ADAPTER_VERSION) || (version && version !== row.version))
          desktopError('The app transcript contains incompatible or conflicting client versions.');
        version = row.version;
      }
      if (!hook && row.background !== undefined) {
        if (row.background !== background) desktopError('The recorded app background differs from the published line.');
        backgroundObserved = true;
      }
      if (++count > 100_000) desktopError('The native app source exceeds the supported record count.');
      // Retain non-timestamped metadata in the source, without inventing event times.
      if (!turn && !hook && !row.timestamp) continue;
      const at = utc(hook ? raw.received_at : row.timestamp);
      if (!earliest || at < earliest) earliest = at;
      if (!latest || at > latest) latest = at;
      evidence.events.push({ run_id: runId, segment_id: segmentId, source_id: source.id, ordinal: line.ordinal,
        received_at: at, native_at: at, actor_id: root, parent_id: null, native_type: fact.type, kind: fact.kind,
        reference: ref(hook ? '/payload/hook_event_name' : '/type'), model: fact.model, effort: fact.effort, related_session_id: null });
      if (!hook && row.type === 'assistant' && fact.model && fact.modelPointer) observation.model.push({ value: fact.model, source: 'native', evidence: ref(fact.modelPointer) });
      if (fact.effort && fact.effortPointer) observation.effort.push({ value: fact.effort, source: 'native', evidence: ref(fact.effortPointer) });
      if (hook) {
        if (raw.sequence !== line.ordinal || typeof row.hook_event_name !== 'string')
          desktopError('The captured hook sequence has an unknown entry, gap or duplicate.');
        if (fact.type === 'UserPromptSubmit') {
          if (typeof row.prompt !== 'string') desktopError('A recorded prompt hook is missing its text.');
          const index = prompts.indexOf(row.prompt, hookIndex);
          if (index < 0) desktopError('A recorded app prompt differs from the corresponding native user turn.');
          hookIndex = index + 1;
          hookPrompts++;
        }
        if (at > lastTurnAt && ['UserPromptSubmit', 'SessionStart', 'PreToolUse'].includes(fact.type))
          desktopError('An app hook records new activity after the final native model response.');
        if (fact.type === 'Stop' && at >= lastTurnAt && fact.idle !== false) {
          hookStopped = true;
          observation.terminal ??= ref('/payload/hook_event_name');
          if (at > last) last = at;
        } else if (fact.type !== 'SessionEnd') hookStopped = false;
        continue;
      }
      if (!turn) {
        if (row.type === 'system' && row.subtype === 'turn_duration' && row.sessionId === root && assistantText && !pending.size && at >= lastTurnAt) {
          observation.terminal ??= ref('/subtype');
          last = at;
        }
        continue;
      }
      if (msg.role !== row.type) desktopError('A native app turn lacks its matching user or assistant role.');
      if (!first && row.type !== 'user') desktopError('Native inference precedes the published seed.');
      if (first && at < first) desktopError('A native turn predates the first prompt.');
      last = lastTurnAt = at;
      const parts = Array.isArray(msg.content) ? msg.content.map(object) : [];
      if (row.type === 'user') {
        const results = parts.filter(part => part.type === 'tool_result');
        if (results.length) {
          if (!first || results.length !== parts.length) desktopError('A tool result contains extra user guidance or precedes the seed.');
          for (const part of results) {
            if (typeof part.tool_use_id !== 'string' || !pending.delete(part.tool_use_id))
              desktopError('A tool result does not match an outstanding tool request in this trial.');
            if (questions.has(part.tool_use_id)) {
              const answers = Object.values(object(object(row.toolUseResult).answers));
              if ((part.content !== reply && !answers.length) || answers.some(value => value !== reply))
                desktopError('A structured app question lacks the exact published reply.');
              answerCount++;
            }
          }
        } else {
          const text = typeof msg.content === 'string' ? msg.content : parts.length === 1 && parts[0]?.type === 'text' ? parts[0].text : null;
          if (typeof text !== 'string' || row.isMeta || row.isCompactSummary) desktopError('An app user turn is ambiguous or includes additional context.');
          if (!first) {
            if (!Buffer.from(text).equals(seed)) desktopError('The initial app prompt differs from the exact published seed.');
            first = at;
            observation.seed = ref(typeof msg.content === 'string' ? '/message/content' : '/message/content/0/text');
          } else if (text !== reply || !assistantText || pending.size) desktopError('Only the exact published reply after a model response is allowed.');
          prompts.push(text);
        }
        assistantText = false;
        observation.terminal = null;
      } else {
        observation.terminal = null;
        const answer = parts.findIndex(part => part.type === 'text' && typeof part.text === 'string' && !!part.text.trim());
        if (answer >= 0 || (typeof msg.content === 'string' && msg.content.trim())) {
          assistantText = true;
          modelOnAnswer = !!fact.model && fact.model !== '<synthetic>';
          observation.response = ref(answer < 0 ? '/message/content' : '/message/content/' + answer + '/text');
        }
        for (const part of parts) if (part.type === 'tool_use') {
          if (typeof part.id !== 'string' || !part.id || used.has(part.id)) desktopError('A tool request is missing its unique ID.');
          if (part.name === 'AskUserQuestion') questions.add(part.id);
          used.add(part.id); pending.add(part.id); assistantText = false;
        }
        if (msg.stop_reason && !['end_turn', 'stop_sequence', 'tool_use'].includes(String(msg.stop_reason)))
          desktopError('The native model stopped for an unsupported or incomplete reason.');
        if (assistantText && !pending.size && ['end_turn', 'stop_sequence'].includes(String(msg.stop_reason)))
          observation.terminal = ref('/message/stop_reason');
      }
    }
    evidence.sources.push({ id: source.id, artifact_id: source.artifact_id, sha256: source.sha256, format: source.format, record_count: count, complete: true });
  }
  if (!first || !version || !modelOnAnswer || !observation.model.length || !observation.response || !assistantText || !observation.terminal || pending.size || last < first)
    desktopError('The transcript lacks a finished native model response, version, settled tools or a final turn boundary.');
  if (hooks && !nativeTerminal && !hookStopped) desktopError('No hook establishes the final app turn boundary.');
  const hookCoverage = !hooks ? 'none' : hookStopped && hookPrompts === prompts.length ? 'prompts-and-stop' : 'partial';
  const desktop: JsonObject = { client_version: version, evidence: hooks ? 'transcript-and-hooks' : 'transcript-only',
    replies: prompts.length - 1 + answerCount, hook_coverage: hookCoverage, background, background_observed: backgroundObserved, earliest, latest };
  evidence.extensions = { desktop };
  assertRecord('normalized-evidence', evidence);
  return { evidence, desktop, first, last, version };
}
