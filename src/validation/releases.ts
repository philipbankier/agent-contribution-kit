import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { parseJsonStrict } from '../contracts/index.js';
import type { JsonObject } from '../contracts/types.js';
import type { GitHubClient } from '../github/client.js';
import type { Release, Repository } from '../github/types.js';
import { readBounded } from '../shared/io.js';
import { object, reject, safeRepository } from './shared.js';
export interface ReceiptReleaseMarker { kind: 'contribute-acceptance-receipt'; run_id: string; receipt_id: string; receipt_sha256: string; receipt_size: number; report_sha256: string; report_size: number }
export function receiptMarker(release: Pick<Release, 'body'>): ReceiptReleaseMarker | null {
  let value: JsonObject | null; try { value = object(parseJsonStrict(release.body, { maxBytes: 65536 })); } catch { return null; }
  if (!value || value.kind !== 'contribute-acceptance-receipt') return null;
  if (Object.keys(value).sort().join(',') !== 'kind,receipt_id,receipt_sha256,receipt_size,report_sha256,report_size,run_id' || typeof value.run_id !== 'string' || typeof value.receipt_id !== 'string' || typeof value.receipt_sha256 !== 'string' || !/^[a-f0-9]{64}$/.test(value.receipt_sha256) || typeof value.report_sha256 !== 'string' || !/^[a-f0-9]{64}$/.test(value.report_sha256) || typeof value.receipt_size !== 'number' || !Number.isSafeInteger(value.receipt_size) || value.receipt_size < 1 || value.receipt_size > 4 * 1024 * 1024 || typeof value.report_size !== 'number' || !Number.isSafeInteger(value.report_size) || value.report_size < 1 || value.report_size > 4 * 1024 * 1024) reject('RECEIPT_RELEASE_INVALID', 'A creator receipt release has malformed bounded metadata.');
  return value as unknown as ReceiptReleaseMarker;
}
export async function listReceiptReleases(client: GitHubClient, repository: Repository, includeDrafts = false, runId?: string): Promise<Release[]> {
  safeRepository(repository.full_name); const found: Release[] = [];
  for (let page = 1; page <= 10; page++) {
    const rows = await client.raw('GET', `/repos/${repository.full_name}/releases?per_page=100&page=${page}`);
    if (!Array.isArray(rows) || rows.length > 100) reject('RELEASE_INDEX_INVALID', 'The creator release inventory is malformed.');
    for (const raw of rows) {
      const value = object(raw); if (!value || typeof value.id !== 'number' || !Number.isSafeInteger(value.id) || value.id < 1) reject('RELEASE_INDEX_INVALID', 'A creator release identity is invalid.');
      if (typeof value.tag_name !== 'string' || !value.tag_name.startsWith('contribute-receipt-') || !includeDrafts && value.draft !== false) continue;
      // The list response includes the release body. Audit every potentially relevant
      // correction while avoiding detail requests for unrelated runs on a mature project.
      if (runId && typeof value.body === 'string' && !value.tag_name.startsWith(`contribute-receipt-${runId}-`)) {
        const listed = receiptMarker({ body: value.body });
        if (!listed || listed.run_id !== runId) continue;
      }
      const release = includeDrafts ? await client.release(repository.full_name, value.id) : await client.publicRelease(repository.full_name, value.id); if (receiptMarker(release)) found.push(release);
    }
    if (rows.length < 100) return found;
  }
  reject('RELEASE_INDEX_LIMIT', 'The creator release inventory exceeds the supported bounded lookup.', 8);
}
/** Public records use existing auth for metadata and no credentials for bytes. Explicit legacy booleans keep their request semantics. */
export async function readReleaseRecord(client: GitHubClient, repository: Repository, release: Release, name: string, digest: string, size: number, access: 'public' | boolean = 'public'): Promise<{ bytes: Buffer; asset_id: number }> {
  const anonymous = access !== false;
  if (anonymous && (repository.private || release.draft || !release.published_at)) reject('RELEASE_UNPUBLISHED', 'The creator record is not publicly published.');
  if (access === 'public') {
    const current = await client.publicRelease(repository.full_name, release.id);
    if (current.tag_name !== release.tag_name || current.body !== release.body) reject('RELEASE_CHANGED', 'The published creator record changed during lookup.');
  }
  const assets = (access === 'public' ? await client.publicAssets(repository.full_name, release.id) : await client.listAssets(repository.full_name, release.id, anonymous)).filter(asset => asset.name === name);
  if (assets.length !== 1 || assets[0]!.size !== size || assets[0]!.state !== 'uploaded' || assets[0]!.digest !== null && assets[0]!.digest !== `sha256:${digest}`) reject('RECORD_ASSET_INVALID', 'The creator record asset is missing, ambiguous or changed.');
  const directory = await mkdtemp(join(tmpdir(), 'contribute-record-'));
  try {
    const path = join(directory, name), expected = { size_bytes: size, sha256: digest };
    if (access === 'public') await client.downloadPublicAsset(repository.full_name, release.id, assets[0]!.id, path, expected);
    else await client.downloadAsset(repository.full_name, assets[0]!.id, path, expected, { anonymous });
    return { bytes: await readBounded(path, size), asset_id: assets[0]!.id };
  }
  finally { await rm(directory, { recursive: true, force: true }); }
}
