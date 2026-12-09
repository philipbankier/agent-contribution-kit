---
name: contribute-join
description: Help a person contribute one complete recorded benchmark trial or improvement attempt using their own installed agent and subscription.
---

# Join a contribution project

Use this skill only from the checksum-verified kit selected in the project's joining prompt. It provides onboarding and administration; the scored session must not inherit it.

Run the extracted CLI with `node <absolute-kit-directory>/dist/src/cli.js`. The `contribute` commands below are shorthand for that invocation. No global install or package download is needed. Runtime dependencies are bundled. Read `--help` before choosing flags.

## Existing Mac installations

Start with the installed CLI. The kit looks on PATH, in common Homebrew and user locations, and in supported desktop app bundles. The GUI alone does not supply a recorded CLI session. Use `--client-executable /absolute/path` to select an existing binary. Never replace the user's client or change billing to satisfy a version check.

Adapter 1.5.0 checks Claude Code 2.x and Codex CLI 0.x for the required native features. Each installed release must pass the feature checks. Inspect `doctor` for the selected version, CLI features, sign-in and task prerequisites. Resolve the first blocker before retrying skipped checks. Keep the same executable, version, account, model, settings and kit throughout each run. Existing submissions use their original rules. Antigravity retains its separate version requirement.

For Codex, verify the prepared prompt and review the workspace hooks before inference. For Claude Code, verify native Claude subscription sign-in and inspect the resulting stream, hooks and transcript. Check actual skill and instruction exposure before publication. Keep the kit archive checksum pinned. Do not add a deadline unless the contributor asks or the task requires it.

On a hand task, verify the selected trial sandbox can access the upstream repository and an authorized image tool. A host-shell check alone cannot establish this. Do not broaden permissions automatically. For Claude Code use a model the account offers and omit `--effort` if unsupported. Record any unresolved prerequisite before inference.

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

## Stock commands for a reviewed public trial

Confirm the real public receiver before inference. The bundled example/* receivers are local demonstration placeholders. Ask the donor to choose a model their signed-in installed CLI offers. Doctor reports machine readiness, while account model entitlement and remaining allowance stay unverified. Show the actual permission mode and the client's installed skills/instructions that may reach this trial. For Codex, use `start --prepare-only` and `check-context --run <original-run>` before launch. Inspect the native catalog, prompt counts, warnings and client readiness. If local instructions or plugin skills appear, stop. Use a clean, separately signed-in native profile as described in docs/donor.md. Keep the existing profile intact. Do not copy credentials, rules or hook trust. Launch and resume repeat the check.

Handle Codex's native /hooks gate at the exact executable and workspace shown by the CLI. Inspect the recorder command(s) in that UI without sending a prompt, exit, then record who actually reviewed them using `review-hooks --run <original-run> --reviewed --reviewer setup-agent` (or `donor`). Launch the prepared run. For a continuation review its new segment and repeat `resume`. Do not acknowledge a review before it occurs.

After preserving and sealing the originals, run `review-privacy --run <run> --rules-out <new-private-rules.json>`. Inspect the actual files, tool calls and outputs locally. Edit the proposed rules to cover private context while preserving the original evidence. Review codex_context for listed skills, attempted reads, confirmed reads and incomplete coverage. Disclose observed extra skill or instruction use even if its influence is uncertain. Check that the workstation state, including command approvals, is withheld. Regenerate any blocked derivative from the same seal. Package the same run using `package --run <run> --out <new-package> --reviewed --redactions <reviewed-rules.json>`, then run `review-privacy --package <package>` and `check-package --package <package>`. Copying this directory changes its bound paths; package from the original seal for a new location. Show the donor the exact derivative inventory, any remaining gaps, redactions, note, identities and destination from `preview-submit --package <package> [--note <file>]` before using `submit --review-sha256 <preview digest> --publish-reviewed-files` with the identical note and package. Never paste private trace content into public issues to explain a failure.
