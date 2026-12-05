import { mkdir, mkdtemp, rm, statfs, rename } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import type { ArtifactV1, Limits } from '../contracts/types.js';
import type { GitHubClient } from '../github/client.js';
import { downloadArtifactPart } from '../github/download.js';
import { hashFile, reassembleParts } from '../artifacts/index.js';
import type { LocalPart } from '../artifacts/types.js';
import { assertRecord } from '../contracts/index.js';
import { reject } from './shared.js';
import type { VerifiedArtifact } from './types.js';
export async function validationDirectory(parent = tmpdir()): Promise<string> { await mkdir(parent, { recursive: true, mode: 0o700 }); return mkdtemp(join(parent, 'contribute-validation-')); }
export async function downloadArtifact(client: GitHubClient, artifact: ArtifactV1, destination: string, limits: Limits): Promise<VerifiedArtifact> {
  assertRecord('artifact', artifact, { limits });
  await mkdir(destination, { recursive: true, mode: 0o700 });
  const parts: LocalPart[] = [];
  for (const part of artifact.parts) {
    const name = `part-${part.index}.bin`, path = join(destination, name);
    // Every invocation verifies the current remote membership and bytes. A local cache is not custody proof.
    const temporary = await mkdtemp(join(destination, 'readback-'));
    try {
      const downloaded = join(temporary, 'part.bin'); await downloadArtifactPart(client, part, downloaded, { anonymous: true });
      try { await hashFile(path, { expectedSha256: part.sha256, expectedSizeBytes: part.size_bytes, maxBytes: limits.part_size_bytes }); }
      catch (error) { if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error; await rename(downloaded, path); }
    } finally { await rm(temporary, { recursive: true, force: true }); }
    parts.push({ ...part, name, path });
  }
  const path = join(destination, 'artifact.bin');
  try { const facts = await hashFile(path, { expectedSha256: artifact.sha256, expectedSizeBytes: artifact.size_bytes, maxBytes: limits.artifact_total_bytes }); return { ...facts, artifact }; }
  catch (error) { if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error; }
  const result = await reassembleParts({ size_bytes: artifact.size_bytes, sha256: artifact.sha256, parts }, path, { maxBytes: limits.artifact_total_bytes });
  return { ...result, artifact };
}
export async function downloadArtifacts(client: GitHubClient, artifacts: ArtifactV1[], directory: string, limits: Limits): Promise<VerifiedArtifact[]> {
  const total = artifacts.reduce((sum, artifact) => sum + artifact.size_bytes, 0);
  if (artifacts.length > limits.artifact_count || artifacts.reduce((sum, artifact) => sum + artifact.parts.length, 0) > limits.part_count || !Number.isSafeInteger(total) || total > limits.artifact_total_bytes) reject('ARTIFACT_BUDGET', 'The complete submitted artifact bundle exceeds trusted limits.', 8);
  const disk = await statfs(directory); if (Number(disk.bavail) * Number(disk.bsize) < total * 2 + 64 * 1024 * 1024) reject('VALIDATION_DISK', 'Insufficient temporary space to verify the submitted bytes.', 8);
  const result: VerifiedArtifact[] = [];
  for (const artifact of artifacts) result.push(await downloadArtifact(client, artifact, join(directory, artifact.id), limits));
  return result;
}
export async function removeValidationDirectory(directory: string): Promise<void> { await rm(directory, { recursive: true, force: true }); }
