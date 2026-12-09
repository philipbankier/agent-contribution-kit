# GitHub provider and trusted workflow boundary

This module stages one donor run, opens one small PR, fetches immutable Git records, and derives trusted validation statuses. It never runs a submitted APK, source tree, archive member, shell command, Git hook or PR workflow. Acceptance, canonical custody, evidence admission and receipts live in the validation/creator modules.

## API

- `new GitHubClient(new GitHubRestApi({token: githubCliToken}))` uses the authenticated GitHub CLI token in memory. `GitHubApi` and `HttpDriver` are injectable for deterministic tests. API requests use version `2026-03-10` except for single-PR and commit-to-PR reads, which use `2022-11-28` to retrieve GitHub’s `merge_commit_sha`. The verified Git commit must have the validated base and donor head as its two parents.
- `ensureFork(client, canonical)` resolves the authenticated user's public fork and verifies its numeric parent identity. `stageArtifacts(client, {canonical,fork,run_id,artifacts,journal_path?})` verifies local parts, resumes a marker-bound release, reads back every asset, publishes it, and reads it back anonymously. Changed packages receive another content-addressed release revision; corrupt published packages are refused.
- `submitRun(client, {canonical,fork,submission,note?,journal_path?})` writes only the small manifest and optional text note through the Git data API. One deterministic branch and PR correspond to a run. Retry never reruns a model, forces a ref, or creates another PR for the same branch. An omitted note preserves an existing note when the manifest is reused; a supplied note is checked on reuse, including closed merged PRs.
- `downloadArtifactPart(client, part, destination, {anonymous=true,signal?})` resolves numeric repository/release/asset IDs, checks public publication and asset membership, and streams an exact size/SHA-256 download into a new local file. Whole-file reassembly/hash verification remains required through the artifact engine.
- `parseTrustedPolicy(value)` validates creator configuration. `prepareTrustedContext(client, policy, trigger)` binds API repository/workflow/run/PR/head/base identities, fetches bounded Git blobs, and selects the submission, creator-data or maintenance route. `assertFreshContext` repeats the current-head/base/default-branch checks.
- `runValidationJob(client, policy, trigger, identity, validateForWorkflow)` produces a bounded canonical decision. `publishValidationStatus` verifies exact decision/report hashes, the current validator run/attempt and its report artifact, then derives the status from the authoritative report. Neither API accepts an arbitrary status override. Creator-data and maintenance decisions carry no fabricated benchmark report or run UUID.
- `assertProtectedBranch` requires classic branch protection with strict app-bound status checks, admin enforcement, no force pushes/deletions, stale-approval dismissal where applicable, and no review-bypass allowances. `mergeExactHead` supplies the exact expected head and checks both actual merge parents. A final-window base change returns `verified:false`; the caller must revalidate the actual merge before issuing a receipt. There is no rollback or bypass path.

`mergeExactHead` must be called only after an explicit creator decision, independent exact-head evidence validation and verified canonical custody. A successful GitHub check is not acceptance. Rule/task digests and receipt publication are the acceptance helper's responsibility.

## Creator workflow setup

Copy `templates/project/.github` into a project only through creator setup. Setup must write these two files from reviewed values:

1. `.github/contribute/toolchain.json`: exactly `repository`, `tag`, `asset` (a ZIP filename), and `sha256`. The SHA must identify the reviewed distributable containing `dist/src/github/index.js`, `dist/src/contracts/index.js`, `dist/src/validation/workflow.js` and its runtime dependencies. There is no mutable-main or npm-latest fallback and no sample checksum that counts as configured.
2. `.github/contribute/policy.json`: the `TrustedPolicy` object. Advisory and validator paths must identify different `.yml`/`.yaml` files under `.github/workflows/`; the status context and GitHub app ID must match branch protection. Every configured ordinary maintenance check binds a name, app ID and workflow ID. With no ordinary checks configured, maintenance review refuses to pass.

The advisory `pull_request` workflow has only read permission and runs a static notification. Its success, logs and artifacts are never evidence. The trusted `workflow_run` job checks out exactly `github.sha`, which must match the current default-branch revision through the API. It downloads and hashes the pinned kit before extraction. Validation has read-only permissions; a separate status job receives only its bounded decision artifact and has `statuses:write`. The status job downloads an artifact ID emitted by its own trusted validation job, not an upstream donor artifact.

If GitHub omits the association for a successful fork notification, the validator looks up the numeric direct fork, requires a single PR in that branch’s history, checks that it is open and verifies the PR’s head, repository IDs and current default-branch base. Ambiguous or stale fork associations fail closed. A maintainer may dispatch the trusted validator with exact `pr_number`, `head_sha`, `base_sha` and `review_maintenance=false`. Both the dispatching and rerunning actors need current repository write permission. Maintenance requires `review_maintenance=true` and API-bound passing ordinary checks. This route posts a maintenance status; it never merges automatically or claims benchmark eligibility. First-time fork runs may still need GitHub's normal workflow approval.

Protected-branch verification supports the explicit classic protection configuration above. A ruleset-only repository is not silently treated as equivalent. The creator must configure and verify the supported protection path before acceptance. GitHub can still reject a merge for additional repository rules; the helper never bypasses them.

## Bounds, recovery and trust limits

JSON replies are bounded (16 MiB default), Git records are bounded and regular-file-only, changed PR files are capped at 300, assets at 1,000 per release, uploads/downloads at 256 MiB per part, redirects at five, and GET attempts at three by default. API requests have a 30-second deadline; part transfers have a separate ten-minute deadline so normal connections can upload large parts. Overrides remain bounded. Staging is sequential. Asset redirects accept only named GitHub delivery hosts over HTTPS, pin public DNS results, and strip credentials outside `api.github.com`. No arbitrary donor URL is fetched.

A journal is an atomic private progress record, not an authority. Resume independently rechecks remote inventory and every reused part. An interrupted empty `starter` asset may be deleted only from the marker-bound draft staging release; uploaded or published corrupt data is never silently replaced. Lost creation/upload/PR responses are reconciled against remote identities. Accepted durability depends on the creator's later canonical copy and receipt, not the donor release or ephemeral Actions artifact.

Current checks are injected API/transport fixtures plus real local hashing, files, Git-object verification and template execution guards. They prove these boundaries without creating repositories, uploading to GitHub, spending model allowance or claiming live GitHub certification. The root live acceptance gate must still exercise actual fork permissions, Actions triggering, public release delivery, strict branch protection and the final-window merge race.

## Primary references reviewed

- [Workflow events and `workflow_run`](https://docs.github.com/en/actions/reference/workflows-and-actions/events-that-trigger-workflows#workflow_run)
- [Workflow API identity and filename lookup](https://docs.github.com/en/rest/actions/workflows?apiVersion=2026-03-10)
- [Workflow run API](https://docs.github.com/en/rest/actions/workflow-runs?apiVersion=2026-03-10)
- [Actions artifact run/repository metadata](https://docs.github.com/en/rest/actions/artifacts?apiVersion=2026-03-10)
- [Release assets and download redirects](https://docs.github.com/en/rest/releases/assets?apiVersion=2026-03-10)
- [Pull request exact-head merge](https://docs.github.com/en/rest/pulls/pulls?apiVersion=2026-03-10)
- [Protected branches](https://docs.github.com/en/rest/branches/branch-protection?apiVersion=2026-03-10)

The action SHA pins were resolved from the official `actions/checkout`, `actions/setup-node`, `actions/upload-artifact` and `actions/download-artifact` v6 tags. Creator kit bytes remain separately SHA-256 pinned.
