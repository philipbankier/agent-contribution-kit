# Cagematch hand benchmark

Use [video-required-v4](tasks/cagematch-hand/video-required-v4/task.json) for the video challenge or [original-seed-v4](tasks/cagematch-hand/original-seed-v4/task.json) for the exact original prompt. These revisions use your existing setup and reviewed evidence. Missing creative tools or execution proof are disclosed; useful attempts can be accepted with limited evidence. Record omissions and continue with available tools. The video challenge still requires a video for a successful task outcome. See [participation](../../docs/participation.md).

## Historical conditions

For Apple silicon and Intel Macs or Linux x64, choose [the video brief](tasks/cagematch-hand/video-required-v2/seed.txt) or [the original brief](tasks/cagematch-hand/original-seed-v2/seed.txt). Both reserve 20 GiB. The Linux x64 v1 revisions remain available for comparison.

[The original supplied prompt](tasks/cagematch-hand/original-seed-v1/seed.txt) is preserved without changing its wording. Only chat formatting was normalized: the Markdown link becomes its URL, escaped bullets become ordinary bullets, and the file uses UTF-8/LF. Its exact SHA-256 is recorded in [inspection.json](inspection.json) and [task.json](tasks/cagematch-hand/original-seed-v2/task.json).

This is a non-game benchmark. It uses the shared fresh-session, recording, sealing, evidence review, PR and canonical-download flow. It requires no APK, Unity, Quest or multiplayer checks. No real completed hand trial is claimed by this template.

## Deliverables

The original deliverables are the build script, `.blend`, `.glb`, each pose rendered beside its reference, check results and `SCORECARD.md`, all under `cagematch-hand/`. The seed does not prescribe every filename or report format, so the task uses output roles and broad patterns where appropriate. Select each original output once; do not rename or regenerate it to make an unsuccessful run look successful. Include the script's supporting assets and references so the model remains editable/rebuildable.

**`video-required-v2`** requires `cagematch-hand/hand-demo.mp4` for a produced result. Show the actual model attempting all seven tasks and label each success or failure. If a run fails to produce the video, record the permitted absence reason.

**`original-seed-v2`** makes video optional. Each v2 seed matches its v1 counterpart byte for byte. Results identify the exact revision and platform conditions.

## Upstream method and comparison limits

Both briefs ask the model to clone a live GitHub URL. The v2 conditions are `original-seed-live-upstream-v2` and `video-required-live-upstream-v2`. The [inspection record](inspection.json) identifies the research snapshot. Start with a fresh workspace and let the agent clone upstream as part of the scored trial.

Before comparing or publishing trials, retain the actual clone URL, commit and tree IDs, working-tree changes, exact Blender version, render engine/device, reference-generation tool/model, actual assistance and the linked native evidence. Retain the clone commit/tree before its method is studied and again at delivery, along with changes and tool/reference observations as they occur. After execution, a helper may assemble that already captured evidence without modifying the model's deliverables. A final HEAD alone cannot reconstruct which revision was used earlier; if that evidence is missing, report it as missing. The existing validator does not independently enforce the network clone revision: missing source provenance keeps a meaningful cross-run comparison unresolved even if generic admission passes. Do not group differing upstream/tool conditions as identical.

A future fixed-source condition must explicitly bind the source archive/commit, preserve durable copies and verify the actual checkout; it is a new condition, not a silent correction to this original-seed revision.

## Readiness before a long run

The task records whether Blender 5 is available, but a version response is not a rendering or export test. If available, test whether a small scene can save, render and export GLB. Missing optional software is recorded as a limitation in v4 and need not prevent an attempt. Record the exact Blender version: the inspected Stilt example specifies 5.2 and laptop specifies 5.0. The older v1/v2 20 GiB reserve is an engineering allowance, not a measured minimum; v4 adds no fixed reserve. The original prompt's network clone/download is dynamic; `input_download_bytes: 0` means no pre-supplied hashed input files, not zero network transfer. The inspected tree contains about 295 MB of tracked content, before Git history, Blender caches and outputs.

Reference-image generation may be used only through an available authorized tool. If unavailable, record that limitation; do not pretend references were generated. The upstream PowerShell helpers use `FAL_KEY` and hosted services; these are not automatically covered by an agent subscription. Do not invoke them, purchase credits or substitute API billing implicitly. A donor can use another available reference tool consistent with the method and disclose it. No extra image service is installed or charged by this example.

The seed controls the hand brief. The upstream pipeline's human design approvals do not authorize creative coaching in this autonomous task. Its rigid mechanisms also do not replace the requested deformable human skin. Laptop's cached generated source mesh is absent from upstream; studying its source/reports is possible, but blindly running its rebuild script will not reconstruct that missing input.

Follow the [hand readiness guide](../../docs/hand.md) for Blender and media checks on the donor’s machine. Run the starter’s readiness and start commands with `--task cagematch-hand@video-required-v4` or `--task cagematch-hand@original-seed-v4`. Leave out `--limit-seconds` unless the donor wants a deadline. Replace the `example/*` project identities before public setup.

## Evidence is separate from anatomy and quality

Admission checks execution evidence and declared deliveries. It must not accept a donor-written `PASS` as independent proof of anatomy, collision-free motion, skin quality or contact. A reviewer must examine the actual scene/script/GLB, reference comparisons and measurements for the seven requested demonstrations, anatomical parts, joint limits, coupling and deformations. The task's `hand-review` stays `not_run` until a real separate evaluation exists.

The upstream collision checks are examples, not a hand validator. Stilt samples frames and excludes certain overlaps; laptop's check process can exit successfully while reporting collisions. Measurements, sampling coverage, tolerances and exemptions need explicit review. A faithful low-quality hand or failed build remains valuable evidence; missing execution proof is separately labelled limited evidence under v4 reviewed policy, while historical strict conditions still require complete proof.

Sources reviewed at commit `d7b9bbdba880cad7ea654f561956b08ac1252d23`: [pipeline](https://github.com/apekshik/anymachine/blob/d7b9bbdba880cad7ea654f561956b08ac1252d23/PIPELINE.md), [Stilt notes](https://github.com/apekshik/anymachine/blob/d7b9bbdba880cad7ea654f561956b08ac1252d23/stilt/NOTES.md), [laptop notes](https://github.com/apekshik/anymachine/blob/d7b9bbdba880cad7ea654f561956b08ac1252d23/laptop/NOTES.md), [Stilt checks](https://github.com/apekshik/anymachine/blob/d7b9bbdba880cad7ea654f561956b08ac1252d23/stilt/clash_check.py), [laptop checks](https://github.com/apekshik/anymachine/blob/d7b9bbdba880cad7ea654f561956b08ac1252d23/laptop/scripts/check.py).
