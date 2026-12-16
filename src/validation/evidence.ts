import { parseRecord, sha256Bytes, canonicalJson, DEFAULT_LIMITS } from '../contracts/index.js';
import type { JsonValue, NormalizedEvidence, NormalizedEvidenceV1, SourceReference, EvidenceFinding, EvidenceFindingKind } from '../contracts/types.js';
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
import { verifyRecordedBoundaries, verifySubmittedRecorder } from './recorded.js';
import { inspectDesktopEvidence } from '../desktop/evidence.js';
import { ContributeError } from '../shared/errors.js';
import { nativeGapFinding, type EvidenceIssueSink } from './findings.js';
import { verifyPublicRedactions, referenceWasRedacted, type RedactionEvidence } from './redaction.js';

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
  const { task, submission, artifacts } = options, gaps: string[] = [], ineligible: string[] = [], findings: EvidenceFinding[] = [];
  const add = (code: string, kind: EvidenceFindingKind, message: string) => { if (!findings.some(f => f.code === code && f.kind === kind && f.message === message)) findings.push({ code, kind, message }); };
  const missing: EvidenceIssueSink = (message, kind = 'integrity_violation', code = 'unclassified-evidence-failure') => { if (!gaps.includes(message)) gaps.push(message); add(code, kind, message); };
  const absent = (message: string, code = 'native-evidence-unavailable') => missing(message, 'missing_evidence', code);
  const reject = (message: string, code = 'native-condition-violation') => { if (!ineligible.includes(message)) ineligible.push(message); add(code, 'condition_violation', message); };
  const finish = (evidence: NormalizedEvidence | null): EvidenceVerdict => {
    const status = ineligible.length || submission.schema_version === 2 && findings.some(f => f.kind === 'integrity_violation') ? 'fail' : gaps.length ? 'inconclusive' : 'pass';
    return { evidence, checks: [check('native-evidence', status, [...ineligible, ...gaps].join(' ') || 'Exact seed, native model/response, final ending and complete descendant evidence were independently rederived.')], gaps, ineligible, findings };
  };
  const redactions = await verifyPublicRedactions(options, missing);
  const recorder = await verifySubmittedRecorder(options, missing);
  if (task.extensions?.participation && !publicSharedSkillsValid(submission, artifacts))
    reject('Shared skill files must match the separately disclosed supplemental inventory.');
  if (submission.harness.surface !== 'desktop' && submission.extensions?.desktop !== undefined)
    reject('A CLI submission cannot claim an app evidence summary.');
  const normalizedFile = artifacts.find(artifact => artifact.id === submission.evidence.normalized);
  if (!normalizedFile) {
    if (submission.evidence.normalized !== null) missing('The declared normalized evidence artifact is absent.', 'integrity_violation', 'normalized-reference-missing');
    else absent('Normalized evidence is absent.', 'normalized-evidence-unavailable');
    if (artifacts.some(file => file.role === 'native-evidence')) missing('Retained native evidence requires a bound normalized index.', 'integrity_violation', 'unindexed-native-evidence');
    if (submission.configuration.observed.model.source === 'native' || submission.configuration.observed.effort.source === 'native') missing('Native observations are claimed without retained normalized evidence.', 'integrity_violation', 'unsupported-native-claim');
    if (submission.evidence.normalized === null) await verifyUnidentifiedEvidence(options, { schema_version: 2, run_id: submission.run_id, root_session_id: null, sessions: [], sources: [], events: [], gaps: [], observations: { model: [], effort: [], seed: null, response: null, terminal: null } }, missing, absent, redactions);
    return finish(null);
  }
  let claimed: NormalizedEvidence;
  try { await hashFile(normalizedFile.path, { expectedSha256: normalizedFile.sha256, expectedSizeBytes: normalizedFile.size_bytes, maxBytes: 16 * 1024 * 1024 }); claimed = parseRecord('normalized-evidence', await readBounded(normalizedFile.path, 16 * 1024 * 1024)); }
  catch { missing('The normalized index is malformed or oversized.', 'integrity_violation', 'normalized-index-invalid'); return finish(null); }
  if (claimed.run_id !== submission.run_id || claimed.root_session_id !== submission.segments[0]!.native_session_id) missing('The native root or run identity contradicts the submission.', 'integrity_violation', 'native-identity-contradiction');
  const root = submission.segments[0]!.native_session_id, sources: Source[] = [];
  if (root === null) {
    await verifyUnidentifiedEvidence(options, claimed, missing, absent, redactions);
    return finish(claimed);
  }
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
        missing('App transcript and optional hook roles do not identify the same trial.', 'integrity_violation', 'app-trial-identity');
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
        missing(error instanceof ContributeError && error.code === 'DESKTOP_EVIDENCE' ? error.message : 'The app transcript cannot be independently validated.', 'integrity_violation', 'app-evidence-invalid');
      }
      continue;
    }
    if (claimed.extensions?.desktop !== undefined) reject('CLI evidence cannot claim desktop collection.');
    // Recompute from submitted hash-checked raw bytes; donor compatibility annotations are never consulted.
    const compatibility = submission.harness.client === 'codex' ? await corroborateCodexWeb(selected, root, submission.harness.client_version) : null;
    const gap = (code: string, session: string | null = null, source: string | null = null) => { if (!inventory.gaps.some(item => item.code === code && item.session_id === session && item.source_id === source)) inventory.gaps.push({ code, description: `Independent native evidence check: ${code}.`, session_id: session, source_id: source, required: true }); const finding = nativeGapFinding(code, `Independent native evidence check: ${code}.`); if (finding.kind === 'integrity_violation') missing(finding.message, finding.kind, finding.code); };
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
      let active: string = source.owner ?? root, fork: string | null = null, inherited = false, identity = !source.format.endsWith(':transcript'), transcriptSeedIdentity = false;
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
        const actor: string = (codexChildHook ? sessions.get(fact.child!)?.parent_id : null) ?? fact.session ?? active;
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
      if (normalized.root_session_id === null) throw new Error('Known native root disappeared during normalization');
      if (streamTerminalReference && normalized.observations.terminal && normalized.sources.some(source => source.sha256 === normalized.observations.terminal!.artifact_sha256 && source.format.endsWith(':hooks'))) normalized.observations.terminal = streamTerminalReference;
      records.push({ segmentId: segment.id, evidence: { ...normalized, schema_version: 1, root_session_id: normalized.root_session_id } });
    }
    catch { missing(`Segment ${segment.id} cannot be normalized within strict bounds.`, 'integrity_violation', 'normalization-invalid'); }
  }
  if (records.length !== submission.segments.length) absent('One or more segments lack independently normalized evidence.', 'native-normalization-unavailable');
  if (!records.length) return finish(null);
  let evidence: NormalizedEvidenceV1;
  try { const merged = mergeEvidence(records); if (merged.schema_version !== 1) throw new Error('Unexpected native graph version'); evidence = merged; } catch { missing('Contradictory native session graph.', 'integrity_violation', 'native-session-graph-contradiction'); return finish(null); }
  if (submission.harness.surface === 'desktop') {
    // Redaction updates source digests and references. Compare all independently
    // derived facts after rebuilding those references from the exported bytes.
    if (canonicalJson({ ...claimed, schema_version: 1 }) !== canonicalJson(evidence)) missing('The exported app index differs from the independently reconstructed evidence.');
  }
  await verifyRecordedBoundaries(options, records, inventories, evidence, missing, redactions, recorder);
  verifyClaimedFacts(claimed, evidence, missing);
  for (const gap of evidence.gaps.filter(item => item.required)) { const finding = nativeGapFinding(gap.code, `${gap.code}${gap.session_id ? ` (${gap.session_id})` : ''}.`); missing(finding.message, finding.kind, finding.code); }
  for (const gap of claimed.gaps.filter(item => item.required)) {
    const independentlyResolved = gap.session_id === root && gap.source_id === null && ['session-not-settled', 'native-terminal-not-observed', 'terminal-not-observed'].includes(gap.code) && evidence.gaps.some(derived => derived.code === gap.code && derived.session_id === root && !derived.required) && (evidence.extensions?.recorder_limit !== undefined || evidence.extensions?.resumed_root_terminals !== undefined);
    if (!independentlyResolved) { const finding = nativeGapFinding(gap.code, `Exported required evidence gap: ${gap.code}${gap.session_id ? ` (${gap.session_id})` : ''}.`); missing(finding.message, finding.kind, finding.code); }
  }
  if (!task.execution.subagents && evidence.sessions.length > 1) reject('The native trial used subagents forbidden by this task condition.');
  const seed = evidence.observations.seed ? await referenceValue(evidence.observations.seed, sources, options) : undefined;
  if (typeof seed !== 'string' || seed.includes('[REDACTED:') && referenceWasRedacted(redactions, evidence.observations.seed)) absent('The exact initial seed was not corroborated by native inference evidence.', 'native-seed-unavailable');
  else if (!Buffer.from(seed).equals(options.seed) || sha256Bytes(options.seed) !== submission.seed_sha256) missing('The exact initial seed was not corroborated by native inference evidence.', 'condition_violation', 'native-seed-mismatch');
  if (!evidence.observations.response) absent('No native response after the seed is retained.', 'native-response-unavailable');
  const seedReference = evidence.observations.seed;
  if (seedReference && evidence.events.some(event => event.actor_id === root && event.reference.artifact_sha256 === seedReference.artifact_sha256 && event.ordinal < seedReference.record_ordinal && ['assistant_output', 'tool_call', 'agent_spawn'].includes(event.kind))) missing('Native inference activity precedes the exact initial seed in the root transcript.');
  const observedModels = evidence.observations.model.filter(item => item.source === 'native' && item.value !== null && item.evidence && evidence.events.some(event => event.actor_id === root && event.reference.artifact_sha256 === item.evidence!.artifact_sha256 && event.reference.record_ordinal === item.evidence!.record_ordinal));
  const models = observedModels.filter(item => !item.value!.includes('[REDACTED:') || !referenceWasRedacted(redactions, item.evidence));
  if (observedModels.length !== models.length) absent('A required model identity was redacted.', 'model-redacted');
  if (!models.length) absent('The model identity is unavailable in native evidence.', 'native-model-unavailable');
  const requested = submission.configuration.requested.model;
  // The CLI may echo a selected alias in hooks and emit the resolved ID on
  // assistant turns. A second resolved ID still counts as a model switch.
  const alias = ['1.5.0', '1.6.0'].includes(submission.harness.adapter_version) && submission.harness.client === 'claude-code' &&
    task.condition.settings === 'contributor_selected' && ['haiku', 'sonnet', 'opus'].includes(requested);
  const resolved = new Set(models.map(item => item.value!).filter(name => name !== requested));
  if (task.execution.model_switch_policy === 'forbidden' && resolved.size) {
    const [id] = resolved;
    const family = /^claude-(?:\d+(?:-\d+)?-)?(haiku|sonnet|opus)-\d+(?:-\d+)*$/.exec(id!)?.[1];
    if (!alias || resolved.size !== 1 || family !== requested) reject('Native model identity differs from the fixed requested model.');
  }
  for (const key of ['model', 'effort'] as const) {
    const declared = submission.configuration.observed[key];
    const rootObservations = evidence.observations[key].filter(item => item.evidence && evidence.events.some(event => event.actor_id === root && event.reference.artifact_sha256 === item.evidence!.artifact_sha256 && event.ordinal === item.evidence!.record_ordinal));
    if (declared.source === 'native' && !rootObservations.some(item => canonicalJson(item) === canonicalJson(declared))) missing(`The claimed observed ${key} does not resolve to a retained root native record.`);
    if (key === 'effort' && rootObservations.some(item => item.value?.includes('[REDACTED:') && referenceWasRedacted(redactions, item.evidence))) absent('The native effort observation was redacted.', 'effort-redacted');
    if (key === 'effort' && submission.configuration.requested.effort !== null && rootObservations.some(item => item.value !== null && !(item.value.includes('[REDACTED:') && referenceWasRedacted(redactions, item.evidence)) && item.value !== submission.configuration.requested.effort)) reject('Native root effort differs from the predeclared requested effort.');
    if (declared.source === 'unavailable' && declared.value !== null) missing(`Unavailable ${key} was assigned a value.`);
  }
  if (!evidence.observations.terminal) absent('No allowed final terminal boundary is established.', 'native-terminal-unavailable');
  return finish(claimed.schema_version === 2 ? { ...evidence, schema_version: 2 } : evidence);
}

/** No native root is invented to make an ordinary attempt fit a strict record.
 * Retained facts still have to resolve to their exact source bytes. */
async function verifyUnidentifiedEvidence(options: EvidenceOptions, claimed: NormalizedEvidence,
  problem: EvidenceIssueSink, absent: (message: string, code?: string) => void, redactions: RedactionEvidence): Promise<void> {
  const { submission, artifacts } = options;
  absent('The native root session identity is unavailable.', 'native-session-unavailable');
  const sourceRecords = new Map<string, { value: JsonValue; fact: ReturnType<typeof nativeFact> }[]>();
  if (new Set(claimed.sources.map(source => source.artifact_id)).size !== claimed.sources.length) problem('Multiple source identities reuse the same native artifact.', 'integrity_violation', 'duplicate-native-source');
  for (const source of claimed.sources) {
    const file = artifacts.find(artifact => artifact.id === source.artifact_id);
    if (!file || file.sha256 !== source.sha256 || source.format === 'kit:recorder' && source.artifact_id !== submission.evidence.recorder || source.format !== 'kit:recorder' && file.role !== 'native-evidence') {
      problem('A retained source is not bound to its declared artifact.', 'integrity_violation', 'unbound-native-source'); continue;
    }
    await hashFile(file.path, { expectedSha256: file.sha256, expectedSizeBytes: file.size_bytes, maxBytes: DEFAULT_LIMITS.native_export_bytes });
    if (source.format === 'kit:recorder') continue;
    if (!submission.evidence.native_streams.includes(file.id) && !submission.evidence.transcripts.some(item => item.artifact_id === file.id)) problem('A retained native source has no declared evidence role.', 'integrity_violation', 'native-role-mismatch');
    if (![`${submission.harness.client}:stream`, `${submission.harness.client}:transcript`, `${submission.harness.client}:hooks`, `${submission.harness.client}:stderr`].includes(source.format)) {
      absent('A native source uses an unsupported recorder format.', 'native-format-unavailable'); continue;
    }
    if (source.format.endsWith(':stderr')) continue;
    const records: { value: JsonValue; fact: ReturnType<typeof nativeFact> }[] = [];
    let count = 0, complete = true;
    for await (const line of readNdjson(file.path, { maxLineBytes: DEFAULT_LIMITS.ndjson_line_bytes, maxTotalBytes: DEFAULT_LIMITS.native_export_bytes })) {
      if (++count > 100_000) { complete = false; absent('A native source exceeds bounded normalization coverage.', 'normalization-limit'); break; }
      if (line.kind === 'gap') { complete = false; absent('A native source contains unreadable records.', 'native-parse-gap'); continue; }
      const fact = nativeFact(submission.harness.client, line.value, source.format);
      if (source.format.endsWith(':stream') && fact.kind === 'session_start' && fact.session !== null) problem('The claimed absent root identity contradicts a retained native session start.', 'integrity_violation', 'native-root-omitted');
      if (source.format.endsWith(':transcript') && line.ordinal === 0) {
        const value = object(line.value), declaredOwner = submission.evidence.transcripts.find(item => item.artifact_id === source.artifact_id)?.session_id;
        const codexRoot = submission.harness.client === 'codex' && value?.type === 'session_meta' && fact.session !== null && fact.parent === null;
        const claudeRoot = submission.harness.client === 'claude-code' && typeof value?.sessionId === 'string' && typeof value.agentId !== 'string';
        if (codexRoot || claudeRoot) problem('The claimed absent root identity contradicts retained owning transcript metadata.', 'integrity_violation', 'native-root-omitted');
        const owner = submission.harness.client === 'codex' && value?.type === 'session_meta' ? fact.session : submission.harness.client === 'claude-code' ? value?.agentId ?? value?.sessionId : null;
        if (typeof owner === 'string' && typeof declaredOwner === 'string' && owner !== declaredOwner) problem('The retained transcript identity contradicts its declared owner.', 'integrity_violation', 'transcript-identity-mismatch');
      }
      records[line.ordinal] = { value: line.value, fact };
    }
    sourceRecords.set(source.sha256, records);
    if (count !== source.record_count || complete !== source.complete) problem('The normalized source count or completeness differs from retained bytes.', 'integrity_violation', 'source-index-mismatch');
  }
  if (artifacts.some(file => file.role === 'native-evidence' && !claimed.sources.some(source => source.artifact_id === file.id))) problem('The bundle has unindexed native evidence.', 'integrity_violation', 'unindexed-native-evidence');
  const referenceFact = (reference: SourceReference | null) => reference ? sourceRecords.get(reference.artifact_sha256)?.[reference.record_ordinal] : undefined;
  for (const kind of ['model', 'effort'] as const) {
    for (const observation of claimed.observations[kind]) {
      const native = referenceFact(observation.evidence);
      if (observation.source === 'native' && (!native || native.fact[kind] !== observation.value || native.fact[`${kind}Pointer`] !== observation.evidence?.json_pointer)) problem(`A claimed native ${kind} is not present at its retained source reference.`, 'integrity_violation', 'unsupported-native-claim');
    }
    const observation = submission.configuration.observed[kind];
    if (observation.source === 'native' && !claimed.observations[kind].some(item => canonicalJson(item) === canonicalJson(observation))) problem(`The claimed observed ${kind} is not retained in the normalized observations.`, 'integrity_violation', 'unsupported-native-claim');
  }
  for (const kind of ['seed', 'response', 'terminal'] as const) {
    const reference = claimed.observations[kind], native = referenceFact(reference);
    if (!reference) { absent(`The native ${kind} observation is unavailable.`, `native-${kind}-unavailable`); continue; }
    const pointerMatches = kind === 'terminal' ? native?.fact.terminal !== null && reference.json_pointer === '' : native?.fact[`${kind}Pointer`] === reference.json_pointer;
    if (!native || !pointerMatches) problem(`The claimed ${kind} is not present at its retained native source reference.`, 'integrity_violation', 'unsupported-native-claim');
    else if (kind === 'seed') {
      const seed = pointer(native.value, reference.json_pointer);
      if (typeof seed !== 'string' || seed.includes('[REDACTED:') && referenceWasRedacted(redactions, reference)) absent('The exact initial seed is not retained.', 'native-seed-unavailable');
      else if (!Buffer.from(seed).equals(options.seed)) problem('The retained initial seed differs from the published prompt.', 'condition_violation', 'native-seed-mismatch');
    }
  }
  for (const event of claimed.events) {
    const native = referenceFact(event.reference);
    if (!native || native.fact.kind !== event.kind || native.fact.model !== event.model || native.fact.effort !== event.effort || native.fact.type !== event.native_type) problem('A normalized event contradicts its retained native source.', 'integrity_violation', 'normalized-event-contradiction');
  }
  for (const gap of claimed.gaps.filter(item => item.required)) { const finding = nativeGapFinding(gap.code, `Exported required evidence gap: ${gap.code}.`); problem(finding.message, finding.kind, finding.code); }
  absent('The recorder cannot establish native session boundaries without a native root identity.', 'native-boundary-unavailable');
  absent('The requested model cannot be attributed to a known root session.', 'native-model-attribution-unavailable');
}

/** A partial index may omit unavailable observations; retained assertions must
 * never contradict independently reconstructed source facts. */
function verifyClaimedFacts(claimed: NormalizedEvidence, actual: NormalizedEvidence, problem: EvidenceIssueSink): void {
  for (const kind of ['model', 'effort'] as const) for (const observation of claimed.observations[kind]) {
    if (observation.source === 'native' && !actual.observations[kind].some(item => canonicalJson(item) === canonicalJson(observation))) problem(`The normalized ${kind} observation is not independently supported.`, 'integrity_violation', 'normalized-observation-contradiction');
  }
  for (const kind of ['seed', 'response', 'terminal'] as const) if (claimed.observations[kind] && canonicalJson(claimed.observations[kind]) !== canonicalJson(actual.observations[kind])) problem(`The normalized ${kind} reference differs from the independently derived observation.`, 'integrity_violation', 'normalized-observation-contradiction');
  for (const session of claimed.sessions) {
    const derived = actual.sessions.find(item => item.id === session.id);
    if (!derived || session.parent_id !== derived.parent_id || session.terminal_observed && !derived.terminal_observed) problem('The claimed native session graph or terminal state is not supported.', 'integrity_violation', 'normalized-session-contradiction');
  }
  const eventKey = (event: NormalizedEvidence['events'][number]) => `${event.source_id}:${event.ordinal}`;
  const events = new Map(actual.events.map(event => [eventKey(event), event]));
  const comparable = ({ received_at: _received, model: _model, effort: _effort, ...event }: NormalizedEvidence['events'][number]) => canonicalJson(event);
  if (claimed.events.some(event => {
    const derived = events.get(eventKey(event));
    // Privacy export can remove observations while retaining the event itself.
    // Absence is not an assertion, but every non-null value must still match.
    return !derived || comparable(event) !== comparable(derived) || event.model !== null && event.model !== derived.model || event.effort !== null && event.effort !== derived.effort;
  })) problem('A claimed normalized event contradicts its reconstructed native source.', 'integrity_violation', 'normalized-event-contradiction');
}
