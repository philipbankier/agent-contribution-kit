# Local hand readiness and source observations

For new trials use `cagematch-hand@video-required-v4` or `cagematch-hand@original-seed-v4`. Both use reviewed evidence with your existing setup; missing proof is explicitly labelled and never replaced with invented observations. Record whether image generation, upstream access, Blender and media tools work. Continue with available capabilities and count omissions. The video brief adds this instruction directly. The original brief retains its exact seed. No fixed extra disk reserve or default deadline applies. See [participation](participation.md). The controls below are optional diagnostics for v4. Historical v1/v2/v3 tasks retain their published requirements.

## Earlier conditions

Use `cagematch-hand@video-required-v2` for the full video brief or `cagematch-hand@original-seed-v2` for the original brief with optional video. Both accept Apple silicon and Intel Macs and Linux x64. The v1 revisions cover Linux x64 only. All four reserve 20 GiB. Allow additional room for Git history, caches and renders.

The donor selects the task and any trial time limit. Omit `--limit-seconds` for a run without a deadline. Offer the separate `impossible-sculpture@desktop-v4` SVG task only if the donor wants a short trial.

## Functional readiness

Check the existing Claude Code or Codex CLI with `doctor`. Record whether Git, Blender 5, upstream access and reference generation are available. These are optional readiness checks for v4; missing capabilities count toward the result. Use only authorized tools and preserve the selected account and permissions. Use the installation paths on that machine. The kit looks in Applications for Blender.app on Mac. If your shell cannot find the correct Blender, set the path for that shell only. Verify Git access within the selected trial sandbox. A successful clone in the setup shell cannot establish that a workspace-write session has network access. If access is missing, pause and request approval for a scoped change. Never silently broaden the sandbox.

```sh
export PATH="/Applications/Blender.app/Contents/MacOS:$PATH"
command -v blender git
```

Verify Blender can save, render, export and reopen the result. For the video task also check FFmpeg and FFprobe. From the extracted kit directory, run the following in a shell with all three executables on PATH. The command creates a private control directory under an existing, canonical parent. Choose a new output path each time.

```sh
node dist/src/cli.js check-hand --out "$PWD/hand-control" \
  --blender "$(command -v blender)" --ffmpeg "$(command -v ffmpeg)" --ffprobe "$(command -v ffprobe)"
```

Review `readiness.json` and record unavailable tools. Resolve failures only when they are explicit requirements of the chosen revision. The control runs locally without a model request. The per-tool timeout applies only to these checks. Verify the scored client’s reference-image access separately. Record the actual tool and authorization used.

`runHandReadiness` creates a **new private directory** and runs explicitly selected trusted local tools:

```ts
import { runHandReadiness } from './dist/src/hand/index.js';
const report = await runHandReadiness({
  directory: '/absolute/new-control-directory',
  blender: { executable: '/absolute/Blender5/blender' },
  ffmpeg: { executable: '/absolute/ffmpeg' },
  ffprobe: { executable: '/absolute/ffprobe' },
  timeoutSeconds: 180,
});
```

Paths may contain spaces; invocation uses argv, never a shell command string. Tool prefixes exist only for trusted deployment/test wrappers; do not load them from donor artifacts. The parent of the output directory must exist. Existing output directories are refused, preserving prior evidence. The structured report is also saved as `readiness.json`; stdout/stderr logs stay private in that directory.

The helper records actual parsed tool versions and runs a locally authored Blender Python control. Blender starts with factory settings and Python auto-execution disabled, uses a private configuration directory, and receives no model/API/Git/SSH credentials from the parent's environment. The control creates a cube, saves and reopens its uncompressed `.blend`, renders a 128×128 PNG with Cycles on CPU, exports GLB, then imports that GLB into an empty scene and checks mesh/vertex presence. Explicitly disabling compression makes this authored control's file header deterministic; this is not a validator for arbitrary submitted `.blend` encodings. It does not execute upstream scripts or open a submitted scene.

FFmpeg makes a one-second MPEG-4 video inside an MP4 container from the control PNG. FFprobe counts decoded frames and reports dimensions, codec and duration; a zero process exit is insufficient. Successful control outputs have measured byte counts and SHA-256 hashes. Missing tools, unsupported Blender major versions, failed execution, missing/invalid outputs, timeouts and capture overflow produce failed or not-run checks, never inferred success.

The per-tool timeout is 1–600 seconds (default 180); version probes are capped at 10 seconds and combined stdout/stderr at 2 MiB per invocation. Control output inspection is bounded. This is a portable local trusted-tool helper, not a disposable sandbox for arbitrary candidate code; the separate Linux worker is the execution boundary for such code. Do not point it at untrusted executable files. Cancellation is accepted through `signal`.

**A passing control does not establish reference-generation access.** The scored client must separately demonstrate its authorized image/reference tool and record actual tool/model/source evidence. It also does not establish hand anatomy, clean skin deformation, seven-task success, GPU performance, or completion of the full benchmark. These require the original artifacts and independent review. Test fixtures exercise helper logic and must not be labeled real Blender compatibility evidence.

## Observe source when it is actually available

Capture each observation at the actual time of inspection, outside the source checkout:

```sh
node dist/src/cli.js observe-hand-source --repository /absolute/actual-clone --out /absolute/private-evidence/initial.json --phase initial
node dist/src/cli.js observe-hand-source --repository /absolute/actual-clone --out /absolute/private-evidence/final.json --phase final --initial /absolute/private-evidence/initial.json
node dist/src/cli.js verify-hand-source --initial /absolute/private-evidence/initial.json --final /absolute/private-evidence/final.json
```

Add `--git /absolute/git` to either observation command to select Git explicitly. Observation creation records the checkout's current state; its success is not a clean-source verdict. Verification exits with code 3 unless both observations are consistent. Run the initial command before method study when possible, and preserve separate native timing evidence; do not run these commands back-to-back after a completed attempt and call that its initial state.

```ts
import { observeHandSource, verifyHandSourceProvenance } from './dist/src/hand/index.js';
const initial = await observeHandSource({
  repository: '/absolute/actual-clone',
  outputFile: '/absolute/private-evidence/initial.json',
  phase: 'initial',
});
// At delivery, observe again; do not manufacture the earlier record retrospectively.
const final = await observeHandSource({
  repository: '/absolute/actual-clone',
  outputFile: '/absolute/private-evidence/final.json',
  phase: 'final',
  initialObservationFile: initial.path,
});
const comparison = await verifyHandSourceProvenance({
  initialObservationFile: initial.path,
  finalObservationFile: final.path,
});
```

The observation file must be new and outside the observed checkout. Git can be supplied explicitly as `{ executable: '/absolute/git' }`; otherwise the helper resolves a regular Git executable on PATH without invoking a shell. It performs no fetch, clone, checkout, reset, write-index or commit. Hooks, external filters, filesystem monitors, optional index locks and inherited Git configuration/auth overrides are disabled. Remote origins are sanitized to remove user information, query strings and fragments; unsupported/local locations are withheld. Neither raw Git command output nor file contents are published in the report.

An observation records its actual local timestamp, phase label, commit/tree, Git version, sanitized origin, porcelain status, index identities, and SHA-256/size for regular tracked and nonignored untracked files. It records missing/unsupported files as limitations. Ignored paths are listed but not recursively read; their presence prevents a clean-source consistency finding. Gitlinks/submodules and symbolic links are not followed. Limits are 10,000 files, 128 MiB per file, 1 GiB total measured bytes and 16 MiB per observation. A source that changes during the bounded Git snapshot is rejected; retry only after it is stable.

Final observations bind the exact bytes of the earlier observation. Verification distinguishes `consistent-observations`, `changed`, `incomplete` and `invalid`. A final HEAD alone is always incomplete. Dirty/ignored/unsupported source cannot become a clean-input claim; tracked contents are hashed independently even when Git index flags hide their modification. Changed source remains changed, even if its final commit looks valid.

These records are **local editable observations, not attestation**. `phase: "initial"` and a local timestamp cannot prove the model had not already studied the method. Accordingly, `before_method_study_proven` and `identical_inputs_proven` are always false. Separate reviewed native event timing must establish the observation's relation to clone/study actions. Matching observations cover only the measured moments and files; they cannot exclude intervening edits or differences in references, tools, permissions or model settings. Preserve those separate observations as they occur. The generic benchmark admission validator does not turn this report into proof of identical initial inputs.

Run `node scripts/run-tests.mjs hand` from the source checkout for synthetic tool-protocol cases and actual temporary Git repositories. Record a separate real `runHandReadiness` report on each intended machine before a long hand run. Do not pass a synthetic report off as that machine's functional control.
