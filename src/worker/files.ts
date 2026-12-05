import { lstat, mkdir, readdir, realpath, chmod } from 'node:fs/promises';
import { dirname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import { homedir } from 'node:os';
import { assertSafeRelativePath } from '../contracts/index.js';
import { hashFile, snapshotFile } from '../artifacts/index.js';
import { ContributeError } from '../shared/errors.js';
import { resolveWithin } from '../shared/io.js';
import type { WorkerFile, WorkspaceInput, WorkerLimits } from './types.js';

export function fail(code: string, message: string): never { throw new ContributeError(code, message, 8, 'Use the documented isolated worker configuration; do not fall back to host execution.'); }
export function within(path: string, root: string): boolean { const rel = relative(root, path); return rel === '' || rel !== '..' && !rel.startsWith(`..${sep}`) && !isAbsolute(rel); }
/** Require a canonical path with regular directory ancestors, not a redirected mount source. */
export async function regularPath(path: string, directory?: boolean): Promise<string> {
  if (typeof path !== 'string' || !isAbsolute(path) || path.includes('\0') || resolve(path) !== path || await realpath(path) !== path) fail('WORKER_PATH', 'A worker host path is not canonical or crosses a symbolic link.');
  const actual = await resolveWithin('/', path.slice(1)), info = await lstat(actual);
  if (directory === true ? !info.isDirectory() : !info.isFile() && !info.isDirectory()) fail('WORKER_PATH', 'Worker paths must identify regular files or directories.');
  return actual;
}
const privateComponents = new Set(['.ssh', '.aws', '.azure', '.gnupg', '.config', '.codex', '.claude', '.gemini', '.kube', '.docker', '.git', '.env', '.git-credentials', 'credentials', 'oauth_creds.json']);
const broadHostRoots = new Set(['/', '/home', '/root', '/usr', '/etc', '/var', '/tmp', '/mnt', '/media', '/srv', '/opt']);
export function credentialPath(path: string): boolean {
  const home = resolve(homedir());
  return broadHostRoots.has(path) || /^\/home\/[^/]+$/.test(path) || within(home, path) || path.split('/').some(component => privateComponents.has(component)) || /\/(?:\.config\/)?(?:gh|gcloud)(?:\/|$)/.test(path) || /^\/(?:proc|sys|dev|run|var\/run)(?:\/|$)/.test(path);
}
export interface TreeFacts { files: WorkerFile[]; bytes: number; entries: number }
/** Symlinks resolve in the sandbox, but forwarding host sockets/devices is never allowed. */
export async function inspectRuntime(root: string): Promise<void> {
  let entries = 0;
  async function visit(path: string): Promise<void> {
    const stat = await lstat(path);
    if (++entries > 1_000_000) fail('WORKER_RUNTIME_LIMIT', 'The selected runtime is too large to inspect.');
    if (stat.isSymbolicLink()) return;
    if (stat.isDirectory()) { for (const name of await readdir(path)) await visit(join(path, name)); }
    else if (!stat.isFile()) fail('WORKER_RUNTIME_SPECIAL_FILE', 'Runtime mounts cannot forward sockets, devices or other special files.');
  }
  await visit(root);
}
/** No links, devices, sockets or FIFOs; final hashing occurs only after all worker processes stop. */
export async function inspectTree(root: string, limits: Pick<WorkerLimits, 'writable_bytes' | 'writable_entries' | 'file_bytes'>, hashes: boolean): Promise<TreeFacts> {
  await regularPath(root, true); const result: TreeFacts = { files: [], bytes: 0, entries: 0 };
  async function visit(prefix: string): Promise<void> {
    const path = prefix ? await resolveWithin(root, prefix) : root;
    for (const name of (await readdir(path)).sort()) {
      const entry = prefix ? `${prefix}/${name}` : name; assertSafeRelativePath(entry);
      if (++result.entries > limits.writable_entries) fail('WORKER_STORAGE_LIMIT', 'The disposable worker exceeded its entry ceiling.');
      const source = await resolveWithin(root, entry), stat = await lstat(source);
      if (stat.isDirectory()) await visit(entry);
      else if (stat.isFile()) {
        result.bytes += stat.size;
        if (!Number.isSafeInteger(result.bytes) || result.bytes > limits.writable_bytes || stat.size > limits.file_bytes) fail('WORKER_STORAGE_LIMIT', 'The disposable worker exceeded its storage ceiling.');
        if (hashes) { const digest = await hashFile(source, { maxBytes: limits.file_bytes, expectedSizeBytes: stat.size }); result.files.push({ path: entry, size_bytes: digest.size_bytes, sha256: digest.sha256 }); }
      } else fail('WORKER_SPECIAL_FILE', 'The disposable worker produced a link or special file.');
    }
  }
  await visit(''); return result;
}
export async function copyInputs(inputs: readonly WorkspaceInput[], work: string, limits: WorkerLimits): Promise<void> {
  if (inputs.length > 64) fail('WORKER_INPUT_LIMIT', 'Too many worker input selections.');
  const targets: string[] = []; let entries = 0, bytes = 0;
  for (const input of inputs) {
    assertSafeRelativePath(input.target); const target = join(work, input.target);
    if (targets.some(other => within(target, other) || within(other, target))) fail('WORKER_INPUT_COLLISION', 'Worker input selections overlap.'); targets.push(target);
    const source = await regularPath(input.source);
    if (credentialPath(source)) fail('WORKER_CREDENTIAL_PATH', 'An account directory cannot be copied into a worker.');
    async function copy(from: string, to: string): Promise<void> {
      if (credentialPath(from)) fail('WORKER_CREDENTIAL_PATH', 'A selected input contains account configuration or credential paths.');
      const stat = await lstat(from);
      if (++entries > limits.writable_entries) fail('WORKER_STORAGE_LIMIT', 'Worker input entries exceed the declared ceiling.');
      if (stat.isDirectory()) {
        await mkdir(to, { recursive: false, mode: 0o700 });
        for (const name of (await readdir(from)).sort()) { assertSafeRelativePath(name); await copy(await resolveWithin(from, name), join(to, name)); }
      } else if (stat.isFile()) {
        bytes += stat.size;
        if (bytes > limits.writable_bytes || stat.size > limits.file_bytes) fail('WORKER_STORAGE_LIMIT', 'Worker input bytes exceed the declared ceiling.');
        await snapshotFile(from, to, { maxBytes: limits.file_bytes, expectedSizeBytes: stat.size }); await chmod(to, stat.mode & 0o111 ? 0o700 : 0o600);
      } else fail('WORKER_SPECIAL_FILE', 'Worker inputs must be regular data files and directories.');
    }
    await mkdir(dirname(target), { recursive: true, mode: 0o700 }); await copy(source, target);
  }
}
