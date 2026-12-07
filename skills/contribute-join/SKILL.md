---
name: contribute-join
description: Help a person contribute one complete recorded benchmark trial or improvement attempt using their own installed agent and subscription.
---

# Join a contribution project

Use this skill only from the checksum-verified kit selected in the project's joining prompt. It provides onboarding and administration; the scored session must not inherit it.

Run the extracted CLI with `node <absolute-kit-directory>/dist/src/cli.js`. The `contribute` commands below are shorthand for that invocation; no global install or package download is needed. Runtime dependencies are bundled. Read `--help` before choosing flags.

## Before work begins

Read the creator-controlled project and task definitions. Show the person the available task, its hardware condition, supported local environment, approximate downloads/disk needs and human sign-in/license steps. Help them choose one task, supported client, model and effort. Explain the published continuation and wall-time policies. Do not invent a supported client version or a successful device check.

Use `contribute doctor --project "<project>" --task <id@revision> --agent <client> --model <model>` before inference. Add `--included-plan` only for the person's declared eligible included-plan use and `--acknowledge-setup` after completing the displayed human prerequisites; readiness deliberately blocks missing declarations. Sign-in stays in the native Claude Code, Codex or Antigravity CLI and GitHub CLI. Never ask the person to paste tokens into chat. Do not copy credential folders, switch to an API key, enable paid overflow or purchase credits. Where subscription mode is declared rather than independently observed, say so.

Explain the concrete execution access and get the person's authorization before starting the model or granting access. Do not select a permission-bypass flag. Preserve existing files and personal data.

## Run one whole attempt

Use the kit's start operation to create the sealed declaration, recorder and a fresh native session. Feed it the exact versioned seed and approved materials. Do not fork the onboarding conversation into the scored agent. Exclude other results, legacy references, judged galleries and unrelated history. Do not coach the creative work during the trial.

If the person stops the run or the allowance runs out, preserve evidence. A quota interruption is not completion. Resume the same run only if its unchanged task/condition/model and native continuation policy permit it; otherwise explain why a fresh trial is needed. Do not rerun inference to repair an upload.

## Review and submit

Package original outputs and only the linked native sessions. Show the person the export inventory and redaction summary before upload. Never fabricate a trace, repair a model's work, hide an unsuccessful trial, or upload secrets or unrelated sessions. Explain any missing evidence plainly.

Use the helper's submission operation to stage verified parts in the person's fork and open the single-run PR. Resume transfer on failure. A result PR may add only its new manifest and optional note. A skin candidate carries target-only change artifacts; it does not automatically modify the source project.

Explain the resulting state: submitted, evidence eligible, creator accepted, candidate approved and adopted are different. A faithful poor result is useful. No green check or successful process exit alone proves a playable map.
