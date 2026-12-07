/** Entirely synthetic GitHub history and media containers. Never real hand/playback evidence. */
import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { canonicalJson, parseRecord, sha256Bytes, type TaskV1 } from '../../src/contracts/index.js';
import { artifact, artifactBytes, submission } from '../../fixtures/contracts/builders.js';
import { fixture } from './audit-fixture.js';
import type { HandPlaybackReview } from '../acceptance/live/hand.js';

export function syntheticMp4(): Buffer {
  const box = (name: string, bytes: Buffer) => { const header = Buffer.alloc(8); header.writeUInt32BE(bytes.length + 8); header.write(name, 4); return Buffer.concat([header, bytes]); };
  return Buffer.concat([box('ftyp', Buffer.from('isom\0\0\0\0isommp42')), box('moov', Buffer.from('fabricated nondecodable metadata')), box('mdat', Buffer.from('fabricated nondecodable frame'))]);
}
export async function handFixture(t: { after(fn: () => Promise<void>): void }, options: { produced?: boolean; video?: boolean } = {}) {
  const f = await fixture(t), client = f.client;
  const handDirectory = 'examples/hand/tasks/cagematch-hand/video-required-v1', mapDirectory = 'profiles/openpop/map/original-map/original-headset-v1';
  const hand = parseRecord('task', await readFile(`${handDirectory}/task.json`)), map = parseRecord('task', await readFile(`${mapDirectory}/task.json`));
  const handSeed = await readFile(`${handDirectory}/seed.txt`), mapSeed = await readFile(`${mapDirectory}/seed.txt`);
  const handPath = `tasks/${hand.id}/${hand.revision}/task.json`, mapPath = `tasks/${map.id}/${map.revision}/task.json`;
  client.inputProject.tasks = [handPath, mapPath]; client.releases.clear(); client.assets.clear();
  function install(definition: TaskV1, runId: string, releaseId: number, produced = false, withVideo = false) {
    client.inputTask = structuredClone(definition); client.run.submission = submission(produced ? 'produced' : 'failed');
    client.run.submission.artifacts = client.run.submission.artifacts.filter(a => a.id !== 'output');
    client.run.submission.run_id = runId;
    client.run.submission.outcome.missing_deliverables = produced ? [] : definition.deliverables.filter(d => d.required_for_success && !(withVideo && d.role === 'video')).map(d => ({ role: d.role, reason: 'failed' }));
    if (produced || withVideo) for (const deliverable of definition.deliverables.filter(d => d.required_for_success && (produced || d.role === 'video'))) {
      if (deliverable.role === 'video' && !withVideo) continue;
      const value = artifact(`hand-${deliverable.role}`, deliverable.role), bytes = deliverable.role === 'video' ? syntheticMp4() : artifactBytes(value.id);
      value.name = deliverable.role === 'video' ? 'hand-demo.mp4' : `${value.id}.bin`; value.media_type = deliverable.media_type;
      value.size_bytes = bytes.length; value.sha256 = sha256Bytes(bytes); value.parts[0]!.sha256 = value.sha256; value.parts[0]!.size_bytes = bytes.length;
      client.run.submission.artifacts.push(value); client.bodyByArtifact.set(value.id, bytes);
    }
    client.receiptReleaseId = releaseId; client.receiptAssetId = releaseId + 1; client.reportAssetId = releaseId + 2; client.rebind();
    client.fileBytes.set(`tasks/${definition.id}/${definition.revision}/task.json`, Buffer.from(canonicalJson(definition)));
    return { id: definition.id === hand.id ? 'hand' : 'map', repository: client.canonical.full_name, run_id: runId, receipt_id: client.run.receipt.id, submission_sha256: client.run.receipt.submission_sha256, task_sha256: client.run.receipt.task_definition_sha256, evaluation_file: null, artifact_checks: client.run.submission.artifacts.map(a => ({ artifact_id: a.id, sha256: a.sha256 })) };
  }
  const mapRef = install(map, '19f8d508-bdfd-4d50-862f-69353d8acbee', 200);
  const handRef = install(hand, '8e603967-9d27-43fa-86f3-519a2e89926a', 300, options.produced, options.video);
  client.fileBytes.set(handPath, Buffer.from(canonicalJson(hand))); client.fileBytes.set(mapPath, Buffer.from(canonicalJson(map)));
  client.fileBytes.set(`tasks/${hand.id}/${hand.revision}/seed.txt`, handSeed); client.fileBytes.set(`tasks/${map.id}/${map.revision}/seed.txt`, mapSeed);
  for (const file of map.instructions.scoped_files) client.fileBytes.set(`tasks/${map.id}/${map.revision}/${file.path}`, await readFile(`${mapDirectory}/${file.path}`));
  f.manifest.runs = [handRef, mapRef];
  for (const [id, criterion] of Object.entries(f.manifest.criteria)) criterion.runs = id === 'D2' ? ['hand', 'map'] : id === 'D3' ? ['map'] : ['hand'];
  for (const session of f.manifest.human_sessions) session.run = 'hand';
  function rebindHand() {
    client.rebind(); Object.assign(handRef, { submission_sha256: client.run.receipt.submission_sha256, task_sha256: client.run.receipt.task_definition_sha256, artifact_checks: client.run.submission.artifacts.map(a => ({ artifact_id: a.id, sha256: a.sha256 })) });
    // Changed revision tests still expose the actual creator definition/seed to the independent inspector.
    const taskPath = `tasks/${client.inputTask.id}/${client.inputTask.revision}/task.json`;
    client.fileBytes.set(taskPath, Buffer.from(canonicalJson(client.inputTask)));
    const seedPath = `tasks/${client.inputTask.id}/${client.inputTask.revision}/seed.txt`;
    if (!client.fileBytes.has(seedPath)) client.fileBytes.set(seedPath, handSeed);
  }
  async function evidenceFile(id: string, name: string, bytes: Buffer) {
    await writeFile(join(f.directory, name), bytes);
    const record = { id, path: name, sha256: sha256Bytes(bytes), size_bytes: bytes.length, source: 'live' as const, description: 'Fabricated review/control bytes used only by synthetic tests.' };
    f.manifest.files = f.manifest.files.filter(item => item.id !== id); f.manifest.files.push(record); return record;
  }
  async function videoReview(source: 'scored_hand' | 'delivery_control', videoBytes = syntheticMp4()) {
    const review: HandPlaybackReview = { schema_version: 1, source, video_sha256: sha256Bytes(videoBytes), format: 'mp4', duration_seconds: 1, video_streams: 1, decoded_frames: 24, played_to_end: true, probe_evidence: ['probe'], playback_evidence: ['playback'], reviewed_by: 'creator', seven_tasks: source === 'scored_hand' ? Array.from({ length: 7 }, (_, index) => ({ task: index + 1, observed: 'shown_failure' })) : null };
    await evidenceFile('probe', 'probe.json', Buffer.from(canonicalJson({ format: { format_name: 'mov,mp4,m4a,3gp,3g2,mj2', duration: '1.0' }, streams: [{ codec_type: 'video', codec_name: 'mpeg4', width: 128, height: 128, nb_read_frames: '24' }] })));
    await evidenceFile('playback', 'playback.txt', Buffer.from('Fabricated player review. Not a real participant.'));
    await evidenceFile('video-review', 'video-review.json', Buffer.from(canonicalJson(review)));
    if (source === 'scored_hand') f.manifest.hand_video = { source, run: 'hand', artifact_id: 'hand-video', review_file: 'video-review' };
    else { await evidenceFile('video-control', 'control.mp4', videoBytes); f.manifest.hand_video = { source, file: 'video-control', review_file: 'video-review' }; }
    return review;
  }
  return { ...f, hand, map, handRef, mapRef, handPath, mapPath, handSeed, rebindHand, evidenceFile, videoReview };
}
