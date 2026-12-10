import { sha256Bytes, recordDigest } from '../contracts/index.js';
import type { SubmissionV1 } from '../contracts/types.js';
import type { LocalArtifactInput, Repository } from '../github/types.js';
import { contributionPullRequest, packageIdentity, remotePartName } from '../github/staging.js';
import { ContributeError } from './errors.js';
import { readBounded } from './io.js';

export async function readContributorNote(path?: string): Promise<string | undefined> {
  if (!path) return undefined;
  const bytes = await readBounded(path, 64 * 1024);
  const note = bytes.toString('utf8');
  if (!Buffer.from(note).equals(bytes) || note.includes('\0'))
    throw new ContributeError('INVALID_NOTE', 'The contributor note must be plain UTF-8 text.', 2, 'Save a plain-text note and review it again.');
  return note;
}

/** Public data only. GitHub assigns numeric asset IDs when the reviewed bytes are staged. */
export function publicationPreview(repository: Repository, donorId: number, header: Omit<SubmissionV1, 'artifacts'>, artifacts: LocalArtifactInput[], note?: string) {
  const run = header.run_id;
  const packageHash = packageIdentity(run, artifacts);
  const fork = `${header.contributor}/${repository.name}`;
  const files = artifacts.map(a => ({
    id: a.id, role: a.role, name: a.name, media_type: a.media_type, size_bytes: a.size_bytes, sha256: a.sha256,
    parts: a.parts.map(p => ({ index: p.index, size_bytes: p.size_bytes, sha256: p.sha256,
      donor_name: remotePartName(a.id, p.index, p.sha256), creator_name: `${a.id}-${p.index}-${p.sha256}.bin` }))
  }));
  const review = {
    repository: repository.full_name, repository_id: repository.id, base_branch: repository.default_branch,
    donor_id: donorId, donor_fork: fork, donor_branch: `contributions/${run}`, donor_release_tag: `contribute-${run}-${packageHash.slice(0, 16)}`,
    donor_release_index: 'artifact-index.json', manifest_path: `submissions/${run}/submission.json`,
    manifest_fields_before_staging: header, artifact_bytes: artifacts.reduce((n, a) => n + a.size_bytes, 0),
    package_sha256: packageHash, artifacts: files, pull_request: contributionPullRequest(header),
    contributor_note: note === undefined ? null : { path: `submissions/${run}/note.txt`, bytes: Buffer.byteLength(note), sha256: sha256Bytes(note), text: note },
    creator_artifact_release: `contribute-artifacts-${run}-<submission SHA-256>`, creator_index: 'index.json',
    creator_receipt_release: `contribute-receipt-${run}-<receipt ID>`, creator_records: ['receipt.json', 'report.json']
  };
  return { ...review, review_sha256: recordDigest(review) };
}
