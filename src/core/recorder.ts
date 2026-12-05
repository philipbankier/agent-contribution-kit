import { constants } from 'node:fs';
import { open, lstat, unlink } from 'node:fs/promises';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { canonicalJson, parseJsonStrict, recordDigest } from '../contracts/index.js';
import type { JsonObject } from '../contracts/types.js';
import { ContributeError } from '../shared/errors.js';
import { readNdjson } from '../evidence/ndjson.js';
import type { RecorderSink } from './client.js';

export interface RecorderEvent {
  schema_version: 1; run_id: string; segment_id: string; seq: number; timestamp: string;
  monotonic_ms: number; clock_id: string; type: string; payload: JsonObject;
  previous_sha256: string | null; event_sha256: string;
}
export interface RecorderInspection { complete: boolean; count: number; last_sha256: string | null; last_timestamp: string | null; events: RecorderEvent[]; gaps: string[]; index_truncated: boolean }
const HASH = /^[0-9a-f]{64}$/;
export async function inspectRecorder(path: string, runId: string, options: { includeNativeRecords?: boolean; maxIndexedBytes?: number } = {}): Promise<RecorderInspection> {
  const maxIndexedBytes = options.maxIndexedBytes ?? 16 * 1024 * 1024;
  if (!Number.isSafeInteger(maxIndexedBytes) || maxIndexedBytes < 1 || maxIndexedBytes > 64 * 1024 * 1024) throw new RangeError('Invalid recorder index limit');
  let indexedBytes = 0;
  const result: RecorderInspection = { complete: true, count: 0, last_sha256: null, last_timestamp: null, events: [], gaps: [], index_truncated: false };
  const fields = ['schema_version', 'run_id', 'segment_id', 'seq', 'timestamp', 'monotonic_ms', 'clock_id', 'type', 'payload', 'previous_sha256', 'event_sha256'];
  const clockLast = new Map<string, { monotonic: number; utc: number }>();
  for await (const item of readNdjson(path, { maxLineBytes: 1024 * 1024 })) {
    if (item.kind === 'gap') { result.gaps.push(item.reason); continue; }
    const value = item.value;
    if (!value || typeof value !== 'object' || Array.isArray(value) || Object.keys(value).some(k => !fields.includes(k)) || fields.some(k => !Object.hasOwn(value, k))) { result.gaps.push('invalid_event'); continue; }
    const event = value as unknown as RecorderEvent;
    if (event.schema_version !== 1 || event.run_id !== runId || event.seq !== result.count || !Number.isSafeInteger(event.seq) || typeof event.segment_id !== 'string' || typeof event.type !== 'string' || !/^[a-z][a-z0-9_]*$/.test(event.type) || typeof event.event_sha256 !== 'string' || !HASH.test(event.event_sha256) || typeof event.clock_id !== 'string' || typeof event.timestamp !== 'string' || !Number.isFinite(Date.parse(event.timestamp)) || !Number.isFinite(event.monotonic_ms) || event.monotonic_ms < 0 || !event.payload || typeof event.payload !== 'object' || Array.isArray(event.payload)) { result.gaps.push('invalid_event'); continue; }
    const { event_sha256, ...body } = event;
    if (event.previous_sha256 !== result.last_sha256 || recordDigest(body) !== event_sha256) result.gaps.push('broken_hash_chain');
    if (result.count === 0 && event.type !== 'prepared') result.gaps.push('missing_prepared_boundary');
    const previousTime = clockLast.get(event.clock_id);
    if (previousTime !== undefined && event.monotonic_ms < previousTime.monotonic) result.gaps.push('monotonic_clock_reversed');
    if (result.last_timestamp !== null && Date.parse(event.timestamp) < Date.parse(result.last_timestamp)) result.gaps.push('utc_clock_reversed');
    if (previousTime && Math.abs((Date.parse(event.timestamp) - previousTime.utc) - (event.monotonic_ms - previousTime.monotonic)) > 2000) result.gaps.push('clock_discontinuity');
    clockLast.set(event.clock_id, { monotonic: event.monotonic_ms, utc: Date.parse(event.timestamp) });
    result.count++; result.last_sha256 = event.event_sha256; result.last_timestamp = event.timestamp;
    if (event.type !== 'native_record' || options.includeNativeRecords) { if (indexedBytes + item.length <= maxIndexedBytes) { result.events.push(event); indexedBytes += item.length; } else result.index_truncated = true; }
  }
  result.complete = result.gaps.length === 0;
  return result;
}

export class Recorder implements RecorderSink {
  private queue: Promise<void> = Promise.resolve();
  private broken = false;
  private closed = false;
  private readonly clockId = randomUUID();
  private previousMonotonic: number | null = null;
  private constructor(private readonly file: Awaited<ReturnType<typeof open>>, private readonly lock: Awaited<ReturnType<typeof open>>, private readonly lockPath: string, readonly runId: string, readonly segmentId: string, private sequence: number, private previousHash: string | null, private previousTime: string | null) {}
  static async open(runDirectory: string, runId: string, segmentId: string): Promise<Recorder> {
    const lockPath = join(runDirectory, '.recorder-writer.lock');
    const lock = await open(lockPath, 'wx', 0o600).catch(error => { if ((error as NodeJS.ErrnoException).code === 'EEXIST') throw new ContributeError('RECORDER_LOCKED', 'Another writer holds the recorder.', 5, 'Wait for the active run or inspect recovery state.'); throw error; });
    try {
      await lock.writeFile(`${process.pid}\n`); await lock.sync();
      let inspection: RecorderInspection = { complete: true, count: 0, last_sha256: null, last_timestamp: null, events: [], gaps: [], index_truncated: false };
      const path = join(runDirectory, 'recorder.ndjson');
      try { inspection = await inspectRecorder(path, runId); } catch (error) { if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error; }
      if (!inspection.complete) throw new ContributeError('RECORDER_DAMAGED', 'The recorder has a gap or a broken sequence.', 6, 'Preserve the evidence and begin a new trial; do not fabricate missing records.');
      const file = await open(path, constants.O_WRONLY | constants.O_APPEND | constants.O_CREAT | (constants.O_NOFOLLOW ?? 0), 0o600);
      if (!(await file.stat()).isFile()) { await file.close(); throw new ContributeError('UNSAFE_RECORDER', 'The recorder is not a regular private file.', 8, 'Use a regular recorder file inside the run directory.'); }
      return new Recorder(file, lock, lockPath, runId, segmentId, inspection.count, inspection.last_sha256, inspection.last_timestamp);
    } catch (error) { await lock.close(); await unlink(lockPath).catch(() => undefined); throw error; }
  }
  get nextSequence(): number { return this.sequence; }
  append(type: string, payload: JsonObject): Promise<void> {
    if (this.closed || this.broken) return Promise.reject(new ContributeError('RECORDER_CLOSED', 'The recorder cannot accept more events.', 6, 'Preserve the run and inspect its capture gap.'));
    const operation = this.queue.then(async () => {
      if (!/^[a-z][a-z0-9_]*$/.test(type)) throw new ContributeError('INVALID_RECORDER_EVENT', 'The recorder event type is invalid.', 2, 'Use the recorder event vocabulary.');
      if (this.sequence === 0 && type !== 'prepared') throw new ContributeError('MISSING_PREPARED_BOUNDARY', 'The first recorder event must bind the prepared declaration.', 6, 'Prepare a fresh run before execution.');
      const timestamp = new Date().toISOString();
      if (this.previousTime && Date.parse(timestamp) < Date.parse(this.previousTime)) throw new ContributeError('CLOCK_REVERSED', 'The UTC clock moved backward during the run.', 6, 'Preserve the timing evidence; do not certify a limit ending.');
      const monotonic = performance.now();
      if (this.previousTime !== null && this.previousMonotonic !== null && Math.abs((Date.parse(timestamp) - Date.parse(this.previousTime)) - (monotonic - this.previousMonotonic)) > 2000) throw new ContributeError('CLOCK_DISCONTINUITY', 'UTC and monotonic elapsed time disagree.', 6, 'Preserve the clock contradiction; do not certify a time-limit ending.');
      const body = { schema_version: 1 as const, run_id: this.runId, segment_id: this.segmentId, seq: this.sequence, timestamp, monotonic_ms: monotonic, clock_id: this.clockId, type, payload, previous_sha256: this.previousHash };
      // Validate plain JSON and bound each recorder event independently of native source line limits.
      const event = { ...body, event_sha256: recordDigest(body) };
      const line = `${JSON.stringify(parseJsonStrict(canonicalJson(event), { maxBytes: 1024 * 1024 }))}\n`;
      await this.file.writeFile(line); await this.file.sync();
      this.sequence++; this.previousHash = event.event_sha256; this.previousTime = timestamp; this.previousMonotonic = monotonic;
    });
    this.queue = operation.catch(error => { this.broken = true; throw error; });
    // The returned promise carries failure. Keep a handler on the internal queue as well.
    void this.queue.catch(() => undefined);
    return operation;
  }
  async close(): Promise<void> {
    if (this.closed) return; this.closed = true;
    let error: unknown;
    try { await this.queue; } catch (caught) { error = caught; }
    await this.file.close(); const identity = await this.lock.stat(); await this.lock.close();
    const current = await lstat(this.lockPath).catch(() => null);
    if (current && current.ino === identity.ino && current.dev === identity.dev) await unlink(this.lockPath);
    if (error) throw error;
  }
}
