/** Synthetic adapter-1.1 parser failure with complete natural ending. */
import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { recordDigest } from '../../src/contracts/index.js';
import { CODEX_WEB_INTERPRETATION_V1 } from '../../src/clients/codex-web.js';
import { interpretCapturedCodexInventory, normalizeEvidence } from '../../src/clients/evidence.js';
import { SEED, TIME } from '../../fixtures/contracts/builders.js';
import { webBodies, webFixture, webRecord, EXEC, ROOT, TURN, line } from '../clients/codex-web-fixture.js';
import { derivedFixture } from './fixture.js';

export async function naturalFixture(directory: string, options: { pairs?: number; output?: boolean; produced?: boolean; auxiliary?: boolean } = {}) {
  const f = await derivedFixture(directory, { pairs: 1, output: options.output ?? false });
  Object.assign(f.bodies, webBodies(SEED, false));
  f.bodies.stream = f.bodies.stream!.replace('"queries":["café"]', '"query":"café"');
  f.bodies.transcript = f.bodies.transcript!.replace('"queries":["café"],"query":null', '"query":"café","queries":null');
  const completion = f.bodies.transcript!.split('\n').find(value => value.includes('"item_completed"'))!;
  for (let i = 2; i <= (options.pairs ?? 1); i++) {
    const exec = `exec-33333333-3333-4333-8333-${String(i).padStart(12, '0')}`;
    f.bodies.stream += webRecord(false, `item_${i}`, exec) + webRecord(true, `item_${i}`, exec, { type: 'search', query: 'café' });
    f.bodies.transcript = f.bodies.transcript!.replace(completion + '\n', completion + '\n' + completion.replace(EXEC, exec) + '\n');
  }
  f.bodies.stream += line({ type: 'turn.completed' });
  f.bodies.transcript += line({ type: 'event_msg', payload: { type: 'task_complete', turn_id: TURN } });
  f.bodies.hooks += line({ sequence: 3, received_at: TIME, payload: { hook_event_name: 'Stop', session_id: ROOT, turn_id: TURN, stop_hook_active: false } }) +
    line({ sequence: 4, received_at: TIME, payload: { hook_event_name: 'SessionEnd', session_id: ROOT } });
  const endedAt = new Date(Date.parse(TIME) + 10_000).toISOString();
  f.run.capabilities.adapter_version = '1.1.0';
  f.run.updated_at = endedAt; f.run.last_observed_at = endedAt;
  const segment = f.run.segments[0]!;
  segment.terminal_reason = 'unknown'; segment.ended_at = endedAt;
  Object.assign(segment.process!, { exit_code: 0, signal: null, termination_reason: 'unknown', ended_at: endedAt });
  for (const event of f.recorder.filter(e => ['process_exited', 'capture_closed', 'evidence_collected'].includes(e.type))) { event.monotonic_ms = 10_000; event.timestamp = endedAt; }
  Object.assign(f.recorder.find(e => e.type === 'process_exited')!.payload, { ended_at: endedAt, ended_monotonic_ms: 10_000, exit_code: 0, signal: null, termination_reason: 'unknown' });
  Object.assign(f.outcome, { status: options.produced ? 'produced' : 'failed', terminal_reason: 'completed', missing_deliverables: options.output ? [] : [{ role: 'output', reason: 'failed' }] });
  if (options.auxiliary) {
    await writeFile(join(f.run.workspace, 'source.tar.gz'), 'Synthetic original tar bytes; deliberately not a ZIP.');
    await writeFile(join(f.run.workspace, 'combined-handoff.md'), 'Synthetic original combined handoff; not split after the run.');
    f.artifactPaths.push({ id: 'original-tar', role: 'supporting-source-tar', path: 'source.tar.gz' }, { id: 'original-handoff', role: 'supporting-combined-handoff', path: 'combined-handoff.md' });
  }
  async function recollect() {
    const inventory = await webFixture(join(f.run.run_directory, 'private/native'), f.bodies); inventory.runId = f.run.run_id;
    Object.assign(f.inventory, await interpretCapturedCodexInventory(inventory, {}, CODEX_WEB_INTERPRETATION_V1));
    const normalized = await normalizeEvidence('codex', f.inventory, CODEX_WEB_INTERPRETATION_V1);
    for (const key of Object.keys(f.normalized)) delete (f.normalized as unknown as Record<string, unknown>)[key];
    Object.assign(f.normalized, normalized);
    Object.assign(f.recorder.find(e => e.type === 'evidence_collected')!.payload, { complete: false, required_gaps: normalized.gaps.filter(g => g.required).length, normalized_sha256: recordDigest(normalized) });
    f.recorder.find(e => e.type === 'native_record')!.payload.length = Buffer.byteLength(f.bodies.stream!);
    await f.sync();
  }
  await recollect();
  return { ...f, recollect };
}
