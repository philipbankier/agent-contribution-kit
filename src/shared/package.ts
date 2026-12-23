import { publicationPreview } from './submit-preview.js';
import { mkdir, rename, lstat } from 'node:fs/promises';
import { randomUUID } from 'node:crypto';
import { join, relative, resolve } from 'node:path';
import { assertRecord, assertDeliveryComponent, canonicalJson, parseRecord, recordDigest, assessEvidence } from '../contracts/index.js';
import type { ArtifactV1, NormalizedEvidence, Observation, ProjectV1, Rebuild, Submission, SubmissionV1, SubmissionV2 } from '../contracts/types.js';
import { chunkFile, hashFile, verifyParts } from '../artifacts/index.js';
import type { LocalArtifactInput } from '../github/types.js';
import { getRun, verifyRunSeal, markPackaged, markSubmitted } from '../core/index.js';
import type { RunState } from '../core/types.js';
import { observedUsage, type UsageSummary } from '../evidence/usage.js';
import { readSharedSkills, verifySharedSkills, privateText } from '../evidence/shared-skills.js';
import { assertPublicationPrivacy, suggestPrivacyRedactions } from '../evidence/privacy-review.js';
import { exportEvidence, selectExportFiles, type EvidenceExport, type RedactionRule } from '../evidence/export.js';
import { GitHubClient, ensureFork, stageArtifacts, submitRun as pushRun } from '../github/index.js';
import { ContributeError } from './errors.js';
import { readBounded, readJson, resolveWithin, withFileLock, writeAtomic } from './io.js';
import { verifyNativeEvidence } from '../validation/evidence.js';
import { validateConditions, deliveryChecks, deliveryFindings } from '../validation/conditions.js';
import type { LocalEvidenceArtifact } from '../validation/types.js';

export interface DeliveryMetadata { rebuild: Rebuild | null; improvement?: Submission['improvement'] }
export interface LocalPackage {
  schema_version: 1; run_id: string; run_directory: string; export_directory: string;
  project: ProjectV1; metadata: DeliveryMetadata; artifacts: LocalArtifactInput[];
  normalized: NormalizedEvidence; usage?: UsageSummary; admission: 'pending' | 'needs_evidence';
  excluded_output_ids?: string[];
}
export function contentType(run: RunState, file: Pick<LocalEvidenceArtifact, 'role' | 'name'>): string {
  if (['normalized-evidence', 'redaction-manifest'].includes(file.role)) return 'application/json';
  if (file.role === 'shared-skill' && run.task.extensions?.participation) return 'text/markdown';
  if (file.role === 'recorder') return 'application/x-ndjson';
  if (file.role === 'native-evidence') return file.name.endsWith('.bin') ? 'application/octet-stream' : 'application/x-ndjson';
  return run.task.deliverables.find(deliverable => deliverable.role === file.role)?.media_type ?? 'application/octet-stream';
}
/** Ancestor selections already withhold their descendants. Keep automatic privacy
 * protection when an explicit child selection cannot safely replace the ancestor. */
export function mergeRedactionRules(automatic: RedactionRule[], explicit: RedactionRule[]): RedactionRule[] {
  const sameRecord = (a: RedactionRule, b: RedactionRule) => a.artifact_id === b.artifact_id && a.record_ordinal === b.record_ordinal;
  const combined = [...automatic.filter(rule => !explicit.some(other => sameRecord(rule, other) && other.json_pointer === rule.json_pointer)), ...explicit];
  return combined.filter(rule => !combined.some(other => other !== rule && sameRecord(rule, other) &&
    other.json_pointer !== rule.json_pointer && (other.json_pointer === '' || rule.json_pointer.startsWith(other.json_pointer + '/'))));
}
/** Local packaging only. Model outputs are read from immutable seals and never repaired. */
export async function packageRun(options: { runDirectory: string; outputDirectory: string; reviewed: boolean; metadata?: DeliveryMetadata; rules?: RedactionRule[]; shareSkillsPath?: string; excludeOutputIds?: string[] }): Promise<LocalPackage> {
  const run = await getRun(options.runDirectory); await verifyRunSeal(run);
  const { excludedOutputIds } = selectExportFiles(run, options.excludeOutputIds);
  const directory = resolve(options.outputDirectory);
  const metadata = options.metadata ?? { rebuild: null };
  if (!options.reviewed && run.task.extensions?.evidence_policy !== 'reviewed') throw new ContributeError('EXPORT_REVIEW_REQUIRED', 'Review the selected files before preparing their public export.', 3, 'Review the sealed evidence and original outputs.');
  if (!metadata || Object.keys(metadata).some(key => !['rebuild', 'improvement'].includes(key)) || !Object.hasOwn(metadata, 'rebuild')) throw new ContributeError('DELIVERY_METADATA_INVALID', 'Delivery metadata must declare rebuild information and optional improvement details.', 2, 'Use the documented delivery metadata format.');
  if (metadata.rebuild !== null) assertDeliveryComponent('rebuild', metadata.rebuild);
  if (metadata.improvement !== undefined) assertDeliveryComponent('improvementResult', metadata.improvement);
  const project = parseRecord('project', await readBounded(await resolveWithin(run.project_directory, 'project.json'), 1024 * 1024));
  if (options.shareSkillsPath !== undefined && !run.task.extensions?.participation)
    throw new ContributeError('SKILL_SHARING_UNSUPPORTED', 'This historical task does not support supplemental skill files.', 3, 'Keep the existing package unchanged.');
  if (run.task.extensions?.participation && run.sealed_files.some(file => file.role === 'shared-skill'))
    throw new ContributeError('ARTIFACT_ID_COLLISION', 'A generated output uses the reserved shared-skill role.', 8, 'Keep reviewed supplements separate from generated outputs.');
  const automatic = run.task.extensions?.evidence_policy === 'reviewed' ? await suggestPrivacyRedactions(run.run_directory) : [];
  const explicit = options.rules ?? [];
  const rules = mergeRedactionRules(automatic, explicit);
  const selected = options.shareSkillsPath !== undefined ? await readSharedSkills(options.shareSkillsPath) : [];
  const shared = selected.map(({ file: { sha256, size_bytes } }) => ({ sha256, size_bytes }));
  const plan = { ...(shared.length ? { shared_skills: shared } : {}), ...(excludedOutputIds.length ? { excluded_output_ids: excludedOutputIds } : {}), run_id: run.run_id, seal_sha256: run.seal_sha256, project_sha256: recordDigest(project), repository: project.repository, metadata, rules };
  try { await mkdir(directory, { mode: 0o700 }); await writeAtomic(join(directory, 'package-plan.json'), canonicalJson(plan)); }
  catch (error) { if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error; if (recordDigest(await readJson(await resolveWithin(directory, 'package-plan.json'), 16 * 1024 * 1024)) !== recordDigest(plan)) throw new ContributeError('PACKAGE_PLAN_CHANGED', 'This directory belongs to another package selection.', 7, 'Use a new output directory for changed export metadata or redactions.'); }
  return withFileLock(join(directory, '.package.lock'), async () => {
  const exportDirectory = join(directory, 'export');
  let exported: EvidenceExport;
  try { await lstat(exportDirectory); exported = await readJson(await resolveWithin(exportDirectory, 'export.json'), 16 * 1024 * 1024) as unknown as EvidenceExport; }
  catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
    const attempt = join(directory, `.export-attempt-${randomUUID()}`);
    exported = await exportEvidence({ runDirectory: run.run_directory, outputDirectory: attempt, reviewed: true, rules, excludeOutputIds: excludedOutputIds });
    for (const { file, bytes } of selected) {
      if (exported.files.some(entry => entry.path === file.path || entry.id === file.id))
        throw new ContributeError('ARTIFACT_ID_COLLISION', 'An output conflicts with a selected skill file.', 8, 'Omit the conflicting supplemental selection.');
      await writeAtomic(join(attempt, file.path), bytes);
    }
    await rename(attempt, exportDirectory);
  }
  if (exported.run_id !== run.run_id || exported.reviewed !== true || !Array.isArray(exported.files)) throw new ContributeError('PACKAGE_EXPORT_INVALID', 'The existing export is incomplete or belongs to another run.', 8, 'Preserve the interrupted export and use a new package directory.');
  await verifyExportSelection(run, exported, excludedOutputIds);
  const normalized = parseRecord('normalized-evidence', await readBounded(join(exportDirectory, 'normalized/normalized.json'), 16 * 1024 * 1024));
  const redactionFile = { id: 'redactions', role: 'redaction-manifest', name: 'redactions.json', ...(await hashFile(join(exportDirectory, 'redactions.json'))), path: 'redactions.json' };
  const files = [...exported.files, redactionFile, ...selected.map(item => item.file)], ids = new Set<string>();
  if (files.length > run.limits.artifact_count || files.reduce((sum, file) => sum + file.size_bytes, 0) > run.limits.artifact_total_bytes) throw new ContributeError('ARTIFACT_LIMIT', 'The reviewed package exceeds the original run’s declared storage limits.', 8, 'Preserve this export and choose a permitted selection without removing required evidence.');
  const artifacts: LocalArtifactInput[] = []; let parts = 0;
  await mkdir(join(directory, 'parts'), { recursive: true, mode: 0o700 });
  for (const file of files) {
    if (ids.has(file.id)) throw new ContributeError('ARTIFACT_ID_COLLISION', 'A selected output uses a reserved export identifier.', 8, 'Use distinct output IDs, reserving normalized, recorder and redactions.');
    ids.add(file.id);
    const source = await resolveWithin(exportDirectory, file.path);
    const chunked = await chunkFile(source, join(directory, 'parts', file.id), { expectedSha256: file.sha256, expectedSizeBytes: file.size_bytes, partSizeBytes: run.limits.part_size_bytes, maxParts: run.limits.part_count - parts, maxBytes: run.limits.artifact_total_bytes });
    parts += chunked.parts.length;
    artifacts.push({ id: file.id, role: file.role, name: file.name, media_type: contentType(run, file), size_bytes: file.size_bytes, sha256: file.sha256, parts: chunked.parts });
  }
  const result: LocalPackage = { ...(run.task.extensions?.participation ? { usage: await observedUsage(run) } : {}), ...(excludedOutputIds.length ? { excluded_output_ids: excludedOutputIds } : {}), schema_version: 1, run_id: run.run_id, run_directory: run.run_directory, export_directory: exportDirectory, project, metadata, artifacts, normalized, admission: exported.admission };
  await writeAtomic(join(directory, 'package.json'), canonicalJson(result));
  return result;
  });
}
function observed(normalized: NormalizedEvidence, name: 'model' | 'effort'): Observation {
  return normalized.observations[name].find(observation => observation.evidence && normalized.events.some(event => event.actor_id === normalized.root_session_id && event.reference.artifact_sha256 === observation.evidence!.artifact_sha256 && event.reference.record_ordinal === observation.evidence!.record_ordinal)) ?? { value: null, source: 'unavailable', evidence: null };
}
export type SubmissionExecution = Pick<RunState, 'outcome' | 'first_process_started_at' | 'segments' | 'run_id' | 'task' | 'task_sha256' | 'seed_sha256' | 'inputs' | 'workspace_snapshot' | 'execution_declaration' | 'execution_declaration_sha256' | 'capabilities' | 'configuration'>;
export type SubmissionHeader = Omit<SubmissionV1, 'artifacts'> | Omit<SubmissionV2, 'artifacts'>;
type HeaderInputs = Pick<LocalPackage, 'normalized' | 'metadata' | 'usage'> & Partial<Pick<LocalPackage, 'artifacts' | 'excluded_output_ids'>>;
type ExecutionHeader = Omit<SubmissionV1, 'artifacts' | 'project_id' | 'contributor'> | Omit<SubmissionV2, 'artifacts' | 'project_id' | 'contributor'>;

export function submissionHeader(run: SubmissionExecution, bundle: HeaderInputs & Pick<LocalPackage, 'project'>, contributor: string): SubmissionHeader {
  return { ...executionHeader(run, bundle, 'redactions'), project_id: bundle.project.id, contributor };
}

/** A private seal has no publication destination, contributor or redaction manifest. */
export function executionHeader(run: SubmissionExecution, bundle: HeaderInputs, redactions: 'redactions' | null): ExecutionHeader {
  const modern = run.task.extensions?.evidence_policy !== undefined;
  if (!run.outcome || !run.first_process_started_at || !run.segments.length || run.segments.some(segment => (!modern && !segment.native_session_id) || !segment.started_at || !segment.ended_at || (!modern && segment.recorder_seq_end === null))) throw new ContributeError('EXECUTION_INCOMPLETE', 'The run lacks a complete execution record.', 6, 'Preserve the incomplete trial and inspect recovery.');
  const evidence = bundle.normalized;
  const participation = run.execution_declaration.extensions?.participation;
  const desktop = participation && typeof participation === 'object' && !Array.isArray(participation) && participation.surface === 'desktop';
  const app = evidence.extensions?.desktop;
  const details = app && typeof app === 'object' && !Array.isArray(app) ? app : {};
  const version = details.client_version;
  const extensions: NonNullable<Submission['extensions']> = {};
  if (bundle.excluded_output_ids?.length) extensions.withheld_optional_outputs = bundle.excluded_output_ids;
  if (bundle.usage) extensions.usage = bundle.usage;
  if (evidence.extensions?.execution_timing) extensions.execution_timing = evidence.extensions.execution_timing;
  const shared = (bundle.artifacts ?? []).filter(file => file.role === 'shared-skill');
  if (run.task.extensions?.participation && shared.length) extensions.shared_skills = shared.map(({ id, sha256, size_bytes }) => ({ id, sha256, size_bytes }));
  if (desktop && (!modern || details.evidence === 'transcript-only' || details.evidence === 'transcript-and-hooks')) {
    if ((details.evidence !== 'transcript-only' && details.evidence !== 'transcript-and-hooks') ||
      typeof details.replies !== 'number' || !Number.isSafeInteger(details.replies) || details.replies < 0)
      throw new ContributeError('DESKTOP_EVIDENCE', 'App transcript coverage or reply count is missing.', 6, 'Inspect the collected native transcript.');
    extensions.desktop = { evidence: details.evidence, replies: details.replies };
  }
  if (desktop && !modern && (typeof version !== 'string' || !version || version === 'pending'))
    throw new ContributeError('DESKTOP_EVIDENCE', 'The app transcript lacks a verified client version.', 6, 'Inspect the collected native transcript.');
  const header = {
    schema_version: modern ? 2 : 1, run_id: run.run_id, task_id: run.task.id, task_revision: run.task.revision, task_definition_sha256: run.task_sha256, condition_id: run.task.condition.id, started_at: run.first_process_started_at, seed_sha256: run.seed_sha256, inputs: run.inputs,
    workspace: { fresh_start_method: 'new_directory', excluded_prior_work: true, details: run.workspace_snapshot ? `Installed preparation ${run.workspace_snapshot.implementation_id} produced a new workspace; its ${run.workspace_snapshot.file_count}-file inventory was checked before first inference (${run.workspace_snapshot.sha256}). This is local consistency evidence, not proof of isolation from all host files or harness context.` : 'Pinned inputs were copied into a new task directory. This declares exclusion from prepared materials; it is not proof of isolation from all host files or harness context.' },
    execution_declaration: run.execution_declaration, execution_declaration_sha256: run.execution_declaration_sha256,
    harness: { client: run.capabilities.client, client_version: desktop && typeof version === 'string' ? version : run.capabilities.version === 'pending' ? 'unknown' : run.capabilities.version, adapter_version: run.capabilities.adapter_version, surface: desktop ? 'desktop' : 'cli', capabilities: run.capabilities.capabilities },
    configuration: { requested: run.configuration, observed: { model: observed(evidence, 'model'), effort: observed(evidence, 'effort') } },
    authentication: { ...run.capabilities.authentication, source: 'declared', evidence: null },
    segments: run.segments.map(segment => ({ id: segment.id, native_session_id: segment.native_session_id, parent_session_id: null, started_at: segment.started_at!, ended_at: segment.ended_at!, launch_configuration_sha256: segment.declaration_sha256, recorder_seq_start: segment.recorder_seq_start, recorder_seq_end: segment.recorder_seq_end, termination_reason: segment.terminal_reason })),
    outcome: run.outcome,
    evidence: { native_streams: evidence.sources.filter(source => [':stream', ':hooks', ':stderr'].some(suffix => source.format.endsWith(suffix))).map(source => source.artifact_id), transcripts: evidence.sessions.flatMap(session => evidence.sources.filter(source => session.source_ids.includes(source.id) && source.format.endsWith(':transcript')).map(source => ({ session_id: session.id, artifact_id: source.artifact_id }))), recorder: bundle.artifacts && !bundle.artifacts.some(file => file.id === 'recorder') ? null : 'recorder', normalized: 'normalized', redaction_manifest: redactions, interventions: null },
    ...(Object.keys(extensions).length ? { extensions } : {}),
    rebuild: bundle.metadata.rebuild, ...(bundle.metadata.improvement ? { improvement: bundle.metadata.improvement } : {}),
  };
  if (modern) return { ...header, schema_version: 2 } as Omit<SubmissionV2, 'artifacts' | 'project_id' | 'contributor'>;
  return { ...header, schema_version: 1, segments: header.segments.map(segment => ({ ...segment, native_session_id: segment.native_session_id!, recorder_seq_end: segment.recorder_seq_end! })), evidence: { ...header.evidence, recorder: header.evidence.recorder! } } as Omit<SubmissionV1, 'artifacts' | 'project_id' | 'contributor'>;
}
async function verifyExportSelection(run: RunState, exported: EvidenceExport, excludedOutputIds: string[]): Promise<void> {
  const selection = selectExportFiles(run, exported.excluded_output_ids);
  if (recordDigest(selection.excludedOutputIds) !== recordDigest(excludedOutputIds) || exported.files.length !== selection.files.length ||
    new Set(exported.files.map(file => file.id)).size !== exported.files.length ||
    exported.files.some(file => !selection.files.some(sealed => sealed.id === file.id && sealed.role === file.role && sealed.name === file.name)))
    throw new ContributeError('PACKAGE_EXPORT_CHANGED', 'The export differs from the sealed publication selection.', 8, 'Use the original selection, including all required deliverables and execution evidence.');
  const journal = await readJson(await resolveWithin(run.run_directory, `private/export-${recordDigest(exported)}.json`), 16 * 1024 * 1024) as unknown as { run_id: string; excluded_output_ids?: string[]; files: { artifact_id: string; original_sha256: string; exported_sha256: string }[] };
  const journalSelection = selectExportFiles(run, journal.excluded_output_ids);
  if (journal.run_id !== run.run_id || recordDigest(journalSelection.excludedOutputIds) !== recordDigest(excludedOutputIds) ||
    !Array.isArray(journal.files) || journal.files.length !== selection.files.length - 1 || new Set(journal.files.map(file => file.artifact_id)).size !== journal.files.length ||
    exported.files.filter(file => file.id !== 'normalized').some(file => !journal.files.some(entry => entry.artifact_id === file.id && entry.original_sha256 === selection.files.find(sealed => sealed.id === file.id)!.sha256 && entry.exported_sha256 === file.sha256)))
    throw new ContributeError('PACKAGE_EXPORT_CHANGED', 'Exported evidence no longer matches its private source-to-export journal.', 8, 'Use the original reviewed export.');
}
export async function readLocalPackage(packageDirectory: string): Promise<LocalPackage> {
  const directory = resolve(packageDirectory), value = await readJson(await resolveWithin(directory, 'package.json'), 32 * 1024 * 1024) as unknown as LocalPackage;
  if (!value || value.schema_version !== 1 || !Array.isArray(value.artifacts) || value.artifacts.length > 128 || !value.normalized || !value.project || typeof value.run_directory !== 'string' || typeof value.export_directory !== 'string') throw new ContributeError('PACKAGE_INVALID', 'The local package index is malformed.', 2, 'Create a reviewed package from the sealed run.');
  assertRecord('project', value.project); assertRecord('normalized-evidence', value.normalized);
  const run = await getRun(value.run_directory); await verifyRunSeal(run);
  if (!value.metadata || typeof value.metadata !== 'object' || !Object.hasOwn(value.metadata, 'rebuild') || Object.keys(value.metadata).some(key => !['rebuild', 'improvement'].includes(key))) throw new ContributeError('DELIVERY_METADATA_INVALID', 'Package delivery metadata is incomplete.', 8, 'Use the original reviewed package.');
  const plan = await readJson(await resolveWithin(directory, 'package-plan.json'), 16 * 1024 * 1024);
  if (!plan || typeof plan !== 'object' || Array.isArray(plan) || plan.run_id !== run.run_id || plan.seal_sha256 !== run.seal_sha256 || plan.project_sha256 !== recordDigest(value.project) || plan.repository !== value.project.repository || recordDigest(plan.metadata) !== recordDigest(value.metadata)) throw new ContributeError('PACKAGE_PLAN_CHANGED', 'The project destination or metadata differs from the reviewed sealed selection.', 7, 'Use a new package directory and review the destination for changed metadata or repository.');
  const { excludedOutputIds } = selectExportFiles(run, value.excluded_output_ids);
  if (recordDigest(selectExportFiles(run, plan.excluded_output_ids).excludedOutputIds) !== recordDigest(excludedOutputIds))
    throw new ContributeError('PACKAGE_PLAN_CHANGED', 'The withheld output selection differs from the reviewed package plan.', 7, 'Use a new package directory when changing which optional outputs are published.');
  if (run.run_id !== value.run_id || value.normalized.run_id !== run.run_id || resolve(value.export_directory) !== join(directory, 'export')) throw new ContributeError('PACKAGE_RUN_MISMATCH', 'The package does not belong to this sealed run or export.', 8, 'Use the original package directory, or run package --run <original sealed run> --out <new directory> --reviewed with the same --redactions and --metadata selections. A filesystem copy cannot relocate the package.');
  const exported = await readJson(await resolveWithin(directory, 'export/export.json'), 16 * 1024 * 1024) as unknown as EvidenceExport;
  if (!exported || exported.run_id !== run.run_id || exported.reviewed !== true || !Array.isArray(exported.files)) throw new ContributeError('PACKAGE_EXPORT_INVALID', 'The reviewed export index is missing or inconsistent.', 8, 'Create a fresh reviewed export.');
  await verifyExportSelection(run, exported, excludedOutputIds);
  if (recordDigest(await readJson(await resolveWithin(value.export_directory, 'redactions.json'), 16 * 1024 * 1024)) !== recordDigest(exported.redaction_manifest)) throw new ContributeError('PACKAGE_EXPORT_CHANGED', 'The redaction manifest differs from the reviewed export.', 8, 'Use the original reviewed export.');
  if (run.task.extensions?.participation) {
    if (run.sealed_files.some(file => file.role === 'shared-skill') || !value.usage || recordDigest(value.usage) !== recordDigest(await observedUsage(run)))
      throw new ContributeError('PACKAGE_DISCLOSURE_CHANGED', 'The usage summary or skill selection is inconsistent with the sealed run.', 7, 'Repackage from the original run.');
  } else if (value.usage !== undefined || plan.shared_skills !== undefined) {
    throw new ContributeError('PACKAGE_DISCLOSURE_CHANGED', 'This task does not support supplemental disclosures.', 7, 'Use the original reviewed selection.');
  }
  const shared = plan.shared_skills === undefined ? [] : await verifySharedSkills(value.export_directory, plan.shared_skills);
  const originals = [...exported.files, ...shared, { id: 'redactions', role: 'redaction-manifest', name: 'redactions.json', ...(await hashFile(join(value.export_directory, 'redactions.json'))), path: 'redactions.json' }];
  if (originals.length !== value.artifacts.length || value.artifacts.length > run.limits.artifact_count || new Set(value.artifacts.map(artifact => artifact.id)).size !== value.artifacts.length || value.artifacts.reduce((sum, artifact) => sum + artifact.size_bytes, 0) > run.limits.artifact_total_bytes || value.artifacts.reduce((sum, artifact) => sum + (Array.isArray(artifact.parts) ? artifact.parts.length : run.limits.part_count + 1), 0) > run.limits.part_count) throw new ContributeError('PACKAGE_LIMIT', 'The package inventory differs from its reviewed export or declared limits.', 8, 'Use the original reviewed package.');
  for (const artifact of value.artifacts) {
    const original = originals.find(file => file.id === artifact.id);
    if (!original || original.role !== artifact.role || original.name !== artifact.name || original.sha256 !== artifact.sha256 || original.size_bytes !== artifact.size_bytes || artifact.media_type !== contentType(run, original)) throw new ContributeError('PACKAGE_EXPORT_CHANGED', 'An artifact differs from the reviewed export.', 8, 'Repackage the reviewed export without changing its files.');
    if (!shared.some(file => file.id === artifact.id) && !['native-evidence', 'recorder', 'normalized-evidence', 'redaction-manifest'].includes(artifact.role)) {
      const sealed = run.sealed_files.find(file => file.id === artifact.id);
      if (!sealed || sealed.role !== artifact.role || sealed.name !== artifact.name || sealed.sha256 !== artifact.sha256 || sealed.size_bytes !== artifact.size_bytes) throw new ContributeError('OUTPUT_CHANGED_AFTER_SEAL', 'A task output no longer matches the original sealed model output.', 7, 'Keep the original output; improvements belong in a separate trial.');
    }
    await hashFile(await resolveWithin(value.export_directory, original.path), { expectedSha256: artifact.sha256, expectedSizeBytes: artifact.size_bytes });
    for (const part of artifact.parts) {
      if (typeof part.path !== 'string' || !relative(directory, resolve(part.path)).split('\\').join('/').startsWith(`parts/${artifact.id}/`)) throw new ContributeError('PACKAGE_PATH_UNSAFE', 'A part is outside its package directory.', 8, 'Use the original package’s local chunk files.');
      await resolveWithin(directory, relative(directory, resolve(part.path)).split('\\').join('/'));
    }
    await verifyParts(artifact.parts, { expectedSha256: artifact.sha256, expectedSizeBytes: artifact.size_bytes, maxBytes: run.limits.artifact_total_bytes });
  }
  const normalizedFile = originals.find(file => file.id === 'normalized');
  if (!normalizedFile || recordDigest(parseRecord('normalized-evidence', await readBounded(await resolveWithin(value.export_directory, normalizedFile.path), 16 * 1024 * 1024))) !== recordDigest(value.normalized)) throw new ContributeError('PACKAGE_INDEX_CHANGED', 'The normalized evidence differs from the exported bytes.', 8, 'Use the original reviewed package.');
  if (value.metadata.rebuild !== null) assertDeliveryComponent('rebuild', value.metadata.rebuild);
  if (value.metadata.improvement !== undefined) assertDeliveryComponent('improvementResult', value.metadata.improvement);
  return value;
}
export async function validateLocalPackage(bundle: LocalPackage, contributor: string) {
  const run = await getRun(bundle.run_directory), exported = await readJson(join(bundle.export_directory, 'export.json'), 16 * 1024 * 1024) as unknown as EvidenceExport;
  const artifacts: LocalEvidenceArtifact[] = [];
  for (const artifact of bundle.artifacts) {
    const path = artifact.id === 'redactions' ? 'redactions.json' : artifact.role === 'shared-skill' && run.task.extensions?.participation ? artifact.name : exported.files.find(file => file.id === artifact.id)?.path;
    if (!path) throw new ContributeError('PACKAGE_EXPORT_CHANGED', 'An artifact is not in the reviewed export.', 8, 'Recreate the reviewed package.');
    artifacts.push({ id: artifact.id, role: artifact.role, name: artifact.name, media_type: artifact.media_type, size_bytes: artifact.size_bytes, sha256: artifact.sha256, path: await resolveWithin(bundle.export_directory, path) });
  }
  const header = submissionHeader(run, bundle, contributor);
  // Validate the complete manifest shape and cross-field invariants before any upload.
  // These numeric locator slots are an in-memory schema preflight only: they are
  // never saved or shown as provider IDs. Native identifiers remain untouched.
  let slot = 0;
  assertRecord('submission', { ...header, artifacts: bundle.artifacts.map(artifact => ({
    schema_version: 1, id: artifact.id, role: artifact.role, name: artifact.name, media_type: artifact.media_type,
    size_bytes: artifact.size_bytes, sha256: artifact.sha256,
    parts: artifact.parts.map(part => ({ index: part.index, size_bytes: part.size_bytes, sha256: part.sha256,
      repository_id: 1, release_id: 1, asset_id: ++slot }))
  })) }, { task: run.task, limits: bundle.project.limits });
  const seed = await readBounded(join(run.run_directory, 'private/seed.txt'), 16 * 1024 * 1024);
  return validateLocalEvidence(run, header, artifacts, seed, 'submission');
}

/** Same evidence and delivery policy for originals and reviewed package bytes. */
export async function validateLocalEvidence(
  run: RunState, header: ExecutionHeader, artifacts: LocalEvidenceArtifact[], seed: Buffer, scope: 'submission' | 'sealed-run',
) {
  const conditions = validateConditions(header, run.task, scope);
  const verdict = await verifyNativeEvidence({ task: run.task, seed, submission: header, artifacts });
  verdict.checks.unshift(...conditions.checks, ...deliveryChecks({ outcome: header.outcome, artifacts }, run.task));
  if (run.task.extensions?.participation) for (const item of verdict.checks)
    if (item.id.startsWith('delivery-') && item.status === 'fail') verdict.gaps.push('Delivery does not agree with the declared outcome: ' + item.id + '.');
  verdict.ineligible.push(...conditions.ineligible); verdict.gaps.push(...conditions.gaps);
  for (const role of run.task.deliverables) if (role.required_for_success && !artifacts.some(file => file.role === role.role) && !header.outcome.missing_deliverables.some(absent => absent.role === role.role && role.allowed_absence_reasons.includes(absent.reason))) verdict.gaps.push(`Required delivery role is missing without a permitted observed-absence reason: ${role.role}.`);
  const referenced: string[] = [];
  if (header.rebuild?.mode === 'full_source') referenced.push(...header.rebuild.source_artifact_ids, header.rebuild.instructions_artifact_id);
  if (header.rebuild?.mode === 'baseline_delta') {
    referenced.push(header.rebuild.change_manifest_artifact_id, header.rebuild.instructions_artifact_id, ...header.rebuild.preparation.map(item => item.artifact_id));
    for (const preparation of header.rebuild.preparation) if (artifacts.find(file => file.id === preparation.artifact_id)?.sha256 !== preparation.sha256) verdict.ineligible.push('Rebuild preparation digest does not match the selected artifact.');
    for (const baseline of header.rebuild.baseline_refs) if (run.task.inputs.find(input => input.id === baseline.input_id)?.sha256 !== baseline.artifact.sha256) verdict.ineligible.push('Rebuild baseline differs from the published task input.');
  }
  if (header.improvement) referenced.push(header.improvement.change_manifest_artifact_id, ...header.improvement.before_artifact_ids, ...header.improvement.after_artifact_ids);
  for (const id of new Set(referenced)) if (!artifacts.some(file => file.id === id)) verdict.ineligible.push(`Delivery metadata references an absent artifact: ${id}.`);
  const findings = [...verdict.findings, ...conditions.findings, ...deliveryFindings({ outcome: header.outcome, artifacts }, run.task)];
  for (const message of verdict.ineligible) if (!findings.some(f => f.message === message)) findings.push({ code: 'local-integrity', kind: 'integrity_violation', message });
  // Undeclared missing artifacts and contradictory delivery declarations are explicit task violations.
  for (const message of verdict.gaps) if (!findings.some(f => f.message === message) && (message.startsWith('Required delivery role') || message.startsWith('Delivery does not agree'))) findings.push({ code: 'local-delivery-condition', kind: 'condition_violation', message });
  return { ...verdict, ...assessEvidence(run.task, findings) };
}
/** Uploads only after local evidence validation; retry resumes transport, never inference. */
interface SubmitOptions { packageDirectory: string; note?: string; reviewSha256?: string }
async function prepareSubmission(client: GitHubClient, directory: string, note?: string) {
  const bundle = await readLocalPackage(directory), run = await getRun(bundle.run_directory);
  await assertPublicationPrivacy(run, bundle);
  if (run.task.extensions?.participation && note !== undefined && privateText(note))
    throw new ContributeError('NOTE_PRIVACY_REVIEW_REQUIRED', 'A private path, credential or account marker appears in the contributor note.', 3, 'Review the note locally and remove private details.');
  const user = await client.user();
  const verdict = await validateLocalPackage(bundle, user.login);
  if (verdict.admission !== 'eligible') throw new ContributeError('LOCAL_ADMISSION_FAILED', 'This package is not ready for benchmark admission.', 6, 'Review the specific evidence findings before uploading.', { gaps: verdict.gaps, violations: verdict.ineligible, checks: verdict.checks });
  const canonical = await client.repository(bundle.project.repository);
  if (canonical.private) throw new ContributeError('PUBLIC_PROJECT_REQUIRED', 'The contribution repository must be public.', 3, 'Use the creator’s public project.');
  const base = await client.branchHead(canonical.full_name, canonical.default_branch);
  const currentProject = parseRecord('project', await client.readFileAt(canonical.full_name, base, 'project.json', 1024 * 1024));
  const taskPath = `tasks/${run.task.id}/${run.task.revision}/task.json`;
  const currentTask = parseRecord('task', await client.readFileAt(canonical.full_name, base, taskPath, 1024 * 1024));
  if (currentProject.id !== bundle.project.id || !currentProject.tasks.includes(taskPath) || recordDigest(currentTask) !== run.task_sha256) throw new ContributeError('TASK_CHANGED', 'The creator’s published task changed after this trial began.', 7, 'Preserve the trial and ask the creator to retain or restore the original revision.');
  if (note !== undefined && Buffer.byteLength(note) > currentProject.limits.contributor_note_bytes)
    throw new ContributeError('NOTE_LIMIT', 'The contributor note exceeds the project limit.', 2, 'Shorten the note and preview it again.');
  const header = submissionHeader(run, bundle, user.login);
  return { bundle, run, canonical, currentProject, currentTask, header, verdict, donorId: user.id };
}

export async function previewSubmission(client: GitHubClient, options: SubmitOptions) {
  const { canonical, header, bundle, donorId, verdict } = await prepareSubmission(client, resolve(options.packageDirectory), options.note);
  return publicationPreview(canonical, donorId, header, bundle.artifacts, options.note, verdict);
}

export async function submitPackage(client: GitHubClient, options: SubmitOptions) {
  const directory = resolve(options.packageDirectory);
  return withFileLock(join(directory, '.submit.lock'), async () => {
    const { bundle, run, canonical, currentProject, currentTask, header, donorId, verdict } = await prepareSubmission(client, directory, options.note);
    if ((run.task.extensions?.participation || run.task.extensions?.evidence_policy !== undefined) && options.reviewSha256 === undefined)
      throw new ContributeError('PUBLIC_REVIEW_REQUIRED', 'Publication requires an explicit review of this exact package, pull request and destination.', 3, 'Run preview-submit, review the public fields and files, then use --review-sha256 with the approved digest.');
    if (options.reviewSha256 !== undefined && publicationPreview(canonical, donorId, header, bundle.artifacts, options.note, verdict).review_sha256 !== options.reviewSha256)
      throw new ContributeError('PUBLIC_REVIEW_CHANGED', 'The package, destination, contributor, pull request or note differs from the reviewed submission.', 7, 'Run preview-submit again and review the changed publication.');
    const fork = await ensureFork(client, canonical, { expectedUserId: donorId });
    const staged = await stageArtifacts(client, { canonical, fork, run_id: run.run_id, artifacts: bundle.artifacts, journal_path: join(directory, 'upload-journal.json'), max_total_bytes: run.limits.artifact_total_bytes });
    const submission: Submission = { ...header, artifacts: staged.artifacts };
    assertRecord('submission', submission, { task: currentTask, limits: currentProject.limits });
    const digest = recordDigest(submission);
    await writeAtomic(join(directory, 'submission.json'), canonicalJson(submission));
    if (run.lifecycle === 'submitted') {
      if (run.submission?.manifest_sha256 !== digest) throw new ContributeError('SUBMISSION_CHANGED', 'This run was already submitted with different bytes.', 7, 'Preserve the original submission; publish a separate run for different results.');
    } else await markPackaged(run.run_directory, digest);
    const result = await pushRun(client, { canonical, fork, submission, reviewed_note: options.reviewSha256 !== undefined, journal_path: join(directory, 'submission-journal.json'), ...(options.note !== undefined ? { note: options.note } : {}) });
    await markSubmitted(run.run_directory, { manifest_sha256: digest, pr_number: result.pr.number, repository: canonical.full_name });
    return { run_id: run.run_id, pr_number: result.pr.number, url: `https://github.com/${canonical.full_name}/pull/${result.pr.number}`, head_sha: result.head_sha, reused: result.reused };
  });
}

/** Inspect the exact private derivative without networking. Upload approval is separate. */
export async function reviewLocalPackage(packageDirectory: string) {
  const bundle = await readLocalPackage(packageDirectory), run = await getRun(bundle.run_directory);
  await assertPublicationPrivacy(run, bundle);
  const verdict = await validateLocalPackage(bundle, 'local-review');
  return { run_id: bundle.run_id, repository: bundle.project.repository, publication_ready: false,
    ...(bundle.excluded_output_ids?.length ? { withheld_optional_outputs: bundle.excluded_output_ids } : {}),
    ...verdict, files: bundle.artifacts.map(({ id, role, name, size_bytes, sha256 }) => ({ id, role, name, size_bytes, sha256 })),
    export_directory: bundle.export_directory, next_action: 'When GitHub is available, preview-submit binds these saved files to your account and destination. Model work will not repeat.' };
}
