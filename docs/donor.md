# Contribute one useful attempt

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
