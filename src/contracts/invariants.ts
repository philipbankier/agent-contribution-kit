import { ContributeError } from '../shared/errors.js';
import { canonicalJson, recordDigest } from './json.js';
import { assertUniquePaths } from './paths.js';
import { assessEvidence } from './evidence-policy.js';
import type { ArtifactV1, Configuration, Limits, NormalizedEvidence, Observation, RecordKind, RecordMap, SourceReference, Submission, TaskV1 } from './types.js';

export const DEFAULT_LIMITS: Readonly<Limits> = Object.freeze({
  submission_bytes: 1024 * 1024, contributor_note_bytes: 64 * 1024, artifact_count: 128,
  part_count: 900, part_size_bytes: 256 * 1024 * 1024, artifact_total_bytes: 20 * 1024 ** 3,
  native_export_bytes: 1024 ** 3, ndjson_line_bytes: 16 * 1024 ** 2,
  archive_entries: 100000, expanded_bytes: 40 * 1024 ** 3,
});
export interface ValidationIssue { code: string; path: string; message: string }
export interface ValidationOptions { limits?: Limits; task?: TaskV1; expectedContributor?: string }

export type ExecutionTimeline = Pick<Submission,
  'started_at' | 'segments' | 'execution_declaration' | 'execution_declaration_sha256' | 'outcome'>;

/** Sequence zero is a real boundary. V2 also permits a completely unavailable range. */
export function recorderRangeChecks(start: number | null, end: number | null, previousEnd: number | null) {
  return {
    incomplete: (start === null) !== (end === null),
    reversed: start !== null && end !== null && end < start,
    overlaps: start !== null && previousEnd !== null && start <= previousEnd,
    // An unavailable V2 range does not reset the recorder sequence.
    lastKnownEnd: end ?? previousEnd,
  };
}

/** Both local seals and submissions must satisfy these rules before evidence coverage is assessed. */
export function checkExecutionTimeline(s: ExecutionTimeline, add: (code: string, path: string, message: string) => void): void {
  const declaration = s.execution_declaration;
  if (Date.parse(declaration.sealed_at) > Date.parse(s.segments[0]!.started_at)) add('RETROACTIVE_DECLARATION', '/execution_declaration/sealed_at', 'The declaration must be sealed before execution starts.');
  if (Date.parse(s.started_at) > Date.parse(s.segments[0]!.started_at)) add('RUN_TIME_MISMATCH', '/started_at', 'The run start cannot occur after its first execution segment.');
  let lastKnownEnd: number | null = null;
  s.segments.forEach((segment, i) => {
    const previous = s.segments[i - 1];
    const range = recorderRangeChecks(segment.recorder_seq_start, segment.recorder_seq_end, lastKnownEnd);
    lastKnownEnd = range.lastKnownEnd;
    if (range.incomplete) add('RECORDER_RANGE_INCOMPLETE', `/segments/${i}`, 'Recorder ranges are either both known or both absent.');
    if (segment.native_session_id === null && segment.parent_session_id !== null) add('SESSION_IDENTITY_CONTRADICTION', `/segments/${i}`, 'An absent native session cannot claim a native parent.');
    if (Date.parse(segment.ended_at) < Date.parse(segment.started_at) || range.reversed) add('SEGMENT_ORDER', `/segments/${i}`, 'Segment timestamps and recorder ranges must be ordered.');
    if (previous && (Date.parse(segment.started_at) < Date.parse(previous.ended_at) || range.overlaps)) add('SEGMENT_OVERLAP', `/segments/${i}`, 'Continuation segments must not overlap in time or recorder sequence.');
    if (segment.launch_configuration_sha256 !== s.execution_declaration_sha256) add('LAUNCH_DECLARATION_MISMATCH', `/segments/${i}`, 'Every segment launch must bind the sealed execution declaration.');
    if (declaration.continuation_policy === 'same_session' && segment.native_session_id !== s.segments[0]!.native_session_id) add('RESUME_SESSION_MISMATCH', `/segments/${i}`, 'A same-session continuation must retain the exact native root ID.');
  });
  if (s.segments.length > 1 && declaration.continuation_policy === 'forbidden') add('CONTINUATION_FORBIDDEN', '/segments', 'The sealed declaration does not permit continuation.');
  if (s.outcome.terminal_reason !== s.segments.at(-1)!.termination_reason) add('TERMINAL_MISMATCH', '/outcome', 'The reported terminal reason must match the final segment.');
  if (s.outcome.status === 'limit_reached') {
    if (declaration.limit.kind !== 'elapsed_wall_time' || s.outcome.terminal_reason !== 'wall_time_limit') add('UNPROVED_LIMIT', '/outcome', 'A limit outcome requires the predeclared wall-time limit and corresponding ending.');
    else if ((Date.parse(s.segments.at(-1)!.ended_at) - Date.parse(s.segments[0]!.started_at)) / 1000 < declaration.limit.seconds) add('EARLY_LIMIT', '/outcome', 'The declared wall-time limit has not elapsed, including downtime.');
  }
  if (s.outcome.terminal_reason === 'quota_exhausted' && s.outcome.status !== 'interrupted') add('QUOTA_OUTCOME', '/outcome', 'An unexpected quota stop is an interruption, not a completed limit trial.');
}

export function invariantIssues<K extends RecordKind>(kind: K, record: RecordMap[K], options: ValidationOptions = {}): ValidationIssue[] {
  const issues: ValidationIssue[] = [];
  const add = (code: string, path: string, message: string) => { if (issues.length < 64) issues.push({ code, path, message }); };
  const limits = options.limits ?? DEFAULT_LIMITS;
  const unique = (values: readonly string[], path: string) => {
    if (new Set(values).size !== values.length) add('DUPLICATE_ID', path, 'Identifiers must be unique within this collection.');
  };
  const paths = (values: readonly string[], path: string) => {
    try { assertUniquePaths(values); } catch (e) { add(e instanceof ContributeError ? e.code : 'UNSAFE_PATH', path, 'Paths must be safe, unique and free of case collisions.'); }
  };
  const boundedJson = (value: unknown, path: string, bytes = 8192) => {
    if (Buffer.byteLength(canonicalJson(value)) > bytes) add('EXTENSION_TOO_LARGE', path, 'A free-form metadata object exceeds its byte ceiling.');
  };
  const scanExtensions = (value: unknown, path = '') => {
    if (Array.isArray(value)) { value.forEach((v, i) => scanExtensions(v, `${path}/${i}`)); return; }
    if (value && typeof value === 'object') for (const [key, v] of Object.entries(value)) {
      if (key === 'extensions' || key === 'parameters') boundedJson(v, `${path}/${key}`);
      scanExtensions(v, `${path}/${key}`);
    }
  };
  scanExtensions(record);
  const observation = (o: Observation, path: string) => {
    if (o.source === 'unavailable' && (o.value !== null || o.evidence !== null)) add('OBSERVATION_CONTRADICTION', path, 'Unavailable observations have null value and evidence.');
    if (o.source !== 'unavailable' && o.value === null) add('OBSERVATION_CONTRADICTION', path, 'An observation without a value must be labeled unavailable.');
    if (o.source === 'native' && o.evidence === null) add('MISSING_SOURCE_REFERENCE', path, 'A native observation requires its source reference.');
  };
  const artifact = (a: ArtifactV1, path: string) => {
    let size = 0;
    a.parts.forEach((p, i) => {
      if (p.index !== i) add('PART_ORDER', `${path}/parts/${i}`, 'Artifact parts must be zero-indexed and in reconstruction order.');
      if (p.size_bytes > limits.part_size_bytes) add('PART_TOO_LARGE', `${path}/parts/${i}`, 'A part exceeds the trusted part-size ceiling.');
      if (a.parts.length > 1 && p.size_bytes === 0) add('EMPTY_PART', `${path}/parts/${i}`, 'Multi-part artifacts cannot contain empty parts.');
      size += p.size_bytes;
    });
    if (!Number.isSafeInteger(size) || size !== a.size_bytes) add('ARTIFACT_SIZE_MISMATCH', path, 'Part lengths must sum exactly to the whole artifact size.');
    if (a.parts.length === 1 && a.parts[0]!.sha256 !== a.sha256) add('ARTIFACT_HASH_MISMATCH', path, 'An unchunked part and its whole artifact must have the same digest.');
    if (a.size_bytes === 0 && a.sha256 !== 'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855') add('ARTIFACT_HASH_MISMATCH', path, 'An empty artifact must carry the SHA-256 of zero bytes.');
    unique(a.parts.map(p => `${p.repository_id}/${p.release_id}/${p.asset_id}`), `${path}/parts`);
    if (a.size_bytes > limits.artifact_total_bytes || a.parts.length > limits.part_count) add('ARTIFACT_LIMIT', path, 'The artifact exceeds trusted storage limits.');
  };
  const task = (t: TaskV1) => {
    if (t.extensions?.evidence_policy !== undefined && t.extensions.evidence_policy !== 'reviewed' && t.extensions.evidence_policy !== 'strict') add('EVIDENCE_POLICY_INVALID', '/extensions/evidence_policy', 'Evidence policy must be reviewed or strict.');
    unique(t.inputs.map(v => v.id), '/inputs'); paths(t.inputs.map(v => v.filename), '/inputs');
    unique(t.checks.map(v => v.id), '/checks'); unique(t.deliverables.map(v => v.role), '/deliverables');
    unique(t.condition.boundaries.map(v => v.id), '/condition/boundaries');
    unique(t.condition.allowed_surfaces, '/condition/allowed_surfaces'); unique(t.condition.required_capabilities, '/condition/required_capabilities');
    unique(t.execution.allowed_terminal_reasons, '/execution/allowed_terminal_reasons');
    unique(t.prerequisites.commands.map(v => v.id), '/prerequisites/commands');
    unique(t.prerequisites.hardware_checks.map(v => v.id), '/prerequisites/hardware_checks');
    unique(t.prerequisites.platforms.map(v => `${v.os}/${v.arch}`), '/prerequisites/platforms');
    paths([...t.instructions.skills, ...t.instructions.scoped_files].map(v => v.path), '/instructions');
    unique(t.instructions.harness_settings.map(v => v.name), '/instructions/harness_settings');
    if ((t.condition.settings === 'fixed') !== (t.condition.fixed_configuration !== undefined)) add('FIXED_CONFIGURATION', '/condition', 'Fixed settings require exactly one fixed configuration; contributor-selected settings must omit it.');
    const l = t.execution.limit;
    if (l.min_seconds !== null && l.max_seconds !== null && l.min_seconds > l.max_seconds) add('INVALID_LIMIT', '/execution/limit', 'The minimum limit cannot exceed the maximum.');
    const requiredBytes = t.inputs.filter(i => i.required).reduce((sum, i) => sum + i.size_bytes, 0);
    if (!Number.isSafeInteger(requiredBytes) || t.prerequisites.input_download_bytes < requiredBytes) add('INPUT_BUDGET', '/prerequisites/input_download_bytes', 'The download budget must cover all required inputs.');
    if (t.kind === 'improvement' && !t.improvement) add('MISSING_IMPROVEMENT_POLICY', '/improvement', 'An improvement task requires its target and adoption policy.');
    if (t.kind === 'benchmark' && t.improvement) add('UNEXPECTED_IMPROVEMENT_POLICY', '/improvement', 'A benchmark cannot declare a creative adoption policy.');
    if (t.improvement) {
      const i = t.improvement;
      const baseline = t.inputs.find(input => input.id === i.baseline_input_id);
      if (!baseline || baseline.sha256 !== i.baseline_sha256 || !baseline.required) add('BASELINE_MISMATCH', '/improvement', 'The improvement baseline must match a required task input.');
      paths(i.baseline_files.map(v => v.path), '/improvement/baseline_files');
      unique(i.allowed_paths.map(v => v.toLowerCase()), '/improvement/allowed_paths');
      unique(i.before_after.views, '/improvement/before_after/views');
      if (i.before_after.required && !i.before_after.views.length) add('MISSING_PREVIEW_VIEWS', '/improvement/before_after', 'Required matched previews need declared views.');
    }
    for (const input of t.inputs) if (input.extraction_root !== null && input.extraction_root === input.filename) add('INPUT_PATH_COLLISION', '/inputs', 'An input archive cannot also be its own extraction directory.');
  };
  const config = (c: Configuration, prefix: string) => { observation(c.observed.model, `${prefix}/observed/model`); observation(c.observed.effort, `${prefix}/observed/effort`); };
  const submission = (s: Submission) => {
    unique(s.inputs.map(i => i.id), '/inputs'); unique(s.artifacts.map(a => a.id), '/artifacts'); unique(s.segments.map(v => v.id), '/segments');
    // Exact-session continuation preserves a distinct raw capture per segment.
    // A transcript artifact has one owner, but a session can have several captures.
    unique(s.evidence.transcripts.map(v => v.artifact_id), '/evidence/transcripts');
    unique(s.evidence.native_streams, '/evidence/native_streams');
    const nativeIds = new Set([...s.evidence.native_streams, ...s.evidence.transcripts.map(v => v.artifact_id)]);
    const nativeBytes = s.artifacts.filter(a => nativeIds.has(a.id)).reduce((n, a) => n + a.size_bytes, 0);
    if (!Number.isSafeInteger(nativeBytes) || nativeBytes > limits.native_export_bytes) add('NATIVE_EXPORT_LIMIT', '/evidence', 'Native evidence exceeds the trusted export ceiling; it must never be silently truncated.');
    unique(s.harness.capabilities.map(v => v.id), '/harness/capabilities');
    s.artifacts.forEach((a, i) => artifact(a, `/artifacts/${i}`));
    const partCount = s.artifacts.reduce((n, a) => n + a.parts.length, 0);
    const total = s.artifacts.reduce((n, a) => n + a.size_bytes, 0);
    if (s.artifacts.length > limits.artifact_count || partCount > limits.part_count || !Number.isSafeInteger(total) || total > limits.artifact_total_bytes) add('SUBMISSION_LIMIT', '/artifacts', 'The submission exceeds trusted artifact limits.');
    if (Buffer.byteLength(canonicalJson(s)) > limits.submission_bytes) add('RECORD_TOO_LARGE', '', 'The submission exceeds the trusted record-size ceiling.');
    const ids = new Set(s.artifacts.map(a => a.id));
    const use = (id: string | null, path: string) => { if (id !== null && !ids.has(id)) add('MISSING_ARTIFACT_REFERENCE', path, 'An artifact reference does not identify a submitted artifact.'); };
    s.evidence.native_streams.forEach(id => use(id, '/evidence/native_streams'));
    s.evidence.transcripts.forEach(v => use(v.artifact_id, '/evidence/transcripts'));
    for (const [key, id] of Object.entries({ recorder: s.evidence.recorder, normalized: s.evidence.normalized, redaction_manifest: s.evidence.redaction_manifest, interventions: s.evidence.interventions })) use(id, `/evidence/${key}`);
    if (s.evidence.recorder !== null && s.evidence.recorder === s.evidence.normalized) add('EVIDENCE_ROLE_COLLISION', '/evidence', 'Recorder source and normalized evidence must be distinct artifacts.');
    const declaration = s.execution_declaration;
    if (recordDigest(declaration) !== s.execution_declaration_sha256) add('DECLARATION_DIGEST_MISMATCH', '/execution_declaration_sha256', 'The sealed declaration digest does not match its contents.');
    if (declaration.task_definition_sha256 !== s.task_definition_sha256) add('TASK_DIGEST_MISMATCH', '/execution_declaration', 'The sealed declaration must bind the same task definition.');
    if (canonicalJson(declaration.selected_configuration) !== canonicalJson(s.configuration.requested)) add('CONFIGURATION_MISMATCH', '/configuration/requested', 'Requested configuration must match the sealed declaration.');
    checkExecutionTimeline(s, add);
    config(s.configuration, '/configuration');
    if (s.schema_version === 2) for (const name of ['model', 'effort'] as const) if (!['native', 'unavailable'].includes(s.configuration.observed[name].source)) add('OBSERVATION_NOT_NATIVE', `/configuration/observed/${name}`, 'V2 observed configuration is native evidence or explicitly unavailable; requested values belong in requested configuration.');
    if (s.authentication.client !== s.harness.client) add('AUTH_CLIENT_MISMATCH', '/authentication/client', 'Authentication and harness must identify the same client.');
    if (s.authentication.source === 'unavailable' && (s.authentication.account_mode !== 'unknown' || s.authentication.evidence !== null)) add('AUTH_OBSERVATION_CONTRADICTION', '/authentication', 'Unavailable authentication evidence cannot claim an observed account mode.');
    for (const o of [s.configuration.observed.model, s.configuration.observed.effort]) if (o.evidence && !s.artifacts.some(a => a.sha256 === o.evidence!.artifact_sha256)) add('MISSING_SOURCE_REFERENCE', '/configuration', 'Observed configuration references a source digest absent from the artifacts.');
    if (s.authentication.evidence && !s.artifacts.some(a => a.sha256 === s.authentication.evidence!.artifact_sha256)) add('MISSING_SOURCE_REFERENCE', '/authentication', 'Authentication observation references a source digest absent from the artifacts.');
    if (s.rebuild?.mode === 'full_source') { s.rebuild.source_artifact_ids.forEach(id => use(id, '/rebuild/source_artifact_ids')); use(s.rebuild.instructions_artifact_id, '/rebuild/instructions_artifact_id'); }
    if (s.rebuild?.mode === 'baseline_delta') {
      use(s.rebuild.change_manifest_artifact_id, '/rebuild/change_manifest_artifact_id'); use(s.rebuild.instructions_artifact_id, '/rebuild/instructions_artifact_id');
      s.rebuild.preparation.forEach(p => { use(p.artifact_id, '/rebuild/preparation'); if (s.artifacts.find(a => a.id === p.artifact_id)?.sha256 !== p.sha256) add('PREPARATION_DIGEST_MISMATCH', '/rebuild/preparation', 'Preparation digest does not match its artifact.'); });
      unique(s.rebuild.baseline_refs.map(b => b.input_id), '/rebuild/baseline_refs');
      s.rebuild.baseline_refs.forEach((b, i) => artifact(b.artifact, `/rebuild/baseline_refs/${i}/artifact`));
    }
    if (s.improvement) { use(s.improvement.change_manifest_artifact_id, '/improvement/change_manifest_artifact_id'); [...s.improvement.before_artifact_ids, ...s.improvement.after_artifact_ids].forEach(id => use(id, '/improvement')); }
    if (options.expectedContributor && options.expectedContributor.toLowerCase() !== s.contributor.toLowerCase()) add('CONTRIBUTOR_MISMATCH', '/contributor', 'The contributor does not match the independently bound PR author.');
    if (options.task) {
      const t = options.task;
      if (s.task_id !== t.id || s.task_revision !== t.revision || s.condition_id !== t.condition.id || s.task_definition_sha256 !== recordDigest(t)) add('TASK_MISMATCH', '', 'The submission does not match the trusted task revision, condition and digest.');
      if (s.seed_sha256 !== t.seed.sha256) add('SEED_MISMATCH', '/seed_sha256', 'The submission seed does not match the trusted task.');
      for (const input of t.inputs) {
        const observed = s.inputs.find(i => i.id === input.id);
        if (input.required && (!observed || observed.sha256 !== input.sha256 || observed.eligibility !== 'eligible')) add('INPUT_MISMATCH', '/inputs', 'A required input was not eligible at the declared start.');
        else if (observed && observed.sha256 !== input.sha256) add('INPUT_MISMATCH', '/inputs', 'A supplied input does not match the trusted task digest.');
      }
      if (s.inputs.some(i => !t.inputs.some(v => v.id === i.id))) add('UNDECLARED_INPUT', '/inputs', 'The submission includes an input absent from the trusted task.');
      if (declaration.continuation_policy !== t.execution.continuation_policy || declaration.model_switch_policy !== t.execution.model_switch_policy) add('EXECUTION_POLICY_MISMATCH', '/execution_declaration', 'Execution policies differ from the trusted task.');
      if (declaration.limit.kind === 'elapsed_wall_time') {
        const l = t.execution.limit;
        if (!l.donor_selectable || (l.min_seconds !== null && declaration.limit.seconds < l.min_seconds) || (l.max_seconds !== null && declaration.limit.seconds > l.max_seconds)) add('LIMIT_POLICY_MISMATCH', '/execution_declaration/limit', 'The selected wall-time limit is outside task policy.');
      }
      if (t.condition.settings === 'fixed' && canonicalJson(t.condition.fixed_configuration) !== canonicalJson(s.configuration.requested)) add('FIXED_CONFIGURATION_MISMATCH', '/configuration', 'Requested configuration differs from the fixed task condition.');
      if (!t.condition.allowed_surfaces.includes(s.harness.surface)) add('SURFACE_NOT_ALLOWED', '/harness/surface', 'This agent surface is not allowed by the task.');
      if (t.kind === 'benchmark' && s.improvement) add('UNEXPECTED_IMPROVEMENT_RESULT', '/improvement', 'A benchmark cannot include an adoption proposal.');
      if (s.improvement && (s.improvement.target_id !== t.improvement?.target_id || s.improvement.baseline_sha256 !== t.improvement.baseline_sha256)) add('BASELINE_MISMATCH', '/improvement', 'The candidate target or baseline differs from the trusted improvement task.');
      // Deliverable and terminal evidence sufficiency are admission checks. A model's task failure stays representable.
    }
  };
  const normalized = (e: NormalizedEvidence) => {
    if (e.schema_version === 2) for (const name of ['model', 'effort'] as const) for (const observed of e.observations[name]) if (!['native', 'unavailable'].includes(observed.source)) add('OBSERVATION_NOT_NATIVE', `/observations/${name}`, 'V2 normalized observations must be native or unavailable.');
    unique(e.sessions.map(s => s.id), '/sessions'); unique(e.sources.map(s => s.id), '/sources');
    const sessions = new Map(e.sessions.map(s => [s.id, s])); const sources = new Map(e.sources.map(s => [s.id, s]));
    const root = e.root_session_id === null ? undefined : sessions.get(e.root_session_id);
    if (e.root_session_id === null ? e.sessions.length !== 0 : !root || root.parent_id !== null || e.sessions.filter(s => s.parent_id === null).length !== 1) add('SESSION_ROOT', '/sessions', 'A known root requires exactly its graph; absent root identity requires no invented sessions.');
    for (const session of e.sessions) {
      const visited = new Set<string>(); let current: typeof session | undefined = session;
      while (current) {
        if (visited.has(current.id)) { add('SESSION_CYCLE', '/sessions', 'The session graph contains a cycle.'); break; }
        visited.add(current.id);
        if (current.parent_id === null) break;
        if (!sessions.has(current.parent_id)) { add('MISSING_PARENT_SESSION', '/sessions', 'A descendant references a parent absent from the session graph.'); break; }
        current = sessions.get(current.parent_id);
      }
      unique(session.source_ids, '/sessions/source_ids');
      for (const id of session.source_ids) if (!sources.has(id)) add('MISSING_EVIDENCE_SOURCE', '/sessions/source_ids', 'A session references an absent evidence source.');
    }
    const sourceRef = (r: SourceReference, path: string) => {
      if (!e.sources.some(s => s.sha256 === r.artifact_sha256 && r.record_ordinal < s.record_count)) add('SOURCE_REFERENCE_RANGE', path, 'A source reference digest or ordinal is absent from the inventory.');
    };
    for (const event of e.events) {
      const source = sources.get(event.source_id);
      if (event.run_id !== e.run_id) add('EVENT_RUN_MISMATCH', '/events', 'A normalized event belongs to a different run.');
      if (!source || event.ordinal >= source.record_count || event.reference.record_ordinal !== event.ordinal || event.reference.artifact_sha256 !== source.sha256) add('SOURCE_REFERENCE_RANGE', '/events', 'A normalized event does not match its source digest and ordinal.');
      if (event.related_session_id !== null && !sessions.has(event.related_session_id) && !e.gaps.some(g => g.required && g.session_id === event.related_session_id)) add('MISSING_DESCENDANT', '/events', 'An observed descendant requires a session record or explicit required gap.');
    }
    for (const name of ['model', 'effort'] as const) e.observations[name].forEach(o => { observation(o, `/observations/${name}`); if (o.evidence) sourceRef(o.evidence, `/observations/${name}`); });
    for (const name of ['seed', 'response', 'terminal'] as const) if (e.observations[name]) sourceRef(e.observations[name]!, `/observations/${name}`);
    for (const source of e.sources) if (!source.complete && !e.gaps.some(g => g.required && g.source_id === source.id)) add('UNDISCLOSED_EVIDENCE_GAP', '/sources', 'An incomplete source requires an explicit required coverage gap.');
  };
  switch (kind) {
    case 'project': { const r = record as RecordMap['project']; paths(r.tasks, '/tasks'); unique(r.maintainers.map(v => v.toLowerCase()), '/maintainers'); break; }
    case 'task': task(record as TaskV1); break;
    case 'artifact': artifact(record as ArtifactV1, ''); break;
    case 'submission': submission(record as Submission); break;
    case 'change-manifest': { const r = record as RecordMap['change-manifest']; paths(r.operations.map(v => v.path), '/operations'); paths(r.operations.flatMap(v => v.operation === 'delete' ? [] : [v.candidate_file]), '/operations/candidate_file'); break; }
    case 'normalized-evidence': normalized(record as NormalizedEvidence); break;
    case 'validation-report': {
      const r = record as RecordMap['validation-report']; unique(r.checks.map(v => v.id), '/checks');
      if (r.admission === 'eligible' && (r.route !== 'submission' || r.schema_version === 1 && r.evidence_gaps.length > 0 || r.checks.length === 0)) add('INVALID_ADMISSION', '/admission', 'Eligible submission admission requires its submission route and checks; historical reports require no gaps.');
      if (r.schema_version === 2) {
        const assessed = assessEvidence({ extensions: { evidence_policy: r.evidence_policy } }, r.findings);
        for (const field of ['admission', 'evidence_coverage', 'limitations', 'findings'] as const) if (canonicalJson(r[field]) !== canonicalJson(assessed[field])) add('EVIDENCE_ASSESSMENT_MISMATCH', `/${field}`, 'The report must match the shared assessment of its typed findings.');
        if (options.task && r.evidence_policy !== (options.task.extensions?.evidence_policy ?? 'strict')) add('EVIDENCE_POLICY_MISMATCH', '/evidence_policy', 'The report evidence policy differs from its trusted task.');
        const gaps = [...new Set(r.findings.filter(f => f.kind !== 'task_outcome').map(f => f.message))];
        if (canonicalJson(r.evidence_gaps) !== canonicalJson(gaps)) add('EVIDENCE_ASSESSMENT_MISMATCH', '/evidence_gaps', 'Compatibility gaps must disclose every coverage and blocking finding.');
      }
      if (r.route !== 'submission' && r.reviewer === null) add('MISSING_CREATOR_REVIEWER', '/reviewer', 'Creator routes must identify the independently authorized reviewer.'); break;
    }
    case 'acceptance-receipt': {
      const r = record as RecordMap['acceptance-receipt'];
      if (r.schema_version === 2) {
        unique(r.limitations, '/limitations');
        if ((r.evidence_coverage === 'limited') !== (r.limitations.length > 0) || r.evidence_policy === 'strict' && r.evidence_coverage !== 'complete') add('INVALID_ACCEPTED_EVIDENCE', '/evidence_coverage', 'Accepted strict records require complete evidence; limited coverage requires explicit limitations.');
        if (options.task && r.evidence_policy !== (options.task.extensions?.evidence_policy ?? 'strict')) add('EVIDENCE_POLICY_MISMATCH', '/evidence_policy', 'The receipt evidence policy differs from its trusted task.');
      }
      unique(r.canonical_artifacts.map(a => a.artifact_id), '/canonical_artifacts');
      if (r.supersedes === r.id) add('RECEIPT_SELF_SUPERSESSION', '/supersedes', 'A receipt cannot supersede itself.');
      if (Date.parse(r.artifact_published_at) > Date.parse(r.merge_verified_at) || Date.parse(r.merge_verified_at) > Date.parse(r.accepted_at)) add('CUSTODY_ORDER', '', 'Artifact publication and merge verification must precede final acceptance.');
      const canonicalBytes = r.canonical_artifacts.reduce((n, a) => n + a.size_bytes, 0);
      if (r.canonical_artifacts.length > limits.artifact_count || r.canonical_artifacts.reduce((n, a) => n + a.parts.length, 0) > limits.part_count || !Number.isSafeInteger(canonicalBytes) || canonicalBytes > limits.artifact_total_bytes) add('SUBMISSION_LIMIT', '/canonical_artifacts', 'Canonical artifacts exceed trusted storage limits.');
      for (const a of r.canonical_artifacts) {
        artifact({ schema_version: 1, id: a.artifact_id, role: 'canonical', name: a.artifact_id, media_type: 'application/octet-stream', size_bytes: a.size_bytes, sha256: a.sha256, parts: a.parts.map(p => ({ index: p.index, size_bytes: p.size_bytes, sha256: p.sha256, repository_id: p.canonical.repository_id, release_id: p.canonical.release_id, asset_id: p.canonical.asset_id })) }, '/canonical_artifacts');
        unique(a.parts.map(p => `${p.source.repository_id}/${p.source.release_id}/${p.source.asset_id}`), '/canonical_artifacts/source');
        let size = 0;
        a.parts.forEach((p, i) => {
          size += p.size_bytes;
          if (p.index !== i || p.canonical.repository_id !== r.repository_id) add('CANONICAL_MAPPING', '/canonical_artifacts', 'Canonical parts must be ordered and owned by the receiving repository.');
          if (Date.parse(p.custody_verified_at) > Date.parse(p.anonymous_readback_at) || Date.parse(p.anonymous_readback_at) < Date.parse(r.artifact_published_at) || Date.parse(p.anonymous_readback_at) > Date.parse(r.merge_verified_at)) add('CUSTODY_ORDER', '/canonical_artifacts', 'Canonical readback must follow custody and publication and precede merge verification.');
        });
        if (!Number.isSafeInteger(size) || size !== a.size_bytes || (a.parts.length === 1 && a.parts[0]!.sha256 !== a.sha256)) add('CANONICAL_MAPPING', '/canonical_artifacts', 'Canonical lengths and unchunked hashes must match the whole artifact.');
      }
      unique(r.canonical_baseline_refs.map(b => b.input_id), '/canonical_baseline_refs');
      r.canonical_baseline_refs.forEach((b, i) => { artifact(b.artifact, `/canonical_baseline_refs/${i}`); if (b.artifact.parts.some(p => p.repository_id !== r.repository_id)) add('BASELINE_CUSTODY', '/canonical_baseline_refs', 'Retained baselines must be in the receiving repository.'); });
      break;
    }
    case 'evaluation': { const r = record as RecordMap['evaluation']; unique(r.findings.map(v => v.id), '/findings'); if ((r.creator_decision === 'adopted') !== (r.adoption !== null)) add('ADOPTION_COMMIT_REQUIRED', '/adoption', 'Adopted status requires an actual source integration record; other decisions must not claim adoption.'); break; }
    case 'reference-entry': { const r = record as RecordMap['reference-entry']; unique(r.artifact_refs.map(a => a.id), '/artifact_refs'); r.artifact_refs.forEach((a, i) => artifact(a, `/artifact_refs/${i}`)); break; }
    case 'execution-declaration': break;
  }
  return issues;
}
