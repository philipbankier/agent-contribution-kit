import { mkdir, readdir, lstat, open } from 'node:fs/promises';
import { join, relative, resolve, isAbsolute } from 'node:path';
import { fileURLToPath } from 'node:url';
import { homedir } from 'node:os';
import { hashFile, snapshotFile } from '../artifacts/index.js';
import { readNdjson } from '../evidence/ndjson.js';
import { DEFAULT_LIMITS, assertRecord, parseJsonStrict, recordDigest } from '../contracts/index.js';
import type { ClientId, NormalizedEvidence, SourceReference } from '../contracts/types.js';
import type { CollectRequest, EvidenceInventory, EvidenceSource, ProbeOptions } from '../core/client.js';
import { readBounded, resolveWithin } from '../shared/io.js';
import { clientHome, object, string } from './probe.js';
import { nativeFact } from './native.js';
import { CODEX_WEB_INTERPRETATION, type CodexWebInterpretation, corroborateCodexWeb, readCodexWebSource } from './codex-web.js';

function safeId(value: string): boolean { return /^[a-zA-Z0-9_./:-]{1,256}$/.test(value) && !value.includes('..'); }
function timestamp(value: string | null): string | null { return value && Number.isFinite(Date.parse(value)) ? new Date(value).toISOString() : null; }
async function exactFile(root: string, suffix: string, depth: number): Promise<string | null> {
  let visited = 0;
  async function visit(directory: string, remaining: number): Promise<string | null> {
    const entries = await readdir(directory, { withFileTypes: true }).catch(() => []);
    for (const entry of entries) {
      if (++visited > 100_000) return null;
      if (entry.isFile() && entry.name.endsWith(suffix)) return join(directory, entry.name);
      if (entry.isDirectory() && remaining > 0) { const found = await visit(join(directory, entry.name), remaining - 1); if (found) return found; }
    }
    return null;
  }
  return visit(root, depth);
}
/** All file paths are treated as untrusted references, including paths emitted by hooks. */
async function approvedNativePath(client: ClientId, candidate: string, options: ProbeOptions): Promise<string> {
  let path = candidate;
  if (candidate.startsWith('~/')) path = join(options.homeDirectory ?? homedir(), candidate.slice(2));
  if (/^[a-z]+:/i.test(candidate) && !/^[a-z]:[\\/]/i.test(candidate)) {
    const url = new URL(candidate); if (url.protocol !== 'file:' || (url.hostname && url.hostname !== 'localhost')) throw new Error('Remote transcript locator');
    path = fileURLToPath(url);
  }
  const storage = clientHome(client, options), root = client === 'codex' ? join(storage, 'sessions') : client === 'claude-code' ? join(storage, 'projects') : storage;
  const local = relative(root, resolve(path)); if (!local || isAbsolute(local) || local === '..' || local.startsWith('../') || local.startsWith('..\\')) throw new Error('Transcript escapes expected storage');
  return resolveWithin(root, local.split('\\').join('/'));
}
async function verifyNativeIdentity(client: ClientId, path: string, expected: string, parent: string | null, maxLine: number): Promise<void> {
  // Inspect only a bounded metadata prefix before copying any full native history.
  let count = 0;
  for await (const line of readNdjson(path, { maxLineBytes: maxLine })) {
    if (++count > 64 || line.kind === 'gap') break;
    const value = object(line.value), payload = object(value.payload);
    if (client === 'codex' && value.type === 'session_meta') {
      const fact = nativeFact(client, line.value, 'codex:transcript');
      if (payload.id === expected && fact.parent === parent &&
        (typeof payload.parent_thread_id !== 'string' || payload.parent_thread_id === parent)) return;
      break;
    }
    if (client === 'claude-code') {
      if (value.agentId === expected) return;
      if (value.sessionId === expected && !value.agentId) return;
      if (parent && value.sessionId === parent && value.agentId === expected) return;
    }
    if (client === 'antigravity-cli' && (value.conversation_id === expected || value.conversationId === expected)) return;
    // The pinned Antigravity transcript omits conversation IDs. Its native hook
    // locator and UUID-named brain directory are the available identity link.
    if (client === 'antigravity-cli' && /^[a-f0-9-]{36}$/i.test(expected) &&
      path.split('\\').join('/').endsWith(`/antigravity-cli/brain/${expected}/.system_generated/logs/transcript_full.jsonl`) &&
      count === 1 && value.step_index === 0 && (value.type === 'USER_INPUT' ||
        (parent && value.type === 'SYSTEM_MESSAGE' && typeof value.content === 'string' && value.content.includes(` sender=${parent} priority=`)))) return;
  }
  throw new Error('Transcript session identity unavailable or mismatched');
}
export async function collectEvidence(client: ClientId, request: CollectRequest, options: ProbeOptions = {}): Promise<EvidenceInventory> {
  const directory = join(request.runDirectory, 'private', 'native', request.segmentId); await mkdir(directory, { recursive: true, mode: 0o700 });
  const result: EvidenceInventory = { ...(request.clientVersion ? { clientVersion: request.clientVersion } : {}), ...(options.evidencePolicy ? { evidencePolicy: options.evidencePolicy } : {}), runId: request.runId, segmentId: request.segmentId, rootSessionId: request.nativeSessionId, sources: [], sessions: [], gaps: [] };
  const sessions = new Map<string, EvidenceInventory['sessions'][number]>(), candidates = new Map<string, Set<string>>(), copied = new Set<string>();
  const observedIdentities = new Set<string>();
  const pendingSpawns = new Map<string, string>(), aliases = new Map<string, string>(); let total = 0;
  const gap = (code: string, description: string, session: string | null = null, source: string | null = null) => {
    code = code.toLowerCase().replaceAll('_', '-');
    if (!result.gaps.some(g => g.code === code && g.session_id === session && g.source_id === source)) result.gaps.push({ code, description, session_id: session, source_id: source, required: true });
  };
  const session = (id: string, parent: string | null) => {
    if (!safeId(id)) { gap('INVALID_SESSION_ID', 'A native session identifier is malformed.'); return null; }
    const prior = sessions.get(id); if (prior) { if (parent && prior.parent_id && parent !== prior.parent_id) gap('SESSION_PARENT_CONFLICT', 'A child has inconsistent parent links.', id); else if (parent) prior.parent_id = parent; return prior; }
    const item = { id, parent_id: parent, source_ids: [] as string[], terminal_observed: false }; sessions.set(id, item); return item;
  };
  if (result.rootSessionId) session(result.rootSessionId, null);
  const candidate = (id: string, path: string) => {
    // The stream links the display transcript; hooks link the lossless sibling.
    if (client === 'antigravity-cli') path = path.replace(/\/transcript\.jsonl$/, '/transcript_full.jsonl');
    if (!candidates.has(id)) candidates.set(id, new Set()); candidates.get(id)!.add(path);
  };
  async function inspect(source: EvidenceSource, expectedSession: string | null): Promise<void> {
    let activeSession = expectedSession, forkedFrom: string | null = null, inherited = false;
    for await (const line of readNdjson(source.path, { maxLineBytes: request.maxLineBytes, maxTotalBytes: request.maxExportBytes })) {
      if (line.kind === 'gap') { source.complete = false; gap('NATIVE_PARSE_GAP', `Native records include ${line.reason}.`, activeSession, source.id); continue; }
      const fact = nativeFact(client, line.value, source.format);
      if (fact.session) observedIdentities.add(fact.session);
      if (fact.parent) observedIdentities.add(fact.parent);
      const codexHook = client === 'codex' && source.format.endsWith(':hooks');
      if (codexHook && string(object(object(line.value).payload).session_id) !== result.rootSessionId) { gap('HOOK_ROOT_MISMATCH', 'A Codex hook belongs to another native root.', fact.child ?? fact.session, source.id); continue; }
      if (fact.beginsOwnContext && expectedSession && fact.session === expectedSession) { activeSession = expectedSession; inherited = false; }
      if (fact.kind === 'session_start' && fact.session) {
        if (!result.rootSessionId && !fact.parent) result.rootSessionId = fact.session;
        if (expectedSession && fact.session !== expectedSession && source.format.endsWith(':transcript')) {
          if (fact.session === forkedFrom) { inherited = true; activeSession = fact.session; continue; }
          gap('TRANSCRIPT_ID_MISMATCH', 'A selected transcript belongs to another session.', expectedSession, source.id); continue;
        }
        if (fact.forkedFrom) forkedFrom = fact.forkedFrom;
        if (fact.alias) aliases.set(fact.alias, fact.session);
        activeSession = fact.session;
        const knownParent = sessions.get(fact.session)?.parent_id;
        if ((client === 'antigravity-cli' || client === 'codex') && source.format.endsWith(':hooks') && fact.session !== result.rootSessionId && knownParent === undefined && !fact.parent) { gap('UNLINKED_HOOK_SESSION', 'A hook session has no observed spawn relationship.', fact.session, source.id); continue; }
        session(fact.session, fact.parent ?? knownParent ?? (fact.session === result.rootSessionId ? null : result.rootSessionId || null));
      }
      if (inherited) continue; // Fork prefix is retained as context; it is not a second execution of the parent's tools.
      const actor = codexHook && fact.child ? sessions.get(fact.child)?.parent_id ?? fact.session : fact.session ?? activeSession ?? result.rootSessionId;
      if (actor) {
        const item = sessions.get(actor) ?? (source.format.endsWith(':hooks') && actor !== result.rootSessionId ? null : session(actor, actor === result.rootSessionId ? null : result.rootSessionId || null));
        if (!item) { gap('UNLINKED_HOOK_SESSION', 'A hook refers to a session outside the observed child graph.', actor, source.id); continue; }
        if (!item.source_ids.includes(source.id)) item.source_ids.push(source.id);
        if (actor === result.rootSessionId && source.format.endsWith(':stream') &&
          (['session_start', 'user_input', 'tool_call', 'assistant_output', 'agent_spawn', 'context_change'].includes(fact.kind) || ['turn.started', 'turn.failed'].includes(fact.type) || fact.type === 'result' && !fact.terminal)) item.terminal_observed = false;
        if (client === 'codex' && actor !== result.rootSessionId && source.format.endsWith(':transcript') &&
          (['session_start', 'user_input', 'tool_call', 'tool_result', 'assistant_output', 'agent_spawn', 'context_change'].includes(fact.kind) || fact.type === 'event_msg:task_started')) item.terminal_observed = false;
        // Historical root turns cannot settle the current execution segment.
        if (fact.terminal && (actor !== result.rootSessionId || source.format.endsWith(':stream'))) item.terminal_observed = true;
        if (fact.transcript) candidate(actor, fact.transcript);
      }
      if (fact.spawnCall && actor) pendingSpawns.set(fact.spawnCall, actor);
      if (actor) for (const id of fact.spawnCalls) pendingSpawns.set(id, actor);
      const links = [...fact.children, ...(fact.child ? [{ id: fact.child, transcript: fact.childTranscript }] : [])];
      const parent = fact.resultCall ? pendingSpawns.get(fact.resultCall) : actor;
      for (const link of links) {
        const immediateParent = codexHook ? sessions.get(link.id)?.parent_id : parent;
        if (codexHook && !immediateParent) { gap('UNLINKED_HOOK_SESSION', 'A hook child lacks root-reachable owning metadata.', link.id, source.id); continue; }
        if (immediateParent && link.id !== immediateParent) {
          const child = session(link.id, immediateParent);
          if (child && fact.type === 'SubagentStart') child.terminal_observed = false;
          if (child && fact.idle === true) child.terminal_observed = true;
          if (link.transcript) candidate(link.id, link.transcript);
        }
      }
      if (links.length && parent) { if (fact.resultCall) pendingSpawns.delete(fact.resultCall); if (fact.spawnCall) pendingSpawns.delete(fact.spawnCall); }
    }
  }
  async function add(path: string, format: string, expectedSession: string | null, native: boolean): Promise<void> {
    const safe = native ? await approvedNativePath(client, path, options) : await resolveWithin(request.runDirectory, relative(request.runDirectory, path).split('\\').join('/'));
    if (copied.has(safe)) return;
    const id = `${request.segmentId}-source-${result.sources.length + 1}`, destination = join(directory, `${id}.${format.endsWith(':stderr') ? 'bin' : 'ndjson'}`);
    if (native) {
      if (!expectedSession) throw new Error('Missing selected session identity');
      await verifyNativeIdentity(client, safe, expectedSession, sessions.get(expectedSession)?.parent_id ?? null, request.maxLineBytes);
    }
    const digest = await snapshotFile(safe, destination, { maxBytes: request.maxExportBytes - total }); total += digest.size_bytes;
    copied.add(safe);
    const source: EvidenceSource = { id, artifact_id: id, path: destination, sha256: digest.sha256, format, complete: true };
    result.sources.push(source);
    if (!format.endsWith(':stderr')) await inspect(source, expectedSession);
  }
  await add(request.process.stdout_path, `${client}:stream`, result.rootSessionId || null, false);
  await add(request.process.stderr_path, `${client}:stderr`, result.rootSessionId || null, false);
  // A resumed Codex root retains historical task-name spawn results, while its
  // new hooks need not repeat the old child UUID. Establish same-run ancestor
  // hints before inspecting current hooks; no historical ending is imported.
  if (client === 'codex' && request.nativeSessionId && request.priorCaptures?.length) {
    const links: { id: string; parent: string }[] = []; let inspectedBytes = 0;
    for (const capture of request.priorCaptures) {
      if (capture.runId !== request.runId || capture.rootSessionId !== result.rootSessionId || capture.segmentId === request.segmentId) { gap('PRIOR_CAPTURE_MISMATCH', 'A prior capture is outside this exact run and native root.'); continue; }
      for (const source of capture.sources.filter(source => source.format === 'codex:transcript')) {
        const local = relative(request.runDirectory, source.path).split('\\').join('/');
        if (!local.startsWith('private/')) { gap('PRIOR_CAPTURE_UNSAFE', 'An earlier locator is outside private run storage.'); continue; }
        const path = await resolveWithin(request.runDirectory, local);
        const digest = await hashFile(path, { maxBytes: request.maxExportBytes - inspectedBytes }); inspectedBytes += digest.size_bytes;
        if (digest.sha256 !== source.sha256) { gap('PRIOR_CAPTURE_CHANGED', 'An earlier captured source no longer matches its recorded hash.'); continue; }
        for await (const line of readNdjson(path, { maxLineBytes: request.maxLineBytes, maxTotalBytes: request.maxExportBytes })) {
          if (line.kind !== 'record') break;
          const value = object(line.value);
          if (value.type === 'session_meta') {
            const fact = nativeFact(client, line.value, source.format);
            if (fact.session && fact.parent && /^[a-f0-9-]{16,64}$/i.test(fact.session) && capture.sessions.some(session => session.id === fact.session && session.parent_id === fact.parent)) links.push({ id: fact.session, parent: fact.parent });
          }
          break; // Only the owning metadata record, never inherited history.
        }
      }
    }
    for (let depth = 0; depth < 32; depth++) {
      let added = false;
      for (const link of links) if (sessions.has(link.parent)) { const existed = sessions.has(link.id); session(link.id, link.parent); if (!existed) added = true; }
      if (!added) break;
    }
  }
  const hooksDirectory = join(request.runDirectory, 'private', 'hooks', request.segmentId);
  const hookFiles: string[] = await readdir(hooksDirectory).catch((): string[] => []);
  if (hookFiles.some(n => /^failure-[a-f0-9-]+\.json$/.test(n))) gap('HOOK_CAPTURE_FAILED', 'At least one recorder hook reported an I/O or capture failure.');
  const hookNames = hookFiles.filter(n => /^[0-9]+-[a-f0-9-]+\.json$/.test(n)).sort();
  if (hookNames.length) {
    const combinedPath = join(directory, 'hook-snapshot.ndjson'), combined = await open(combinedPath, 'wx', 0o600); let bytes = 0;
    try {
      let expectedSequence = 0;
      for (const name of hookNames) {
        const data = await readBounded(await resolveWithin(hooksDirectory, name), Math.min(2 * 1024 * 1024 + 1024, request.maxLineBytes));
        const envelope = object(parseJsonStrict(data));
        if (envelope.sequence !== undefined && envelope.sequence !== expectedSequence) gap('HOOK_SEQUENCE_GAP', 'Hook records have a missing or duplicate allocated sequence.');
        expectedSequence++; bytes += data.length;
        if (bytes + total > request.maxExportBytes) { gap('HOOK_SIZE_LIMIT', 'Hook capture exceeds the selected export ceiling.'); break; }
        await combined.writeFile(data);
      }
      if (hookFiles.includes('.sequence.json')) {
        const state = object(parseJsonStrict(await readBounded(join(hooksDirectory, '.sequence.json'), 4096)));
        if (state.next !== expectedSequence) gap('HOOK_SEQUENCE_GAP', 'Hook sequence state includes records that were not captured.');
      }
      await combined.sync();
    } finally { await combined.close(); }
    if (client === 'codex') {
      // Hooks associate UUIDs with this root but flatten nested ancestry. Read
      // only owning metadata for those exact UUIDs before copying any history.
      const hints = new Map<string, Set<string>>();
      for await (const line of readNdjson(combinedPath, { maxLineBytes: request.maxLineBytes, maxTotalBytes: request.maxExportBytes })) {
        if (line.kind !== 'record') continue;
        const payload = object(object(line.value).payload), fact = nativeFact(client, line.value, 'codex:hooks');
        if (!result.rootSessionId && fact.kind === 'session_start' && !payload.agent_id && fact.session) { result.rootSessionId = fact.session; session(fact.session, null); }
        if (payload.session_id !== result.rootSessionId) { gap('HOOK_ROOT_MISMATCH', 'A Codex hook belongs to another native root.', fact.child ?? fact.session); continue; }
        const id = string(payload.agent_id); if (!id || id === result.rootSessionId) continue;
        if (!/^[a-f0-9-]{16,64}$/i.test(id)) { gap('INVALID_SESSION_ID', 'A Codex hook child identifier is malformed.', id); continue; }
        if (hints.size >= 100_000 && !hints.has(id)) { gap('DESCENDANT_COUNT_LIMIT', 'The selected hook graph exceeds its bounded session count.'); break; }
        const paths = hints.get(id) ?? new Set<string>();
        const path = fact.childTranscript ?? (fact.session === id ? fact.transcript : null);
        if (path) paths.add(path); hints.set(id, paths);
      }
      const edges = new Map<string, string>(), rejected = new Set<string>(); let metadataBytes = 0;
      for (const [id, paths] of hints) {
        if (!paths.size) { const found = await exactFile(join(clientHome(client, options), 'sessions'), `-${id}.jsonl`, 3); if (found) paths.add(found); }
        if (!paths.size) gap('TRANSCRIPT_UNREADABLE', 'The selected child has no readable owning metadata.', id);
        for (const path of paths) {
          if (metadataBytes >= request.maxExportBytes) { gap('METADATA_SIZE_LIMIT', 'Selected owning metadata exceeds the bounded export allowance.', id); break; }
          candidate(id, path);
          try {
            const safe = await approvedNativePath(client, path, options); let found = false;
            for await (const line of readNdjson(safe, { maxLineBytes: request.maxLineBytes, maxTotalBytes: request.maxExportBytes })) {
              metadataBytes += line.length;
              if (metadataBytes > request.maxExportBytes || line.kind !== 'record') throw new Error('Metadata capture bound');
              const value = object(line.value), payload = object(value.payload), fact = nativeFact(client, line.value, 'codex:transcript');
              if (value.type !== 'session_meta' || fact.session !== id || !fact.parent || fact.parent === id || !/^[a-f0-9-]{16,64}$/i.test(fact.parent) || (typeof payload.parent_thread_id === 'string' && payload.parent_thread_id !== fact.parent)) throw new Error('Owning metadata mismatch');
              if (edges.has(id) && edges.get(id) !== fact.parent) { rejected.add(id); gap('SESSION_PARENT_CONFLICT', 'A child has inconsistent owning metadata.', id); }
              edges.set(id, fact.parent); found = true; break;
            }
            if (!found) throw new Error('Owning metadata absent');
          } catch { gap('TRANSCRIPT_UNREADABLE', 'A selected child owning record is unavailable or mismatched.', id); }
        }
      }
      for (let depth = 0; depth < 32; depth++) {
        let added = false;
        for (const [id, parent] of edges) if (!rejected.has(id) && sessions.has(parent)) { const existed = sessions.has(id); session(id, parent); if (!existed) added = true; }
        if (!added) break;
      }
      for (const id of hints.keys()) if (!sessions.has(id)) { gap('UNLINKED_HOOK_SESSION', 'A hook child lacks root-reachable owning metadata.', id); gap('TRANSCRIPT_MISSING', 'The selected session has no safely linked native transcript.', id); }
    }
    if (client === 'antigravity-cli') {
      // Child SessionStart can precede its parent's tool result. Establish only
      // observed, root-reachable edges before assigning hook ownership; do not
      // turn every child/grandchild into a direct child of the root.
      const calls = new Map<string, string>(), edges: { parent: string; child: string; transcript: string | null }[] = [];
      for await (const line of readNdjson(combinedPath, { maxLineBytes: request.maxLineBytes, maxTotalBytes: request.maxExportBytes })) {
        if (line.kind !== 'record') continue;
        const fact = nativeFact(client, line.value, `${client}:hooks`), actor = fact.session;
        if (fact.spawnCall && actor) calls.set(fact.spawnCall, actor);
        const parent = fact.resultCall ? calls.get(fact.resultCall) : actor;
        if (parent) for (const link of [...fact.children, ...(fact.child ? [{ id: fact.child, transcript: fact.childTranscript }] : [])]) if (link.id !== parent) edges.push({ parent, child: link.id, transcript: link.transcript });
      }
      for (let depth = 0; depth < 32; depth++) {
        let added = false;
        for (const edge of edges) if (sessions.has(edge.parent)) { const existed = sessions.has(edge.child); session(edge.child, edge.parent); if (edge.transcript) candidate(edge.child, edge.transcript); if (!existed) added = true; }
        if (!added) break;
      }
    }
    await add(combinedPath, `${client}:hooks`, result.rootSessionId || null, false);
  } else gap('HOOKS_NOT_OBSERVED', 'No recorder hooks were observed; hook trust or native lifecycle coverage is missing.', result.rootSessionId || null);
  const storage = clientHome(client, options);
  // Enumerate names only. Read a file only after exact current-root/observed-child matching.
  for (let pass = 0; pass < 32; pass++) {
    let changed = false;
    for (const [id, value] of [...sessions]) {
      if (value.source_ids.some(sourceId => result.sources.find(s => s.id === sourceId)?.format.endsWith(':transcript'))) continue;
      let paths = [...(candidates.get(id) ?? [])];
      if (!paths.length && /^[a-f0-9-]{16,64}$/i.test(id)) {
        const found = client === 'codex' ? await exactFile(join(storage, 'sessions'), `-${id}.jsonl`, 3) : client === 'claude-code' ? await exactFile(join(storage, 'projects'), `${id}.jsonl`, 3) : null;
        if (found) paths = [found];
      }
      for (const path of paths) if (!copied.has(path)) {
        try { await add(path, `${client}:transcript`, id, true); changed = true; }
        catch { gap('TRANSCRIPT_UNREADABLE', 'A referenced native transcript could not be safely copied within the export ceiling.', id); }
      }
    }
    if (!changed) break;
    if (pass === 31) gap('DESCENDANT_DEPTH_LIMIT', 'The descendant graph exceeds the supported capture depth.');
  }
  for (const [alias, canonical] of aliases) {
    if (alias === canonical || !sessions.has(alias)) continue;
    const duplicate = sessions.get(alias)!, target = sessions.get(canonical);
    if (target && (!duplicate.parent_id || duplicate.parent_id === target.parent_id)) sessions.delete(alias);
    else gap('SESSION_ALIAS_CONFLICT', 'A native agent path has contradictory parent linkage.', alias);
  }
  // A requested --session-id is a locator, not a native observation. If the
  // process supplied no such identity, do not publish the requested ID as fact.
  if (options.evidencePolicy === 'reviewed' && result.rootSessionId && !observedIdentities.has(result.rootSessionId)) {
    sessions.delete(result.rootSessionId);
    result.rootSessionId = null;
  }
  if (!result.rootSessionId) gap('ROOT_SESSION_UNAVAILABLE', 'The native root session ID was not observed.');
  // Hook sequence is the only cross-source lifecycle sequence. A later reawakening wins over an older transcript's final answer.
  const lastChildHook = new Map<string, boolean>();
  for (const source of result.sources.filter(s => s.format.endsWith(':hooks'))) for await (const line of readNdjson(source.path, { maxLineBytes: request.maxLineBytes, maxTotalBytes: request.maxExportBytes })) {
    if (line.kind !== 'record') continue;
    const fact = nativeFact(client, line.value, source.format);
    if (fact.child && fact.type === 'SubagentStart') lastChildHook.set(aliases.get(fact.child) ?? fact.child, false);
    if (fact.child && fact.type === 'SubagentStop') lastChildHook.set(aliases.get(fact.child) ?? fact.child, true);
    if (client === 'antigravity-cli' && fact.session && fact.session !== result.rootSessionId) {
      if (['SessionStart', 'PreInvocation'].includes(fact.type)) lastChildHook.set(fact.session, false);
      if (fact.type === 'Stop') lastChildHook.set(fact.session, fact.terminal === 'completed');
    }
  }
  for (const [id, stopped] of lastChildHook) if (!stopped && sessions.has(id)) sessions.get(id)!.terminal_observed = false;
  for (const [id, value] of sessions) {
    if (!value.source_ids.some(sourceId => result.sources.find(s => s.id === sourceId)?.format.endsWith(':transcript'))) gap('TRANSCRIPT_MISSING', 'The selected session has no captured native transcript.', id);
    if (!value.terminal_observed) gap('SESSION_NOT_SETTLED', 'No terminal event or settled child hook was observed.', id);
  }
  // Claude hooks use a different ID from Agent tool_use_id. The observed child graph closes its spawn coverage.
  const spawnCounts = new Map<string, number>();
  for (const parent of pendingSpawns.values()) spawnCounts.set(parent, (spawnCounts.get(parent) ?? 0) + 1);
  if ([...spawnCounts].some(([parent, count]) => client !== 'claude-code' || [...sessions.values()].filter(s => s.parent_id === parent).length < count)) gap('UNRESOLVED_SPAWN', 'One or more native agent spawns lack a linked child transcript.', result.rootSessionId);
  if (!request.process.capture_complete) gap('PROCESS_CAPTURE_INCOMPLETE', 'The process recorder did not capture a complete stream.', result.rootSessionId);
  result.sessions = [...sessions.values()];
  if (client === 'codex') return interpretCapturedCodexInventory(result, { maxLineBytes: request.maxLineBytes, maxTotalBytes: request.maxExportBytes });
  return result;
}

/** Separate derived inventory; never writes or mutates the captured inventory.
 * Only a wholly reparsed stream can resolve its original invalid_json finding.
 */
export async function interpretCapturedCodexInventory(inventory: EvidenceInventory, limits: { maxLineBytes?: number; maxTotalBytes?: number } = {}, interpretation: CodexWebInterpretation = CODEX_WEB_INTERPRETATION): Promise<EvidenceInventory> {
  if (inventory.rootSessionId === null) return structuredClone(inventory);
  const result = structuredClone(inventory), report = await corroborateCodexWeb(result.sources, inventory.rootSessionId, result.clientVersion, limits, interpretation);
  for (const source of result.sources) {
    if (!report.pairs.some(pair => pair.started.source_id === source.id)) continue;
    let complete = true;
    for await (const line of readCodexWebSource(source, report, limits)) if (line.kind === 'gap') complete = false;
    if (!complete) continue;
    source.complete = true;
    result.gaps = result.gaps.filter(gap => !(gap.code === 'native-parse-gap' && gap.source_id === source.id && gap.description === 'Native records include invalid_json.'));
  }
  return result;
}
export async function normalizeEvidence(client: ClientId, inventory: EvidenceInventory, interpretation: CodexWebInterpretation = CODEX_WEB_INTERPRETATION): Promise<NormalizedEvidence> {
  const body = { run_id: inventory.runId, sessions: structuredClone(inventory.sessions), sources: [], events: [], gaps: [...inventory.gaps], observations: { model: [], effort: [], seed: null, response: null, terminal: null } };
  const output: NormalizedEvidence = inventory.evidencePolicy === 'reviewed' || inventory.rootSessionId === null
    ? { ...body, schema_version: 2, root_session_id: inventory.rootSessionId }
    : { ...body, schema_version: 1, root_session_id: inventory.rootSessionId };
  const normalizedAt = new Date().toISOString(), aliases = new Map<string, string>();
  let rootPrompt: string | null = null, nativeSeedObserved = false;
  const compatibility = client === 'codex' && inventory.rootSessionId !== null ? await corroborateCodexWeb(inventory.sources, inventory.rootSessionId, inventory.clientVersion, {}, interpretation) : null;
  // The full lossless report can exceed the metadata ceiling. Keep it as a
  // separately reproducible diagnostic; this fixed-size index is never proof.
  if (compatibility?.pairs.length) output.extensions = { codex_web_compatibility: { interpretation: compatibility.interpretation, report_sha256: recordDigest(compatibility), pair_count: compatibility.pairs.length } };
  for (const source of inventory.sources) {
    const digest = await hashFile(source.path, { maxBytes: DEFAULT_LIMITS.native_export_bytes });
    if (digest.sha256 !== source.sha256) throw new Error('Captured native source changed before normalization');
    let records = 0, complete = source.complete, actor = inventory.sessions.find(s => s.source_ids.includes(source.id))?.id ?? inventory.rootSessionId;
    const owner = actor; let forkedFrom: string | null = null, inherited = false;
    if (!source.format.endsWith(':stderr')) for await (const line of readCodexWebSource(source, compatibility)) {
      records++;
      if (line.kind === 'gap') { complete = false; output.gaps.push({ code: 'normalization-gap', description: `Native source contains ${line.reason}.`, session_id: actor, source_id: source.id, required: true }); continue; }
      if (output.events.length >= 100_000) { complete = false; output.gaps.push({ code: 'normalization-limit', description: 'The event index exceeds its bounded record ceiling.', session_id: actor, source_id: source.id, required: true }); break; }
      const fact = nativeFact(client, line.value, source.format);
      if (source.format.endsWith(':transcript') && line.ordinal === 0 && fact.session === owner) forkedFrom = fact.forkedFrom;
      if (fact.alias && fact.session && fact.session === owner) aliases.set(fact.alias, fact.session);
      if (fact.session) {
        actor = client === 'codex' && source.format.endsWith(':hooks') && fact.child ? inventory.sessions.find(s => s.id === fact.child)?.parent_id ?? fact.session : fact.session;
        if (source.format.endsWith(':transcript') && fact.kind === 'session_start' && actor === forkedFrom) inherited = true;
      }
      if (fact.beginsOwnContext && fact.session === owner) { actor = owner; inherited = false; }
      const reference = (pointer: string): SourceReference => ({ artifact_sha256: source.sha256, record_ordinal: line.ordinal, json_pointer: pointer });
      output.events.push({ run_id: inventory.runId, segment_id: inventory.segmentId, source_id: source.id, ordinal: line.ordinal, received_at: source.format.endsWith(':hooks') ? timestamp(string(object(line.value).received_at)) ?? normalizedAt : normalizedAt, native_at: timestamp(fact.at), actor_id: actor, parent_id: inventory.sessions.find(s => s.id === actor)?.parent_id ?? null, native_type: inherited ? `inherited:${fact.type}` : fact.type, kind: inherited ? 'context_change' : fact.kind, reference: reference(''), model: inherited ? null : fact.model, effort: inherited ? null : fact.effort, related_session_id: inherited ? null : fact.child });
      if (inherited) continue;
      if (fact.model && fact.modelPointer) output.observations.model.push({ value: fact.model, source: 'native', evidence: reference(fact.modelPointer) });
      if (fact.effort && fact.effortPointer) output.observations.effort.push({ value: fact.effort, source: 'native', evidence: reference(fact.effortPointer) });
      if (inventory.rootSessionId !== null && actor === inventory.rootSessionId) {
        if (fact.seedPointer) {
          let value: unknown = line.value;
          for (const key of fact.seedPointer.slice(1).split('/')) value = object(value)[key];
          if (typeof value === 'string' && rootPrompt === null) rootPrompt = value;
          if (!output.observations.seed) output.observations.seed = reference(fact.seedPointer);
          if (source.format.endsWith(':transcript') && (rootPrompt === null || value === rootPrompt)) { output.observations.seed = reference(fact.seedPointer); nativeSeedObserved = true; }
        }
        if (client === 'codex' && rootPrompt !== null && source.format.endsWith(':transcript')) {
          const record = object(line.value), payload = object(record.payload);
          if (record.type === 'response_item' && payload.type === 'message' && payload.role === 'user' && Array.isArray(payload.content)) {
            for (const [index, part] of payload.content.entries()) if (object(part).text === rootPrompt) { output.observations.seed = reference(`/payload/content/${index}/text`); nativeSeedObserved = true; }
          }
        }
        if (client === 'claude-code' && rootPrompt !== null && source.format.endsWith(':transcript')) {
          const record = object(line.value), message = object(record.message);
          if (record.type === 'user' && Array.isArray(message.content)) for (const [index, part] of message.content.entries()) if (object(part).text === rootPrompt) { output.observations.seed = reference(`/message/content/${index}/text`); nativeSeedObserved = true; }
        }
        if (client === 'antigravity-cli' && rootPrompt !== null && source.format.endsWith(':transcript')) {
          const record = object(line.value);
          // Preserve the exact hook prompt reference. Native transcript content
          // wraps it with provider metadata; require the complete first wrapper.
          if (record.type === 'USER_INPUT' && typeof record.content === 'string' &&
            record.content.startsWith(`<USER_REQUEST>\n${rootPrompt}\n</USER_REQUEST>\n`)) nativeSeedObserved = true;
        }
        if (fact.responsePointer) output.observations.response = reference(fact.responsePointer);
        // A root Stop hook may still be followed by continuation. Root closure
        // comes from the captured current stream or a complete native trace.
        if (fact.terminal && !source.format.endsWith(':hooks')) output.observations.terminal = reference('');
      }
    }
    output.sources.push({ id: source.id, artifact_id: source.artifact_id, sha256: source.sha256, format: source.format, record_count: records, complete });
  }
  for (const event of output.events) if (event.related_session_id && aliases.has(event.related_session_id)) event.related_session_id = aliases.get(event.related_session_id)!;
  if (!output.observations.model.length) output.observations.model.push({ value: null, source: 'unavailable', evidence: null });
  if (!output.observations.effort.length) output.observations.effort.push({ value: null, source: 'unavailable', evidence: null });
  if (!output.observations.seed) output.gaps.push({ code: 'seed-not-observed', description: 'The native evidence does not expose the submitted seed.', session_id: inventory.rootSessionId, source_id: null, required: true });
  else if (!nativeSeedObserved) output.gaps.push({ code: 'seed-transcript-unconfirmed', description: 'A prompt receipt was captured, but matching root transcript content was not confirmed.', session_id: inventory.rootSessionId, source_id: null, required: true });
  if (!inventory.sessions.find(s => s.id === inventory.rootSessionId)?.terminal_observed) output.observations.terminal = null;
  assertRecord('normalized-evidence', output); return output;
}
