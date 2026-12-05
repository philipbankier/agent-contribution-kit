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

Start from [the unconfigured template](live-evidence.template.json). It deliberately fails validation until every concrete field is filled. It contains all D1–D10 observation names, and the auditor rejects missing or unknown criteria. Do not replace missing evidence with invented hashes or assertions.

| Field | Required meaning |
| --- | --- |
| `implementation_commit` | Exact 40-character reviewed implementation commit; must match the root audit's expected revision. |
| `review` | Named participant, real ISO review time and evidence-file ID containing the review. |
| `files` | `{id,path,sha256,size_bytes,source:"live",description}`. Paths are relative to the evidence directory; hashes cover exact reviewed bytes. Links, traversal and synthetic provenance are rejected. |
| `participants` | `{id,github_login,own_accounts:true,independent_creator,nontechnical,attestation_file}`. Every person has a distinct login and a reviewed attestation file. Booleans are recorded human claims, not automatic verification. |
| `runs` | `{id,repository,run_id,receipt_id,submission_sha256,task_sha256,evaluation_file,artifact_checks}`. Every referenced acceptance is independently inspected, current and eligible. `evaluation_file` is an evidence-file ID for an `EvaluationV1` JSON record, or `null`. |
| `artifact_checks` | Within each run, an array of `{artifact_id,sha256}`. Each selected original is anonymously downloaded/reassembled and checked. D10 requires every accepted artifact for its designated runs, not only a thumbnail; the auditor additionally retrieves every creator-retained baseline in those receipts. All bytes count toward the transfer ceiling. |
| `criteria` | Every D1–D10 entry has `runs` (run-reference IDs) and the fixed `observations`. Each observation has `evidence` (nonempty evidence-file IDs) and `reviewed_by` (participant ID). |
| `human_sessions` | `{participant,kind,run,rescue_count,time_to_first_work_seconds,upload_retries,review_minutes,confusing_steps,evidence}`. `kind` is `creator_setup`, `benchmark` or `improvement`. D1/D6 require zero rescue and identity/task-kind binding. |
| `clients` | `{client,version,os,arch,run,scenarios}` for the exact accepted client run. Required scenario keys are `fresh_root_child`, `nested_or_reawakened_child`, `interruption_exact_session_resume`, and `subscription_mode`, each with evidence-file IDs. All three clients are required. |
| `max_download_bytes` | Reviewed aggregate transfer ceiling, at most 1 TiB. Exceeding it leaves the audit incomplete; no automatic increase. |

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

The tests under `tests/integration/live-audit.test.ts` fabricate records to test these rules. Their passing output is explicitly synthetic and cannot satisfy the real release gate.
