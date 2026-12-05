import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { CollectRequest, EvidenceInventory } from '../../src/core/client.js';
import type { NormalizedEvidenceV1 } from '../../src/contracts/types.js';
import { normalizeEvidence } from '../../src/clients/evidence.js';
import { hashFile } from '../../src/core/files.js';
import { FakeClient } from './fake-client.js';

/** Native-shaped captured Codex records, generated locally; this is not client certification. */
export class ResumingTranscriptClient extends FakeClient {
  rewritePrior = false;
  streamTerminal = false;
  appendResponse = true;
  priorGap: 'none' | 'capture' | 'child' = 'none';
  async collect(request: CollectRequest): Promise<EvidenceInventory> {
    const root = request.nativeSessionId!, resumed = this.launches > 1;
    const seed = await readFile(join(request.runDirectory, 'private', 'seed.txt'), 'utf8');
    const records = [
      { type: 'session_meta', payload: { id: root } },
      { type: 'event_msg', payload: { type: 'user_message', message: seed } },
      { type: 'turn_context', payload: { model: 'example-model', effort: 'high' } },
      { type: 'event_msg', payload: { type: 'agent_message', message: resumed && this.rewritePrior ? 'Rewritten prior response.' : 'Partial first response.' } },
      ...(resumed ? [...(this.appendResponse ? [{ type: 'event_msg', payload: { type: 'agent_message', message: 'Final resumed response.' } }] : []), ...(!this.streamTerminal ? [{ type: 'event_msg', payload: { type: 'task_complete' } }] : [])] : []),
    ];
    const directory = join(request.runDirectory, 'private', 'native', request.segmentId); await mkdir(directory, { recursive: true });
    const path = join(directory, 'root.ndjson'); await writeFile(path, records.map(record => JSON.stringify(record)).join('\n') + '\n');
    const sources = [{ id: 'root-transcript', artifact_id: 'root-transcript', path, sha256: (await hashFile(path)).sha256, format: 'codex:transcript', complete: true }];
    if (this.streamTerminal) { const stream = join(directory, 'stream.ndjson'); await writeFile(stream, [JSON.stringify({ type: 'thread.started', thread_id: root }), ...(resumed ? [JSON.stringify({ type: 'turn.completed' })] : [])].join('\n') + '\n'); sources.push({ id: 'root-stream', artifact_id: 'root-stream', path: stream, sha256: (await hashFile(stream)).sha256, format: 'codex:stream', complete: true }); }
    return { runId: request.runId, segmentId: request.segmentId, rootSessionId: root, sources, sessions: [{ id: root, parent_id: null, source_ids: sources.map(source => source.id), terminal_observed: resumed }], gaps: resumed ? [] : [{ code: 'session-not-settled', description: 'No terminal event was observed before interruption.', session_id: root, source_id: null, required: true }, ...(this.priorGap === 'none' ? [] : [{ code: this.priorGap === 'capture' ? 'process-capture-incomplete' : 'unresolved-spawn', description: 'Additional historical coverage gap.', session_id: root, source_id: null, required: true }])] };
  }
  async normalize(inventory: EvidenceInventory): Promise<NormalizedEvidenceV1> { return normalizeEvidence('codex', inventory); }
}
