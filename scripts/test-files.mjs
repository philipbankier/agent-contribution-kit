import { readdirSync, existsSync } from 'node:fs';
import { join, relative } from 'node:path';

export function selectTestFiles(root, suite) {
  function walk(directory) {
    if (!existsSync(directory)) return [];
    return readdirSync(directory, { withFileTypes: true }).flatMap(entry => entry.isDirectory() ? walk(join(directory, entry.name)) : [join(directory, entry.name)]);
  }
  const compiled = join(root, 'dist/tests');
  return walk(compiled).filter(path => {
    if (!path.endsWith('.test.js')) return false;
    const r = relative(compiled, path).replaceAll('\\', '/');
    if (!existsSync(join(root, 'tests', r.replace(/\.js$/, '.ts')))) return false;
    return suite === 'unit' ? !r.startsWith('integration/') && !r.startsWith('acceptance/live/') && !r.startsWith('worker/live/') : r.startsWith(`${suite}/`);
  });
}
