import { chmod, mkdir, open } from 'node:fs/promises';
import { basename, join, relative, resolve } from 'node:path';
import { assertRecord, assertSafeRelativePath, assertUniquePaths, canonicalJson, DEFAULT_LIMITS, parseJsonStrict, parseRecord, recordDigest } from '../contracts/index.js';
import type { NormalizedEvidence } from '../contracts/types.js';
import { ContributeError } from '../shared/errors.js';
import { readBounded, resolveWithin, withFileLock, writeAtomic } from '../shared/io.js';
import type { EvidenceInventory } from './client.js';
import type { RunState, SealedFile, SealRunOptions } from './types.js';
import { getRun, updateRun, verifySealedDefinitions } from './state.js';
import { hashFile, copyVerifiedFile } from './files.js';
import { proveRecorderLimit, addRecorderLimitTerminal } from './limit.js';
import { inspectRecorder, Recorder } from './recorder.js';
import { assertEvidenceSlug, validateEvidenceInventory } from './inventory.js';
import { resolveResumedRootTerminals } from './continuation.js';
import { verifyDesktopCapture } from '../desktop/snapshot.js';

export function mergeEvidence(records: { segmentId: string; evidence: NormalizedEvidence }[]): NormalizedEvidence {
  if (!records.length) throw new ContributeError('MISSING_EVIDENCE', 'There is no normalized evidence to merge.', 6, 'Preserve the incomplete run.');
  const first = records[0]!.evidence;
  const version = records.some(record => record.evidence.schema_version === 2) ? { schema_version: 2 as const, root_session_id: first.root_session_id } : { schema_version: 1 as const, root_session_id: first.root_session_id! };
  const merged: NormalizedEvidence = { ...version, run_id: first.run_id, sessions: [], sources: [], events: [], gaps: [], observations: { model: [], effort: [], seed: null, response: null, terminal: null } };
  const sessions = new Map<string, NormalizedEvidence['sessions'][number]>();
  for (const { segmentId, evidence } of records) {
    assertEvidenceSlug(segmentId);
    assertRecord('normalized-evidence', evidence);
    if (evidence.run_id !== first.run_id || evidence.root_session_id !== first.root_session_id) throw new ContributeError('EVIDENCE_RUN_MISMATCH', 'Execution segments do not share the original native root.', 6, 'Preserve the distinct histories without merging their trial claims.');
    const sourceId = (id: string) => `${segmentId}-${id}`;
    for (const source of evidence.sources) merged.sources.push({ ...source, id: sourceId(source.id), artifact_id: `${segmentId}-${source.artifact_id}` });
    for (const session of evidence.sessions) {
      const existing = sessions.get(session.id);
      if (existing && existing.parent_id !== session.parent_id) throw new ContributeError('PARENT_LINK_CHANGED', 'A native session has contradictory parent links.', 6, 'Preserve the graph contradiction for review.');
      sessions.set(session.id, { ...session, source_ids: [...new Set([...(existing?.source_ids ?? []), ...session.source_ids.map(sourceId)])] });
    }
    merged.events.push(...evidence.events.map(e => ({ ...e, source_id: sourceId(e.source_id) })));
    merged.gaps.push(...evidence.gaps.map(g => ({ ...g, source_id: g.source_id === null ? null : sourceId(g.source_id) })));
    merged.observations.model.push(...evidence.observations.model); merged.observations.effort.push(...evidence.observations.effort);
    merged.observations.seed ??= evidence.observations.seed; if (evidence.observations.response !== null) merged.observations.response = evidence.observations.response; merged.observations.terminal = evidence.observations.terminal;
    if (records.length === 1 && evidence.extensions?.execution_timing) {
      merged.extensions ??= {}; merged.extensions.execution_timing = evidence.extensions.execution_timing;
    }
    if (records.length === 1 && evidence.extensions?.desktop) {
      merged.extensions ??= {};
      merged.extensions.desktop = evidence.extensions.desktop;
    }
    const compatibility = evidence.extensions?.codex_web_compatibility;
    if (compatibility && typeof compatibility === 'object' && !Array.isArray(compatibility)) {
      merged.extensions ??= {}; const reports = merged.extensions.codex_web_compatibility;
      merged.extensions.codex_web_compatibility = [...(Array.isArray(reports) ? reports : []), { segment_id: segmentId, report: compatibility }];
    }
  }
  merged.sessions = [...sessions.values()]; assertRecord('normalized-evidence', merged); return merged;
}
async function snapshot(source: string, destination: string, id: string, role: string, name: string, runDirectory: string, expectedSha256?: string): Promise<SealedFile> {
  const facts = await hashFile(source);
  if (expectedSha256 && facts.sha256 !== expectedSha256) throw new ContributeError('SEAL_SOURCE_CHANGED', 'A selected source changed after the seal plan was committed.', 7, 'Preserve the original bytes and do not repair model outputs.');
  try { const existing = await hashFile(destination, facts.size_bytes); if (existing.sha256 !== facts.sha256 || existing.size_bytes !== facts.size_bytes) throw new ContributeError('SEAL_CHANGED', 'A partial sealed snapshot differs from the original selection.', 7, 'Preserve both files; do not overwrite the snapshot with later creative work.'); }
  catch (error) { if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error; await copyVerifiedFile(source, destination, facts); }
  await chmod(destination, 0o400);
  return { id, role, name, path: relative(runDirectory, destination).split('\\').join('/'), ...facts };
}
export async function sealRun(options: SealRunOptions): Promise<RunState> {
  return withFileLock(join(options.runDirectory, '.execution.lock'), async () => {
    const run = await getRun(options.runDirectory); await verifySealedDefinitions(run);
    if (run.sealed_at !== null) { await verifyRunSeal(run); return run; }
    if (!['stopped', 'interrupted'].includes(run.lifecycle) || !run.outcome) throw new ContributeError('RUN_NOT_SEALABLE', 'Declare the actual task outcome after execution before sealing.', 7, 'Inspect the run and record its outcome.');
    const records: { segmentId: string; evidence: NormalizedEvidence }[] = [], inventories: { segmentId: string; inventory: EvidenceInventory }[] = [];
    for (const segment of run.segments) {
      if (!segment.normalized_path || !segment.inventory_path) throw new ContributeError('MISSING_EVIDENCE', 'A segment has no complete collection index to seal.', 6, 'Preserve the partial run and inspect its capture gap.');
      const evidence = parseRecord('normalized-evidence', await readBounded(await resolveWithin(run.run_directory, segment.normalized_path), 16 * 1024 * 1024));
      records.push({ segmentId: segment.id, evidence });
      const inventory = validateEvidenceInventory(parseJsonStrict(await readBounded(await resolveWithin(run.run_directory, segment.inventory_path), 16 * 1024 * 1024), { maxBytes: 16 * 1024 * 1024 }), evidence, { runId: run.run_id, segmentId: segment.id, runDirectory: run.run_directory });
      if (evidence.extensions?.desktop) await verifyDesktopCapture(run, inventory);
      inventories.push({ segmentId: segment.id, inventory });
    }
    const merged = mergeEvidence(records);
    await resolveResumedRootTerminals(run, records, inventories, merged);
    // A caller's assertion cannot certify child completion; preserve the actual graph's gaps.
    const preliminaryRecorder = await inspectRecorder(join(run.run_directory, 'recorder.ndjson'), run.run_id);
    const preliminaryLimit = proveRecorderLimit(run, merged, preliminaryRecorder);
    const unsettled = merged.sessions.filter(s => !s.terminal_observed && !(preliminaryLimit.proved && s.id === merged.root_session_id));
    for (const session of unsettled) if (!merged.gaps.some(g => g.required && g.session_id === session.id)) merged.gaps.push({ code: 'unsettled-session', description: 'A linked native session did not have a captured terminal boundary.', session_id: session.id, source_id: null, required: true });
    if (unsettled.length && run.lifecycle !== 'interrupted' && run.task.extensions?.evidence_policy !== 'reviewed') throw new ContributeError('DESCENDANTS_NOT_SETTLED', 'A linked descendant is still unconfirmed at the evidence boundary.', 6, 'Wait for native completion or record an explicit interruption.');
    const paths = options.artifactPaths.map(p => p.path); assertUniquePaths(paths);
    const ids = new Set<string>();
    for (const selected of options.artifactPaths) {
      if (!/^[a-z0-9]+(?:[-_][a-z0-9]+)*$/.test(selected.id) || !/^[a-z0-9]+(?:[-_][a-z0-9]+)*$/.test(selected.role) || ids.has(selected.id) || ['normalized', 'recorder'].includes(selected.id) || selected.id.startsWith('segment-')) throw new ContributeError('ARTIFACT_ID_COLLISION', 'Artifact IDs must be distinct from recorder and evidence IDs.', 2, 'Choose distinct artifact IDs.');
      ids.add(selected.id);
    }
    const planPath = join(run.run_directory, 'seal-plan.json');
    const originalFacts = [];
    for (const selected of options.artifactPaths) originalFacts.push({ ...selected, ...(await hashFile(await resolveWithin(run.workspace, selected.path))) });
    if (originalFacts.reduce((sum, file) => sum + file.size_bytes, 0) > run.limits.artifact_total_bytes) throw new ContributeError('ARTIFACT_LIMIT', 'Selected outputs exceed the declared artifact ceiling.', 8, 'Select only outputs permitted by the published limit.');
    const plan = { run_id: run.run_id, segments: run.segments.map(s => s.id), outcome_sha256: recordDigest(run.outcome), normalized_sha256: recordDigest(merged), outputs: originalFacts };
    let hasPlan = false;
    try { const previous = parseJsonStrict(await readBounded(planPath, 16 * 1024 * 1024), { maxBytes: 16 * 1024 * 1024 }); hasPlan = true; if (recordDigest(previous) !== recordDigest(plan)) throw new ContributeError('SEAL_SELECTION_CHANGED', 'The pending seal selection or its bytes changed.', 7, 'Preserve the original selection; packaging cannot repair model outputs.'); }
    catch (error) { if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error; }
    if (!hasPlan) {
      const recorder = await Recorder.open(run.run_directory, run.run_id, run.segments.at(-1)!.id);
      try { await recorder.append('checkpoint', { stage: 'sealing', outcome_sha256: recordDigest(run.outcome), selected_paths_sha256: recordDigest(options.artifactPaths), normalized_sha256: recordDigest(merged), native_descendants_settled: unsettled.length === 0 }); }
      finally { await recorder.close(); }
      await writeAtomic(planPath, canonicalJson(plan), 0o400);
    }
    const inspection = await inspectRecorder(join(run.run_directory, 'recorder.ndjson'), run.run_id);
    if (!inspection.complete) throw new ContributeError('RECORDER_DAMAGED', 'Recorder sequence is incomplete at sealing.', 6, 'Preserve the run without certifying complete evidence.');
    const limitProof = proveRecorderLimit(run, merged, inspection);
    if (limitProof.proved) addRecorderLimitTerminal(merged, limitProof, (await hashFile(join(run.run_directory, 'recorder.ndjson'))).sha256, inspection.count);
    assertRecord('normalized-evidence', merged);
    const sealRoot = join(run.run_directory, 'sealed'); await mkdir(sealRoot, { recursive: true, mode: 0o700 });
    const files: SealedFile[] = [];
    // All source reads stay beneath the current private capture root; no history-directory export.
    for (const { segmentId, inventory } of inventories) for (const source of inventory.sources) {
      const sourceRelative = relative(run.run_directory, resolve(source.path)).split('\\').join('/'); assertSafeRelativePath(sourceRelative);
      if (!sourceRelative.startsWith('private/')) throw new ContributeError('EVIDENCE_SOURCE_NOT_PRIVATE', 'Native evidence is outside this run’s private capture.', 8, 'Capture only the selected root and linked descendants.');
      const id = `${segmentId}-${source.artifact_id}`; assertEvidenceSlug(id); if (ids.has(id)) throw new ContributeError('ARTIFACT_ID_COLLISION', 'Evidence artifact IDs collide.', 6, 'Correct the source inventory without altering native bytes.'); ids.add(id);
      const sourcePath = await resolveWithin(run.run_directory, sourceRelative);
      if ((await hashFile(sourcePath, run.limits.native_export_bytes)).sha256 !== source.sha256) throw new ContributeError('EVIDENCE_SOURCE_CHANGED', 'A native source changed after capture closed.', 6, 'Preserve the late change and re-evaluate the evidence boundary.');
      await mkdir(join(sealRoot, 'evidence'), { recursive: true, mode: 0o700 });
      files.push(await snapshot(sourcePath, await resolveWithin(sealRoot, `evidence/${id}.bin`, true), id, 'native-evidence', `${id}.bin`, run.run_directory, source.sha256));
    }
    for (const selected of options.artifactPaths) {
      const source = await resolveWithin(run.workspace, selected.path); await mkdir(join(sealRoot, 'artifacts', selected.id), { recursive: true, mode: 0o700 });
      files.push(await snapshot(source, join(sealRoot, 'artifacts', selected.id, basename(selected.path)), selected.id, selected.role, basename(selected.path), run.run_directory, originalFacts.find(f => f.id === selected.id)!.sha256));
    }
    const normalizedPath = join(sealRoot, 'normalized.json'); await writeAtomic(normalizedPath, canonicalJson(merged), 0o400);
    files.push({ id: 'normalized', role: 'normalized-evidence', name: 'normalized.json', path: 'sealed/normalized.json', ...(await hashFile(normalizedPath)) });
    files.push(await snapshot(join(run.run_directory, 'recorder.ndjson'), join(sealRoot, 'recorder.ndjson'), 'recorder', 'recorder', 'recorder.ndjson', run.run_directory));
    if (files.length > run.limits.artifact_count || files.reduce((n, f) => n + f.size_bytes, 0) > run.limits.artifact_total_bytes) throw new ContributeError('ARTIFACT_LIMIT', 'The selected sealed bundle exceeds its storage ceiling.', 8, 'Select a permitted bundle without deleting required evidence.');
    const sealedAt = new Date().toISOString(); const seal = { schema_version: 1, run_id: run.run_id, declaration_sha256: run.execution_declaration_sha256, outcome_sha256: recordDigest(run.outcome), sealed_at: sealedAt, files };
    await writeAtomic(join(sealRoot, 'seal.json'), canonicalJson(seal), 0o400);
    return updateRun(run.run_directory, r => { r.sealed_at = sealedAt; r.sealed_files = files; r.seal_sha256 = recordDigest(seal); if (limitProof.proved) r.lifecycle = 'stopped'; if (!merged.gaps.some(g => g.required)) r.blockers = r.blockers.filter(b => b.code !== 'INCOMPLETE_EVIDENCE'); if (merged.gaps.some(g => g.required)) r.blockers.push({ code: 'INCOMPLETE_EVIDENCE', message: 'Sealed evidence contains required coverage gaps.', next_action: 'Submit only with the evidence gaps disclosed; eligibility is not certified.' }); });
  });
}
export async function verifyRunSeal(run: RunState): Promise<void> {
  if (!run.sealed_at || !run.seal_sha256) throw new ContributeError('RUN_NOT_SEALED', 'The run has not been sealed.', 7, 'Seal it before packaging.');
  const seal = parseJsonStrict(await readBounded(await resolveWithin(run.run_directory, 'sealed/seal.json'), 16 * 1024 * 1024), { maxBytes: 16 * 1024 * 1024 });
  if (recordDigest(seal) !== run.seal_sha256 || !seal || typeof seal !== 'object' || Array.isArray(seal) || seal.schema_version !== 1 || seal.sealed_at !== run.sealed_at || seal.run_id !== run.run_id || recordDigest(seal.files) !== recordDigest(run.sealed_files) || seal.outcome_sha256 !== recordDigest(run.outcome) || seal.declaration_sha256 !== run.execution_declaration_sha256) throw new ContributeError('SEAL_CHANGED', 'The sealed artifact index changed.', 7, 'Preserve the original sealed files; do not repair model outputs during packaging.');
  for (const file of run.sealed_files) {
    const actual = await hashFile(await resolveWithin(run.run_directory, file.path), file.size_bytes);
    if (actual.sha256 !== file.sha256 || actual.size_bytes !== file.size_bytes) throw new ContributeError('SEALED_FILE_CHANGED', 'A sealed file changed after the trial ended.', 7, 'Restore the exact snapshot or start a new trial.');
  }
}
export async function markPackaged(runDirectory: string, manifestSha256: string): Promise<RunState> {
  if (!/^[a-f0-9]{64}$/.test(manifestSha256)) throw new ContributeError('INVALID_MANIFEST_DIGEST', 'The package digest is invalid.', 2, 'Use the exact submission record digest.');
  return updateRun(runDirectory, async run => {
    if (!['stopped', 'interrupted', 'packaged'].includes(run.lifecycle)) throw new ContributeError('RUN_STATE_CONFLICT', 'This run cannot be packaged in its current state.', 7, 'Finish and seal execution first.');
    await verifyRunSeal(run); run.lifecycle = 'packaged'; run.submission = { manifest_sha256: manifestSha256, pr_number: null, repository: null };
  });
}
export async function markSubmitted(runDirectory: string, submission: { manifest_sha256: string; pr_number: number; repository: string }): Promise<RunState> {
  return updateRun(runDirectory, async run => {
    if (!['packaged', 'submitted'].includes(run.lifecycle) || run.submission?.manifest_sha256 !== submission.manifest_sha256 || !Number.isSafeInteger(submission.pr_number) || submission.pr_number < 1 || !/^[A-Za-z0-9-]+\/[A-Za-z0-9._-]+$/.test(submission.repository)) throw new ContributeError('SUBMISSION_STATE_MISMATCH', 'The provider result does not match the packaged manifest.', 7, 'Submit the exact packaged manifest.');
    await verifyRunSeal(run);
    if (run.lifecycle === 'submitted' && (run.submission.pr_number !== submission.pr_number || run.submission.repository !== submission.repository)) throw new ContributeError('DUPLICATE_SUBMISSION', 'This run already has a different PR.', 7, 'Update the run’s existing PR.');
    run.lifecycle = 'submitted'; run.submission = submission;
  });
}
