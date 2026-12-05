import { ContributeError } from '../shared/errors.js';

const reserved = /^(con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i;
/** Portable wire path validation. Filesystem symlink checks are separately required at I/O. */
export function isSafeRelativePath(path: string): boolean {
  if (!path || path.length > 4096 || path !== path.normalize('NFC') || path.startsWith('/') || /[\\\x00-\x1f\x7f<>:"|?*]/u.test(path)) return false;
  return path.split('/').every(part => part.length > 0 && part.length <= 255 && part !== '.' && part !== '..' && !/[. ]$/.test(part) && !reserved.test(part));
}
export function assertSafeRelativePath(path: string): void {
  if (!isSafeRelativePath(path)) throw new ContributeError('UNSAFE_PATH', 'A path is not a portable relative file path.', 8, 'Use a relative path without traversal, reserved names or ambiguous characters.');
}
export function isSafeRelativePattern(path: string): boolean {
  return !/[\[\]{}!]/.test(path) && isSafeRelativePath(path.replaceAll('*', 'x').replaceAll('?', 'x'));
}
export function assertSafeRelativePattern(path: string): void {
  if (!isSafeRelativePattern(path)) throw new ContributeError('UNSAFE_PATH', 'A path pattern is unsafe.', 8, 'Use a relative path with only * or ? wildcards.');
}
export function assertUniquePaths(paths: readonly string[]): void {
  const seen = new Set<string>();
  for (const path of paths) {
    assertSafeRelativePath(path);
    const key = path.normalize('NFC').toLowerCase();
    if (seen.has(key)) throw new ContributeError('PATH_COLLISION', 'File paths collide after normalization or case folding.', 8, 'Give each file a distinct portable path.');
    seen.add(key);
  }
}
