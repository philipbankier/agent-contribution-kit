/** Frozen release requirement, not a donor-selectable task alias. No model or media process is executed here. */
import { createHash } from 'node:crypto';
import { recordDigest, type ArtifactV1 } from '../../../src/contracts/index.js';
import type { InspectedRun } from '../../../src/creator/inspect.js';
import { regularFile, unchanged } from '../../../src/artifacts/internal.js';
import { readRange } from '../../../src/artifacts/files.js';

export const REQUIRED_HAND = {
  task_id: 'cagematch-hand', revision: 'video-required-v1', condition_id: 'video-required-live-upstream-v1',
  seed_sha256: '41df12bb27a71cdc7f8018b6d920dbe4a690b5bce3fada6d9ce3aa9837cbeb6a',
  task_sha256: '43ccad8a5d0e5309d352fce3eadc2fd34d07f5adc9ec28489edf7eeee82bf182',
} as const;
/** A changed OpenPop content condition requires an explicitly reviewed entry, never a donor-provided allowlist. */
export const REQUIRED_OPENPOP_MAPS = [
  { task_id: 'original-map', revision: 'community-no-headset-v1', condition_id: 'community-no-headset-v1', seed_sha256: '5e23fb524a9df4f9fc316f80cef1f6fd667b2ea111295a43d02fcb558bd58d2b', task_sha256: '91ccce6acb32ed0f2511d0580e90c291532b095dfca8b0875d85c9013d50138a' },
  { task_id: 'original-map', revision: 'original-headset-v1', condition_id: 'original-headset-v1', seed_sha256: 'd23c4d17f4202985f020be77922bf85621fddfd0c032338de3ee392a1d57f970', task_sha256: '88404db958b109a7476b93b7148a7dbc032bdf7a510d19a29bf64f385ba5f3e5' },
  { task_id: 'pban-penthouse', revision: 'community-no-headset-v1', condition_id: 'community-no-headset-v1', seed_sha256: 'caec5570109a04c00ace38937704955c7d3366107a03522578cc6ecab848b471', task_sha256: '082235f7a882f2374a0ffb7878e6b5aa13ead6dddf25ed976948c7bb4fd8f766' },
  { task_id: 'pban-penthouse', revision: 'original-headset-v1', condition_id: 'original-headset-v1', seed_sha256: 'b91fdaebce749ce396ad78179c0aec9dff56bb51f79db3a8f003821c612d39cf', task_sha256: '0ac249cbefd6775714d99f707b208523aaabf289f66f3cfc7613f42d86747f01' },
] as const;
export function isRequiredOpenPopMap(run: InspectedRun): boolean {
  const { task, submission, receipt } = run;
  return task.kind === 'benchmark' && REQUIRED_OPENPOP_MAPS.some(pin => task.id === pin.task_id && task.revision === pin.revision &&
    task.condition.id === pin.condition_id && task.seed.sha256 === pin.seed_sha256 && recordDigest(task) === pin.task_sha256 &&
    receipt.task_definition_sha256 === pin.task_sha256 && submission.task_definition_sha256 === pin.task_sha256 &&
    submission.task_id === pin.task_id && submission.task_revision === pin.revision && submission.condition_id === pin.condition_id && submission.seed_sha256 === pin.seed_sha256);
}
export type HandVideoSelection =
  | { source: 'scored_hand'; run: string; artifact_id: string; review_file: string }
  | { source: 'delivery_control'; file: string; review_file: string };
export interface HandVideoFinding {
  source: 'none' | HandVideoSelection['source']; verified: boolean; run: string | null;
  artifact_id: string | null; sha256: string | null; scored_hand_produced: boolean;
}
export interface HandPlaybackReview {
  schema_version: 1; source: HandVideoSelection['source']; video_sha256: string; format: 'mp4';
  duration_seconds: number; video_streams: number; decoded_frames: number; played_to_end: true;
  probe_evidence: string[]; playback_evidence: string[]; reviewed_by: string;
  seven_tasks: { task: number; observed: 'shown_success' | 'shown_failure' }[] | null;
}
const object = (value: unknown): value is Record<string, unknown> => value !== null && typeof value === 'object' && !Array.isArray(value);
const keys = (value: Record<string, unknown>, expected: string[]) => Object.keys(value).sort().join('|') === expected.sort().join('|');
const id = (value: unknown): value is string => typeof value === 'string' && value.trim().length > 0 && value.length <= 128;
export function validHandVideoSelection(value: unknown): value is HandVideoSelection | null {
  return value === null || object(value) && id(value.review_file) && (
    value.source === 'scored_hand' && keys(value, ['source', 'run', 'artifact_id', 'review_file']) && id(value.run) && id(value.artifact_id) ||
    value.source === 'delivery_control' && keys(value, ['source', 'file', 'review_file']) && id(value.file));
}
export function isRequiredHand(run: InspectedRun): boolean {
  const { task, submission, receipt } = run;
  return task.kind === 'benchmark' && task.id === REQUIRED_HAND.task_id && task.revision === REQUIRED_HAND.revision &&
    task.condition.id === REQUIRED_HAND.condition_id && task.seed.sha256 === REQUIRED_HAND.seed_sha256 && recordDigest(task) === REQUIRED_HAND.task_sha256 &&
    receipt.task_definition_sha256 === REQUIRED_HAND.task_sha256 && submission.task_definition_sha256 === REQUIRED_HAND.task_sha256 &&
    submission.task_id === REQUIRED_HAND.task_id && submission.task_revision === REQUIRED_HAND.revision &&
    submission.condition_id === REQUIRED_HAND.condition_id && submission.seed_sha256 === REQUIRED_HAND.seed_sha256;
}
export function handVideoArtifacts(run: InspectedRun): ArtifactV1[] {
  return run.submission.artifacts.filter(artifact => artifact.role === 'video' && artifact.name === 'hand-demo.mp4' &&
    artifact.media_type === 'video/mp4' && artifact.size_bytes > 0 && artifact.size_bytes <= 1024 ** 3);
}
/** Presence is transport evidence only. H1 separately checks format and reviewed playback. */
export function wholeHandDelivery(run: InspectedRun): boolean {
  if (!isRequiredHand(run) || !run.task.execution.allowed_terminal_reasons.includes(run.submission.outcome.terminal_reason)) return false;
  const outcome = run.submission.outcome, videos = handVideoArtifacts(run);
  const absent = outcome.missing_deliverables.find(item => item.role === 'video');
  if (outcome.status === 'produced') return videos.length > 0 && absent === undefined;
  if (!['failed', 'refused', 'limit_reached'].includes(outcome.status)) return false;
  // Retain poor originals, including empty/misnamed outputs. Their presence cannot prove MP4 delivery or quality.
  if (run.submission.artifacts.some(artifact => artifact.role === 'video')) return absent === undefined;
  return absent !== undefined && run.task.deliverables.find(item => item.role === 'video')!.allowed_absence_reasons.includes(absent.reason);
}
export function validPlaybackReview(value: unknown, source: HandVideoSelection['source'], sha256: string,
  hasEvidence: (ids: string[]) => boolean, hasReviewer: (id: string) => boolean): value is HandPlaybackReview {
  if (!object(value) || !keys(value, ['schema_version', 'source', 'video_sha256', 'format', 'duration_seconds', 'video_streams', 'decoded_frames', 'played_to_end', 'probe_evidence', 'playback_evidence', 'reviewed_by', 'seven_tasks']) ||
    value.schema_version !== 1 || value.source !== source || value.video_sha256 !== sha256 || value.format !== 'mp4' || value.played_to_end !== true ||
    typeof value.duration_seconds !== 'number' || !Number.isFinite(value.duration_seconds) || value.duration_seconds <= 0 || value.duration_seconds > 86400 ||
    !Number.isSafeInteger(value.video_streams) || Number(value.video_streams) < 1 || Number(value.video_streams) > 32 ||
    !Number.isSafeInteger(value.decoded_frames) || Number(value.decoded_frames) < 1 || Number(value.decoded_frames) > 100_000_000 ||
    !id(value.reviewed_by) || !hasReviewer(value.reviewed_by)) return false;
  for (const field of ['probe_evidence', 'playback_evidence'] as const) {
    const refs = value[field];
    if (!Array.isArray(refs) || refs.length > 100 || !refs.every(id) || !hasEvidence(refs)) return false;
  }
  if (!Array.isArray(value.probe_evidence) || value.probe_evidence.length !== 1) return false;
  if (source === 'delivery_control') return value.seven_tasks === null;
  return Array.isArray(value.seven_tasks) && value.seven_tasks.length === 7 && value.seven_tasks.every((item, index) =>
    object(item) && keys(item, ['task', 'observed']) && item.task === index + 1 && ['shown_success', 'shown_failure'].includes(String(item.observed)));
}

/** Parses the retained ffprobe -count_frames JSON; a prose claim or zero decoded frames cannot substitute. */
export function validProbeReport(value: unknown, review: HandPlaybackReview): boolean {
  if (!object(value) || !object(value.format) || typeof value.format.format_name !== 'string' ||
    !value.format.format_name.split(',').includes('mp4') || !Array.isArray(value.streams) || value.streams.length > 64) return false;
  const duration = Number(value.format.duration), videos = value.streams.filter(stream => object(stream) && stream.codec_type === 'video');
  if (!Number.isFinite(duration) || Math.abs(duration - review.duration_seconds) > 0.001 || videos.length !== review.video_streams) return false;
  let frames = 0;
  for (const video of videos) {
    if (!object(video) || typeof video.codec_name !== 'string' || !video.codec_name.trim() || video.codec_name.length > 128 ||
      !Number.isSafeInteger(video.width) || Number(video.width) < 1 || Number(video.width) > 32768 ||
      !Number.isSafeInteger(video.height) || Number(video.height) < 1 || Number(video.height) > 32768 ||
      (typeof video.nb_read_frames !== 'string' && typeof video.nb_read_frames !== 'number') || !/^\d+$/.test(String(video.nb_read_frames))) return false;
    const count = Number(video.nb_read_frames); if (!Number.isSafeInteger(count) || count < 1 || count > 100_000_000) return false; frames += count;
  }
  return frames === review.decoded_frames;
}

/** Bounded MP4 container check on the same immutable file identity as the digest.
 * Codec decoding/playback is never inferred from this structure check; reviewed probe/player evidence is also required. */
export async function verifyMp4Container(path: string, expected: { sha256: string; size_bytes: number }): Promise<void> {
  const { handle, before } = await regularFile(path);
  try {
    const size = Number(before.size);
    if (size !== expected.size_bytes || size > 1024 ** 3 || size < 40) throw new Error('MP4 size is invalid');
    const hash = createHash('sha256');
    for await (const bytes of readRange(handle, 0, size)) hash.update(bytes);
    if (hash.digest('hex') !== expected.sha256) throw new Error('MP4 digest differs');
    let offset = 0, boxes = 0, ftyp = false, moov = false, mdat = false;
    while (offset < size) {
      if (++boxes > 4096 || size - offset < 8) throw new Error('MP4 box boundary is invalid');
      const header = Buffer.alloc(16), read = await handle.read(header, 0, Math.min(16, size - offset), offset);
      const type = header.toString('ascii', 4, 8), short = header.readUInt32BE(0);
      let length = short, headerSize = 8;
      if (short === 1) { if (read.bytesRead < 16) throw new Error('MP4 extended box is truncated'); const large = header.readBigUInt64BE(8); if (large > BigInt(Number.MAX_SAFE_INTEGER)) throw new Error('MP4 box is too large'); length = Number(large); headerSize = 16; }
      else if (short === 0) length = size - offset;
      if (length < headerSize || length > size - offset) throw new Error('MP4 box exceeds the file');
      if (type === 'ftyp') { if (offset !== 0 || ftyp || length < headerSize + 8 || length > 4096) throw new Error('MP4 file type is invalid'); ftyp = true; }
      if (type === 'moov' && length > headerSize) moov = true;
      if (type === 'mdat' && length > headerSize) mdat = true;
      offset += length;
    }
    if (!ftyp || !moov || !mdat) throw new Error('MP4 media boxes are missing');
    await unchanged(path, handle, before);
  } finally { await handle.close(); }
}
