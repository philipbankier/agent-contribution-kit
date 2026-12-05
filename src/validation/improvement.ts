import { lstat, readdir } from 'node:fs/promises';
import { join } from 'node:path';
import { assertRecord, assertSafeRelativePath } from '../contracts/index.js';
import type { ChangeManifestV1, TaskV1 } from '../contracts/types.js';
import { hashFile } from '../artifacts/index.js';
import { resolveWithin } from '../shared/io.js';
import { reject } from './shared.js';
export function matchesAllowed(path: string, pattern: string): boolean {
  const parts = pattern.split('/'); let expression = '^';
  for (const [index, part] of parts.entries()) {
    if (part === '**') expression += index === parts.length - 1 ? '.*' : '(?:[^/]+/)*';
    else { expression += part.split('').map(character => character === '*' ? '[^/]*' : character === '?' ? '[^/]' : character.replace(/[\\^$.*+?()[\]{}|]/g, '\\$&')).join(''); if (index < parts.length - 1) expression += '/'; }
  }
  return new RegExp(`${expression}$`).test(path);
}
export function validateChangeManifest(task: TaskV1, manifest: ChangeManifestV1): void {
  assertRecord('change-manifest', manifest);
  if (task.kind !== 'improvement' || !task.improvement || manifest.target_id !== task.improvement.target_id || manifest.baseline_sha256 !== task.improvement.baseline_sha256 || !manifest.operations.length) reject('IMPROVEMENT_IDENTITY', 'The change manifest does not target this approved baseline.');
  const baseline = new Map(task.improvement.baseline_files.map(file => [file.path, file.sha256]));
  for (const operation of manifest.operations) {
    assertSafeRelativePath(operation.path);
    if (!task.improvement.allowed_paths.some(pattern => matchesAllowed(operation.path, pattern))) reject('IMPROVEMENT_PATH', 'A proposed change is outside the creator target allowlist.');
    if (operation.operation === 'add' ? baseline.has(operation.path) : baseline.get(operation.path) !== operation.before_sha256) reject('BASELINE_CONFLICT', 'A proposed before-hash differs from the published baseline.', 7);
  }
}
export async function validateCandidateFiles(task: TaskV1, manifest: ChangeManifestV1, directory: string, baselineRoot?: string): Promise<void> {
  validateChangeManifest(task, manifest); const expected = new Set(manifest.operations.flatMap(operation => operation.operation === 'delete' ? [] : [operation.candidate_file]));
  const actual: string[] = [];
  const pending = [{ path: directory, prefix: '' }]; let entries = 0;
  while (pending.length) {
    const { path, prefix } = pending.pop()!;
    for (const entry of await readdir(path, { withFileTypes: true })) {
      const name = prefix ? `${prefix}/${entry.name}` : entry.name; assertSafeRelativePath(name);
      if (++entries > 100_000 || name.split('/').length > 64) reject('CANDIDATE_LIMIT', 'The candidate contains too many entries or nesting levels.', 8);
      if (entry.isDirectory()) pending.push({ path: join(path, entry.name), prefix: name });
      else if (entry.isFile()) actual.push(name); else reject('UNSAFE_CANDIDATE', 'The candidate contains a symlink or special file.', 8);
      if (actual.length > 100_000) reject('CANDIDATE_LIMIT', 'The candidate contains too many entries.', 8);
    }
  }
  if (actual.length !== expected.size || actual.some(path => !expected.has(path))) reject('UNDECLARED_CANDIDATE_FILE', 'The candidate archive contains undeclared or missing replacement files.');
  for (const operation of manifest.operations) {
    if (operation.operation !== 'delete') await hashFile(await resolveWithin(directory, operation.candidate_file), { expectedSha256: operation.after_sha256 });
    if (baselineRoot) {
      const path = await resolveWithin(baselineRoot, operation.path, operation.operation === 'add');
      if (operation.operation === 'add') { try { await lstat(path); reject('BASELINE_CONFLICT', 'An added file already exists in the source baseline.', 7); } catch (error) { if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error; } }
      else await hashFile(path, { expectedSha256: operation.before_sha256 });
    }
  }
}
