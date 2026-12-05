import { posix } from 'node:path';
import { parseRecord, recordDigest, sha256Bytes } from '../contracts/index.js';
import type { ProjectV1, SubmissionV1, TaskV1 } from '../contracts/types.js';
import type { GitHubClient } from '../github/client.js';
import { reject } from './shared.js';
import { VALIDATOR_VERSION, type TrustedDefinitions } from './types.js';
export function rulesDigest(project: ProjectV1, task: TaskV1): string { return recordDigest({ validator_version: VALIDATOR_VERSION, project, task }); }
export async function loadDefinitions(client: GitHubClient, repository: string, base: string, submission: SubmissionV1): Promise<TrustedDefinitions> {
  const project = parseRecord('project', await client.readFileAt(repository, base, 'project.json', 1024 * 1024));
  if (project.repository.toLowerCase() !== repository.toLowerCase() || project.id !== submission.project_id) reject('PROJECT_MISMATCH', 'The submission does not belong to the trusted creator project.');
  const standard = `tasks/${submission.task_id}/${submission.task_revision}/task.json`;
  const candidates = project.tasks.includes(standard) ? [standard] : project.tasks;
  let chosen: { task: TaskV1; path: string } | null = null, bytes = 0;
  for (const path of candidates) {
    const raw = await client.readFileAt(repository, base, path, 1024 * 1024); bytes += raw.length;
    if (bytes > 16 * 1024 * 1024) reject('TASK_INDEX_LIMIT', 'The trusted task index exceeds its bounded lookup size.', 8);
    const task = parseRecord('task', raw, { limits: project.limits });
    if (task.id === submission.task_id && task.revision === submission.task_revision) { if (chosen) reject('TASK_AMBIGUOUS', 'The trusted task identity is ambiguous.'); chosen = { task, path }; }
  }
  if (!chosen) reject('TASK_NOT_FOUND', 'The submitted task revision is not published in the trusted project.');
  const seed = await client.readFileAt(repository, base, posix.join(posix.dirname(chosen.path), chosen.task.seed.path), 16 * 1024 * 1024);
  if (sha256Bytes(seed) !== chosen.task.seed.sha256) reject('TRUSTED_SEED_MISMATCH', 'The creator seed bytes do not match the trusted task digest.');
  for (const input of [...chosen.task.instructions.skills, ...chosen.task.instructions.scoped_files]) if (sha256Bytes(await client.readFileAt(repository, base, posix.join(posix.dirname(chosen.path), input.path), 16 * 1024 * 1024)) !== input.sha256) reject('TRUSTED_INSTRUCTION_MISMATCH', 'A creator skill or scoped instruction differs from its pinned bytes.');
  return { project, task: chosen.task, task_path: chosen.path, seed, rules_sha256: rulesDigest(project, chosen.task) };
}
