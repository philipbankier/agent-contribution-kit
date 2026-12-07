/** PRIVATE diagnostic only. This creates no seal, execution state or publishable bundle. */
import { mkdir, readFile, realpath, writeFile } from 'node:fs/promises';
import { dirname, join, relative, resolve, isAbsolute } from 'node:path';
import { fileURLToPath } from 'node:url';
import { canonicalJson, parseJsonStrict, parseRecord, sha256Bytes } from '../dist/src/contracts/index.js';
import { getRun, verifySealedDefinitions } from '../dist/src/core/state.js';
import { validateEvidenceInventory } from '../dist/src/core/inventory.js';
import { inspectRecorder } from '../dist/src/core/recorder.js';
import { hashFile } from '../dist/src/artifacts/index.js';
import { readBounded, resolveWithin } from '../dist/src/shared/io.js';
import { corroborateCodexWeb, CODEX_WEB_INTERPRETATION } from '../dist/src/clients/codex-web.js';
import { interpretCapturedCodexInventory, normalizeEvidence } from '../dist/src/clients/evidence.js';

const [input, output, ...extra] = process.argv.slice(2);
if (!input || !output || extra.length) throw new Error('Usage: node scripts/reanalyze-codex-web.mjs ORIGINAL_RUN FRESH_PRIVATE_OUTPUT');
const run = await getRun(input); await verifySealedDefinitions(run);
if (!['stopped', 'interrupted'].includes(run.lifecycle) || run.sealed_at !== null || run.capabilities.client !== 'codex' || run.capabilities.version !== '0.164.0' || run.segments.length !== 1) throw new Error('Only a stopped, unsealed, single-segment pinned Codex run is supported');
const destination = join(await realpath(dirname(resolve(output))), resolve(output).split(/[\\/]/).at(-1));
const inside = (parent, child) => { const local = relative(parent, child); return !isAbsolute(local) && local !== '..' && !local.startsWith(`..${process.platform === 'win32' ? '\\' : '/'}`); };
for (const protectedPath of [await realpath(run.run_directory), await realpath(run.workspace)]) if (inside(protectedPath, destination) || inside(destination, protectedPath)) throw new Error('Analysis destination overlaps original run/workspace');
const original = [];
async function retained(path) { const data = await readBounded(path, 16 * 1024 * 1024); original.push({ path, sha256: sha256Bytes(data), size_bytes: data.length }); return data; }
await retained(join(run.run_directory, 'run.json')); await retained(join(run.run_directory, 'identity.json')); await retained(join(run.run_directory, 'declaration.json')); await retained(join(run.run_directory, 'task.json'));
const recorderPath = join(run.run_directory, 'recorder.ndjson'), recorder = await inspectRecorder(recorderPath, run.run_id), recorderFacts = await hashFile(recorderPath, { maxBytes: run.limits.native_export_bytes });
original.push({ path: recorderPath, ...recorderFacts });
if (!recorder.complete || recorder.index_truncated) throw new Error('Original recorder is incomplete');
const segment = run.segments[0];
if (!segment.inventory_path || !segment.normalized_path || !segment.process?.capture_complete) throw new Error('Captured segment is incomplete');
const oldBytes = await retained(await resolveWithin(run.run_directory, segment.normalized_path)), old = parseRecord('normalized-evidence', oldBytes);
const inventoryBytes = await retained(await resolveWithin(run.run_directory, segment.inventory_path));
const inventory = validateEvidenceInventory(parseJsonStrict(inventoryBytes, { maxBytes: 16 * 1024 * 1024 }), old, { runId: run.run_id, segmentId: segment.id, runDirectory: run.run_directory });
for (const source of inventory.sources) {
  const path = await resolveWithin(run.run_directory, relative(run.run_directory, source.path).split('\\').join('/'));
  original.push({ path, ...await hashFile(path, { expectedSha256: source.sha256, maxBytes: run.limits.native_export_bytes }) });
}
const collected = recorder.events.filter(e => e.segment_id === segment.id && e.type === 'evidence_collected');
if (collected.length !== 1 || collected[0].payload.normalized_sha256 !== sha256Bytes(oldBytes) || collected[0].payload.required_gaps !== old.gaps.filter(g => g.required).length) throw new Error('Old rejected analysis is not bound to the original collection event');
inventory.clientVersion = run.capabilities.version; // Historical version read from identity-bound execution state.
const compatibility = await corroborateCodexWeb(inventory.sources, inventory.rootSessionId, inventory.clientVersion);
const interpreted = await interpretCapturedCodexInventory(inventory), normalized = await normalizeEvidence('codex', interpreted);
const newBytes = Buffer.from(canonicalJson(normalized));
const repository = fileURLToPath(new URL('../', import.meta.url));
const implementationFiles = [];
for (const name of ['clients/codex-web', 'clients/evidence', 'clients/native', 'core/inventory', 'core/state', 'core/recorder', 'contracts/json', 'evidence/ndjson']) {
  const path = `dist/src/${name}.js`; implementationFiles.push({ path, ...await hashFile(join(repository, path)) });
}
const report = {
  schema_version: 1, kind: 'private-codex-web-reanalysis-diagnostic', interpretation: CODEX_WEB_INTERPRETATION,
  run_id: run.run_id, task_sha256: run.task_sha256, seed_sha256: run.seed_sha256, execution_declaration_sha256: run.execution_declaration_sha256,
  historical_execution: { client: run.capabilities.client, client_version: run.capabilities.version, adapter_version: run.capabilities.adapter_version, outcome: run.outcome, segment_id: segment.id, terminal_reason: segment.terminal_reason, process: { started_at: segment.process.started_at, ended_at: segment.process.ended_at, termination_reason: segment.process.termination_reason } },
  analysis_implementation: { interpretation: CODEX_WEB_INTERPRETATION, files: implementationFiles },
  original_files: original, historical_collection: collected[0], historical_normalized_sha256: sha256Bytes(oldBytes), historical_required_gaps: old.gaps.filter(g => g.required),
  compatibility, derived_normalized_sha256: sha256Bytes(newBytes), derived_required_gaps: normalized.gaps.filter(g => g.required),
  natural_native_completion: false, publication_eligible: false,
  remaining_contract: 'Historical required_gaps and complete:false remain admission blockers. A separately reviewed, independently verified derived-export contract is required; this diagnostic is not a seal or admission decision.',
};
// Recheck every retained original after analysis, before creating any result.
for (const file of original) await hashFile(file.path, { expectedSha256: file.sha256, expectedSizeBytes: file.size_bytes, maxBytes: Math.max(file.size_bytes, 1) });
await mkdir(destination, { mode: 0o700 });
for (const [name, bytes] of [['historical-normalized.json', oldBytes], ['derived-normalized.json', newBytes], ['analysis.json', canonicalJson(report)]]) await writeFile(join(destination, name), bytes, { flag: 'wx', mode: 0o600 });
console.log(JSON.stringify({ run_id: run.run_id, compatible_pairs: compatibility.pairs.length, historical_required_gaps: old.gaps.filter(g => g.required).length, derived_required_gaps: normalized.gaps.filter(g => g.required).length, publication_eligible: false }));
