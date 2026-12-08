# Pilot observations — 2026-12-07

**The development download and public project setup are verified. The real donor contribution, acceptance and custody test remains open.** These observations do not certify V1 or close either milestone in the [completion plan](../completion-plan.md).

## Published candidate and project

The [v0.1.0-dev.3 prerelease](https://github.com/philipbankier/agent-contribution-kit/releases/tag/v0.1.0-dev.3) contains the portable ZIP and donor handoff. Its source is `497cdf2d301cbc32dd306249bc52601e087219dd`; the 1,555,489-byte ZIP has SHA-256 `5ca237dcb113d22b9c69bef98665fa32d7f97b01a764bc90fb7503700f24c399`. Two local builds were byte-identical, and the public assets were downloaded anonymously and checked. The [six-job CI matrix](https://github.com/philipbankier/agent-contribution-kit/actions/runs/47937690699) passed on Linux, macOS and Windows with Node 22 and 26. CI does not establish native-agent execution on macOS or Windows.

The [public pilot](https://github.com/philipbankier/agent-contribution-pilot) was verified at `e275ec92492b1999862dcc8189cef6bbafba5035`. Its exact task is `impossible-sculpture@desktop-v2`, with Linux x64 and macOS x64/arm64 declared. The released runtime's `verify-setup` passed, and the [hosted configuration check](https://github.com/philipbankier/agent-contribution-pilot/actions/runs/47940406387) passed. Main requires strict, app-bound admission and configuration checks, enforces administrators, and permits no bypass, force-push or deletion. This is setup proof, not a donor result. The creator deferred the separate-account Mac test on December 8 so work here can finish first.

The immutable dev.3 release manifest records the state at publication. Later setup observations here do not rewrite that manifest or claim a different release was tested. A corrected evidence-adapter candidate is being developed separately. The existing pilot stays pinned to dev.3: its trusted creator checker deliberately requires the unchanged release pin and checker bytes. Protected maintenance cannot replace that pin. The new dev.4 creator/testing candidate is separate; its handoff must not claim that the dev.3 pilot tests dev.4. Existing protection and historical release assets remain intact.

## Hosted controls

[Maintenance PR 1](https://github.com/philipbankier/agent-contribution-pilot/pull/1) was a creator-only, non-scored control. It was closed without merging. Automatic validation refused missing maintenance review; wrong-head and wrong-base dispatches refused stale identities; exact-head/base review passed:

| Control | Actual hosted result |
| --- | --- |
| Automatic maintenance attempt | [Refused: MAINTENANCE_REVIEW](https://github.com/philipbankier/agent-contribution-pilot/actions/runs/47940703043) |
| Wrong reviewed head | [Refused: STALE_PR](https://github.com/philipbankier/agent-contribution-pilot/actions/runs/47940990195) |
| Wrong reviewed base | [Refused: STALE_RULES](https://github.com/philipbankier/agent-contribution-pilot/actions/runs/47941099922) |
| Exact reviewed head and base | [Passed](https://github.com/philipbankier/agent-contribution-pilot/actions/runs/47941496701) |

These checks produced no benchmark result, donor credit, acceptance receipt or source merge.

A separately labeled [transport-control release](https://github.com/philipbankier/agent-contribution-pilot/releases/tag/transport-control-dev3-20261207231359-acaae741) exercised an interrupted upload, an explicit retry under a new asset name, rejection of a corrupt part, and anonymous download/reassembly of three 1 MiB parts. The 3,145,728-byte reconstruction has SHA-256 `ed630febc19a2d1f552ac717e364b27dc7837df2cefa1804564c4164ef75e682`. The interrupted connection had completed 262,144 bytes of outbound body-write callbacks; the server's received byte count is unknown. Its incomplete asset is conservatively charged at the full declared 1 MiB, making retained remote control assets 5 MiB. This did not exercise the `stageArtifacts` retry journal, a whole contribution lifecycle, canonical custody or a remote file exceeding 4 GiB.

The locally generated pilot page was checked at desktop and mobile widths. It contains zero accepted results and excludes the control releases. Pages deployment has not occurred.

## Real local domain attempts

The required-video hand attempt used Codex 0.164.0, `gpt-6-astra/high`, and a declared 1,800-second limit. Run `545aebb2-3377-45b3-8025-e2c2cb204266` ended at that limit, preserving 116 original output files totaling 51,510,194 bytes. Its GLB, MP4 and scorecard are absent. The `.blend`, build script, references, comparison images, iterations and failed measurements remain intact. Some measurements and renders precede the last pose edits, so they are earlier-iteration evidence, not verification of the final state. No anatomy or continuous-motion success is established.

An independent, metadata-only Blender reopen subsequently passed in a disposable worker with script auto-execution disabled, after a known-good control passed under the same settings. It found 52 objects, including 27 separately named bone meshes, a 31-bone armature and a 78,622-vertex skin. These are scene-structure observations, not anatomical or joint/contact correctness. Smaller-limit inspection failures remain preserved; no candidate script, render, save or repair was performed, and the original files stayed unchanged.

That run exposed a native Codex stream shape: six complete web-tool records contain duplicate `item.id` keys. Dev.3 correctly refuses ambiguous JSON. The separately developed adapter supports only the exact version-pinned, cross-source-corroborated shape while preserving raw bytes. The original run's rejection and recorder remain unchanged. A separate derived-analysis/export path must pass independent review before that historical run can be submitted. Editable local traces remain evidence, not provider attestation.

Cinder Scout, using PBAN as reference, has a separate local review candidate from run `146ee528-eb96-4364-b6a4-879cae0c029a`. Six textures changed. All 22 expected files rebuilt exactly in an independent offline check; five matched before/after views and the native two-peer appearance checks passed. The Linux player was a verified baseline copy with texture replacements, not a newly compiled executable. The candidate is not publicly admitted, preferred, adopted or Quest-tested. The original source remains separate.

The focused stock OpenPop APK is a non-scored packaging control. A separate original-map attempt, run `91ab1c38-00a5-4305-a409-138d9decca1b`, used Codex 0.164.0 `gpt-6.1-terra/high` and the exact `original-map@focused-no-headset-v1` condition. Its frozen runtime was source `74b7867b8c738536b97476364d22458d5ad8ee3d`, adapter 1.1.0. The native process ended with exit 0 after 1,008.966 seconds, within its declared 5,400-second limit. No headset was attached.

The map produced a 2,894,911,835-byte APK. Independent signature, package-identity and runtime-inventory checks passed: all 6,484 packaged files match the delivery receipt, 10,828 excluded files are absent, and all 17,312 editable runtime source files remain preserved. These checks do not prove installation or playability on Quest. The delivered source is a tar archive despite a required ZIP, and the rebuild/verification handoff is combined despite separate required roles. Those nonconformities remain visible; the original outputs are not repaired.

Its native capture exposed a second exact web-tool form, a scalar search query. The stream and owning transcript corroborate the query and all 22 ordered results, but the original adapter rejects that shape. The original run therefore remains interrupted with unknown recorded termination, null outcome and three required parser gaps. A separately versioned interpretation and natural-completion proof are being verified; a successful process exit alone does not change its historical state or establish admission.

## Remaining proof

After the completed local work is handed off, the next participant proof is the distinct-account starter run through fork, PR, trusted admission, protected acceptance, canonical receipt and anonymous retrieval. Real hand/map public acceptance, donor-loss custody, independent creator/nontechnical-donor use, external Claude, native Mac execution, exact-APK Quest play, and preferred skin adoption remain open. Original runs must retain their original client, adapter, task and output identities when a later kit version analyzes them.
