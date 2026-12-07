/** Positive/negative audit controls are fabricated; none certifies a hand, MP4 playback or participant. */
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { canonicalJson, parseRecord, recordDigest, sha256Bytes } from '../../src/contracts/index.js';
import { task, SEED } from '../../fixtures/contracts/builders.js';
import { auditLiveEvidence, REQUIRED_HAND } from '../acceptance/live/audit.js';
import { REQUIRED_OPENPOP_MAPS } from '../acceptance/live/hand.js';
import { fixture } from './audit-fixture.js';
import { handFixture, syntheticMp4 } from './hand-audit-fixture.js';
const criterion = (result: Awaited<ReturnType<typeof auditLiveEvidence>>, id: string) => result.criteria.find(item => item.id === id)!;

test('release requirements bind the exact reviewed hand and all four published OpenPop task definitions', async () => {
  const hand = parseRecord('task', await readFile('examples/hand/tasks/cagematch-hand/video-required-v1/task.json'));
  assert.equal(recordDigest(hand), REQUIRED_HAND.task_sha256); assert.equal(hand.seed.sha256, REQUIRED_HAND.seed_sha256);
  for (const pin of REQUIRED_OPENPOP_MAPS) { const definition = parseRecord('task', await readFile(`profiles/openpop/map/${pin.task_id}/${pin.revision}/task.json`)); assert.equal(recordDigest(definition), pin.task_sha256); assert.equal(definition.seed.sha256, pin.seed_sha256); }
});

test('exact produced hand plus OpenPop and reviewed canonical MP4 pass their separate requirements without certifying other gates', async t => {
  const f = await handFixture(t, { produced: true, video: true }); await f.videoReview('scored_hand');
  const result = await auditLiveEvidence(f.manifest, f.options);
  assert.equal(result.verified_runs, 2); for (const id of ['D2', 'D3', 'H1']) assert.equal(criterion(result, id).complete, true, `${id}: ${criterion(result, id).missing}`);
  assert.deepEqual(result.hand_video, { source: 'scored_hand', verified: true, run: 'hand', artifact_id: 'hand-video', sha256: sha256Bytes(syntheticMp4()), scored_hand_produced: true });
  assert.equal(result.certified, false); assert.equal(result.complete_for_review, false); assert.equal(f.client.uploads, 0); assert.equal(f.client.pullCreations, 0); assert.ok(f.client.downloads.every(item => item.anonymous));
});

test('faithful failed hand satisfies whole-attempt evidence but needs separate video proof; control never becomes a scored success', async t => {
  const f = await handFixture(t); let result = await auditLiveEvidence(f.manifest, f.options);
  assert.equal(criterion(result, 'D2').complete, true); assert.equal(criterion(result, 'D4').complete, true); assert.equal(criterion(result, 'H1').complete, false); assert.equal(result.hand_video.scored_hand_produced, false);
  await f.videoReview('delivery_control'); result = await auditLiveEvidence(f.manifest, f.options);
  assert.equal(criterion(result, 'H1').complete, true); assert.equal(result.hand_video.source, 'delivery_control'); assert.equal(result.hand_video.run, null); assert.equal(result.hand_video.scored_hand_produced, false); assert.equal(result.certified, false);
});

test('a failed hand preserves an empty misnamed original video without inventing an absence or video success', async t => {
  const f = await handFixture(t, { video: true }), video = f.client.run.submission.artifacts.find(a => a.id === 'hand-video')!, bytes = Buffer.alloc(0);
  video.name = 'unfinished-video.mp4'; video.size_bytes = 0; video.sha256 = sha256Bytes(bytes); video.parts[0]!.size_bytes = 0; video.parts[0]!.sha256 = video.sha256;
  f.client.bodyByArtifact.set(video.id, bytes); f.rebindHand();
  assert.ok(!f.client.run.submission.outcome.missing_deliverables.some(item => item.role === 'video'));
  const result = await auditLiveEvidence(f.manifest, f.options);
  assert.equal(result.verified_runs, 2); assert.equal(criterion(result, 'D2').complete, true); assert.equal(criterion(result, 'H1').complete, false); assert.equal(result.hand_video.scored_hand_produced, false);
});

test('produced hand cannot use a separate control to repair its missing MP4 or unsupported absence claim', async t => {
  const f = await handFixture(t, { produced: true }); await f.videoReview('delivery_control');
  let result = await auditLiveEvidence(f.manifest, f.options); assert.equal(criterion(result, 'D2').complete, false); assert.equal(criterion(result, 'H1').complete, false);
  f.client.run.submission.outcome.status = 'failed'; f.client.run.submission.outcome.missing_deliverables = [{ role: 'video', reason: 'not_produced' }]; f.rebindHand();
  result = await auditLiveEvidence(f.manifest, f.options); assert.equal(criterion(result, 'D2').complete, false);
  const invalid = await handFixture(t, { produced: true, video: true }), video = invalid.client.run.submission.artifacts.find(a => a.id === 'hand-video')!, bytes = Buffer.from('not an MP4');
  video.size_bytes = bytes.length; video.sha256 = sha256Bytes(bytes); video.parts[0]!.size_bytes = bytes.length; video.parts[0]!.sha256 = video.sha256; invalid.client.bodyByArtifact.set(video.id, bytes); invalid.rebindHand(); await invalid.videoReview('delivery_control');
  result = await auditLiveEvidence(invalid.manifest, invalid.options); assert.equal(criterion(result, 'D2').complete, false); assert.equal(result.hand_video.scored_hand_produced, false);
});

test('starter, missing map, renamed map, optional-video seed, altered conditions and same-name task mutations cannot substitute', async t => {
  const starter = await fixture(t); let result = await auditLiveEvidence(starter.manifest, starter.options); assert.equal(criterion(result, 'D2').complete, false);
  const missingMap = await handFixture(t); missingMap.manifest.criteria.D2.runs = ['hand']; result = await auditLiveEvidence(missingMap.manifest, missingMap.options); assert.equal(criterion(result, 'D2').complete, false);
  const renamed = await handFixture(t), fakeMap = task(); fakeMap.id = renamed.map.id; fakeMap.revision = renamed.map.revision;
  // Rebind an authentic synthetic receipt to the renamed starter, so only the release allowlist can reject it.
  const handRecord = structuredClone(renamed.client.run), handDefinition = renamed.client.inputTask;
  renamed.client.run.submission.run_id = renamed.mapRef.run_id; renamed.client.inputTask = fakeMap; renamed.client.receiptReleaseId = 200; renamed.client.receiptAssetId = 201; renamed.client.reportAssetId = 202; renamed.client.rebind();
  renamed.client.fileBytes.set(renamed.mapPath, Buffer.from(canonicalJson(fakeMap))); renamed.client.fileBytes.set(`tasks/${fakeMap.id}/${fakeMap.revision}/seed.txt`, Buffer.from(SEED));
  Object.assign(renamed.mapRef, { submission_sha256: renamed.client.run.receipt.submission_sha256, task_sha256: renamed.client.run.receipt.task_definition_sha256 });
  renamed.client.fileBytes.set(renamed.handPath, Buffer.from(canonicalJson(handDefinition))); renamed.client.run = handRecord;
  result = await auditLiveEvidence(renamed.manifest, renamed.options); assert.equal(result.verified_runs, 2); assert.equal(criterion(result, 'D3').complete, false); assert.equal(criterion(result, 'D2').complete, false);
  for (const mutate of [
    (f: Awaited<ReturnType<typeof handFixture>>) => { f.client.inputTask.title += ' changed'; },
    (f: Awaited<ReturnType<typeof handFixture>>) => { f.client.inputTask.condition.id = 'different-condition'; },
    (f: Awaited<ReturnType<typeof handFixture>>) => { const seed = Buffer.from('A changed hand seed\n'); f.client.inputTask.seed.sha256 = sha256Bytes(seed); f.client.fileBytes.set(`tasks/${f.hand.id}/${f.hand.revision}/seed.txt`, seed); },
    (f: Awaited<ReturnType<typeof handFixture>>) => { f.client.inputTask.deliverables.find(d => d.role === 'video')!.required_for_success = false; },
  ]) { const f = await handFixture(t); mutate(f); f.rebindHand(); result = await auditLiveEvidence(f.manifest, f.options); assert.equal(result.verified_runs, 2); assert.equal(criterion(result, 'D2').complete, false); }
  const original = await handFixture(t), originalDir = 'examples/hand/tasks/cagematch-hand/original-seed-v1'; original.client.inputTask = parseRecord('task', await readFile(`${originalDir}/task.json`)); original.client.inputProject.tasks[0] = `tasks/cagematch-hand/original-seed-v1/task.json`; original.rebindHand(); original.client.fileBytes.set('tasks/cagematch-hand/original-seed-v1/seed.txt', await readFile(`${originalDir}/seed.txt`));
  result = await auditLiveEvidence(original.manifest, original.options); assert.equal(criterion(result, 'D2').complete, false);
});

test('an otherwise exact hand receipt cannot satisfy the audit after a newer verified correction supersedes it', async t => {
  const f = await handFixture(t); await f.videoReview('delivery_control');
  const earlier = f.client.run.receipt.id;
  f.client.run.receipt.id = 'acceptance-correction'; f.client.run.receipt.supersedes = earlier; f.client.run.receipt.accepted_at = '2026-12-05T13:00:00.000Z';
  f.client.receiptReleaseId = 400; f.client.receiptAssetId = 401; f.client.reportAssetId = 402; f.client.syncReceipt();
  let result = await auditLiveEvidence(f.manifest, f.options); assert.equal(result.verified_runs, 1); assert.equal(criterion(result, 'D2').complete, false); assert.equal(criterion(result, 'H1').complete, false);
  f.handRef.receipt_id = f.client.run.receipt.id; result = await auditLiveEvidence(f.manifest, f.options); assert.equal(result.verified_runs, 2); assert.equal(criterion(result, 'D2').complete, true); assert.equal(criterion(result, 'H1').complete, true);
});

test('video name/hash alone, false playback claims, mismatched artifacts and corrupt containers cannot pass H1', async t => {
  for (const change of ['no-review', 'wrong-hash', 'no-probe', 'false-probe', 'zero-decoded', 'no-playback', 'unplayed', 'missing-task', 'bad-mp4', 'unchecked-canonical'] as const) {
    const f = await handFixture(t, { produced: true, video: true }), review = await f.videoReview('scored_hand');
    if (change === 'no-review') f.manifest.files = f.manifest.files.filter(file => file.id !== 'video-review');
    else if (change === 'bad-mp4') { const video = f.client.run.submission.artifacts.find(a => a.id === 'hand-video')!, bytes = Buffer.from('This is not MP4 despite its filename and type.'); video.size_bytes = bytes.length; video.sha256 = sha256Bytes(bytes); video.parts[0]!.sha256 = video.sha256; video.parts[0]!.size_bytes = bytes.length; f.client.bodyByArtifact.set(video.id, bytes); f.rebindHand(); review.video_sha256 = video.sha256; }
    else if (change === 'unchecked-canonical') f.handRef.artifact_checks = f.handRef.artifact_checks.filter(a => a.artifact_id !== 'hand-video');
    else if (change === 'wrong-hash') review.video_sha256 = sha256Bytes('another MP4');
    else if (change === 'no-probe') review.probe_evidence = [];
    else if (change === 'false-probe') await f.evidenceFile('probe', 'probe.json', Buffer.from('I assert playback passed.'));
    else if (change === 'zero-decoded') await f.evidenceFile('probe', 'probe.json', Buffer.from(canonicalJson({ format: { format_name: 'mp4', duration: '1.0' }, streams: [{ codec_type: 'video', codec_name: 'mpeg4', width: 128, height: 128, nb_read_frames: '0' }] })));
    else if (change === 'no-playback') review.playback_evidence = [];
    else if (change === 'unplayed') Object.assign(review, { played_to_end: false });
    else if (change === 'missing-task') review.seven_tasks!.pop();
    if (change !== 'no-review') await f.evidenceFile('video-review', 'video-review.json', Buffer.from(canonicalJson(review)));
    const result = await auditLiveEvidence(f.manifest, f.options); assert.equal(criterion(result, 'H1').complete, false, change); assert.equal(result.hand_video.verified, false, change); assert.equal(result.certified, false);
  }
});

test('old schema, missing H1, wrong implementation candidate and stale hand receipt remain visibly incomplete', async t => {
  const f = await handFixture(t); await f.videoReview('delivery_control');
  for (const change of ['old-schema', 'missing-h1', 'wrong-candidate', 'stale-receipt', 'changed-task-digest'] as const) {
    const value = structuredClone(f.manifest);
    if (change === 'old-schema') Object.assign(value, { schema_version: 1 });
    if (change === 'missing-h1') delete (value.criteria as Partial<typeof value.criteria>).H1;
    if (change === 'stale-receipt') value.runs[0]!.receipt_id = 'unavailable-older-receipt';
    if (change === 'changed-task-digest') value.runs[0]!.task_sha256 = sha256Bytes('other task');
    const options = { ...f.options, ...(change === 'wrong-candidate' ? { expectedImplementationCommit: '9876543210abcdef9876543210abcdef98765432' } : {}) };
    const result = await auditLiveEvidence(value, options); assert.equal(result.schema_version, 2); assert.equal(result.criteria.length, 11); assert.equal(criterion(result, 'D2').complete, false, change); assert.equal(result.complete_for_review, false); assert.equal(result.certified, false);
    if (change === 'old-schema' || change === 'missing-h1' || change === 'wrong-candidate') assert.equal(result.verified_runs, 0);
  }
});
