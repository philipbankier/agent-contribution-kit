import { verifyNativeEvidence } from '../validation/evidence.js';
import { mkdir, realpath, writeFile } from 'node:fs/promises';
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import { assertDeliveryComponent, assertRecord, assertSafeRelativePath, assertUniquePaths, canonicalJson, parseJsonStrict, parseRecord, recordDigest } from '../contracts/index.js';
import type { ReportedOutcome, ProjectV1 } from '../contracts/types.js';
import { hashFile, snapshotFile } from '../artifacts/index.js';
import { getRun, verifySealedDefinitions } from '../core/state.js';
import { assertEvidenceSlug, validateEvidenceInventory } from '../core/inventory.js';
import { mergeEvidence } from '../core/seal.js';
import { inspectRecorder } from '../core/recorder.js';
import { addRecorderLimitTerminal, proveRecorderLimit } from '../core/limit.js';
import { interpretCapturedCodexInventory, normalizeEvidence } from '../clients/evidence.js';
import { CODEX_WEB_INTERPRETATION, CODEX_WEB_INTERPRETATION_V1 } from '../clients/codex-web.js';
import { readBounded, resolveWithin } from '../shared/io.js';
import { submissionHeader, type SubmissionExecution } from '../shared/package.js';
import { analysisImplementation, derivedFailure, proveLegacyWebDelta } from './proof.js';
import { proveNaturalCompletion } from './natural.js';
import { DERIVED_KIND, DERIVED_NATURAL_KIND, HISTORY_ID, PROOF_ID, type DerivedFile, type DerivedProof, type VerifiedDerivedEvidenceView } from './types.js';
export interface ReanalysisOptions { runDirectory: string; outputDirectory: string; reportedOutcome: ReportedOutcome; artifactPaths: { id: string; role: string; path: string }[]; project?: ProjectV1 }
const within = (parent: string, child: string) => { const p = relative(parent, child); return !isAbsolute(p) && p !== '..' && !p.startsWith(`..${sep}`); };
export async function assertOutsideSources(directory: string, protectedPaths: string[]): Promise<void> {
  for (const protectedPath of protectedPaths) { const p = await realpath(protectedPath); if (within(p, directory) || within(directory, p)) derivedFailure('destination overlaps an immutable source'); }
}
export async function newExternalDirectory(path: string, protectedPaths: string[]): Promise<string> {
  const full = resolve(path), directory = join(await realpath(dirname(full)), basename(full));
  await assertOutsideSources(directory, protectedPaths);
  await mkdir(directory, { mode: 0o700 }); return directory;
}

async function analyze(options: Omit<ReanalysisOptions, 'outputDirectory'>) {
  const run = await getRun(options.runDirectory); await verifySealedDefinitions(run);
  const natural = run.capabilities.adapter_version === '1.1.0', kind = natural ? DERIVED_NATURAL_KIND : DERIVED_KIND;
  const interpretation = natural ? CODEX_WEB_INTERPRETATION : CODEX_WEB_INTERPRETATION_V1;
  if (!(natural ? run.lifecycle === 'interrupted' : ['stopped', 'interrupted'].includes(run.lifecycle)) || run.sealed_at !== null || run.outcome !== null || run.segments.length !== 1 || run.capabilities.client !== 'codex' || run.capabilities.version !== '0.164.0' || !['1.0.0', '1.1.0'].includes(run.capabilities.adapter_version)) derivedFailure('only the fixed unsealed historical Codex 0.164 profiles are supported');
  assertDeliveryComponent('reportedOutcome', options.reportedOutcome);
  if (natural ? !['produced', 'failed', 'refused'].includes(options.reportedOutcome.status) || options.reportedOutcome.terminal_reason !== 'completed' : options.reportedOutcome.status !== 'limit_reached' || options.reportedOutcome.terminal_reason !== 'wall_time_limit') derivedFailure('the separate reported outcome must match the selected historical ending profile');
  const segment = run.segments[0]!;
  if (!segment.inventory_path || !segment.normalized_path || !segment.process?.capture_complete || !segment.ended_at || segment.evidence_complete !== false || segment.terminal_reason !== (natural ? 'unknown' : 'wall_time_limit') || segment.process.termination_reason !== (natural ? 'unknown' : 'wall_time_limit') || natural && (segment.process.exit_code !== 0 || segment.process.signal !== null)) derivedFailure('original historical capture or ending differs from the fixed profile');
  const original: VerifiedDerivedEvidenceView['original_files'] = [];
  const retain = async (path: string, maxBytes = run.limits.native_export_bytes) => { const file = await hashFile(path, { maxBytes }); original.push(file); return file; };
  for (const name of ['run.json', 'identity.json', 'task.json', 'declaration.json', 'private/seed.txt']) await retain(await resolveWithin(run.run_directory, name));
  const normalizedPath = await resolveWithin(run.run_directory, segment.normalized_path), oldFacts = await retain(normalizedPath), old = parseRecord('normalized-evidence', await readBounded(normalizedPath, 16 * 1024 * 1024));
  const inventoryPath = await resolveWithin(run.run_directory, segment.inventory_path), inventoryFacts = await retain(inventoryPath);
  const inventory = validateEvidenceInventory(parseJsonStrict(await readBounded(inventoryPath, 16 * 1024 * 1024)), old, { runId: run.run_id, segmentId: segment.id, runDirectory: run.run_directory });
  for (const source of inventory.sources) await retain(await resolveWithin(run.run_directory, relative(run.run_directory, source.path).split('\\').join('/')));
  const recorderPath = await resolveWithin(run.run_directory, 'recorder.ndjson'), recorderFacts = await retain(recorderPath);
  const recorder = await inspectRecorder(recorderPath, run.run_id, { includeNativeRecords: true, maxIndexedBytes: 64 * 1024 * 1024 });
  if (!recorder.complete || recorder.index_truncated) derivedFailure('original recorder is incomplete');
  const collections = recorder.events.filter(e => e.type === 'evidence_collected'), collection = collections[0];
  if (collections.length !== 1 || !collection || collection.segment_id !== segment.id || collection.seq !== segment.recorder_seq_end || collection.payload.root_session_id !== old.root_session_id || collection.payload.normalized_sha256 !== oldFacts.sha256 || collection.payload.required_gaps !== old.gaps.length || collection.payload.complete !== false) derivedFailure('original collection does not bind the exact historical finding');
  const compatibility = await proveLegacyWebDelta(old, inventory.sources, kind);
  const naturalCompletion = natural ? await proveNaturalCompletion(old, inventory.sources, compatibility, recorder, segment.id) : null;
  inventory.clientVersion = run.capabilities.version;
  const derived = await normalizeEvidence('codex', await interpretCapturedCodexInventory(inventory, {}, interpretation), interpretation);
  // The old receipt timestamps remain historical. Newly decoded records use the
  // fixed collection timestamp as analysis metadata, never an invented native time.
  for (const event of derived.events) event.received_at = old.events.find(e => e.source_id === event.source_id && e.ordinal === event.ordinal)?.received_at ?? collection.timestamp;
  const normalized = mergeEvidence([{ segmentId: segment.id, evidence: derived }]);
  if (!natural) {
    const limit = proveRecorderLimit({ task: run.task, outcome: options.reportedOutcome, execution_declaration: run.execution_declaration, execution_declaration_sha256: run.execution_declaration_sha256, segments: run.segments }, normalized, recorder);
    if (!limit.proved) derivedFailure(`original recorder limit not proved: ${limit.reason}`);
    addRecorderLimitTerminal(normalized, limit, recorderFacts.sha256, recorder.count);
  }
  assertRecord('normalized-evidence', normalized);
  if (normalized.gaps.some(g => g.required)) derivedFailure('unrelated required evidence gaps remain');
  const paths = options.artifactPaths;
  if (!Array.isArray(paths) || paths.length + 9 > run.limits.artifact_count) derivedFailure('selected output count exceeds original artifact ceiling');
  assertUniquePaths(paths.map(p => p.path));
  const ids = new Set<string>(), outputs: (DerivedFile & { original_path: string })[] = [];
  for (const selected of paths) {
    if (!selected || Object.keys(selected).sort().join(',') !== 'id,path,role') derivedFailure('invalid selected output');
    assertEvidenceSlug(selected.id); assertEvidenceSlug(selected.role); assertSafeRelativePath(selected.path);
    if (['native-evidence', 'recorder', 'normalized-evidence', 'redaction-manifest', 'derived-analysis', 'historical-normalized'].includes(selected.role) || ids.has(selected.id) || ['normalized', 'recorder', 'redactions', PROOF_ID, HISTORY_ID].includes(selected.id) || selected.id.startsWith('segment-')) derivedFailure('reserved or duplicate artifact ID'); ids.add(selected.id);
    const deliverable = run.task.deliverables.find(d => d.role === selected.role);
    const originalPath = await resolveWithin(run.workspace, selected.path), facts = await retain(originalPath, Math.min(run.limits.artifact_total_bytes, deliverable?.size_ceiling_bytes ?? run.limits.artifact_total_bytes));
    outputs.push({ id: selected.id, role: selected.role, name: basename(selected.path), path: `files/${selected.id}/${basename(selected.path)}`, sha256: facts.sha256, size_bytes: facts.size_bytes, media_type: deliverable?.media_type ?? 'application/octet-stream', original_path: originalPath });
  }
  const execution: SubmissionExecution = { run_id: run.run_id, outcome: options.reportedOutcome, first_process_started_at: run.first_process_started_at, segments: natural ? run.segments.map(value => ({ ...value, terminal_reason: 'completed' as const })) : run.segments, task: run.task, task_sha256: run.task_sha256, seed_sha256: run.seed_sha256, inputs: run.inputs, ...(run.workspace_snapshot ? { workspace_snapshot: run.workspace_snapshot } : {}), execution_declaration: run.execution_declaration, execution_declaration_sha256: run.execution_declaration_sha256, capabilities: run.capabilities, configuration: run.configuration };
  let project: ProjectV1;
  if (options.project !== undefined) { assertRecord('project', options.project); project = options.project; }
  else {
    try { project = parseRecord('project', await readBounded(await resolveWithin(run.project_directory, 'project.json'), 1024 * 1024)); }
    catch { derivedFailure('source project.json is missing or invalid; provide a separately reviewed project with reanalyze --project, without modifying the source project'); }
  }
  if (!project.tasks.includes(`tasks/${run.task.id}/${run.task.revision}/task.json`)) derivedFailure('reviewed analysis project does not register the exact historical task revision');
  const projectSelection: VerifiedDerivedEvidenceView['project_selection'] = { source: options.project === undefined ? 'source_project' : 'explicit_reviewed', definition_sha256: recordDigest(project), project };
  const header = submissionHeader(execution, { normalized, metadata: { rebuild: null }, project }, 'local-review');
  const proof: DerivedProof = { schema_version: 1, kind, interpretation, analysis_implementation: await analysisImplementation(kind), run_id: run.run_id, segment_id: segment.id,
    historical: { client: 'codex', client_version: '0.164.0', adapter_version: natural ? '1.1.0' : '1.0.0', outcome: null, task_sha256: run.task_sha256, seed_sha256: run.seed_sha256, declaration_sha256: run.execution_declaration_sha256, private_inventory_sha256: inventoryFacts.sha256, inventory_assurance: 'private-source-binding-only', recorder_sha256: recorderFacts.sha256, normalized_sha256: oldFacts.sha256, collection_seq: collection.seq, collection_event_sha256: collection.event_sha256 },
    compatibility, ...(naturalCompletion ? { natural_completion: naturalCompletion } : {}), reported_outcome: options.reportedOutcome, derived_normalized_sha256: recordDigest(normalized), selected_outputs: outputs.map(({ path: _path, original_path: _original, ...file }) => file) };
  const sources = inventory.sources.map(source => ({ source: source.path, id: `${segment.id}-${source.artifact_id}`, role: 'native-evidence', name: `${segment.id}-${source.artifact_id}.bin`, media_type: source.format.endsWith(':stderr') ? 'application/octet-stream' : 'application/x-ndjson', sha256: source.sha256 }));
  sources.push({ source: recorderPath, id: 'recorder', role: 'recorder', name: 'recorder.ndjson', media_type: 'application/x-ndjson', sha256: recorderFacts.sha256 }, { source: normalizedPath, id: HISTORY_ID, role: HISTORY_ID, name: 'historical-normalized.json', media_type: 'application/json', sha256: oldFacts.sha256 });
  return { run, original, outputs, sources, normalized, header, proof, projectSelection };
}
export async function reanalyzeCapturedRun(options: ReanalysisOptions): Promise<VerifiedDerivedEvidenceView> {
  const a = await analyze(options), directory = await newExternalDirectory(options.outputDirectory, [a.run.run_directory, a.run.workspace]);
  const files: DerivedFile[] = [];
  for (const source of a.sources) {
    const path = `files/${source.id}/${source.name}`; await mkdir(join(directory, 'files', source.id), { recursive: true, mode: 0o700 });
    const facts = await snapshotFile(source.source, join(directory, path), { expectedSha256: source.sha256, maxBytes: a.run.limits.native_export_bytes });
    files.push({ id: source.id, role: source.role, name: source.name, media_type: source.media_type, path, sha256: facts.sha256, size_bytes: facts.size_bytes });
  }
  for (const { original_path, ...file } of a.outputs) { await mkdir(dirname(join(directory, file.path)), { recursive: true, mode: 0o700 }); await snapshotFile(original_path, join(directory, file.path), { expectedSha256: file.sha256, expectedSizeBytes: file.size_bytes }); files.push(file); }
  for (const [id, role, value] of [['normalized', 'normalized-evidence', a.normalized], [PROOF_ID, 'derived-analysis', a.proof]] as const) {
    const path = `files/${id}/${id}.json`; await mkdir(dirname(join(directory, path)), { recursive: true, mode: 0o700 });
    await writeFile(join(directory, path), canonicalJson(value), { flag: 'wx', mode: 0o400 }); const facts = await hashFile(join(directory, path));
    files.push({ id, role, name: `${id}.json`, media_type: 'application/json', path, sha256: facts.sha256, size_bytes: facts.size_bytes });
  }
  if (files.length + 1 > a.run.limits.artifact_count || files.reduce((sum, f) => sum + f.size_bytes, 0) > a.run.limits.artifact_total_bytes) derivedFailure('derived snapshot exceeds original artifact ceilings');
  const view: VerifiedDerivedEvidenceView = { schema_version: 1, kind: 'verified-derived-evidence-view', analysis_directory: directory, source_run_directory: a.run.run_directory, run_id: a.run.run_id, task: a.run.task, limits: a.run.limits, seed_path: 'seed.txt', original_files: a.original, selected_paths: options.artifactPaths, historical_outcome: null, reported_outcome: options.reportedOutcome, project_selection: a.projectSelection, header: a.header, proof: a.proof, normalized: a.normalized, files };
  await snapshotFile(join(a.run.run_directory, 'private/seed.txt'), join(directory, 'seed.txt'), { expectedSha256: a.run.seed_sha256 });
  for (const file of a.original) await hashFile(file.path, { expectedSha256: file.sha256, expectedSizeBytes: file.size_bytes });
  await writeFile(join(directory, 'analysis.json'), canonicalJson(view), { flag: 'wx', mode: 0o400 });
  return readDerivedEvidenceView(directory);
}
export async function readDerivedEvidenceView(path: string): Promise<VerifiedDerivedEvidenceView> {
  const directory = await realpath(path), view = parseJsonStrict(await readBounded(await resolveWithin(directory, 'analysis.json'), 16 * 1024 * 1024), { maxBytes: 16 * 1024 * 1024 }) as unknown as VerifiedDerivedEvidenceView;
  if (!view || view.schema_version !== 1 || view.kind !== 'verified-derived-evidence-view' || view.analysis_directory !== directory || typeof view.source_run_directory !== 'string' || !Array.isArray(view.original_files) || !Array.isArray(view.files) || !Array.isArray(view.selected_paths) || view.historical_outcome !== null || view.seed_path !== 'seed.txt') derivedFailure('invalid derived view');
  if (!view.project_selection || !['source_project', 'explicit_reviewed'].includes(view.project_selection.source)) derivedFailure('reviewed analysis project selection is missing');
  assertRecord('project', view.project_selection.project);
  if (view.project_selection.definition_sha256 !== recordDigest(view.project_selection.project)) derivedFailure('reviewed analysis project changed');
  for (const file of view.original_files) await hashFile(file.path, { expectedSha256: file.sha256, expectedSizeBytes: file.size_bytes });
  const a = await analyze({ runDirectory: view.source_run_directory, reportedOutcome: view.reported_outcome, artifactPaths: view.selected_paths, ...(view.project_selection.source === 'explicit_reviewed' ? { project: view.project_selection.project } : {}) });
  await assertOutsideSources(directory, [a.run.run_directory, a.run.workspace]);
  if (canonicalJson(view.project_selection) !== canonicalJson(a.projectSelection) || view.run_id !== a.run.run_id || canonicalJson(view.original_files) !== canonicalJson(a.original) || canonicalJson(view.header) !== canonicalJson(a.header) || canonicalJson(view.task) !== canonicalJson(a.run.task) || canonicalJson(view.limits) !== canonicalJson(a.run.limits) || canonicalJson(view.normalized) !== canonicalJson(a.normalized) || canonicalJson(view.proof) !== canonicalJson(a.proof)) derivedFailure('derived view changed since original-source analysis');
  const expected = [...a.sources.map(s => ({ id: s.id, role: s.role, name: s.name, media_type: s.media_type, sha256: s.sha256 })), ...a.outputs.map(({ original_path: _o, path: _p, size_bytes: _s, ...f }) => f), { id: 'normalized', role: 'normalized-evidence', name: 'normalized.json', media_type: 'application/json', sha256: recordDigest(a.normalized) }, { id: PROOF_ID, role: 'derived-analysis', name: `${PROOF_ID}.json`, media_type: 'application/json', sha256: recordDigest(a.proof) }];
  if (view.files.length !== expected.length || new Set(view.files.map(f => f.id)).size !== expected.length) derivedFailure('snapshot inventory changed');
  for (const file of view.files) {
    const item = expected.find(f => f.id === file.id);
    if (!item || file.path !== `files/${file.id}/${file.name}` || canonicalJson(item) !== canonicalJson({ id: file.id, role: file.role, name: file.name, media_type: file.media_type, sha256: file.sha256 })) derivedFailure('snapshot selection changed');
    await hashFile(await resolveWithin(directory, file.path), { expectedSha256: file.sha256, expectedSizeBytes: file.size_bytes });
  }
  await hashFile(await resolveWithin(directory, view.seed_path), { expectedSha256: a.run.seed_sha256 });
  const verdict = await verifyNativeEvidence({ task: view.task, seed: await readBounded(join(directory, view.seed_path), 16 * 1024 * 1024), submission: { ...view.header, evidence: { ...view.header.evidence, redaction_manifest: null } }, artifacts: view.files.map(f => ({ id: f.id, role: f.role, name: f.name, media_type: f.media_type, sha256: f.sha256, size_bytes: f.size_bytes, path: join(directory, f.path) })) });
  if (verdict.gaps.length || verdict.ineligible.length) derivedFailure('independent native/recorder verification of the derived view failed');
  return view;
}
