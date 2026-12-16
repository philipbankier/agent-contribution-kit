# Contribute one useful attempt

**For tasks with participation choices, use [the current helper flow](../skills/contribute-join/SKILL.md).** It covers a fresh session with existing settings, dedicated profiles by choice, exact upload review and optional skill sharing. The instructions below apply to earlier and explicitly restricted setups.

Open the project's page and choose **Contribute with your agent**. Paste its joining prompt into your agent. It identifies the project and an exact kit archive/checksum, so your agent can handle the technical setup.

1. Choose a task and supported model. The task card explains hardware, disk and account requirements. Headset and no-headset conditions are separate.
2. Let the helper check readiness. Use your own installed Claude Code, Codex or Antigravity CLI and subscription sign-in, plus your own GitHub account. The helper must explain missing setup and access before the trial starts.
3. Run one full attempt. The scored session starts fresh from the exact task seed. It should not see your onboarding conversation, other entries or the reference gallery.
4. Review the export. Keep original outputs and the linked evidence; remove secrets through the recorded redaction process. A faithfully recorded failed build or poor result is still useful.
5. Submit one PR. The helper uploads verified parts to your fork and submits the small run manifest. If transfer fails, retry transfer without repeating model work.

No shared subscription account or paid object store is needed. Your plan's allowance and the task's local software, licenses, hardware and storage requirements still apply. Supported client versions and environments are listed in the kit's compatibility documentation; installation alone is not certification. There is no automatic API-billing fallback or credit purchase.

If your allowance runs out, preserve the run. Quota interruption is not a finished benchmark. The helper can resume only when the published policy and native client support the same unchanged run. A new model, seed or limit needs a new trial.

For a skin task, you submit one reviewed candidate with before/after evidence and source changes confined to the chosen character. The creator may preserve the proposal without applying it. “Approved candidate” and “adopted” are separate states.

The PR's green check means its evidence passed the stated check. Acceptance also requires creator review, durable creator-owned copies and a verified merge. A playable result needs separate game/device testing. Your credit appears with the accepted record; repeat trials remain separate.

For someone comfortable with commands, the flow is `doctor`, `start`, `status`, optional `stop`/`resume`, then package/export and `submit`. Run `contribute --help` for the installed release's exact flags. The joining prompt is the normal starting point; there is no need to learn schemas or CI before contributing.

## Command names used by your helper

For `doctor` and `start`, `--project` accepts a public repository URL or a local project directory. These examples use a reviewed local checkout:

```sh
contribute doctor --project ./project --task TASK_ID@REVISION --agent codex --model MODEL_ID --included-plan --acknowledge-setup
contribute start --project ./project --task TASK_ID@REVISION --agent codex --model MODEL_ID --included-plan --acknowledge-setup
```

The first `start` displays a preview; after you review it, the helper repeats it with `--confirm-run`. `--prepare-only` sets up the workspace without inference. Claude Code uses `--agent claude-code`; Antigravity CLI uses `--agent antigravity-cli`. Readiness still determines which exact installed version/condition is supported.

Only use `--included-plan` when you are using your own eligible included-plan access, and `--acknowledge-setup` after completing the task's displayed human prerequisites. These flags record declarations; they do not create access or prove that a functional tool/device check passed. Quote paths containing spaces, for example `--project "/absolute/my contribution project"`.

For OpenPop, `prepare-openpop --cache ./verified-downloads --out ./baseline` verifies and extracts the pinned input archives. `doctor` and `start` then receive `--openpop-baseline ./baseline`. This preparation does not run a model or certify the game build. See `docs/openpop.md` for the actual tested prerequisites and preparation limits.

After outcome review and sealing the selected originals, the helper uses `package`, `check-package --package ./package-directory`, and finally `submit --package ./package-directory --publish-reviewed-files`. The final flag confirms a public upload of the reviewed export. Package/submit retry preserves the same run; it does not repair creative output or spend more model allowance. Run the relevant command with `--help` for the exact artifact/outcome input format.

## Check the destination, model and recorder

The bundled example receiver `example/starter-benchmark` is a placeholder. For a public contribution use the actual creator project from its joining prompt before starting the trial. Both `doctor` and the start preview show the configured destination. A green doctor checks this machine, exact native client and declared subscription mode. Model entitlement and remaining allowance are unverified. Select the model in the signed-in **selected executable's** picker. A provider rejection can still occur. A nonzero doctor exit is accompanied by `ok: false`; inspect the structured `data.checks` and client blockers.

For a Codex trial, add `--prepare-only` to the reviewed start command. Keep the exact executable, extracted kit and profile for the entire trial. Inspect the new workspace without sending a prompt.

```sh
contribute check-context --run "/absolute/original-run"
```

Codex has separate native and plugin skill sources. The kit turns off plugins, app tools and extra skill discovery for this process, checks every enabled catalog path against the task, then inspects the native pre-seed prompt. Undeclared skills, missing expected skills, unapproved instruction blocks and unreadable prompt output stop the trial. The renderer returns counts only. The check runs again at launch and on continuation.

If your account's global instructions appear, leave them in place. Use a separate private Codex home for the benchmark. Set the same `CODEX_HOME` in your shell for the kit, native sign-in and hook review. For example, in a POSIX shell you can run `export CODEX_HOME="$(mktemp -d)"` before setup. Keep this directory safe for as long as you need the run. Sign in using the selected client's normal login, then run doctor and prepare a new workspace in that profile. Never copy authentication files or trusted hook settings. A context preview can pass before sign-in with `client_ready: false`. Execution still requires the signed-in account.

For Codex, the initial confirmed start or launch prepares the recorder and may stop at `HOOK_REVIEW_REQUIRED` before inference. Open the selected executable in the reported workspace, inspect the command(s) in native `/hooks`, and exit without sending a prompt. After actual review, use the same extracted kit for both commands:

```sh
contribute review-hooks --run "/absolute/original-run" --reviewed --reviewer setup-agent
contribute launch --run "/absolute/original-run" --confirm-run
```

Use `--reviewer donor` when the donor reviewed the hooks. On a permitted continuation, acknowledge the new segment after its own native review and repeat `resume` on the same run. `status --run` shows recognized Codex provider failures alongside native termination and evidence completeness. A new model choice needs a new trial.

## Review the proposed public files

Use `status --run` after the session and inspect `codex_context` in the privacy report. Counts distinguish advertised skills, attempted reads and confirmed reads. The audit examines the original local evidence even when reviewing a redacted export. Review undeclared guidance and incomplete coverage, then disclose any use in the note. A clean prompt preview does not restrict later filesystem reads or establish how instructions affected the model.

1. After sealing, run `review-privacy --run "/absolute/original-run" --rules-out "/private/new-rules.json"`. It lists exact files, hashes, local paths and marker counts without printing matched values. The rules file is a private draft. Review its artifact IDs, zero-based native record ordinals, JSON pointers and categories against the sealed files. Add uncovered fields, inspect opaque records, and remove suggestions that would hide task evidence. Rules with `"mask": true` cover the copies of the closing message. They hide paths and the account name and keep the other words. Deleting that setting from all of them withholds the message, and the trial then lacks required evidence. For plain native stderr, use an empty pointer for the entire selected line. Generated outputs need their own content and rights review.
2. Run `package --run "/absolute/original-run" --out "/private/new-package" --redactions "/private/reviewed-rules.json" --reviewed`. Supply any previously selected delivery metadata. `export` accepts the same `--redactions` input if only a local derivative is desired. Removing a field required for evidence leaves a recorded gap; the exporter preserves the underlying original.
3. Run `review-privacy --package "/private/new-package"` and open the actual derivative files in the listed directory. Native events can include instructions, tool output, session IDs, paths, account metadata, timings and model observations even when admission passes. Marker scans cannot identify every private value. Review the redaction manifest and any contributor note with the donor.
4. Run `check-package --package "/private/new-package"`. Exit 0 means the local evidence checks passed. Evidence gaps return 6 with `ok: false` and findings under `data`; an integrity error can return 8. Then use `preview-submit --package "/private/new-package" --note "/private/disclosure.txt"` to show the actual project, credited donor, PR files, release inventory and publication scope before upload. Use the same note and package with `submit --review-sha256 <preview digest> --publish-reviewed-files` so the submitted content must match the preview.

Claude Code records instruction files, hook output, skill text and connector names around the task. The suggested rules for a Claude run hide all of that by default and keep the conversation and tool calls, so read those for private words the agent repeated.

On Codex snapshots, inspect the proposed replacement for the complete workstation state. Approved command prefixes can contain private command history even when they contain no recognizable paths. Review the whole selection before export. Package checks, submission previews and submissions stop with `PRIVACY_REVIEW_REQUIRED` (exit 3) if sensitive state remains. Inspect the original and create a separate derivative. Keep required evidence and the original trial intact. The marker count does not cover every possible secret, opaque record, generated deliverable or contributor note.

A package index binds its private paths. To move, re-export from the original sealed run into a fresh directory with the same delivery metadata and reviewed rules. The model does not run again.

## Existing Mac installations

Try your installed CLI first. Use `--client-executable /absolute/path` if the automatically selected CLI is wrong. Check [native client compatibility](clients.md#existing-mac-installations) before changing any software. Keep the same CLI version for continuation.
