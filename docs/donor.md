# Contribute with your current agent

Paste the creator's joining prompt into your signed-in Codex or Claude session. Your agent uses the selected model, effort and authorized permissions, completes one fresh attempt, prepares the files privately and shows you one publication preview. Approve that preview when you are happy to share it.

No separate profile, pinned client version or setup questionnaire is required by default. A creator can choose stricter conditions. The helper asks only for a choice or permission it does not already have. Native trust, sign-in and provider consent prompts remain yours to resolve; the helper never copies credentials or silently changes accounts, permissions or billing routes.

## Evidence and task quality

New tasks use reviewed evidence. Missing transcripts, hooks or model observations are disclosed; a useful contribution can be **Accepted · limited evidence**. Requested model and effort remain separate from what was actually observed. Strict tasks require their complete declared evidence, and published tasks without an evidence-policy setting retain historical strict behavior.

Corrupt artifacts, contradictory identities, fabricated claims and explicit task-condition violations remain blockers. An honestly recorded poor result, refusal or permitted interruption is useful. Task quality, device playtests and actual source adoption are separate decisions. A skin candidate can be accepted for review without being applied.

## Your helper handles the commands

Use the exact checksum-verified kit from the joining prompt. Runtime dependencies are bundled. Node and the selected signed-in client are needed locally; GitHub and `gh` are needed only for submission. The example receiver `example/starter-benchmark` is a local rehearsal, not a public destination.

The helper checks readiness and keeps the same model and effort through execution. Codex Persistent is used only when that model supports it; unsupported selections produce a clear finding rather than a silent substitution. Missing optional creative tools count toward the outcome. No default deadline applies.

The technical flow is `doctor`, `start`, `status`, `outcome`, `seal`, `package`, `check-package`, `preview-submit`, `submit`. An already authorized run can use `--confirm-run` directly after readiness. `--prepare-only` stops before inference. Your onboarding conversation and other entries stay out of the fresh scored session.

For Claude's Code tab the helper prepares a workspace, supplies the exact seed in one new session and collects the resulting evidence. It does not switch to a CLI account as a fallback. Claude app and Terminal real-client verification are reported separately; fixtures are not evidence of either working on your machine.

## Check the destination, model and recorder

`doctor` reports local execution readiness separately from GitHub submission readiness. It cannot guarantee remaining allowance or model entitlement before the provider responds. A missing sign-in or active billing override needs resolution; dormant provider configurations should not interfere.

Reviewed Codex tasks use existing authorized permissions and do not require optional recorder hooks. `check-context` can disclose local guidance and skills without disabling your setup. For strict tasks, follow the frozen requirements. If they require native hook review, inspect the exact command in the reported workspace and use `review-hooks --reviewed` only after a real review. Never copy another workspace's trust settings.

## Check a private seal without exporting

After sealing, point the command at the original run directory containing `run.json`. A dev.12 run can be checked with a build that includes this option. The original dev.12 CLI only accepts a package.

```sh
node dist/src/cli.js --json check-package --sealed-run "$RUN_DIRECTORY" \
  --expect-seal-sha256 "$RECORDED_SEAL_SHA256"
```

Use the lowercase `seal_sha256` from an independently retained receipt. Omit the digest option to check local consistency alone. The command reads the original definitions, seed, seal and indexed files, rechecks native evidence and delivery conditions, and prints a summary. It creates no files, reads no export and makes no upload. Keep the identifiers and hashes private.

The result includes the recorded outcome, `admission`, `evidence_policy` and `evidence_coverage`. Exit 0 means eligible under the task policy, which can include limited evidence on reviewed tasks. Exit 6 indicates blocking findings or insufficient evidence. A digest mismatch exits 7. A missing or damaged seal cannot produce a successful receipt. Recorder ranges must have both endpoints, run in order and avoid overlap across segments. V2 allows both endpoints to be absent. An incomplete pair is a structural error even under reviewed evidence policy.

Task quality and publication remain separate. The result reports `package_checked: false`. It cannot verify redactions, packaged bytes, an improvement proposal or creator acceptance. Use `check-package --package` separately for a saved package. The two inputs are mutually exclusive.

## One publication preview

For a reviewed task, `package --run RUN_DIRECTORY --out NEW_PACKAGE_DIRECTORY` automatically selects privacy redactions and packages sealed original outputs. This is local preparation, not approval to publish. Original private evidence remains intact. Historical or strict tasks may require explicit `--reviewed` and a private redaction selection.

`check-package` applies the same evidence policy used for PR validation and acceptance. Eligible limited-evidence packages pass reviewed checks. Strict evidence gaps remain unresolved; integrity and condition failures block either policy. Use `review-package --package PACKAGE_DIRECTORY` to inspect saved files without GitHub.

When GitHub is available, `preview-submit --package PACKAGE_DIRECTORY` shows the exact public files, requested and observed configuration, coverage limits, credited account, destinations, PR title/body and optional note. Review the actual files: automatic scans cannot identify every private detail or determine redistribution rights. Skill contents stay private unless you explicitly choose exact files to include.

After approval, the helper submits with `--review-sha256 PREVIEW_DIGEST --publish-reviewed-files`. The approved digest binds the exact package and publication details. A changed package needs a new preview. Owners submit through a contribution branch in their repository; other contributors use their own fork.

If GitHub or an upload fails, keep the package and retry submission. No model work repeats. Accepted files are copied to creator-owned storage and checked before a receipt is issued. Public files can be copied by others; keep private instructions, connector details and credentials out of the preview.

## Task-specific setup

OpenPop's verified baseline, Unity/Android tools and hardware belong to the task's own requirements; see [OpenPop](openpop.md). For the hand benchmark, see [hand readiness](hand.md). A missing optional tool is an honest limitation. Explicit task requirements stay binding.

Use a separate profile only by choice or an explicit creator condition; never remove your normal client configuration. Dedicated profile disposal requires your approval and does not remove the normal account or Keychain entry.

## Withhold an optional private output

If review finds private details in a sealed optional generated file, create a new package with `package --run RUN --out NEW_DIRECTORY --exclude-output ARTIFACT_ID`. The original seal stays unchanged and the preview discloses the omitted optional ID. This cannot remove required deliverables or execution evidence. Use evidence redaction for private native fields; never edit model output during packaging.
