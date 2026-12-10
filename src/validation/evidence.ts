import { parseRecord, sha256Bytes, canonicalJson, DEFAULT_LIMITS } from '../contracts/index.js';
import type { JsonValue, NormalizedEvidenceV1, SourceReference } from '../contracts/types.js';
import type { EvidenceInventory, EvidenceSource } from '../core/client.js';
import { mergeEvidence } from '../core/seal.js';
import { readBounded } from '../shared/io.js';
import { hashFile } from '../artifacts/index.js';
import { readNdjson } from '../evidence/ndjson.js';
import { publicSharedSkillsValid } from '../evidence/shared-skills.js';
import { nativeFact } from '../clients/native.js';
import { corroborateCodexWeb, readCodexWebSource } from '../clients/codex-web.js';
import { normalizeEvidence } from '../clients/evidence.js';
import { check, object } from './shared.js';
import type { EvidenceOptions, EvidenceVerdict } from './types.js';
import { verifyRecordedBoundaries } from './recorded.js';
import { inspectDesktopEvidence } from '../desktop/evidence.js';
import { ContributeError } from '../shared/errors.js';

interface Source extends EvidenceSource { segment: string; public_id: string; public_artifact_id: string; count: number; owner: string | null }
const safeSession = (value: string) => /^[a-zA-Z0-9_./:-]{1,256}$/.test(value) && !value.includes('..');
function pointer(value: JsonValue, path: string): JsonValue | undefined {
  let current: JsonValue | undefined = value;
  for (const part of path.slice(1).split('/')) { if (path === '') break; const key = part.replaceAll('~1', '/').replaceAll('~0', '~'); current = current !== null && typeof current === 'object' ? (Array.isArray(current) ? current[Number(key)] : current[key]) : undefined; }
  return current;
}
async function referenceValue(reference: SourceReference, sources: Source[], options: EvidenceOptions): Promise<JsonValue | undefined> {
  const source = sources.find(item => item.sha256 === reference.artifact_sha256); if (!source) return undefined;
  for await (const record of readNdjson(source.path, { maxLineBytes: DEFAULT_LIMITS.ndjson_line_bytes, maxTotalBytes: Math.max(1, options.artifacts.find(item => item.id === source.public_artifact_id)!.size_bytes) })) if (record.ordinal === reference.record_ordinal) return record.kind === 'record' ? pointer(record.value, reference.json_pointer) : undefined;
  return undefined;
}
/** Read only submitted bytes. Donor indexes provide locators; native content establishes observations and graph coverage. */
export async function verifyNativeEvidence(options: EvidenceOptions): Promise<EvidenceVerdict> {
  const { task, submission, artifacts } = options, gaps: string[] = [], ineligible: string[] = [];
  const missing = (message: string) => { if (!gaps.includes(message)) gaps.push(message); };
  const reject = (message: string) => { if (!ineligible.includes(message)) ineligible.push(message); };
  if (task.extensions?.participation && !publicSharedSkillsValid(submission, artifacts))
    reject('Shared skill files must match the separately disclosed supplemental inventory.');
  if (submission.harness.surface !== 'desktop' && submission.extensions?.desktop !== undefined)
    reject('A CLI submission cannot claim an app evidence summary.');
  const normalizedFile = artifacts.find(artifact => artifact.id === submission.evidence.normalized);
  if (!normalizedFile) return { evidence: null, checks: [check('native-evidence', 'inconclusive', 'Normalized evidence is absent.')], gaps: ['Normalized evidence is absent.'], ineligible };
  let claimed: NormalizedEvidenceV1;
  try { await hashFile(normalizedFile.path, { expectedSha256: normalizedFile.sha256, expectedSizeBytes: normalizedFile.size_bytes, maxBytes: 16 * 1024 * 1024 }); claimed = parseRecord('normalized-evidence', await readBounded(normalizedFile.path, 16 * 1024 * 1024)); }
  catch { return { evidence: null, checks: [check('native-evidence', 'inconclusive', 'The normalized index is malformed or oversized.')], gaps: ['The normalized index is malformed or oversized.'], ineligible }; }
  if (claimed.run_id !== submission.run_id || claimed.root_session_id !== submission.segments[0]!.native_session_id) reject('The native root or run identity contradicts the submission.');
  const root = submission.segments[0]!.native_session_id, sources: Source[] = [];
  if (new Set(claimed.sources.map(source => source.artifact_id)).size !== claimed.sources.length) missing('Multiple source identities reuse the same native artifact.');
  const expectedFormats = new Set(['stream', 'transcript', 'hooks', 'stderr'].map(suffix => `${submission.harness.client}:${suffix}`));
  for (const declared of claimed.sources) {
    if (declared.format === 'kit:recorder') { if (declared.artifact_id !== submission.evidence.recorder) reject('Recorder-sourced terminal points to another artifact.'); continue; }
    const file = artifacts.find(artifact => artifact.id === declared.artifact_id);
    const segment = submission.segments.find(item => declared.artifact_id.startsWith(`${item.id}-`) && declared.id.startsWith(`${item.id}-`));
    if (!file || file.role !== 'native-evidence' || !segment || !expectedFormats.has(declared.format) || file.sha256 !== declared.sha256) { missing(`Unbound native source: ${declared.id}.`); continue; }
    if ((await hashFile(file.path, { expectedSha256: file.sha256, expectedSizeBytes: file.size_bytes, maxBytes: 1024 * 1024 * 1024 })).sha256 !== declared.sha256) { missing(`Changed native source: ${declared.id}.`); continue; }
    const transcript = submission.evidence.transcripts.filter(item => item.artifact_id === file.id);
    if (declared.format.endsWith(':transcript') ? transcript.length !== 1 : !submission.evidence.native_streams.includes(file.id)) { missing(`Native source is absent from its declared evidence role: ${declared.id}.`); continue; }
    sources.push({ id: declared.id.slice(segment.id.length + 1), artifact_id: file.id.slice(segment.id.length + 1), path: file.path, sha256: file.sha256, format: declared.format, complete: true, segment: segment.id, public_id: declared.id, public_artifact_id: file.id, count: 0, owner: transcript[0]?.session_id ?? null });
  }
  if (artifacts.some(file => file.role === 'native-evidence' && !sources.some(source => source.public_artifact_id === file.id))) missing('The bundle has unindexed native evidence.');
  const inventories: { segmentId: string; inventory: EvidenceInventory }[] = [], records: { segmentId: string; evidence: NormalizedEvidenceV1 }[] = [];
  for (const segment of submission.segments) {
    const selected = sources.filter(source => source.segment === segment.id), sessions = new Map<string, EvidenceInventory['sessions'][number]>(), aliases = new Map<string, string>(), pending = new Map<string, string>(), locators = new Map<string, Set<string>>();
    const inventory: EvidenceInventory = { clientVersion: submission.harness.client_version, runId: submission.run_id, segmentId: segment.id, rootSessionId: root, sources: selected, sessions: [], gaps: [] };
    if (submission.harness.surface === 'desktop') {
      const mode = object(submission.execution_declaration.extensions?.participation);
      if (submission.harness.client !== 'claude-code' || submission.harness.adapter_version !== '1.6.0' ||
          mode?.setup !== 'existing' || mode.surface !== 'desktop' || mode.access !== 'native' ||
          submission.execution_declaration.limit.kind !== 'none' || submission.segments.length !== 1 ||
          segment.id !== 'segment-1' || segment.parent_session_id !== null || !task.condition.allowed_surfaces.includes('desktop'))
        reject('App evidence requires one fresh, untimed, existing Claude Code desktop trial with native permissions.');
      if (submission.evidence.transcripts.length !== 1 || selected.some(source => source.format.endsWith(':transcript') && source.owner !== root) ||
          submission.evidence.native_streams.length !== selected.filter(item => item.format === 'claude-code:hooks').length)
        missing('App transcript and optional hook roles do not identify the same trial.');
      try {
        const observed = await inspectDesktopEvidence({ task, seed: options.seed, inventory });
        const summary = { evidence: observed.desktop.evidence, replies: observed.desktop.replies };
        if (canonicalJson(submission.extensions?.desktop ?? null) !== canonicalJson(summary))
          reject('The public app evidence label or follow-up count differs from the native record.');
        if (observed.version !== submission.harness.client_version) reject('The app client version differs from the native transcript.');
        if (observed.first !== segment.started_at || observed.last !== segment.ended_at)
          missing('App segment times differ from the native trial boundary.');
        inventory.sessions = observed.evidence.sessions;
        inventories.push({ segmentId: segment.id, inventory });
        records.push({ segmentId: segment.id, evidence: observed.evidence });
      } catch (error) {
        missing(error instanceof ContributeError && error.code === 'DESKTOP_EVIDENCE' ? error.message : 'The app transcript cannot be independently validated.');
      }
      continue;
    }
    if (claimed.extensions?.desktop !== undefined) reject('CLI evidence cannot claim desktop collection.');
    // Recompute from submitted hash-checked raw bytes; donor compatibility annotations are never consulted.
    const compatibility = submission.harness.client === 'codex' ? await corroborateCodexWeb(selected, root, submission.harness.client_version) : null;
    const gap = (code: string, session: string | null = null, source: string | null = null) => { if (!inventory.gaps.some(item => item.code === code && item.session_id === session && item.source_id === source)) inventory.gaps.push({ code, description: `Independent native evidence check: ${code}.`, session_id: session, source_id: source, required: true }); };
    const session = (id: string, parent: string | null) => {
      if (!safeSession(id)) { gap('invalid-session-id'); return null; }
      const prior = sessions.get(id); if (prior) { if (parent && prior.parent_id !== parent) gap('parent-link-conflict', id); return prior; }
      const item = { id, parent_id: parent, source_ids: [] as string[], terminal_observed: false }; sessions.set(id, item); return item;
    };
    session(root, null);
    const ordered = [...selected].sort((a, b) => { const rank = (value: Source) => value.format.endsWith(':stream') ? 0 : value.format.endsWith(':hooks') ? 1 : value.owner === root ? 2 : 3; return rank(a) - rank(b); });
    if (submission.harness.client === 'codex') {
      // Nested hooks carry the root's session_id. Owning metadata, not that
      // root association or the donor's normalized index, supplies ancestry.
      const edges: { child: string; parent: string; alias: string | null }[] = [];
      for (const source of ordered.filter(source => source.format.endsWith(':transcript'))) {
        for await (const line of readNdjson(source.path, { maxLineBytes: DEFAULT_LIMITS.ndjson_line_bytes, maxTotalBytes: 1024 * 1024 * 1024 })) {
          if (line.kind !== 'record') break;
          const value = object(line.value), payload = object(value?.payload), fact = nativeFact('codex', line.value, source.format);
          if (['1.5.0', '1.6.0'].includes(submission.harness.adapter_version) && payload?.cli_version !== submission.harness.client_version)
            gap('transcript-client-version-mismatch', source.owner, source.id);
          if (value?.type !== 'session_meta' || fact.session !== source.owner || (typeof payload?.parent_thread_id === 'string' && payload.parent_thread_id !== fact.parent)) {
            gap('transcript-owning-metadata-mismatch', source.owner, source.id); break;
          }
          if (fact.session === root) { if (fact.parent) gap('root-parent-conflict', root, source.id); }
          else if (fact.session && fact.parent && fact.parent !== fact.session && /^[a-f0-9-]{16,64}$/i.test(fact.session) && /^[a-f0-9-]{16,64}$/i.test(fact.parent)) edges.push({ child: fact.session, parent: fact.parent, alias: fact.alias });
          else gap('child-parent-unavailable', source.owner, source.id);
          break; // Never derive ownership from inherited metadata later in a fork.
        }
      }
      for (let pass = 0; pass < edges.length + 1; pass++) {
        let changed = false;
        for (const edge of edges) if (sessions.has(edge.parent)) {
          if (!sessions.has(edge.child)) changed = true;
          session(edge.child, edge.parent);
          if (edge.alias) { const previous = aliases.get(edge.alias); if (previous && previous !== edge.child) gap('session-alias-conflict', edge.child); else aliases.set(edge.alias, edge.child); }
        }
        if (!changed) break;
      }
      for (const edge of edges) if (!sessions.has(edge.child)) gap('unreachable-child-parent', edge.child);
    }
    if (submission.harness.client === 'antigravity-cli') {
      // Native child SessionStart can precede its parent's completed invoke_subagent result.
      // Derive edges from paired raw hook calls first; never guess that every session is a root child.
      const calls = new Map<string, string>(), edges: { parent: string; child: string }[] = [];
      for (const source of ordered.filter(source => source.format.endsWith(':hooks'))) {
        let count = 0;
        for await (const line of readNdjson(source.path, { maxLineBytes: DEFAULT_LIMITS.ndjson_line_bytes, maxTotalBytes: 1024 * 1024 * 1024 })) {
          if (++count > 100_000) throw new Error('Native hook source exceeds bounded record limits.');
          if (line.kind !== 'record') continue;
          const fact = nativeFact(submission.harness.client, line.value, source.format);
          if (fact.spawnCall && fact.session) calls.set(`${fact.session}:${fact.spawnCall}`, fact.session);
          if (fact.resultCall && fact.session && calls.has(`${fact.session}:${fact.resultCall}`)) for (const child of fact.children) edges.push({ parent: fact.session, child: child.id });
          if (edges.length > 100_000 || calls.size > 100_000) throw new Error('Native child graph exceeds bounded limits.');
        }
      }
      const linked = new Set([root]);
      for (let pass = 0; pass < edges.length + 1; pass++) {
        let changed = false;
        for (const edge of edges) if (linked.has(edge.parent) && !linked.has(edge.child)) { session(edge.child, edge.parent); linked.add(edge.child); changed = true; }
        if (!changed) break;
      }
      for (const edge of edges) if (linked.has(edge.parent)) session(edge.child, edge.parent);
    }
    let streamTerminal = false, streamTerminalReference: SourceReference | null = null, hookCount = 0;
    const lastChildHook = new Map<string, boolean>();
    for (const source of ordered) {
      if (source.format.endsWith(':stderr')) continue;
      let active = source.owner ?? root, fork: string | null = null, inherited = false, identity = !source.format.endsWith(':transcript'), transcriptSeedIdentity = false;
      for await (const line of readCodexWebSource(source, compatibility, { maxLineBytes: DEFAULT_LIMITS.ndjson_line_bytes, maxTotalBytes: 1024 * 1024 * 1024 })) {
        source.count++;
        if (source.count > 100_000 || line.kind === 'gap') { source.complete = false; gap('native-parse-gap', active, source.id); if (source.count > 100_000) break; continue; }
        const value = object(line.value), fact = nativeFact(submission.harness.client, line.value, source.format);
        if (['1.5.0', '1.6.0'].includes(submission.harness.adapter_version) && submission.harness.client === 'claude-code' &&
            source.format.endsWith(':stream') && value?.type === 'system' && value.subtype === 'init' &&
            value.claude_code_version !== undefined && value.claude_code_version !== submission.harness.client_version)
          gap('stream-client-version-mismatch', active, source.id);
        if (['1.5.0', '1.6.0'].includes(submission.harness.adapter_version) && submission.harness.client === 'claude-code' &&
            source.format.endsWith(':transcript') && (value?.type === 'assistant' || value?.type === 'user') &&
            value.version !== undefined && value.version !== submission.harness.client_version)
          gap('transcript-client-version-mismatch', active, source.id);
        if (source.format.endsWith(':hooks')) { hookCount++; if (!value || value.sequence !== line.ordinal || !object(value.payload) || typeof value.received_at !== 'string' || !Number.isFinite(Date.parse(value.received_at))) gap('hook-sequence-gap', null, source.id); }
        if (source.format.endsWith(':hooks')) {
          // agent_id names a descendant; session_id must still identify this
          // selected native root, before ancestry can assign the hook actor.
          if (submission.harness.client === 'codex' && object(value?.payload)?.session_id !== root) { gap('hook-root-mismatch', fact.child ?? fact.session, source.id); continue; }
          if (fact.child && fact.type === 'SubagentStart') lastChildHook.set(fact.child, false);
          if (fact.child && fact.type === 'SubagentStop') lastChildHook.set(fact.child, true);
          if (submission.harness.client === 'antigravity-cli' && fact.session && fact.session !== root) { if (['SessionStart', 'PreInvocation'].includes(fact.type)) lastChildHook.set(fact.session, false); if (fact.type === 'Stop') lastChildHook.set(fact.session, fact.terminal === 'completed'); }
        }
        if (source.format.endsWith(':transcript') && line.ordinal === 0) {
          const payload = object(value?.payload);
          const observed = submission.harness.client === 'codex' && value?.type === 'session_meta' ? payload?.id : submission.harness.client === 'claude-code' ? value?.agentId ?? value?.sessionId : null;
          if (observed !== null && observed === source.owner) identity = true;
          if (submission.harness.client === 'antigravity-cli' && value?.step_index === 0 && (value.type === 'USER_INPUT' || source.owner && sessions.get(source.owner)?.parent_id && value.type === 'SYSTEM_MESSAGE' && typeof value.content === 'string' && value.content.includes(` sender=${sessions.get(source.owner)!.parent_id} priority=`))) transcriptSeedIdentity = true;
        }
        if (fact.forkedFrom && (!source.owner || fact.session === source.owner)) fork = fact.forkedFrom;
        if (fact.beginsOwnContext && source.owner && fact.session === source.owner) { inherited = false; active = source.owner; }
        if (fact.kind === 'session_start' && fact.session) {
          if (source.owner && fact.session !== source.owner) { if (fact.session === fork) { inherited = true; active = fact.session; continue; } gap('transcript-identity-mismatch', source.owner, source.id); continue; }
          active = fact.session;
          if (fact.alias) aliases.set(fact.alias, fact.session);
          if (active !== root && submission.harness.client === 'antigravity-cli' && !sessions.has(active) && !fact.parent) { gap('unlinked-hook-session', active, source.id); continue; }
          session(active, fact.parent ?? sessions.get(active)?.parent_id ?? (active === root ? null : root));
        }
        if (inherited) continue;
        const codexChildHook = submission.harness.client === 'codex' && source.format.endsWith(':hooks') && fact.child && ['SubagentStart', 'SubagentStop'].includes(fact.type);
        const actor = (codexChildHook ? sessions.get(fact.child!)?.parent_id : null) ?? fact.session ?? active;
        if (!sessions.has(actor) && actor !== root && source.format.endsWith(':hooks')) { gap('unlinked-hook-session', actor, source.id); continue; }
        const owner = session(actor, actor === root ? null : sessions.get(actor)?.parent_id ?? fact.parent ?? root); if (!owner) continue;
        if (!owner.source_ids.includes(source.id)) owner.source_ids.push(source.id);
        if (fact.transcript) { const paths = locators.get(actor) ?? new Set<string>(); paths.add(fact.transcript.replace(/\/transcript\.jsonl$/, '/transcript_full.jsonl')); locators.set(actor, paths); }
        const newWork = ['session_start', 'user_input', 'tool_call', 'assistant_output'].includes(fact.kind);
        if (actor === root && source.format.endsWith(':stream')) { if (newWork || fact.kind === 'context_change' || ['turn.failed', 'turn.started'].includes(fact.type) || fact.type === 'result' && !fact.terminal) { streamTerminal = false; streamTerminalReference = null; } if (fact.terminal) { streamTerminal = true; streamTerminalReference = { artifact_sha256: source.sha256, record_ordinal: line.ordinal, json_pointer: '' }; } }
        const codexChildWork = submission.harness.client === 'codex' && source.format.endsWith(':transcript') &&
          (['tool_result', 'agent_spawn', 'context_change'].includes(fact.kind) || fact.type === 'event_msg:task_started');
        if (actor !== root) { if (newWork || codexChildWork) owner.terminal_observed = false; if (fact.terminal) owner.terminal_observed = true; }
        if (fact.spawnCall) pending.set(fact.spawnCall, actor); for (const call of fact.spawnCalls) pending.set(call, actor);
        const links = [...fact.children, ...(fact.child ? [{ id: fact.child, transcript: fact.childTranscript }] : [])];
        const parent = codexChildHook ? sessions.get(fact.child!)?.parent_id : fact.resultCall ? pending.get(fact.resultCall) : actor;
        for (const link of links) {
          if (!parent || parent === link.id) { gap('unresolved-spawn', actor); continue; }
          const child = session(link.id, parent); if (child && fact.type === 'SubagentStart') child.terminal_observed = false; if (child && fact.idle) child.terminal_observed = true;
          if (link.transcript) { const paths = locators.get(link.id) ?? new Set<string>(); paths.add(link.transcript.replace(/\/transcript\.jsonl$/, '/transcript_full.jsonl')); locators.set(link.id, paths); }
        }
        if (links.length) { if (fact.resultCall) pending.delete(fact.resultCall); if (fact.spawnCall) pending.delete(fact.spawnCall); }
      }
      if (source.format.endsWith(':transcript') && submission.harness.client === 'antigravity-cli' && transcriptSeedIdentity && source.owner) identity = [...(locators.get(source.owner) ?? [])].some(path => path.replaceAll('\\', '/').endsWith(`/antigravity-cli/brain/${source.owner}/.system_generated/logs/transcript_full.jsonl`));
      if (!identity) gap('transcript-identity-unconfirmed', source.owner, source.id);
      const declared = claimed.sources.find(item => item.id === source.public_id)!; if (declared.record_count !== source.count || declared.complete !== source.complete) gap('source-index-mismatch', source.owner, source.id);
    }
    if (!hookCount) gap('hooks-not-observed', root);
    sessions.get(root)!.terminal_observed = streamTerminal;
    for (const [alias, id] of aliases) if (sessions.has(alias) && sessions.has(id)) { const original = sessions.get(alias)!, target = sessions.get(id)!; if (original.parent_id === target.parent_id) sessions.delete(alias); else gap('session-alias-conflict', alias); }
    // Codex transcripts contain native task boundaries. A Stop hook cannot
    // overrule later own work in that full trace; a later Start still blocks.
    // Antigravity's full transcript has no corresponding terminal record, so
    // its independently checked idle Stop hook remains the closure evidence.
    for (const [id, stopped] of lastChildHook) {
      const value = sessions.get(aliases.get(id) ?? id);
      if (value && (!stopped || submission.harness.client !== 'codex')) value.terminal_observed = stopped;
    }
    for (const [id, value] of sessions) { if (!selected.some(source => source.owner === id && source.format.endsWith(':transcript') && source.complete)) gap('transcript-missing', id); if (!value.terminal_observed) gap('session-not-settled', id); }
    const spawnCounts = new Map<string, number>(); for (const parent of pending.values()) spawnCounts.set(parent, (spawnCounts.get(parent) ?? 0) + 1);
    if ([...spawnCounts].some(([parent, count]) => submission.harness.client !== 'claude-code' || [...sessions.values()].filter(item => item.parent_id === parent).length < count)) gap('unresolved-spawn', root);
    inventory.sessions = [...sessions.values()];
    inventories.push({ segmentId: segment.id, inventory });
    try {
      const normalized = await normalizeEvidence(submission.harness.client, inventory);
      if (streamTerminalReference && normalized.observations.terminal && normalized.sources.some(source => source.sha256 === normalized.observations.terminal!.artifact_sha256 && source.format.endsWith(':hooks'))) normalized.observations.terminal = streamTerminalReference;
      records.push({ segmentId: segment.id, evidence: normalized });
    }
    catch { missing(`Segment ${segment.id} cannot be normalized within strict bounds.`); }
  }
  if (records.length !== submission.segments.length) return { evidence: null, checks: [check('native-evidence', 'inconclusive', gaps.join(' '))], gaps, ineligible };
  let evidence: NormalizedEvidenceV1;
  try { evidence = mergeEvidence(records); } catch { return { evidence: null, checks: [check('native-evidence', 'inconclusive', 'Contradictory native session graph.')], gaps: [...gaps, 'Contradictory native session graph.'], ineligible }; }
  if (submission.harness.surface === 'desktop') {
    // Redaction updates source digests and references. Compare all independently
    // derived facts after rebuilding those references from the exported bytes.
    if (canonicalJson(claimed) !== canonicalJson(evidence)) missing('The exported app index differs from the independently reconstructed evidence.');
  }
  await verifyRecordedBoundaries(options, records, inventories, evidence, missing);
  for (const gap of evidence.gaps.filter(item => item.required)) missing(`${gap.code}${gap.session_id ? ` (${gap.session_id})` : ''}.`);
  for (const gap of claimed.gaps.filter(item => item.required)) {
    const independentlyResolved = gap.session_id === root && gap.source_id === null && ['session-not-settled', 'native-terminal-not-observed', 'terminal-not-observed'].includes(gap.code) && evidence.gaps.some(derived => derived.code === gap.code && derived.session_id === root && !derived.required) && (evidence.extensions?.recorder_limit !== undefined || evidence.extensions?.resumed_root_terminals !== undefined);
    if (!independentlyResolved) missing(`Exported required evidence gap: ${gap.code}${gap.session_id ? ` (${gap.session_id})` : ''}.`);
  }
  if (!task.execution.subagents && evidence.sessions.length > 1) reject('The native trial used subagents forbidden by this task condition.');
  const seed = evidence.observations.seed ? await referenceValue(evidence.observations.seed, sources, options) : undefined;
  if (typeof seed !== 'string' || !Buffer.from(seed).equals(options.seed) || sha256Bytes(options.seed) !== submission.seed_sha256) missing('The exact initial seed was not corroborated by native inference evidence.');
  if (!evidence.observations.response) missing('No native response after the seed is retained.');
  const seedReference = evidence.observations.seed;
  if (seedReference && evidence.events.some(event => event.actor_id === root && event.reference.artifact_sha256 === seedReference.artifact_sha256 && event.ordinal < seedReference.record_ordinal && ['assistant_output', 'tool_call', 'agent_spawn'].includes(event.kind))) missing('Native inference activity precedes the exact initial seed in the root transcript.');
  const models = evidence.observations.model.filter(item => item.source === 'native' && item.value !== null && item.evidence && evidence.events.some(event => event.actor_id === root && event.reference.artifact_sha256 === item.evidence!.artifact_sha256 && event.reference.record_ordinal === item.evidence!.record_ordinal));
  if (!models.length) missing('The model identity is unavailable in native evidence.');
  const requested = submission.configuration.requested.model;
  // The CLI may echo a selected alias in hooks and emit the resolved ID on
  // assistant turns. A second resolved ID still counts as a model switch.
  const alias = ['1.5.0', '1.6.0'].includes(submission.harness.adapter_version) && submission.harness.client === 'claude-code' &&
    task.condition.settings === 'contributor_selected' && ['haiku', 'sonnet', 'opus'].includes(requested);
  const resolved = new Set(models.map(item => item.value!).filter(name => name !== requested));
  if (models.some(item => item.value!.includes('[REDACTED:'))) missing('A required model identity was redacted.');
  if (task.execution.model_switch_policy === 'forbidden' && resolved.size) {
    const [id] = resolved;
    const family = /^claude-(?:\d+(?:-\d+)?-)?(haiku|sonnet|opus)-\d+(?:-\d+)*$/.exec(id!)?.[1];
    if (!alias || resolved.size !== 1 || family !== requested) reject('Native model identity differs from the fixed requested model.');
  }
  for (const key of ['model', 'effort'] as const) {
    const declared = submission.configuration.observed[key];
    const rootObservations = evidence.observations[key].filter(item => item.evidence && evidence.events.some(event => event.actor_id === root && event.reference.artifact_sha256 === item.evidence!.artifact_sha256 && event.ordinal === item.evidence!.record_ordinal));
    if (declared.source === 'native' && !rootObservations.some(item => canonicalJson(item) === canonicalJson(declared))) missing(`The claimed observed ${key} does not resolve to a retained root native record.`);
    if (key === 'effort' && submission.configuration.requested.effort !== null && rootObservations.some(item => item.value !== null && item.value !== submission.configuration.requested.effort)) reject('Native root effort differs from the predeclared requested effort.');
    if (declared.source === 'unavailable' && declared.value !== null) missing(`Unavailable ${key} was assigned a value.`);
  }
  if (!evidence.observations.terminal) missing('No allowed final terminal boundary is established.');
  const status = ineligible.length ? 'fail' : gaps.length ? 'inconclusive' : 'pass';
  return { evidence, checks: [check('native-evidence', status, [...ineligible, ...gaps].join(' ') || 'Exact seed, native model/response, final ending and complete descendant evidence were independently rederived.')], gaps, ineligible };
}
