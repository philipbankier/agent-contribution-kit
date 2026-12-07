# Cagematch hand benchmark

The current example defaults to [the approved video-required revision](tasks/cagematch-hand/video-required-v1/seed.txt). It adds one paragraph requiring `hand-demo.mp4` to show the actual model attempting all seven tasks, with successes and failures labeled.

[The original supplied prompt](tasks/cagematch-hand/original-seed-v1/seed.txt) is preserved without changing its wording. Only chat formatting was normalized: the Markdown link becomes its URL, escaped bullets become ordinary bullets, and the file uses UTF-8/LF. Its exact SHA-256 is recorded in [inspection.json](inspection.json) and [task.json](tasks/cagematch-hand/original-seed-v1/task.json).

This is a non-game benchmark. It uses the shared fresh-session, recording, sealing, evidence review, PR and canonical-download flow. It requires no APK, Unity, Quest or multiplayer checks. No real completed hand trial is claimed by this template.

## Deliverables and the two revisions

The original deliverables are the build script, `.blend`, `.glb`, each pose rendered beside its reference, check results and `SCORECARD.md`, all under `cagematch-hand/`. The seed does not prescribe every filename or report format, so the task uses output roles and broad patterns where appropriate. Select each original output once; do not rename or regenerate it to make an unsuccessful run look successful. Include the script's supporting assets and references so the model remains editable/rebuildable.

**`video-required-v1` requires `cagematch-hand/hand-demo.mp4` for a produced result.** The user approved this new revision on 2026-12-07. Its seed keeps the original as an unchanged prefix and appends only the video requirement. An honestly failed attempt may record the video as missing with a permitted failure reason; it must not claim full delivery.

**`original-seed-v1` keeps video optional**, because its original prompt did not request one. Neither revision adds a separately required plan file. These revisions remain separate in results; the new requirement is not retroactive.

## Upstream method and comparison limits

The prompt says to clone a mutable GitHub URL. Accordingly, the conditions are explicitly `original-seed-live-upstream-v1` and `video-required-live-upstream-v1`: neither claims a frozen upstream input. [inspection.json](inspection.json) identifies the snapshot we researched; it does not force the agent's later clone to match. Each published seed runs exactly as versioned, with no pre-cloned directory that would collide with its clone command.

Before comparing or publishing trials, retain the actual clone URL, commit and tree IDs, working-tree changes, exact Blender version, render engine/device, reference-generation tool/model, actual assistance and the linked native evidence. Retain the clone commit/tree before its method is studied and again at delivery, along with changes and tool/reference observations as they occur. After execution, a helper may assemble that already captured evidence without modifying the model's deliverables. A final HEAD alone cannot reconstruct which revision was used earlier; if that evidence is missing, report it as missing. The existing validator does not independently enforce the network clone revision: missing source provenance keeps a meaningful cross-run comparison unresolved even if generic admission passes. Do not group differing upstream/tool conditions as identical.

A future fixed-source condition must explicitly bind the source archive/commit, preserve durable copies and verify the actual checkout; it is a new condition, not a silent correction to this original-seed revision.

## Readiness before a long run

The task checks that Blender is in the 5.x family, but a version response is not a rendering or export test. Confirm an actual small scene can save, render and export GLB on the donor's machine. Record the exact Blender version: the inspected Stilt example specifies 5.2 and laptop specifies 5.0. The 20 GiB reserve is an engineering allowance, not a measured minimum. The original prompt's network clone/download is dynamic; `input_download_bytes: 0` means no pre-supplied hashed input files, not zero network transfer. The inspected tree contains about 295 MB of tracked content, before Git history, Blender caches and outputs.

Reference-image generation must actually be available through an authorized tool. The upstream PowerShell helpers use `FAL_KEY` and hosted services; these are not automatically covered by an agent subscription. Do not invoke them, purchase credits or substitute API billing implicitly. A donor can use another available reference tool consistent with the method and disclose it. No extra image service is installed or charged by this example.

The seed controls the hand brief. The upstream pipeline's human design approvals do not authorize creative coaching in this autonomous task. Its rigid mechanisms also do not replace the requested deformable human skin. Laptop's cached generated source mesh is absent from upstream; studying its source/reports is possible, but blindly running its rebuild script will not reconstruct that missing input.

After those checks, copy this example to your own project directory and use the same readiness/start commands as the starter, with `--task cagematch-hand@video-required-v1`. The local definition currently covers Linux x64; actual native hand compatibility remains unverified. Replace the explicit `example/*` project identities before public setup.

## Evidence is separate from anatomy and quality

Admission checks execution evidence and declared deliveries. It must not accept a donor-written `PASS` as independent proof of anatomy, collision-free motion, skin quality or contact. A reviewer must examine the actual scene/script/GLB, reference comparisons and measurements for the seven requested demonstrations, anatomical parts, joint limits, coupling and deformations. The task's `hand-review` stays `not_run` until a real separate evaluation exists.

The upstream collision checks are examples, not a hand validator. Stilt samples frames and excludes certain overlaps; laptop's check process can exit successfully while reporting collisions. Measurements, sampling coverage, tolerances and exemptions need explicit review. A faithful low-quality hand or failed build remains valuable evidence; lack of credible execution evidence is a separate admission problem.

Sources reviewed at commit `d7b9bbdba880cad7ea654f561956b08ac1252d23`: [pipeline](https://github.com/apekshik/anymachine/blob/d7b9bbdba880cad7ea654f561956b08ac1252d23/PIPELINE.md), [Stilt notes](https://github.com/apekshik/anymachine/blob/d7b9bbdba880cad7ea654f561956b08ac1252d23/stilt/NOTES.md), [laptop notes](https://github.com/apekshik/anymachine/blob/d7b9bbdba880cad7ea654f561956b08ac1252d23/laptop/NOTES.md), [Stilt checks](https://github.com/apekshik/anymachine/blob/d7b9bbdba880cad7ea654f561956b08ac1252d23/stilt/clash_check.py), [laptop checks](https://github.com/apekshik/anymachine/blob/d7b9bbdba880cad7ea654f561956b08ac1252d23/laptop/scripts/check.py).
