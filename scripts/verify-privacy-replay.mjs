/**
 * Local regression check for an existing reviewed Codex incident. Requires the
 * actual seal and two bound packages. No transcript fixtures, inference or GitHub.
 * Run after npm run build. The fresh export stays in the private output folder.
 */
import assert from 'node:assert/strict';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { getRun } from '../dist/src/core/state.js';
import { reviewPrivacy, readRedactionRules, assertPublicationPrivacy } from '../dist/src/evidence/privacy-review.js';
import { packageRun, readLocalPackage, validateLocalPackage } from '../dist/src/shared/package.js';
import { inspectCodexPrompt } from '../dist/src/clients/codex-skills.js';
import { readNdjson } from '../dist/src/evidence/ndjson.js';
import { resolveWithin } from '../dist/src/shared/io.js';

const { values } = parseArgs({ options: {
  run: { type:'string' }, rejected: { type:'string' }, reviewed: { type:'string' }, out: { type:'string' },
} });
if (!values.run || !values.rejected || !values.reviewed || !values.out) {
  throw new Error('Supply --run, --rejected, --reviewed and a new private --out directory.');
}
process.umask(0o077);
const run = await getRun(resolve(values.run));
assert.equal(run.capabilities.client, 'codex');
assert.ok(run.sealed_at);
const unsafe = await readLocalPackage(resolve(values.rejected));
const approved = await readLocalPackage(resolve(values.reviewed));
for (const bundle of [unsafe, approved]) {
  assert.equal(bundle.run_id, run.run_id);
  assert.equal(bundle.run_directory, run.run_directory);
}
const out = resolve(values.out);
await mkdir(out, { mode:0o700 });
const proposed = join(out, 'private-rules.json');
const report = await reviewPrivacy({ run:run.run_directory, rulesOut:proposed });
const bad = await reviewPrivacy({ package:values.rejected });
assert.ok(bad.publication_blockers.some(b => b.reason === 'workstation_state'));
await assert.rejects(assertPublicationPrivacy(run, unsafe), { code:'PRIVACY_REVIEW_REQUIRED' });
await assertPublicationPrivacy(run, approved);
const counts = report.codex_context.counts;
assert.ok(counts.host_plugin_skills_listed > 0 && counts.confirmed_host_plugin_skill_reads > 0);
assert.equal(counts.missing_session_transcripts + counts.incomplete_sources + counts.opaque_records, 0);

// Exercise the same preflight parser on the actual catalog message, before any
// redaction. Keep native content out of diagnostics, including assertion errors.
let rejectedCatalog = false;
for (const file of run.sealed_files.filter(f => f.role === 'native-evidence')) {
  const path = await resolveWithin(run.run_directory, file.path);
  for await (const line of readNdjson(path, { maxLineBytes:run.limits.ndjson_line_bytes, maxTotalBytes:run.limits.native_export_bytes })) {
    if (line.kind === 'gap') continue;
    const item = line.value?.payload;
    if (line.value?.type !== 'response_item' || item?.type !== 'message' || item.role !== 'developer' ||
        !item.content?.some(p => p.text?.includes('<skills_instructions>'))) continue;
    assert.throws(() => inspectCodexPrompt([item], run.workspace,
      new Set(run.task.instructions.skills.map(f => resolve(run.workspace, f.path))),
      new Set(run.task.instructions.scoped_files.map(f => f.sha256))), { code:'CODEX_PROMPT_UNVERIFIED' });
    rejectedCatalog = true;
  }
}
assert.ok(rejectedCatalog, 'No recorded developer skill catalog was exercised.');
const destination = join(out, 'regenerated');
await packageRun({ runDirectory:run.run_directory, outputDirectory:destination, reviewed:true,
  metadata:approved.metadata, rules:await readRedactionRules(proposed) });
const generated = await readLocalPackage(destination);
const result = await reviewPrivacy({ package:destination });
assert.equal(result.marker_findings, 0);
assert.equal(result.required_evidence_redacted, false);
await assertPublicationPrivacy(run, generated);
const verdict = await validateLocalPackage(generated, 'local-review');
assert.equal(verdict.gaps.length + verdict.ineligible.length, 0);
assert.equal(generated.artifacts.length, approved.artifacts.length);
let bytes = 0;
for (const artifact of generated.artifacts) {
  const prior = approved.artifacts.find(a => a.id === artifact.id);
  assert.ok(prior && prior.sha256 === artifact.sha256 && prior.size_bytes === artifact.size_bytes);
  assert.equal(prior.parts.length, artifact.parts.length);
  for (const [i, part] of artifact.parts.entries()) {
    // Do not print raw differences on mismatch.
    assert.ok((await readFile(part.path)).equals(await readFile(prior.parts[i].path)), 'A regenerated part differs.');
  }
  bytes += artifact.size_bytes;
}
const summary = { original_catalog_rejected:rejectedCatalog, context:counts, unsafe_export_blocked:true,
  automatic_redactions:result.redaction_changes, remaining_markers:result.marker_findings,
  evidence_gaps:verdict.gaps.length, identical_files:generated.artifacts.length, bytes };
await writeFile(join(out, 'result.json'), JSON.stringify(summary,null,2)+'\n', { flag:'wx', mode:0o600 });
console.log(JSON.stringify(summary));
