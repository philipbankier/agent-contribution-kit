# Local hand readiness and source observations

These helpers support the hand benchmark's preparation and evidence review. They do not run its seed, clone upstream code, generate creative references, consume model allowance or publish anything. They do not change either hand task revision.

Both published hand revisions require Linux x64 and 20 GiB free. The local Blender and video controls also run on other supported desktops. For the video revision, run the media control before spending model time. For a short onboarding trial on macOS, select `impossible-sculpture@desktop-v2` instead.

## Functional readiness

After building the source checkout, run the CLI with your installed tool paths:

```sh
node dist/src/cli.js check-hand --out /absolute/new-control-directory --blender /absolute/Blender5/blender --ffmpeg /absolute/ffmpeg --ffprobe /absolute/ffprobe --timeout-seconds 180
```

The parent directory must already exist and its path must be canonical (no redirected ancestors). A failed or incomplete control exits with code 3. These paths are examples, not bundled tool installations.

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
