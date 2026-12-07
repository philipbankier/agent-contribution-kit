// Explicit private oracle. Reads only the paths inventoried before reanalysis.
import { createHash } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { readFile, readdir, lstat, readlink } from 'node:fs/promises';
import { join } from 'node:path';
import assert from 'node:assert/strict';
const manifest = JSON.parse(await readFile(process.argv[2], 'utf8'));
async function walk(root, prefix = '') {
  const entries = [];
  for (const name of (await readdir(join(root, prefix))).sort()) {
    const path = prefix ? `${prefix}/${name}` : name, full = join(root, path), stat = await lstat(full);
    if (stat.isSymbolicLink()) entries.push({ path, symlink: await readlink(full) });
    else if (stat.isDirectory()) { entries.push({ path, directory: true }); entries.push(...await walk(root, path)); }
    else if (stat.isFile()) { const hash = createHash('sha256'); for await (const chunk of createReadStream(full)) hash.update(chunk); entries.push({ path, sha256: hash.digest('hex'), size_bytes: stat.size }); }
    else throw new Error('Unexpected special file');
  }
  return entries.sort((a, b) => a.path < b.path ? -1 : a.path > b.path ? 1 : 0);
}
assert.equal(manifest.schema_version, 1); assert.equal(manifest.roots.length, 2);
for (const root of manifest.roots) assert.deepEqual(await walk(root.root), root.entries);
if (process.argv[3]) {
  const report = JSON.parse(await readFile(join(process.argv[3], 'analysis.json'), 'utf8'));
  assert.equal(report.kind, 'private-codex-web-reanalysis-diagnostic');
  assert.equal(report.interpretation, 'codex-0.164.0-web-search-duplicate-id-v1');
  assert.equal(report.publication_eligible, false); assert.equal(report.natural_native_completion, false);
  for (const [name, expected] of [['historical-normalized.json', report.historical_normalized_sha256], ['derived-normalized.json', report.derived_normalized_sha256]]) assert.equal(createHash('sha256').update(await readFile(join(process.argv[3], name))).digest('hex'), expected);
  assert.equal(report.historical_collection.payload.normalized_sha256, report.historical_normalized_sha256);
  assert.equal(report.historical_collection.payload.required_gaps, report.historical_required_gaps.length);
  for (const file of report.original_files) {
    const root = manifest.roots.find(root => file.path.startsWith(root.root + '/')); assert(root);
    const entry = root.entries.find(entry => entry.path === file.path.slice(root.root.length + 1)); assert(entry);
    assert.equal(file.sha256, entry.sha256); assert.equal(file.size_bytes, entry.size_bytes);
  }
}
console.log('ORIGINAL HAND BYTES PRESERVED');
