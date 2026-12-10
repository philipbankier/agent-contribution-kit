# First contribution: an impossible desk sculpture

Use [desktop-v3](tasks/impossible-sculpture/desktop-v3/task.json) for a fresh SVG trial with the contributor’s current Claude Code or Codex setup. No automatic deadline applies. See [participation](../../docs/participation.md).

## Historical conditions

The agent makes a single small `sculpture.svg` plus `SCORECARD.md`. No Unity, Blender, image service, browser automation or asset download is needed. The SVG itself is editable source. An ordinary browser can display the downloaded result, but visual inspection is not claimed unless someone actually performs it.

The bundled project names `example/starter-benchmark` as a local rehearsal receiver. For a public attempt, start from the real creator project pinned in its joining prompt before spending any model allowance.

Copy this directory to a new location outside the kit, then use the absolute kit path:

```sh
node "/absolute/kit/dist/src/cli.js" doctor --project "/absolute/my-sculpture-project" --task impossible-sculpture@desktop-v2 --agent codex --included-plan
node "/absolute/kit/dist/src/cli.js" start --project "/absolute/my-sculpture-project" --task impossible-sculpture@desktop-v2 --agent codex --model YOUR_SUPPORTED_MODEL --included-plan --acknowledge-setup
```

The second command shows a preview. Only add `--confirm-run` after reviewing it. Use `claude-code` or `antigravity-cli` with an installed supported version when that is your own signed-in client. `desktop-v2` declares Linux x64 and macOS Intel/Apple Silicon (`darwin` x64/arm64), under condition `desktop-no-hardware-v1`. This is an engineering condition for the other-machine pilot: native Mac execution remains unverified until the real donor run. `doctor` still checks the actual installed client version and account before inference. Windows is not declared for this task.

The [desktop seed](tasks/impossible-sculpture/desktop-v2/seed.txt) is byte-identical to the original. [Desktop rules](tasks/impossible-sculpture/desktop-v2/task.json) retain the same deliverables, access, evidence checks and continuation policy. Original [v1 rules](tasks/impossible-sculpture/v1/task.json) and [seed](tasks/impossible-sculpture/v1/seed.txt) remain unchanged with their Linux-only condition; old runs retain that identity. After the run, the joining helper records its actual outcome, seals the original SVG/scorecard, reviews the evidence, packages it, and uses the usual contribution PR flow. For an unsuccessful attempt, preserve the failure and permitted missing-output reasons. Do not make replacement artwork outside the recorded trial.

Before a public PR, replace `example/starter-benchmark` and the `example` maintainer with your own identities, run the creator setup flow with an actual reviewed kit release, and verify repository protection. See [the creator guide](../../docs/creator.md). The local example does not create a public repository or upload anything.

The public results site offers SVG as a verified download, never embedded active markup. No SVG/HTML preview exception is added for this example. A creator may separately approve a PNG preview. Evidence eligibility does not prove that the picture is attractive, renders correctly or satisfies the brief; a crude result can be preserved with a failed visual evaluation.

## Local development check

A real Linux `v1` Antigravity CLI 1.5.25 attempt produced an SVG but omitted the required scorecard. The attempt was preserved as failed, sealed and packaged; independent evidence validation found no gaps or ineligibility. [Verification metadata](local-verification.json) records exact hashes and identities. This is local development evidence, not a `desktop-v2`/Mac run, public acceptance or a visual-quality pass. No missing deliverable was repaired outside the trial.
