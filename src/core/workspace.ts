import { lstat, readdir, realpath } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { canonicalJson, parseJsonStrict, recordDigest, assertSafeRelativePath } from '../contracts/index.js';
import { readBounded, resolveWithin } from '../shared/io.js';
import { ContributeError } from '../shared/errors.js';
import { hashFile } from './files.js';
import type { RunState } from './types.js';

interface WorkspaceFile { path: string; sha256: string; size_bytes: number; executable: number }
export interface WorkspaceInventory { schema_version: 1; implementation_id: string; files: WorkspaceFile[]; total_bytes: number }
const MAX_FILES = 200_000;
const MAX_INVENTORY_BYTES = 128 * 1024 * 1024;
function changed(): never { throw new ContributeError('WORKSPACE_CHANGED', 'The prepared workspace differs from its sealed starting inventory.', 7, 'Prepare a new untouched workspace before starting the trial.'); }

/** Records every regular file, including hidden files; symlinks and special files are never accepted. */
export async function snapshotWorkspace(directory: string, implementationId: string): Promise<WorkspaceInventory> {
  if (!/^[a-z0-9]+(?:[-_][a-z0-9]+)*$/.test(implementationId) || implementationId.length > 128) throw new ContributeError('PREPARATION_ID_INVALID', 'The installed workspace preparation has no supported identity.', 8, 'Use an installed preparation implementation.');
  const root = await realpath(directory);
  if (root !== resolve(directory) || !(await lstat(directory)).isDirectory()) changed();
  const files: WorkspaceFile[] = []; let total = 0, entries = 0;
  async function visit(path: string): Promise<void> {
    const names = await readdir(join(root, path)); names.sort((a, b) => Buffer.compare(Buffer.from(a), Buffer.from(b)));
    for (const name of names) {
      if (++entries > MAX_FILES) throw new ContributeError('WORKSPACE_FILE_LIMIT', 'Prepared workspace exceeds the bounded entry inventory.', 8, 'Use a smaller published input set.');
      const relative = path ? `${path}/${name}` : name; assertSafeRelativePath(relative);
      const full = await resolveWithin(root, relative), stat = await lstat(full);
      if (stat.isDirectory()) await visit(relative);
      else if (stat.isFile()) {
        const digest = await hashFile(full); total += digest.size_bytes; if (!Number.isSafeInteger(total)) changed();
        files.push({ path: relative, ...digest, executable: stat.mode & 0o111 });
      } else changed();
    }
  }
  await visit('');
  return { schema_version: 1, implementation_id: implementationId, files, total_bytes: total };
}

export async function verifyPreparedWorkspace(run: RunState): Promise<void> {
  if (!run.workspace_snapshot) {
    for (const file of run.prepared_files) {
      const actual = await hashFile(await resolveWithin(run.workspace, file.path), file.size_bytes);
      if (actual.sha256 !== file.sha256 || actual.size_bytes !== file.size_bytes) changed();
    }
    return;
  }
  const snapshot = run.workspace_snapshot;
  if (snapshot.inventory_path !== 'private/workspace-inventory.json') changed();
  const bytes = await readBounded(await resolveWithin(run.run_directory, snapshot.inventory_path), MAX_INVENTORY_BYTES);
  const inventory = parseJsonStrict(bytes, { maxBytes: MAX_INVENTORY_BYTES, maxNodes: 2_000_000, maxDepth: 8 }) as unknown as WorkspaceInventory;
  if (recordDigest(inventory) !== snapshot.sha256 || inventory.schema_version !== 1 || inventory.implementation_id !== snapshot.implementation_id || !Array.isArray(inventory.files) || inventory.files.length !== snapshot.file_count || inventory.total_bytes !== snapshot.total_bytes) changed();
  const actual = await snapshotWorkspace(run.workspace, snapshot.implementation_id);
  if (canonicalJson(actual) !== canonicalJson(inventory)) changed();
}
