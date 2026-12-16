---
name: contribute-join
description: Help someone run and review a contribution with their own signed-in agent.
---

# Join a contribution project

Use `node "/absolute/kit/dist/src/cli.js" --json` for each command below. Use the archive after verifying the exact SHA-256 in the creator's JOIN.md. Never install a replacement client, alter global settings or copy credentials. Use a local folder outside the project for private evidence.

## Check first

Read project.json, the selected task and its seed. Use the current agent. For Claude's Code tab choose `--agent claude-code --surface desktop`, for Terminal use `--agent claude-code`, and for Codex use `--agent codex`. Run `doctor --project <project> --task <id@revision>` with that selection before spending any model allowance. The helper checks the active app identity itself. App sign-in is independent of Claude CLI login. Doctor checks GitHub separately. A contributor needs their own GitHub account and a signed-in gh session for submission. The destination owner submits through a contribution branch; other contributors use their own forks. Never change accounts silently.

For a task with `extensions.participation`, retain local skills, instructions, plugins and connectors by default. Explain any missing capabilities, creator restrictions and remaining uncertainty in one sentence. Advisory findings count toward the attempt. Do not require an image generator, a particular client version, a 20 GiB reserve or a separate profile unless the task explicitly requires it. For historical tasks follow their frozen prerequisites, access and isolation rules in docs/donor.md.

Use the current signed-in client, model and effort unless the contributor specifies otherwise. A fresh session uses the same account. If the request already authorizes one included-plan run and the choices are clear, proceed without a setup question. If a choice or permission is missing, ask once for just what is missing. A request to prepare stops before inference. Never enable API billing, paid overflow, permission bypass or a default deadline.

Check the exact selection with doctor. Pass the same model and effort to start. For Codex Persistent, use `--effort persistent` with the selected model. Never substitute another effort or change global settings. Use a dedicated profile only by explicit choice or when the task requires it. Explain a strict requirement before creating a profile. A provider conflict is not evidence of an expired login. Ask for sign-in only when the selected client actually needs it. A GitHub submission problem does not block a local trial. No tokens in chat.

## Run once

Use `start` with the same project, task, client and surface, plus the selected model and effort and `--included-plan` when that use is already authorized. Do not ask again for an authorized run or a known choice. A trial always starts fresh. Keep this discussion and other submissions out of the scored session. Never coach, repair the work, or switch models on failure.

- Claude app — use `--prepare-only`. Open one new Code session in the exact returned workspace, without a worktree or inherited conversation. Use the returned background separately and pass the exact seed, including line endings. Give only the returned reply for creative questions. Never use it to approve permissions, sign-ins, spending, data sharing or other consequential actions. When the session ends, run `collect --run <run_directory>`. If discovery is ambiguous, identify the exact session with `--session-id` or `--transcript`. Preserve the evidence label and reported gaps. No CLI sign-in or CLI fallback.
- Claude Terminal — choose `--confirm-run` in the ordinary native mode. Use `--mode auto` only if selected and supported. Record tool denial as an outcome. An expired login requires native sign-in before a new trial.
- Codex — preserve the selected model, effort and existing authorized permissions. Use `start --confirm-run` for an authorized attempt, or `--prepare-only` when only preparation was requested. Optional recorder hooks do not block a reviewed task. For strict tasks that require a recorder, inspect native trust prompts in the exact returned workspace; use `review-hooks --reviewed` only after a real review. Never copy trust files or invent an acknowledgement.
- Dedicated — only if selected or required, use the CLI surface. Run `create-profile --agent <client>`. Add `--setup dedicated --profile <returned-path>` to doctor and start. If needed, have the person run `login-profile --agent <client> --profile <returned-path>` privately in Terminal. Claude uses a one-time setup-token saved to macOS Keychain. Codex uses its own profile login. Remove the disposable profile with `remove-profile --profile <path> --confirm-delete` after evidence is secured and the contributor has agreed to disposal. Do not remove the person's normal profile or Keychain item.

## Preserve, review and submit

Use `status --run <run>`, then `outcome --run <run> --report <json>` and `seal --run <run> --artifacts <json>`. Use original workspace files. See docs/participation.md for formats. When a required deliverable is missing, record an unsuccessful outcome and the specific permitted reason for each missing role. An honest failure counts. Never declare completion on quota exhaustion or invent evidence.

For a reviewed task, run `package --run <run> --out <new-dir>`; the helper selects privacy redactions and prepares a private derivative automatically. It does not upload or grant publication permission. Omit `--share-skills` by default. Include exact reviewed skill paths and digests only at the contributor's request. Keep sealed originals private and intact. If an optional generated file contains private details, add `--exclude-output <artifact-id>` when creating a new package. The exclusion is disclosed in the preview. Required deliverables and execution evidence cannot be excluded this way; never edit model output to clean it.

Run `check-package --package <dir>`. Missing proof may be eligible with limited coverage; integrity or explicit condition failures still block. Poor task output is a separate outcome. Never invent native session IDs or observed model claims. Historical and strict tasks retain their declared evidence requirements; use explicit `--reviewed` and selected redaction rules where required.

Use `review-package --package <dir>` for local review without GitHub. When GitHub is available, use `preview-submit --package <dir> [--note <file>]`. Show one understandable publication preview: actual redacted files, evidence coverage and limitations, observed versus requested configuration, usage disclosure, credited account, PR title/body, note and destinations. Stop on private content or contradictory claims. Wait for explicit approval of these exact bytes, then use `submit --package <dir> --review-sha256 <review_sha256> --publish-reviewed-files` with the identical note. A changed preview needs renewed approval. Retry transfers from the saved package without repeating model work.

For an unusual privacy finding, `review-privacy` can create a private rules draft for inspection. Scanning cannot identify every private detail; generated files and repeated private text need review in the final preview. Distinguish submitted, independently validated, accepted and downloaded. Accepted limited-evidence records must keep their visible label.
