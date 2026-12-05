import { mkdir, mkdtemp } from 'node:fs/promises';
import { homedir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { parseRecord, recordDigest, sha256Bytes } from '../contracts/index.js';
import type { ProjectV1, TaskV1 } from '../contracts/types.js';
import { GitHubClient, GitHubRestApi } from '../github/index.js';
import { readBounded, resolveWithin, writeAtomic } from './io.js';
import { ContributeError } from './errors.js';

export interface SelectedTask { project: ProjectV1; task: TaskV1; projectDirectory: string; taskDirectory: string; sourceRevision: string | null }
export function taskSelection(value: string): { id: string; revision: string } {
  const match = /^([a-z0-9]+(?:[-_][a-z0-9]+)*)@([a-z0-9][a-z0-9._-]{0,127})$/.exec(value);
  if (!match || match[2]!.includes('..')) throw new ContributeError('TASK_SELECTION_INVALID', 'Select a specific published task revision.', 2, 'Use --task task-id@revision.');
  return { id: match[1]!, revision: match[2]! };
}
/** Remote configuration is fetched as bounded Git data; no repository code or hooks are executed. */
export async function loadSelectedTask(projectInput: string, selection: string, client = new GitHubClient(new GitHubRestApi())): Promise<SelectedTask> {
  const { id, revision } = taskSelection(selection), taskRelative = `tasks/${id}/${revision}`;
  let projectDirectory: string, sourceRevision: string | null = null;
  if (/^https?:/i.test(projectInput)) {
    const url = new URL(projectInput), match = /^\/([A-Za-z0-9-]+)\/([A-Za-z0-9._-]+?)(?:\.git)?\/?$/.exec(url.pathname);
    if (url.protocol !== 'https:' || url.hostname !== 'github.com' || url.port || url.username || url.password || url.search || url.hash || !match) throw new ContributeError('PROJECT_URL_UNSUPPORTED', 'Use a public GitHub repository URL or a local project directory.', 2, 'Copy the project repository URL from its join page.');
    const repository = await client.repository(`${match[1]}/${match[2]}`);
    if (repository.private) throw new ContributeError('PUBLIC_PROJECT_REQUIRED', 'V1 contributions require a public project.', 3, 'Choose a published contribution project.');
    sourceRevision = await client.branchHead(repository.full_name, repository.default_branch);
    const projectBytes = await client.readFileAt(repository.full_name, sourceRevision, 'project.json', 1024 * 1024);
    const project = parseRecord('project', projectBytes);
    if (project.repository.toLowerCase() !== repository.full_name.toLowerCase()) throw new ContributeError('PROJECT_REPOSITORY_MISMATCH', 'The project names another repository.', 8, 'Use the creator’s published project.');
    const taskBytes = await client.readFileAt(repository.full_name, sourceRevision, `${taskRelative}/task.json`, 1024 * 1024);
    const task = parseRecord('task', taskBytes, { limits: project.limits });
    const cache = join(homedir(), '.local/share/agent-contribution-kit/projects'); await mkdir(cache, { recursive: true, mode: 0o700 });
    projectDirectory = await mkdtemp(join(cache, `${repository.id}-${sourceRevision.slice(0, 12)}-`));
    await writeAtomic(join(projectDirectory, 'project.json'), projectBytes);
    const taskDirectory = join(projectDirectory, taskRelative); await mkdir(taskDirectory, { recursive: true, mode: 0o700 }); await writeAtomic(join(taskDirectory, 'task.json'), taskBytes);
    for (const material of [task.seed, ...task.instructions.skills, ...task.instructions.scoped_files]) {
      const bytes = await client.readFileAt(repository.full_name, sourceRevision, `${taskRelative}/${material.path}`, 16 * 1024 * 1024);
      if (sha256Bytes(bytes) !== material.sha256) throw new ContributeError('INSTRUCTION_HASH_MISMATCH', 'The published instruction bytes differ from the task.', 8, 'Ask the creator to publish a consistent task revision.');
      const destination = await resolveWithin(taskDirectory, material.path, true); await mkdir(dirname(destination), { recursive: true, mode: 0o700 }); await writeAtomic(destination, bytes);
    }
    await writeAtomic(join(projectDirectory, 'source.json'), JSON.stringify({ repository_id: repository.id, repository: repository.full_name, revision: sourceRevision, project_sha256: recordDigest(project) }));
  } else projectDirectory = resolve(projectInput);
  const project = parseRecord('project', await readBounded(await resolveWithin(projectDirectory, 'project.json'), 1024 * 1024));
  const taskDirectory = await resolveWithin(projectDirectory, taskRelative);
  const task = parseRecord('task', await readBounded(await resolveWithin(taskDirectory, 'task.json'), 1024 * 1024), { limits: project.limits });
  if (task.id !== id || task.revision !== revision || !project.tasks.includes(`${taskRelative}/task.json`)) throw new ContributeError('TASK_NOT_PUBLISHED', 'This exact task revision is not listed in the project.', 3, 'Choose a task revision from the project’s join page.');
  return { project, task, projectDirectory, taskDirectory, sourceRevision };
}
