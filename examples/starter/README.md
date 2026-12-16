# First contribution: an impossible desk sculpture

Use [desktop-v4](tasks/impossible-sculpture/desktop-v4/task.json) with your current Codex or Claude setup. It asks for one small `sculpture.svg` and `SCORECARD.md`. No Unity, Blender, image service or asset download is needed. No automatic deadline applies.

This revision uses reviewed evidence: missing recorder features are disclosed, and the creator can accept a useful attempt with **Accepted · limited evidence**. Corruption and task-condition violations still block. Poor artwork or a missing deliverable is recorded honestly, not repaired by the joining helper.

For a public contribution, use the real creator project and checksum-pinned release from its joining prompt. This directory uses `example/starter-benchmark` only for local rehearsal. Copy it outside the kit for a local test:

```sh
node "/absolute/kit/dist/src/cli.js" doctor --project "/absolute/my-sculpture-project" --task impossible-sculpture@desktop-v4 --agent codex --model YOUR_SELECTED_MODEL --included-plan
node "/absolute/kit/dist/src/cli.js" start --project "/absolute/my-sculpture-project" --task impossible-sculpture@desktop-v4 --agent codex --model YOUR_SELECTED_MODEL --included-plan --confirm-run
```

Use `--confirm-run` when one attempt is already authorized. Use `--prepare-only` to stop before inference. Keep the chosen effort, including supported Persistent, and existing authorized permissions. The helper prepares a private redacted package and shows one exact publication preview before upload. Local review works without GitHub; retry saved submission work later. Owners use branch PRs, other contributors use forks.

Before inviting contributors, replace the example project/maintainer identities and initialize with a real release pin. Creator-reviewed acceptance needs no new branch-protection setup and always honors existing protections. See [creator setup](../../docs/creator.md).

The site offers SVG as a verified download, never active inline markup. A creator may separately approve a PNG preview. Evidence acceptance does not grade the picture.

## Historical conditions

The v1, desktop-v2 and desktop-v3 definitions and seed bytes remain unchanged. Missing `evidence_policy` means their historical strict evidence rules still apply. V4 preserves the desktop-v3 seed exactly and changes the declared participation/evidence condition; older runs keep their original identities.

## Local development check

A real Linux `v1` Antigravity CLI 1.5.25 attempt produced an SVG but omitted the required scorecard. The attempt was preserved as failed, sealed and packaged; independent evidence validation found no gaps or ineligibility. [Verification metadata](local-verification.json) records exact hashes and identities. This is local development evidence, not a `desktop-v2`/Mac run, public acceptance or a visual-quality pass. No missing deliverable was repaired outside the trial.
