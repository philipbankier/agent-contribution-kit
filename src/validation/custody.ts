import { mkdir, mkdtemp, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { canonicalJson, parseJsonStrict, parseRecord } from '../contracts/index.js';
import type { ArtifactV1, BaselineReference, CanonicalArtifact, JsonValue } from '../contracts/types.js';
import type { GitHubClient } from '../github/client.js';
import type { Release, Repository } from '../github/types.js';
import { hashFile, type FileDigest } from '../artifacts/index.js';
import { writeAtomic } from '../shared/io.js';
import { object, reject } from './shared.js';
import { downloadArtifacts } from './download.js';
import { readReleaseRecord } from './releases.js';
import type { ValidationBundle } from './types.js';
export interface CustodyIndex { schema_version: 1; kind: 'contribute-canonical-artifacts'; run_id: string; submission_sha256: string; artifacts: ArtifactV1[]; baseline_refs: BaselineReference[] }
export interface CanonicalCustody { release: Release; index: CustodyIndex; canonical_artifacts: CanonicalArtifact[]; canonical_baseline_refs: BaselineReference[]; verified_at: string; anonymous_readback_at: string }
const tagFor = (run: string, digest: string) => `contribute-artifacts-${run}-${digest}`;
export async function ensureCreatorAsset(client: GitHubClient, repository: Repository, release: Release, name: string, file: FileDigest, workspace: string, media = 'application/octet-stream'): Promise<number> {
  const assets = (await client.listAssets(repository.full_name, release.id)).filter(asset => asset.name === name);
  if (assets.length > 1) reject('CUSTODY_ASSET_AMBIGUOUS', 'Creator custody has duplicate asset names.');
  let asset = assets[0];
  if (asset?.state === 'starter' && asset.size === 0 && release.draft) { await client.deleteAsset(repository.full_name, asset.id); asset = undefined; }
  if (!asset) {
    if (!release.draft) reject('CUSTODY_ASSET_MISSING', 'A published creator release is missing an expected asset.');
    try { asset = await client.uploadAsset(repository.full_name, release.id, name, file, media); }
    catch (error) { const recovered = (await client.listAssets(repository.full_name, release.id)).filter(value => value.name === name); if (recovered.length !== 1) throw error; asset = recovered[0]!; }
  }
  if (asset.state !== 'uploaded' || asset.size !== file.size_bytes || asset.digest !== null && asset.digest !== `sha256:${file.sha256}`) reject('CUSTODY_ASSET_CHANGED', 'An existing creator asset is incomplete or differs from the submitted bytes.');
  const temporary = await mkdtemp(join(workspace, 'asset-readback-'));
  try { await client.downloadAsset(repository.full_name, asset.id, join(temporary, 'asset.bin'), file); }
  finally { await rm(temporary, { recursive: true, force: true }); }
  return asset.id;
}
function validateIndex(value: JsonValue, bundle: Pick<ValidationBundle, 'submission' | 'project'>, repository: Repository, releaseId: number, digest: string): CustodyIndex {
  const index = object(value);
  if (!index || Object.keys(index).sort().join(',') !== 'artifacts,baseline_refs,kind,run_id,schema_version,submission_sha256' || index.schema_version !== 1 || index.kind !== 'contribute-canonical-artifacts' || index.run_id !== bundle.submission.run_id || index.submission_sha256 !== digest || !Array.isArray(index.artifacts) || !Array.isArray(index.baseline_refs)) reject('CUSTODY_INDEX_INVALID', 'The preliminary creator custody index does not match this submission.');
  const artifacts = index.artifacts.map(value => parseRecord('artifact', canonicalJson(value), { limits: bundle.project.limits }));
  if (artifacts.length !== bundle.submission.artifacts.length || new Set(artifacts.map(value => value.id)).size !== artifacts.length) reject('CUSTODY_INDEX_INVALID', 'Creator custody has missing or duplicate artifacts.');
  for (const original of bundle.submission.artifacts) {
    const copied = artifacts.find(value => value.id === original.id);
    if (!copied || copied.sha256 !== original.sha256 || copied.size_bytes !== original.size_bytes || copied.parts.length !== original.parts.length || copied.parts.some((part, index) => part.repository_id !== repository.id || part.release_id !== releaseId || part.index !== original.parts[index]!.index || part.sha256 !== original.parts[index]!.sha256 || part.size_bytes !== original.parts[index]!.size_bytes)) reject('CUSTODY_INDEX_INVALID', 'Creator custody does not preserve exact submitted part boundaries and bytes.');
  }
  const baselines = bundle.submission.rebuild?.mode === 'baseline_delta' ? bundle.submission.rebuild.baseline_refs : [];
  if (canonicalJson(index.baseline_refs) !== canonicalJson(baselines)) reject('CUSTODY_BASELINE_CHANGED', 'The preliminary custody index changes the retained source baselines.');
  return { schema_version: 1, kind: 'contribute-canonical-artifacts', run_id: bundle.submission.run_id, submission_sha256: digest, artifacts, baseline_refs: structuredClone(baselines) };
}
export async function readCanonicalIndex(client: GitHubClient, repository: Repository, submission: ValidationBundle['submission'], project: ValidationBundle['project'], digest: string): Promise<{ release: Release; index: CustodyIndex }> {
  const tag = tagFor(submission.run_id, digest);
  const release = await client.releaseByTag(repository.full_name, tag);
  if (!release || release.tag_name !== tag || release.draft || !release.published_at) reject('CUSTODY_NOT_PUBLISHED', 'The exact submission has no published creator-owned artifact revision.');
  const marker = object(parseJsonStrict(release.body));
  if (!marker || marker.kind !== 'contribute-canonical-artifacts' || marker.run_id !== submission.run_id || marker.submission_sha256 !== digest || typeof marker.index_sha256 !== 'string' || typeof marker.index_size !== 'number' || marker.index_size < 1 || marker.index_size > 4 * 1024 * 1024) reject('CUSTODY_MARKER_INVALID', 'The creator artifact release has invalid identity metadata.');
  const bytes = (await readReleaseRecord(client, repository, release, 'index.json', marker.index_sha256, marker.index_size)).bytes;
  return { release, index: validateIndex(parseJsonStrict(bytes, { maxBytes: 4 * 1024 * 1024 }), { submission, project }, repository, release.id, digest) };
}
export async function ensureCanonicalCustody(client: GitHubClient, repository: Repository, bundle: ValidationBundle, digest: string, workspace: string): Promise<CanonicalCustody> {
  await mkdir(workspace, { recursive: true, mode: 0o700 });
  const tag = tagFor(bundle.submission.run_id, digest), identity = { kind: 'contribute-canonical-artifacts', run_id: bundle.submission.run_id, submission_sha256: digest };
  let release = await client.releaseByTag(repository.full_name, tag);
  if (!release) { try { release = await client.createRelease(repository.full_name, tag, canonicalJson(identity)); } catch (error) { release = await client.releaseByTag(repository.full_name, tag); if (!release) throw error; } }
  const marker = object(parseJsonStrict(release.body)); if (release.tag_name !== tag || !marker || marker.kind !== identity.kind || marker.run_id !== identity.run_id || marker.submission_sha256 !== digest) reject('CUSTODY_RELEASE_COLLISION', 'The deterministic creator release belongs to different content.');
  let index: CustodyIndex;
  if (release.draft) {
    const artifacts: ArtifactV1[] = [];
    for (const original of bundle.submission.artifacts) {
      const parts = [];
      for (const part of original.parts) {
        const path = join(bundle.directory, original.id, `part-${part.index}.bin`), facts = await hashFile(path, { expectedSha256: part.sha256, expectedSizeBytes: part.size_bytes });
        const assetId = await ensureCreatorAsset(client, repository, release, `${original.id}-${part.index}-${part.sha256}.bin`, facts, workspace);
        parts.push({ ...part, repository_id: repository.id, release_id: release.id, asset_id: assetId });
      }
      artifacts.push({ ...original, parts });
    }
    index = { schema_version: 1, kind: 'contribute-canonical-artifacts', run_id: bundle.submission.run_id, submission_sha256: digest, artifacts, baseline_refs: bundle.submission.rebuild?.mode === 'baseline_delta' ? structuredClone(bundle.submission.rebuild.baseline_refs) : [] };
    const path = join(workspace, 'index.json'); await writeAtomic(path, canonicalJson(index)); const facts = await hashFile(path);
    await ensureCreatorAsset(client, repository, release, 'index.json', facts, workspace, 'application/json');
    const body = canonicalJson({ ...identity, index_sha256: facts.sha256, index_size: facts.size_bytes });
    const updated = object(await client.raw('PATCH', `/repos/${repository.full_name}/releases/${release.id}`, { tag_name: tag, body }));
    if (!updated || updated.id !== release.id || updated.tag_name !== tag || updated.body !== body)
      reject('CUSTODY_RELEASE_COLLISION', 'The updated custody release differs from its reviewed ID, tag or index.');
    try { await client.publishRelease(repository.full_name, release.id, tag); }
    catch (error) {
      const current = await client.release(repository.full_name, release.id);
      if (current.id !== release.id || current.tag_name !== tag || current.body !== body || current.draft || !current.published_at) throw error;
    }
  }
  const published = await readCanonicalIndex(client, repository, bundle.submission, bundle.project, digest);
  if (published.release.id !== release.id) reject('CUSTODY_RELEASE_COLLISION', 'The published tag resolves to another release ID.');
  ({ index, release } = published);
  const readbackDirectory = join(workspace, 'anonymous-readback'); await mkdir(readbackDirectory, { recursive: true, mode: 0o700 });
  await downloadArtifacts(client, index.artifacts, readbackDirectory, bundle.project.limits);
  if (index.baseline_refs.length) { const baselineDirectory = join(workspace, 'baseline-readback'); await mkdir(baselineDirectory, { recursive: true, mode: 0o700 }); await downloadArtifacts(client, index.baseline_refs.map(value => value.artifact), baselineDirectory, bundle.project.limits); }
  const verifiedAt = new Date().toISOString(), anonymousAt = new Date().toISOString();
  const canonical: CanonicalArtifact[] = bundle.submission.artifacts.map(original => ({ artifact_id: original.id, size_bytes: original.size_bytes, sha256: original.sha256, parts: original.parts.map((part, indexPart) => { const target = index.artifacts.find(artifact => artifact.id === original.id)!.parts[indexPart]!; return { index: part.index, size_bytes: part.size_bytes, sha256: part.sha256, source: { provider: 'github', repository_id: part.repository_id, release_id: part.release_id, asset_id: part.asset_id }, canonical: { provider: 'github', repository_id: target.repository_id, release_id: target.release_id, asset_id: target.asset_id }, custody_verified_at: verifiedAt, anonymous_readback_at: anonymousAt }; }) }));
  return { release, index, canonical_artifacts: canonical, canonical_baseline_refs: index.baseline_refs, verified_at: verifiedAt, anonymous_readback_at: anonymousAt };
}
