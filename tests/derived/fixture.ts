/** Hand-shaped historical collector state, entirely synthetic. No client execution. */
import { mkdir, writeFile, readdir, readFile } from 'node:fs/promises';
import { join, relative } from 'node:path';
import { canonicalJson, recordDigest, sha256Bytes } from '../../src/contracts/index.js';
import type { RunState } from '../../src/core/types.js';
import { runIdentity } from '../../src/core/state.js';
import { normalizeEvidence, interpretCapturedCodexInventory } from '../../src/clients/evidence.js';
import { trialFixture } from '../acceptance/unit/fixture.js';
import { webBodies, webFixture, webRecord, EXEC, ROOT } from '../clients/codex-web-fixture.js';
import { SEED, TIME, END } from '../../fixtures/contracts/builders.js';
export async function derivedFixture(directory: string, options: { pairs?: number; modern?: boolean; output?: boolean } = {}) {
  const f = await trialFixture(join(directory, 'wire'), { limit: true }), runDirectory = join(directory, 'source-run'), workspace = join(directory, 'workspace'), project = join(directory, 'project');
  for (const p of [runDirectory, workspace, project, join(runDirectory, 'private', 'native'), join(runDirectory, 'private', 'segments')]) await mkdir(p, { recursive: true });
  const bodies = webBodies(SEED, false), completion = bodies.transcript!.split('\n').find(line => line.includes('"item_completed"'))!;
  for (let i = 2; i <= (options.pairs ?? 3); i++) {
    const exec = `exec-33333333-3333-4333-8333-${String(i).padStart(12, '0')}`;
    bodies.stream += webRecord(false, `item_${i}`, exec) + webRecord(true, `item_${i}`, exec);
    bodies.transcript = bodies.transcript!.replace(completion + '\n', completion + '\n' + completion.replace(EXEC, exec) + '\n');
  }
  const inventory = await webFixture(join(runDirectory, 'private', 'native'), bodies); inventory.runId = f.submission.run_id; inventory.sessions[0]!.terminal_observed = false;
  inventory.gaps.push({ code: 'session-not-settled', description: 'No terminal event or settled child hook was observed.', required: true, session_id: ROOT, source_id: null });
  if (!options.modern) delete inventory.clientVersion;
  const normalized = await normalizeEvidence('codex', options.modern ? await interpretCapturedCodexInventory(inventory) : inventory);
  if (options.modern) Object.assign(inventory, await interpretCapturedCodexInventory(inventory));
  const outcome = { ...f.submission.outcome, missing_deliverables: options.output ? [] : f.submission.outcome.missing_deliverables };
  const collection = f.recorder.find(e => e.type === 'evidence_collected')!; Object.assign(collection.payload, { complete: false, required_gaps: normalized.gaps.filter(g => g.required).length, normalized_sha256: recordDigest(normalized) });
  f.recorder.find(e => e.type === 'native_record')!.payload.length = Buffer.byteLength(bodies.stream!);
  function recorderBytes() { for (const [i, e] of f.recorder.entries()) { e.previous_sha256 = f.recorder[i - 1]?.event_sha256 ?? null; const { event_sha256: _ignored, ...body } = e; e.event_sha256 = recordDigest(body); } return f.recorder.map(e => JSON.stringify(e) + '\n').join(''); }
  const run: RunState = { schema_version: 1, run_id: f.submission.run_id, lifecycle: 'interrupted', revision: 1, created_at: TIME, updated_at: END, project_directory: project, task_directory: project, run_directory: runDirectory, workspace, task: f.task, limits: f.project.limits, task_sha256: recordDigest(f.task), seed_sha256: f.task.seed.sha256, input_paths: {}, prepared_files: [], inputs: [], capabilities: { client: 'codex', version: '0.164.0', adapter_version: options.modern ? '1.1.0' : '1.0.0', executable: process.execPath, supported: true, authentication: f.submission.authentication, capabilities: f.submission.harness.capabilities, blockers: [] }, configuration: f.submission.configuration.requested, access_mode: 'workspace', execution_declaration: f.submission.execution_declaration, execution_declaration_sha256: f.submission.execution_declaration_sha256, segments: [{ id: 'segment-1', native_session_id: ROOT, started_at: TIME, ended_at: END, declaration_sha256: f.submission.execution_declaration_sha256, recorder_seq_start: 0, recorder_seq_end: f.recorder.length - 1, process: { pid: 123, exit_code: null, signal: 'SIGTERM', started_at: TIME, ended_at: END, termination_reason: 'wall_time_limit', stdout_path: inventory.sources[0]!.path, stderr_path: inventory.sources[3]!.path, capture_complete: true }, terminal_reason: 'wall_time_limit', normalized_path: 'private/segments/normalized.json', inventory_path: 'private/segments/inventory.json', evidence_complete: false }], outcome: options.modern ? outcome : null, first_process_started_at: TIME, last_observed_at: END, process_identity: null, controller_identity: null, control_nonce: 'synthetic-not-controller-credential', sealed_at: null, sealed_files: [], seal_sha256: null, submission: null, blockers: [] };
  await writeFile(join(project, 'project.json'), canonicalJson(f.project)); await writeFile(join(runDirectory, 'private/seed.txt'), SEED);
  if (options.output) await writeFile(join(workspace, 'output.txt'), 'Retained rough original.');
  async function sync() {
    for (const [path, value] of [['run.json', run], ['identity.json', runIdentity(run)], ['task.json', run.task], ['declaration.json', run.execution_declaration], ['private/segments/normalized.json', normalized], ['private/segments/inventory.json', inventory]] as const) await writeFile(join(runDirectory, path), canonicalJson(value));
    await writeFile(join(runDirectory, 'recorder.ndjson'), recorderBytes());
  }
  await sync();
  return { run, outcome, inventory, normalized, recorder: f.recorder, sync, bodies, artifactPaths: options.output ? [{ id: 'rough-output', role: 'output', path: 'output.txt' }] : [] };
}
export async function inventoryTree(root: string) {
  const files: { path: string; sha256: string }[] = [];
  async function walk(path: string) { for (const item of (await readdir(path, { withFileTypes: true })).sort((a, b) => a.name.localeCompare(b.name))) { const p = join(path, item.name); if (item.isDirectory()) await walk(p); else files.push({ path: relative(root, p), sha256: sha256Bytes(await readFile(p)) }); } }
  await walk(root); return files;
}
