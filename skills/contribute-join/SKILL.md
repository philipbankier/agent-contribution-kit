---
name: contribute-join
description: Help someone run and review a contribution with their own signed-in agent.
---

# Join a contribution project

Use `node "/absolute/kit/dist/src/cli.js" --json` for each command below. Use the archive after verifying the exact SHA-256 in the creator's JOIN.md. Never install a replacement client, alter global settings or copy credentials. Use a local folder outside the project for private evidence.

## Check first

Read project.json, the selected task and its seed. Use the current agent. For Claude's Code tab choose `--agent claude-code --surface desktop`, for Terminal use `--agent claude-code`, and for Codex use `--agent codex`. Run `doctor --project <project> --task <id@revision>` with that selection before spending any model allowance. The helper checks the active app identity itself. App sign-in is independent of Claude CLI login. Doctor checks GitHub separately. A contributor needs their own GitHub account and a signed-in gh session for submission. The destination owner cannot be the donor. Never change accounts silently.

For a task with `extensions.participation`, retain local skills, instructions, plugins and connectors by default. Explain any missing capabilities, creator restrictions and remaining uncertainty in one sentence. Advisory findings count toward the attempt. Do not require an image generator, a particular client version, a 20 GiB reserve or a separate profile unless the task explicitly requires it. For historical tasks follow their frozen prerequisites, access and isolation rules in docs/donor.md.

Use the current signed-in client, model and effort unless the contributor specifies otherwise. A fresh session uses the same account. If the request already authorizes one included-plan run and the choices are clear, proceed without a setup question. If a choice or permission is missing, ask once for just what is missing. A request to prepare stops before inference. Never enable API billing, paid overflow, permission bypass or a default deadline.

Check the exact selection with doctor. Pass the same model and effort to start. For Codex Persistent, use `--effort persistent` with the selected model. Never substitute another effort or change global settings. Use a dedicated profile only by explicit choice or when the task requires it. Explain a strict requirement before creating a profile. A provider conflict is not evidence of an expired login. Ask for sign-in only when the selected client actually needs it. A GitHub submission problem does not block a local trial. No tokens in chat.

## Run once

Use `start` with the same project, task, client and surface, plus `--model <id> --included-plan` after confirmation. A trial always starts fresh. Keep this discussion and other submissions out of the scored session. Never coach, repair the work, or switch models on failure.

- Claude app — use `--prepare-only`. Open one new Code session in the exact returned workspace, without a worktree or inherited conversation. Use the returned background separately and pass the exact seed, including line endings. Give only the returned reply for creative questions. Never use it to approve permissions, sign-ins, spending, data sharing or other consequential actions. When the session ends, run `collect --run <run_directory>`. If discovery is ambiguous, identify the exact session with `--session-id` or `--transcript`. Preserve the evidence label and reported gaps. No CLI sign-in or CLI fallback.
- Claude Terminal — choose `--confirm-run` in the ordinary native mode. Use `--mode auto` only if selected and supported. Record tool denial as an outcome. An expired login requires native sign-in before a new trial.
- Codex — use `--prepare-only`, then `check-context --run <run_directory>` and `launch --run <run_directory> --confirm-run`. Existing-profile counts are disclosure. If native trust is missing, inspect only this recorder in /hooks in the exact indicated workspace and profile without a prompt, then use `review-hooks --run <run_directory> --reviewed --reviewer setup-agent` only for a real review. Retry the same launch. Never copy a trust file.
- Dedicated — only if selected or required, use the CLI surface. Run `create-profile --agent <client>`. Add `--setup dedicated --profile <returned-path>` to doctor and start. If needed, have the person run `login-profile --agent <client> --profile <returned-path>` privately in Terminal. Claude uses a one-time setup-token saved to macOS Keychain. Codex uses its own profile login. Remove the disposable profile with `remove-profile --profile <path> --confirm-delete` after evidence is secured and the contributor has agreed to disposal. Do not remove the person's normal profile or Keychain item.

## Preserve, review and submit

Use `status --run <run>`, then `outcome --run <run> --report <json>` and `seal --run <run> --artifacts <json>`. Use original workspace files. See docs/participation.md for formats. When a required deliverable is missing, record an unsuccessful outcome and the specific permitted reason for each missing role. An honest failure counts. Never declare completion on quota exhaustion or invent evidence.

Run `review-privacy --run <run> --rules-out <new-file>`. Inspect the actual private findings, outputs and proposed rules. Withhold personal context, connector details, workstation information and skill contents. Confirm that the original evidence remains intact. Use `package --run <run> --out <new-dir> --reviewed --redactions <reviewed-file>`. Omit --share-skills by default. Only at explicit contributor request, use the exact reviewed path and digest list in docs/participation.md.

Run `review-privacy --package <dir>`, `check-package --package <dir>`, then `preview-submit --package <dir> [--note <file>]`. Show the actual redacted files, who and what will be identifiable, observed tools and skills, omissions, note, hashes, PR title and body, fork and creator destinations. Stop on leaks or unresolved risk. Wait for explicit approval of these exact bytes. Then use `submit --package <dir> --review-sha256 <review_sha256> --publish-reviewed-files` with the identical note if any. A change requires a fresh preview. Retry transfers from the same package. Distinguish submitted, independently validated, accepted and downloaded.
