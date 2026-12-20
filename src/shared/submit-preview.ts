import { sha256Bytes, recordDigest } from '../contracts/index.js';
import type { Submission, EvidenceAssessment } from '../contracts/types.js';
import type { LocalArtifactInput, Repository } from '../github/types.js';
import { contributionPullRequest, packageIdentity, remotePartName } from '../github/staging.js';
import { ContributeError } from './errors.js';
import { readBounded } from './io.js';
import { noReplyIdentity } from '../github/identity.js';

export async function readContributorNote(path?: string): Promise<string | undefined> {
  if (!path) return undefined;
  const bytes = await readBounded(path, 64 * 1024);
  const note = bytes.toString('utf8');
  if (!Buffer.from(note).equals(bytes) || note.includes('\0'))
    throw new ContributeError('INVALID_NOTE', 'The contributor note must be plain UTF-8 text.', 2, 'Save a plain-text note and review it again.');
  return note;
}

/** Public data only. GitHub assigns numeric asset IDs when the reviewed bytes are staged. */
export function publicationPreview(repository: Repository, donorId: number, header: Omit<Submission, 'artifacts'>, artifacts: LocalArtifactInput[], note?: string, assessment?: Pick<EvidenceAssessment, 'evidence_policy' | 'evidence_coverage' | 'limitations' | 'admission'>) {
  const run = header.run_id;
  const packageHash = packageIdentity(run, artifacts);
  const fork = `${header.contributor}/${repository.name}`;
  const identity = noReplyIdentity({ id: donorId, login: header.contributor });
  const files = artifacts.map(a => ({
    id: a.id, role: a.role, name: a.name, media_type: a.media_type, size_bytes: a.size_bytes, sha256: a.sha256,
    parts: (a.size_bytes === 0 ? [] : a.parts).map(p => ({ index: p.index, size_bytes: p.size_bytes, sha256: p.sha256,
      donor_name: remotePartName(a.id, p.index, p.sha256), creator_name: `${a.id}-${p.index}-${p.sha256}.bin` }))
  }));
  const review = {
    ...(assessment ? { admission: assessment.admission, evidence_policy: assessment.evidence_policy, evidence_coverage: assessment.evidence_coverage, limitations: assessment.limitations } : {}),
    repository: repository.full_name, repository_id: repository.id, base_branch: repository.default_branch,
    commit_identity: { author: identity, committer: identity },
    donor_id: donorId, submission_route: repository.owner.id === donorId ? 'owner_branch' : 'fork', donor_fork: fork, donor_branch: `contributions/${run}`, donor_release_tag: `contribute-${run}-${packageHash.slice(0, 16)}`,
    donor_release_index: 'artifact-index.json', manifest_path: `submissions/${run}/submission.json`,
    manifest_fields_before_staging: header, artifact_bytes: artifacts.reduce((n, a) => n + a.size_bytes, 0),
    package_sha256: packageHash, artifacts: files, pull_request: contributionPullRequest(header),
    contributor_note: note === undefined ? null : { path: `submissions/${run}/note.txt`, bytes: Buffer.byteLength(note), sha256: sha256Bytes(note), text: note },
    creator_artifact_release: `contribute-artifacts-${run}-<submission SHA-256>`, creator_index: 'index.json',
    creator_receipt_release: `contribute-receipt-${run}-<receipt ID>`, creator_records: ['receipt.json', 'report.json']
  };
  return { ...review, review_sha256: recordDigest(review) };
}
