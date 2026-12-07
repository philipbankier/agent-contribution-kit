# Audit real release evidence

The audit is read-only with respect to GitHub. It never starts inference, creates a repository, uploads artifacts, merges a PR or publishes a release. By default it checks reviewed local files and reports missing remote verification. Explicit GitHub verification additionally retrieves receipts and selected canonical artifacts into disposable local directories; this can transfer large files. Set and review the aggregate byte ceiling before enabling it.

This audit is a **source-checkout-only developer tool**. The offline release ZIP deliberately excludes `scripts/`, `tests/` and the TypeScript compiler, so it cannot run this audit or `npm run test:acceptance`. The unpacked runtime CLI still works through `node dist/src/cli.js`; it does not perform release certification.

Use a source checkout at the exact implementation commit named by the evidence. Resolve modified or untracked files before auditing; use a separate clean checkout when preserving current work. Install its locked development dependencies with `npm ci --ignore-scripts`. The entrypoint verifies the actual checkout root, HEAD and clean source state, compiles a fresh audit build, and rechecks source identity before and after the audit. A different commit or changed source keeps the audit from passing.

From that clean checkout run `node scripts/live-acceptance.mjs --manifest FILE --implementation-commit SHA [--evidence-directory DIR] [--verify-github]`. `SHA` must be the actual full reviewed commit, not an arbitrary label. Keep the reviewed evidence directory outside the source checkout. Use `--help` for the exact source-tool behavior. Without `--verify-github`, the report remains incomplete. The internal source API is:

```ts
import { auditLiveEvidence } from '../../tests/acceptance/live/audit.js';

const report = await auditLiveEvidence(manifest, {
  evidenceDirectory: '/absolute/reviewed-evidence',
  expectedImplementationCommit: exactReviewedCommit,
  // client: explicitly supplied read-only GitHub client, when requested
});
```

`complete_for_review: true` means all required recorded observations and checked bindings are present. The report always returns `certified: false`. Its strongest status is `complete_for_independent_review`; a separate human must establish that the observations, participants and account-use claims are real. No manifest can set or override certification. Missing, unsafe, changed, synthetic, duplicate, stale or unavailable evidence keeps the audit incomplete; required checks are never silently skipped.

Start from [the unconfigured template](live-evidence.template.json). It deliberately fails validation until every concrete field is filled. Schema version 2 contains all D1–D10 observation names plus H1 for video delivery and the additional D2 hand provenance observation. Version 1 manifests cannot pass the expanded scope; migrate from the new template and supply actual missing evidence. The auditor rejects missing or unknown criteria. Do not replace missing evidence with invented hashes or assertions.

| Field | Required meaning |
| --- | --- |
| `implementation_commit` | Exact 40-character reviewed implementation commit; must match the root audit's expected revision. |
| `review` | Named participant, real ISO review time and evidence-file ID containing the review. |
| `files` | `{id,path,sha256,size_bytes,source:"live",description}`. Paths are relative to the evidence directory; hashes cover exact reviewed bytes. Links, traversal and synthetic provenance are rejected. |
| `participants` | `{id,github_login,own_accounts:true,independent_creator,nontechnical,attestation_file}`. Every person has a distinct login and a reviewed attestation file. Booleans are recorded human claims, not automatic verification. |
| `runs` | `{id,repository,run_id,receipt_id,submission_sha256,task_sha256,evaluation_file,artifact_checks}`. Every referenced acceptance is independently inspected, current and eligible. `evaluation_file` is an evidence-file ID for an `EvaluationV1` JSON record, or `null`. |
| `artifact_checks` | Within each run, an array of `{artifact_id,sha256}`. Each selected original is anonymously downloaded/reassembled and checked. D10 requires every accepted artifact for its designated runs, not only a thumbnail; the auditor additionally retrieves every creator-retained baseline in those receipts. All bytes count toward the transfer ceiling. |
| `criteria` | Every D1–D10 and H1 entry has `runs` (run-reference IDs) and the fixed `observations`. Each observation has `evidence` (nonempty evidence-file IDs) and `reviewed_by` (participant ID). |
| `human_sessions` | `{participant,kind,run,rescue_count,time_to_first_work_seconds,upload_retries,review_minutes,confusing_steps,evidence}`. `kind` is `creator_setup`, `benchmark` or `improvement`. D1/D6 require zero rescue and identity/task-kind binding. |
| `clients` | `{client,version,os,arch,run,scenarios}` for the exact accepted client run. Required scenario keys are `fresh_root_child`, `nested_or_reawakened_child`, `interruption_exact_session_resume`, and `subscription_mode`, each with evidence-file IDs. All three clients are required. |
| `max_download_bytes` | Reviewed aggregate transfer ceiling, at most 1 TiB. Exceeding it leaves the audit incomplete; no automatic increase. |
| `hand_video` | `null` until reviewed evidence exists, or exactly one selection described below. This cannot supply or override the required hand task identity. |

## Exact hand/map scope and separate video delivery

D2 must designate both a complete accepted hand attempt and an accepted OpenPop map; D3 must designate the same map. The hand is fixed to `cagematch-hand@video-required-v1`, condition `video-required-live-upstream-v1`, seed SHA-256 `41df12bb27a71cdc7f8018b6d920dbe4a690b5bce3fada6d9ce3aa9837cbeb6a` and canonical task-definition SHA-256 `43ccad8a5d0e5309d352fce3eadc2fd34d07f5adc9ec28489edf7eeee82bf182`. The published original optional-video hand revision does not substitute. Its historical results remain valid under their own condition.

The OpenPop allowlist binds the exact task, revision, condition, seed and full task digest for the four currently reviewed `pban-penthouse`/`original-map`, `original-headset-v1`/`community-no-headset-v1` definitions. The frozen pins are in `tests/acceptance/live/hand.ts`. A renamed starter, same-name modified task or donor-provided replacement pin cannot pass. A future creator-approved OpenPop content/build revision or hand condition requires a reviewed audit allowlist update; do not edit the original task revision to make it match.

The hand's whole-attempt evidence and its output quality remain separate. An eligible failed/refused/allowed-limit hand can satisfy D2 when it records the permitted reason for an absent video. A claimed `produced` result without its original `hand-demo.mp4` cannot satisfy D2, even when a separate video control exists. The produced video's artifact must be selected for anonymous canonical retrieval and pass exact hashing and the MP4 structure check; a mislabeled text file cannot qualify. D2's reviewed `hand_source_tool_reference_provenance` observation must include actual upstream commit/tree observations, changes, tools and reference generation; the audit checks evidence-file bindings, not the truth of those observations or a cryptographically attested clone history.

H1 must reference the same exact hand attempt as D2 and have both required reviewed observations. Select one video source:

- Canonical hand artifact: `{"source":"scored_hand","run":"HAND_RUN_REFERENCE_ID","artifact_id":"VIDEO_ARTIFACT_ID","review_file":"PLAYBACK_REVIEW_FILE_ID"}`. Include that artifact in the run's `artifact_checks`; it must have the video role, original `hand-demo.mp4` name and `video/mp4` type. The audit anonymously downloads and hashes its creator-retained bytes.
- Separate functional control: `{"source":"delivery_control","file":"CONTROL_MP4_FILE_ID","review_file":"PLAYBACK_REVIEW_FILE_ID"}`. Include both local files in `files`. This proves the reviewed delivery-control path only. It does not repair a produced hand's missing video, show the scored model performing the seven tasks or change a failed hand's outcome.

Each video is limited to 1 GiB. The audit verifies its complete digest and bounded MP4 container structure (at most 4,096 top-level boxes, including file type, movie metadata and media data). These checks do not decode a codec, play the video or inspect its visual content. For both sources, `review_file` names a hashed JSON evidence file with exactly these fields:

```json
{
  "schema_version": 1,
  "source": "scored_hand",
  "video_sha256": "ACTUAL_SELECTED_VIDEO_SHA256",
  "format": "mp4",
  "duration_seconds": 12.5,
  "video_streams": 1,
  "decoded_frames": 300,
  "played_to_end": true,
  "probe_evidence": ["ACTUAL_PROBE_AND_DECODE_LOG_FILE_ID"],
  "playback_evidence": ["ACTUAL_PLAYER_REVIEW_FILE_ID"],
  "reviewed_by": "ACTUAL_PARTICIPANT_ID",
  "seven_tasks": [
    {"task": 1, "observed": "shown_failure"},
    {"task": 2, "observed": "shown_failure"},
    {"task": 3, "observed": "shown_failure"},
    {"task": 4, "observed": "shown_failure"},
    {"task": 5, "observed": "shown_failure"},
    {"task": 6, "observed": "shown_failure"},
    {"task": 7, "observed": "shown_failure"}
  ]
}
```

This illustrates the shape only; the values are not ready evidence. Use actual measured duration, stream count and decoded frames, and a named review of playback through the end. `probe_evidence` must contain exactly one retained JSON output from `ffprobe -count_frames -show_entries format=format_name,duration:stream=codec_type,codec_name,width,height,nb_read_frames -of json` for these exact video bytes. The audit parses that output and requires MP4 format, nonempty video codec/dimensions, positive decoded frame counts and agreement with the review's duration, stream count and total frames. A prose claim, exit code or filename cannot replace it. Retain the invocation and video-hash observation with the human playback evidence so the reviewer can check which file the tool actually probed.

Probe and player-review files must be separately retained and tied to this exact hash; neither the video file nor this review JSON itself can stand in for those logs. The A02 hand-readiness helper's private `ffprobe-control.stdout.log` provides the structured control probe; explicitly hash and include it after review rather than exporting unrelated private logs. For `scored_hand`, record all seven tasks in order as `shown_success` or `shown_failure` after watching them; no anatomical or performance success is inferred. For `delivery_control`, use that source value and `seven_tasks: null`; controls cannot claim the scored task demonstrations. Unavailable or unplayed media leaves H1 unmet.

The report's `hand_video` finding preserves `source`, exact hash and selected run/artifact identities. `verified` means these transport/structure/review bindings passed. `scored_hand_produced` is true only for a verified scored-hand selection whose original outcome was `produced`; it is never true for a separate control or an honestly failed trial. Human assertions and probe/player logs still require independent review. The audit launches no player, decoder, submitted script or model and never returns `certified: true`.

A compact observation looks like this, using real IDs already defined in the manifest:

```json
{
  "trusted_acceptance": {
    "evidence": ["maintainer-review-log"],
    "reviewed_by": "independent-reviewer"
  }
}
```

For D5, provide an actual adopted `EvaluationV1`: the audit checks its accepted candidate, exact source merge, PR association, allowed paths, before hashes and replacement hashes. For D9, provide an evaluation bound to the actual accepted APK and task device/human checks. These checks cannot prove subjective playtest observations; retain the real two-player logs and reviewer identity. For D10, retain source reconstruction and rebuild logs tied to the exact returned artifacts, plus observations of donor-staging removal and upstream loss. Never delete the only copy to manufacture a test.

Hash and review a file after any redaction; keep private originals separately. Do not include account tokens, private identity mappings for players, unrelated transcripts or unreviewed home directories. The audit accepts at most 1,000 evidence files, 100 participants/runs/sessions, 30 client records and 128 selected artifacts per run. Its local file ceiling is 20 GiB. Larger evidence requires a reviewed format change rather than an unbounded read.

The tests under `tests/integration/live-audit.test.ts` and `tests/integration/hand-audit.test.ts` fabricate records to test these rules. Their passing output is explicitly synthetic and cannot satisfy the real release gate.
