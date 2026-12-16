import type { SubmissionHeader } from '../shared/package.js';
import { mkdir, realpath, writeFile } from 'node:fs/promises';
import { join, relative, resolve } from 'node:path';
import { assertDeliveryComponent, assertRecord, canonicalJson, parseJsonStrict, parseRecord, recordDigest } from '../contracts/index.js';
import type { ProjectV1, Submission } from '../contracts/types.js';
import { chunkFile, hashFile, verifyParts } from '../artifacts/index.js';
import { readBounded, resolveWithin, withFileLock, writeAtomic } from '../shared/io.js';
import type { DeliveryMetadata } from '../shared/package.js';
import { assertPublicationPrivacy } from '../evidence/privacy-review.js';
import { getRun } from '../core/state.js';
import { verifyNativeEvidence } from '../validation/evidence.js';
import { deliveryChecks, validateConditions } from '../validation/conditions.js';
import type { LocalEvidenceArtifact } from '../validation/types.js';
import { GitHubClient, ensureFork, stageArtifacts, submitRun } from '../github/index.js';
import { readDerivedEvidenceView, newExternalDirectory, assertOutsideSources } from './analysis.js';
import { exportDerivedEvidence } from './export.js';
import { derivedFailure } from './proof.js';
import type { DerivedLocalPackage, DerivedEvidenceExport, VerifiedDerivedEvidenceView } from './types.js';
import type { RedactionRule } from '../evidence/export.js';
function metadata(value: DeliveryMetadata): void {
  if (!value || Object.keys(value).some(k => !['rebuild', 'improvement'].includes(k)) || !Object.hasOwn(value, 'rebuild')) derivedFailure('invalid delivery metadata');
  if (value.rebuild !== null) assertDeliveryComponent('rebuild', value.rebuild);
  if (value.improvement !== undefined) assertDeliveryComponent('improvementResult', value.improvement);
}
export function derivedSubmissionHeader(view: VerifiedDerivedEvidenceView, bundle: Pick<DerivedLocalPackage, 'project' | 'metadata'>, contributor: string): SubmissionHeader {
  return { ...view.header, project_id: bundle.project.id, contributor, rebuild: bundle.metadata.rebuild, ...(bundle.metadata.improvement ? { improvement: bundle.metadata.improvement } : {}) };
}
export async function packageDerivedEvidence(options: { analysisDirectory: string; outputDirectory: string; reviewed: boolean; metadata?: DeliveryMetadata; project?: ProjectV1; rules?: RedactionRule[]; secretValues?: string[] }): Promise<DerivedLocalPackage> {
  const view = await readDerivedEvidenceView(options.analysisDirectory), details = options.metadata ?? { rebuild: null }; metadata(details);
  if (!options.reviewed) derivedFailure('review is required before packaging');
  const sourceRun = await getRun(view.source_run_directory);
  const project = options.project ?? view.project_selection.project; assertRecord('project', project);
  const taskPath = `tasks/${view.task.id}/${view.task.revision}/task.json`;
  if (!project.tasks.includes(taskPath)) derivedFailure('destination project does not register this exact task revision');
  const directory = await newExternalDirectory(options.outputDirectory, [view.source_run_directory, sourceRun.workspace, view.analysis_directory]);
  const plan = { kind: 'derived-package-plan', analysis_sha256: recordDigest(view), project_sha256: recordDigest(project), repository: project.repository, metadata: details };
  await writeFile(join(directory, 'package-plan.json'), canonicalJson(plan), { flag: 'wx', mode: 0o400 });
  const exported = await exportDerivedEvidence({ analysisDirectory: view.analysis_directory, outputDirectory: join(directory, 'export'), reviewed: true, ...(options.rules ? { rules: options.rules } : {}), ...(options.secretValues ? { secretValues: options.secretValues } : {}) });
  const exportDirectory = join(directory, 'export'), redactions = await hashFile(join(exportDirectory, 'redactions.json'));
  const files = [...exported.files, { id: 'redactions', role: 'redaction-manifest', name: 'redactions.json', path: 'redactions.json', sha256: redactions.sha256, size_bytes: redactions.size_bytes }];
  if (files.length > view.limits.artifact_count || files.reduce((sum, f) => sum + f.size_bytes, 0) > view.limits.artifact_total_bytes) derivedFailure('package exceeds original storage ceiling');
  const artifacts: DerivedLocalPackage['artifacts'] = []; let count = 0;
  await mkdir(join(directory, 'parts'), { mode: 0o700 });
  for (const file of files) {
    const chunks = await chunkFile(await resolveWithin(exportDirectory, file.path), join(directory, 'parts', file.id), { expectedSha256: file.sha256, expectedSizeBytes: file.size_bytes, partSizeBytes: view.limits.part_size_bytes, maxParts: view.limits.part_count - count, maxBytes: view.limits.artifact_total_bytes }); count += chunks.parts.length;
    artifacts.push({ id: file.id, role: file.role, name: file.name, media_type: view.files.find(f => f.id === file.id)?.media_type ?? 'application/json', sha256: file.sha256, size_bytes: file.size_bytes, parts: chunks.parts });
  }
  const bundle: DerivedLocalPackage = { schema_version: 1, kind: 'derived-local-package', run_id: view.run_id, analysis_directory: view.analysis_directory, analysis_sha256: recordDigest(view), export_directory: exportDirectory, project, metadata: details, artifacts, normalized: view.normalized, admission: 'pending' };
  await writeFile(join(directory, 'package.json'), canonicalJson(bundle), { flag: 'wx', mode: 0o400 });
  return readDerivedPackage(directory);
}
export async function readDerivedPackage(path: string): Promise<DerivedLocalPackage> {
  const directory = await realpath(path), bundle = parseJsonStrict(await readBounded(await resolveWithin(directory, 'package.json'), 32 * 1024 * 1024), { maxBytes: 32 * 1024 * 1024 }) as unknown as DerivedLocalPackage;
  if (!bundle || bundle.kind !== 'derived-local-package' || bundle.schema_version !== 1 || typeof bundle.analysis_directory !== 'string' || bundle.export_directory !== join(directory, 'export') || !Array.isArray(bundle.artifacts) || bundle.admission !== 'pending') derivedFailure('invalid derived package discriminator or path');
  const view = await readDerivedEvidenceView(bundle.analysis_directory);
  const originalRun = await getRun(view.source_run_directory);
  await assertOutsideSources(directory, [view.analysis_directory, view.source_run_directory, originalRun.workspace]);
  assertRecord('project', bundle.project); metadata(bundle.metadata);
  if (bundle.run_id !== view.run_id || bundle.analysis_sha256 !== recordDigest(view) || canonicalJson(bundle.normalized) !== canonicalJson(view.normalized)) derivedFailure('package changed its analysis');
  const plan = parseJsonStrict(await readBounded(await resolveWithin(directory, 'package-plan.json'), 1024 * 1024));
  if (canonicalJson(plan) !== canonicalJson({ kind: 'derived-package-plan', analysis_sha256: recordDigest(view), project_sha256: recordDigest(bundle.project), repository: bundle.project.repository, metadata: bundle.metadata })) derivedFailure('package destination or reviewed metadata changed');
  const exported = parseJsonStrict(await readBounded(await resolveWithin(directory, 'export/export.json'), 16 * 1024 * 1024)) as unknown as DerivedEvidenceExport;
  const expectedFiles = view.files.map(f => ({ id: f.id, role: f.role, name: f.name, path: `${f.id}/${f.name}`, sha256: f.sha256, size_bytes: f.size_bytes }));
  const redactionManifest = { schema_version: 1, run_id: view.run_id, files: view.files.filter(f => f.id !== 'normalized').map(f => ({ artifact_id: f.id, sha256: f.sha256, size_bytes: f.size_bytes, changes: [] })), required_evidence_redacted: false };
  const expectedExport = { schema_version: 1, kind: 'derived-evidence-export', analysis_sha256: recordDigest(view), run_id: view.run_id, reviewed: true, admission: 'pending', files: expectedFiles, redaction_manifest: redactionManifest };
  if (canonicalJson(exported) !== canonicalJson(expectedExport) || canonicalJson(parseJsonStrict(await readBounded(await resolveWithin(directory, 'export/redactions.json'), 4 * 1024 * 1024))) !== canonicalJson(redactionManifest)) derivedFailure('export differs from immutable original evidence');
  const redactionFacts = await hashFile(join(directory, 'export/redactions.json'));
  const files = [...expectedFiles, { id: 'redactions', role: 'redaction-manifest', name: 'redactions.json', path: 'redactions.json', sha256: redactionFacts.sha256, size_bytes: redactionFacts.size_bytes }];
  if (bundle.artifacts.length !== files.length || new Set(bundle.artifacts.map(f => f.id)).size !== files.length || files.length > view.limits.artifact_count || files.reduce((sum, f) => sum + f.size_bytes, 0) > view.limits.artifact_total_bytes || bundle.artifacts.reduce((sum, f) => sum + (Array.isArray(f.parts) ? f.parts.length : view.limits.part_count + 1), 0) > view.limits.part_count) derivedFailure('package budget or artifact set changed');
  for (const artifact of bundle.artifacts) {
    const expected = files.find(f => f.id === artifact.id);
    if (!expected || expected.role !== artifact.role || expected.name !== artifact.name || expected.sha256 !== artifact.sha256 || expected.size_bytes !== artifact.size_bytes || artifact.media_type !== (view.files.find(f => f.id === artifact.id)?.media_type ?? 'application/json')) derivedFailure('package artifact differs from exact snapshot');
    await hashFile(await resolveWithin(bundle.export_directory, expected.path), { expectedSha256: expected.sha256, expectedSizeBytes: expected.size_bytes });
    for (const part of artifact.parts) {
      const path = relative(directory, resolve(part.path)).split('\\').join('/');
      if (!path.startsWith(`parts/${artifact.id}/`)) derivedFailure('part path escapes package');
      await resolveWithin(directory, path);
    }
    await verifyParts(artifact.parts, { expectedSha256: artifact.sha256, expectedSizeBytes: artifact.size_bytes, maxBytes: view.limits.artifact_total_bytes });
  }
  return bundle;
}
export async function validateDerivedPackage(bundle: DerivedLocalPackage, contributor = 'local-review') {
  // Reopen by physical package location, never trust the caller's typed object.
  const checked = await readDerivedPackage(join(bundle.export_directory, '..'));
  if (canonicalJson(checked) !== canonicalJson(bundle)) derivedFailure('caller supplied an altered package view');
  const view = await readDerivedEvidenceView(bundle.analysis_directory), artifacts: LocalEvidenceArtifact[] = [];
  for (const file of bundle.artifacts) artifacts.push({ id: file.id, role: file.role, name: file.name, media_type: file.media_type, sha256: file.sha256, size_bytes: file.size_bytes, path: await resolveWithin(bundle.export_directory, file.id === 'redactions' ? 'redactions.json' : `${file.id}/${file.name}`) });
  const header = derivedSubmissionHeader(view, bundle, contributor), conditions = validateConditions(header, view.task);
  // Full wire invariants also check rebuild/output references before any provider IDs are assigned.
  assertRecord('submission', { ...header, artifacts: bundle.artifacts.map(a => ({ schema_version: 1, id: a.id, role: a.role, name: a.name, media_type: a.media_type, sha256: a.sha256, size_bytes: a.size_bytes, parts: a.parts.map(p => ({ index: p.index, sha256: p.sha256, size_bytes: p.size_bytes, repository_id: 1, release_id: 1, asset_id: bundle.artifacts.indexOf(a) * 1000 + p.index + 1 })) })) }, { task: view.task, limits: bundle.project.limits });
  const verdict = await verifyNativeEvidence({ task: view.task, seed: await readBounded(join(view.analysis_directory, view.seed_path), 16 * 1024 * 1024), submission: header, artifacts });
  const deliveries = deliveryChecks({ outcome: header.outcome, artifacts: bundle.artifacts }, view.task);
  verdict.checks.unshift(...conditions.checks, ...deliveries); verdict.gaps.push(...conditions.gaps); verdict.ineligible.push(...conditions.ineligible);
  for (const check of deliveries) if (check.status === 'fail') verdict.ineligible.push(check.message);
  return verdict;
}
/** Explicit publication route. Journals and retry state live only in the derived package. */
export async function submitDerivedPackage(client: GitHubClient, options: { packageDirectory: string; note?: string }) {
  const directory = await realpath(options.packageDirectory);
  // Verify the physical location before creating even a cooperative lock/journal.
  await readDerivedPackage(directory);
  return withFileLock(join(directory, '.submit.lock'), async () => {
    const bundle = await readDerivedPackage(directory), view = await readDerivedEvidenceView(bundle.analysis_directory);
    await assertPublicationPrivacy(await getRun(view.source_run_directory), bundle);
    const user = await client.user();
    const verdict = await validateDerivedPackage(bundle, user.login);
    if (verdict.gaps.length || verdict.ineligible.length) derivedFailure('independent local admission failed; no upload occurred');
    const canonical = await client.repository(bundle.project.repository); if (canonical.private) derivedFailure('public project required');
    const base = await client.branchHead(canonical.full_name, canonical.default_branch), taskPath = `tasks/${view.task.id}/${view.task.revision}/task.json`;
    const project = parseRecord('project', await client.readFileAt(canonical.full_name, base, 'project.json', 1024 * 1024));
    const task = parseRecord('task', await client.readFileAt(canonical.full_name, base, taskPath, 1024 * 1024));
    if (project.id !== bundle.project.id || !project.tasks.includes(taskPath) || recordDigest(task) !== recordDigest(view.task)) derivedFailure('published task changed');
    const fork = await ensureFork(client, canonical);
    const staged = await stageArtifacts(client, { canonical, fork, run_id: view.run_id, artifacts: bundle.artifacts, journal_path: join(directory, 'upload-journal.json'), max_total_bytes: Math.min(view.limits.artifact_total_bytes, project.limits.artifact_total_bytes) });
    const submission: Submission = { ...derivedSubmissionHeader(view, bundle, user.login), artifacts: staged.artifacts }; assertRecord('submission', submission, { task, limits: project.limits });
    await writeAtomic(join(directory, 'submission.json'), canonicalJson(submission));
    const result = await submitRun(client, { canonical, fork, submission, journal_path: join(directory, 'submission-journal.json'), ...(options.note !== undefined ? { note: options.note } : {}) });
    return { run_id: view.run_id, pr_number: result.pr.number, url: `https://github.com/${canonical.full_name}/pull/${result.pr.number}`, head_sha: result.head_sha, reused: result.reused };
  });
}
