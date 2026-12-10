import { join, resolve } from 'node:path';
import { realpath } from 'node:fs/promises';
import { canonicalJson, parseJsonStrict, assertRecord, recordDigest } from '../contracts/index.js';
import { readBounded, withFileLock, writeAtomic } from '../shared/io.js';
import { ContributeError } from '../shared/errors.js';
import type { RunState } from './types.js';

export async function getRun(runDirectory: string): Promise<RunState> {
  const directory = await realpath(runDirectory);
  const value = parseJsonStrict(await readBounded(join(directory, 'run.json'), 16 * 1024 * 1024), { maxBytes: 16 * 1024 * 1024 });
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new ContributeError('INVALID_RUN_STATE', 'Run state is malformed.', 6, 'Preserve the run files for diagnosis.');
  const run = value as unknown as RunState;
  if (run.schema_version !== 1 || typeof run.run_id !== 'string' || !/^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/.test(run.run_id) || typeof run.run_directory !== 'string' || resolve(run.run_directory) !== directory || !Array.isArray(run.segments) || !Array.isArray(run.sealed_files) || !Number.isSafeInteger(run.revision) || typeof run.control_nonce !== 'string' || !run.control_nonce || !['preparing', 'ready', 'running', 'stopped', 'packaged', 'submitted', 'blocked', 'interrupted'].includes(run.lifecycle)) throw new ContributeError('INVALID_RUN_STATE', 'Run state identity or lifecycle is inconsistent.', 6, 'Preserve the run files for diagnosis.');
  const identity = parseJsonStrict(await readBounded(join(directory, 'identity.json'), 16 * 1024 * 1024), { maxBytes: 16 * 1024 * 1024 });
  if (recordDigest(identity) !== recordDigest(runIdentity(run))) throw new ContributeError('RUN_IDENTITY_CHANGED', 'Immutable local run paths or starting conditions changed.', 6, 'Preserve the original run identity; begin a new trial for changed starting conditions.');
  assertRecord('task', run.task, { limits: run.limits }); assertRecord('execution-declaration', run.execution_declaration);
  if (recordDigest(run.task) !== run.task_sha256 || recordDigest(run.execution_declaration) !== run.execution_declaration_sha256 || run.execution_declaration.task_definition_sha256 !== run.task_sha256 || canonicalJson(run.execution_declaration.selected_configuration) !== canonicalJson(run.configuration)) throw new ContributeError('RUN_DECLARATION_CHANGED', 'The sealed run declaration or task changed.', 6, 'Begin a new trial; keep this record as incomplete evidence.');
  return run;
}
export async function updateRun(runDirectory: string, mutate: (run: RunState) => void | Promise<void>): Promise<RunState> {
  return withFileLock(join(runDirectory, '.state.lock'), async () => {
    const run = await getRun(runDirectory); await mutate(run); run.revision++; run.updated_at = new Date().toISOString();
    await writeAtomic(join(runDirectory, 'run.json'), canonicalJson(run)); return run;
  });
}
export async function verifySealedDefinitions(run: RunState): Promise<void> {
  const task = parseJsonStrict(await readBounded(join(run.run_directory, 'task.json'), 16 * 1024 * 1024), { maxBytes: 16 * 1024 * 1024 });
  const declaration = parseJsonStrict(await readBounded(join(run.run_directory, 'declaration.json'), 1024 * 1024));
  if (recordDigest(task) !== run.task_sha256 || recordDigest(declaration) !== run.execution_declaration_sha256) throw new ContributeError('RUN_DECLARATION_CHANGED', 'The immutable definition copies no longer match the run.', 6, 'Preserve the originals and begin a new trial.');
}

export function runIdentity(run: RunState) { return { schema_version: 1, run_id: run.run_id, ...(run.profile_directory ? { profile_directory: run.profile_directory } : {}), created_at: run.created_at, project_directory: run.project_directory, task_directory: run.task_directory, run_directory: run.run_directory, workspace: run.workspace, limits: run.limits, task_sha256: run.task_sha256, seed_sha256: run.seed_sha256, input_paths: run.input_paths, prepared_files: run.prepared_files, ...(run.workspace_snapshot ? { workspace_snapshot: run.workspace_snapshot } : {}), capabilities: run.capabilities, configuration: run.configuration, access_mode: run.access_mode, execution_declaration_sha256: run.execution_declaration_sha256, control_nonce: run.control_nonce }; }
