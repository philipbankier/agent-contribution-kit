# Public pilot review package

**The MIT license and the two named public repositories are approved.** The `0.1.0-dev.3` download and protected starter-project setup are verified; the distinct-account contribution is pending. See [dated pilot observations](PILOT-RESULTS.md) for exact identities and limitations. This document describes the authorized procedure and does not certify V1. Earlier dev.2 was a private `local_review` candidate, not a published pilot.

The pilot proves the small contribution path before expensive domain runs. It contributes evidence to A06–A09 in the [completion plan](../completion-plan.md); it does not by itself finish those criteria or milestone A. The real hand, OpenPop map, selected skin, external Claude and independent human requirements remain open.

## Proposed destinations and roles

| Destination | Proposed contents | State |
| --- | --- | --- |
| `philipbankier/agent-contribution-kit` | Reviewed kit source; exact development prerelease ZIP, checksum, candidate manifest and release notes | Public dev.3 download verified; uncertified |
| `philipbankier/agent-contribution-pilot` | One starter benchmark; trusted workflows; reviewed run manifests; creator-owned accepted artifacts/receipts | Protected setup verified; no accepted contribution yet |
| `https://philipbankier.github.io/agent-contribution-pilot/` | Optional reviewed static task/results page, deployed from a dedicated `gh-pages` branch | Proposed only; `publish-site` generates local files |
| A distinct donor's fork of the pilot | One-run branches/PRs and reviewed staging assets | Requires a real participant with their own GitHub and native-agent access |

Read-only checks on 2026-12-07 at 21:37 UTC initially found neither repository. After explicit approval, the root operator created both. Pilot bootstrap commit `e93e2200b6bcf99e61bb36f2b8a6983a70fcfa04` established maintenance workflow `444748658`; its real `Pilot configuration` check `147016618744` (GitHub Actions app `15368`, run `47930301023`) failed intentionally because no released toolchain pin was installed. This establishes provider identities, not a passing setup or contribution. The connected app still needs reauthentication; the root operator uses the authenticated CLI.

Philip is the creator/evaluation owner. The user will run the distinct donor from their own other machine/account; that trial has not happened yet. A separate account is required to test actual fork permissions; a creator submitting to their own repository is not a substitute. The coordinated pilot may include disclosed technical help. It cannot count as the later zero-rescue creator/nontechnical-donor test. Each participant uses their own sign-in; credentials are never copied between machines.

On 2026-12-08 the creator deferred that other-machine test until local work is complete. Finish the kit and its reviewed public setup first. The existing pilot remains fixed to its reviewed dev.3 pin and donor instructions; its protected maintenance checker does not permit a pin upgrade. Publish the final dev.4 kit separately for new creator projects and independent tests, using its exact archive pin. Do not substitute a creator-as-donor result or wait for the deferred participant before finishing available work.

## Exact publication scope

Review the final file inventory and reachable Git history before pushing. Publish only the reviewed source snapshot/history; do not use a blanket staging command that captures local evidence or working directories.

| Surface | Files permitted in the proposed scope |
| --- | --- |
| Kit source | Reviewed `src/**`, `schemas/**`, `templates/**`, `profiles/**`, `skills/**`, `examples/**`, `docs/**`, `scripts/**`, `tests/**`, `.github/**`; reviewed synthetic/metadata `fixtures/**`; root `README.md`, `HANDOFF.md`, package/lock/TypeScript/config files and chosen license/notices. Final manifest inventories the actual paths and bytes. |
| Runtime ZIP | `dist/src/**`, `schemas/**`, `templates/**`, `profiles/**`, `skills/**`, `examples/**`, `docs/**`, `README.md`, `HANDOFF.md`, `package.json`, `package-lock.json`; `fixtures/clients/live-verification.json`, `fixtures/profiles/native-verification.json`, `fixtures/profiles/original-character-measurements.json`; locked production dependency trees with their license files; chosen project license/notices. Verify the built archive contains the selected license before publishing. |
| Initial pilot | Generated `project.json`, `creator-setup.json`, `AGENTS.md`, `JOIN.md`; exact `tasks/impossible-sculpture/desktop-v2/task.json` and `seed.txt`; generated `.github/contribute/{policy.json,toolchain.json,bootstrap.mjs,common.mjs,validate.mjs,status.mjs}`; `.github/workflows/{contribution-notification.yml,contribution-validation.yml}`; a real ordinary maintenance-check workflow, README and applicable license. No prior submissions enter scored workspaces. |
| Later accepted records | Reviewed submission manifests, original selected outputs, required per-run evidence exports with recorded redactions, receipt/report assets and separately reviewed evaluations. Credit uses the actual participant identity. Failed and repeat attempts retain separate run IDs. |
| Static page | Generated task/result pages, `results.json` and their local assets. Default publication selects no preview media. The starter SVG is a canonical download, never inlined as HTML/SVG. |

The runtime ZIP intentionally omits source tests, build scripts and compiler tooling. Use its bundled `dist/src/cli.js` for runtime commands. Source-only verification and live-audit commands require the separate clean exact source checkout; see [EVIDENCE.md](EVIDENCE.md).

Keep private: `.unlazy/**`, `.contribute/**`, local `releases/**` working directories except explicitly selected release files, raw native session histories, account/auth/config directories, `.env*`, tokens, recovery journals, unreviewed exports, private source checkouts, full OpenPop baseline downloads and human/private blind mappings. A reviewed evidence derivative for this one run may be public when needed for admission; that does not authorize publishing the participant's full history. Review selected metadata for local paths or personal details too.

### Material origins and license status

Philip approved MIT for the kit. Include the root MIT license in the public source and runtime ZIP, and preserve bundled dependency notices. The current production dependencies use MIT or BSD-3-Clause licenses, including `fast-uri` and `smol-toml` under BSD-3-Clause. Do not strip dependency license files when packaging. License selection is resolved; actual archive inclusion is still checked during release preparation.

OpenPop is Philip's supplied VR project. The reviewed distribution includes its `START HERE.txt`, checksum inventory, exact supplied seeds, and small copied/adapted tooling. In particular, `profiles/openpop/preparation/manifest.json` records original/replacement hashes for MapForge installation/scene/hooks/scale tools and multi-peer build/capture/play/find/skill files. Source test fixtures also retain publisher checker copies under `fixtures/profiles/trusted-format-tools/`. Preserve that provenance/attribution in the public inventory. This is a review of concrete included files, not a new assumption that Philip lacks rights to his own project.

The starter pilot does **not** redistribute the full OpenPop Unity project, game APK, stock assets or private baseline. The hand example includes the supplied prompt, upstream link and inspection metadata, not the upstream checkout/meshes. No Unity, Blender, ffmpeg or native-agent installation is bundled. Only this kit's authored join/setup skills are included; globally installed personal skills are outside the scope. Any later domain artifact publication receives its own exact content/size review.

## Bounded pilot budget

Propose a **512 MiB aggregate retained remote payload ceiling** for this small pilot. Record actual bytes before every upload and count donor staging plus creator canonical copies separately. The kit enforces per-run limits; it does not enforce a cross-repository aggregate budget. Keep a creator-owned ledger of repository/release/asset IDs, sizes, copies and remaining allowance.

| Retained payload bucket | Ceiling |
| --- | ---: |
| Kit source/history | 32 MiB |
| Kit release ZIP plus temporary matching build artifact | 128 MiB combined |
| Donor staging across all starter trials | 96 MiB |
| Creator canonical copies across all starter trials | 96 MiB |
| Explicitly labeled transport-control assets/retries | 16 MiB |
| Pilot source, fork history, receipts/evaluations and site | 16 MiB |
| CI artifacts/logs/cache contingency | 128 MiB |
| **Total** | **512 MiB** |

Measure the actual source/archive inventory before approval; if a bucket is too small, revise the concrete review rather than silently uploading beyond it. Use short CI artifact retention and avoid unnecessary caches. This is a logical retained-payload budget, not a claim to measure GitHub's internal replication or billing. It authorizes no paid quota purchase, storage plan or automatic API fallback. The pinned runtime ZIP must independently stay below the bootstrap's 128 MiB ceiling.

For the pilot project, reduce the starter template's broad defaults: `artifact_total_bytes = 33554432`, `native_export_bytes = 16777216`, `part_size_bytes = 1048576`, `part_count = 128`, `expanded_bytes = 67108864`. Retain other limits unless reviewed. Use `readiness.storage_budget_bytes = 536870912` and label this an engineering allowance. Oversized evidence is rejected or held for review, never truncated to fit. At most three whole native attempts, each with an explicitly reviewed model/effort and a declared limit of at most 180 seconds, fit the proposed starter trial allowance. Failure does not authorize more runs.

A small multi-part transfer control can demonstrate interruption/retry/corrupt-part handling within the 16 MiB bucket. Label it non-scored control data; never pass synthetic padding off as benchmark output. The existing local >4 GiB oracle is separate. A **remote >4 GiB transfer** and real hand/OpenPop/skin outputs exceed this starter scope and need a separately reviewed byte budget. No >4 GiB hosted claim follows from this pilot.

## Prepare the actual project

1. Freeze the reviewed `0.1.0-dev.3` source/archive and manifest. Confirm license/notices, exact tag-to-commit binding, two identical archive builds, inventory review and clean unpacked CLI smoke. Do not substitute a mutable branch or an unverified ZIP.
2. Prepare a complete `creator-config.json` using the setup skill and [creator reference](../creator.md). Copy the starter's exact task/seed; set the project repository to `philipbankier/agent-contribution-pilot`, maintainer/evaluation owner to `philipbankier`, meaningful project title/description, the reduced limits above and `kit_version` from the actual manifest. Use `baseline_custody: "full_source"`; the SVG task needs no external input. Review readiness declarations rather than treating them as evidence.
3. Fill `toolchain` with the actual kit repository, release tag, asset name and SHA-256 from the reviewed manifest. Fill `policy` with the exact pilot repository, both installed workflow paths, `required_status_context: "contribution/admission"`, and actual GitHub app/workflow/check identities. Never copy fixture numeric IDs. Configure a real ordinary maintenance check; an unconditional successful command is not a source check.
4. Preview local changes with the commands below. Apply only the displayed digest after reviewing the files. Bootstrap workflow installation/ID discovery may require a controlled initial setup commit; resolve the actual identities and final policy before opening contributions. The generated `configured_not_verified` status is not live readiness.
5. Within the now-approved public scope, publish the reviewed source and kit development prerelease, install the reviewed pilot files/settings, then run `verify-setup`. A draft release is not anonymously downloadable and cannot satisfy this step. The draft-only release workflow does not itself authorize a certified V1 claim.

Use the checksum-verified extracted kit. Set `ACK_KIT_DIR` and `ACK_PILOT_DIR` to the actual absolute local paths; quote them when they contain spaces. All capitalized values below stand for recorded real values, not ready-made configuration.

```sh
node "$ACK_KIT_DIR/dist/src/cli.js" init --config creator-config.json
node "$ACK_KIT_DIR/dist/src/cli.js" init --config creator-config.json --apply "$ACK_PREVIEW_SHA256"
node "$ACK_KIT_DIR/dist/src/cli.js" verify-setup --project "$ACK_PILOT_DIR"
```

The selected starter revision is `impossible-sculpture@desktop-v2`, condition `desktop-no-hardware-v1`, seed SHA-256 `e2be291c837c6acb13896d84b4eb1c159bf7e25cc51e5b85825ab70f03793225`. This new condition declares Linux x64 and macOS x64/arm64; the original Linux-only v1 remains unchanged. macOS native execution is an explicit independent pilot requirement, not an inferred pass from CI. It asks for `sculpture.svg` (at most 1 MiB) and `SCORECARD.md` (at most 64 KiB). Keep the task definition and seed unchanged. A changed execution condition requires a new revision; this pilot cannot stand in for either approved hand or OpenPop task.

### Required GitHub settings

| Control | Required configuration/check |
| --- | --- |
| Public retrieval | Kit and pilot public; exact non-draft development prerelease anonymously downloadable; archive hash matches the reviewed manifest; release tag peels to its reviewed commit. |
| Default branch | Protected `main`; strict required app-bound `contribution/admission` status; enforce administrators; no force-push/deletion or bypass actors. Enable merge commits, because acceptance verifies the actual two-parent merge. |
| Reviews and maintenance | Initial single-maintainer pilot uses zero required approving reviews, with PRs, strict checks and no bypass. Exact-head creator maintenance dispatch still records explicit review; this is not independent human approval. Dismiss stale approvals if later requiring them. Policy names actual ordinary maintenance-check app/workflow IDs; no donor self-asserted permission or automatic maintenance merge. |
| Trusted workflows | Active notification/validator workflows at reviewed paths. Validator uses the exact pinned kit and default-branch policy, never PR code or submitted executables. Retain the least-permission template settings. Record actual hosted workflow/check URLs. |
| Forks and optional site | Permit the participant's ordinary public fork path; handle any GitHub first-time workflow approval explicitly. Optional Pages uses only reviewed generated static files. A ruleset-only/bypass-only substitute is not accepted by the current verifier. |

## Execute one whole donor attempt

The donor starts from the generated joining prompt and their own supported native subscription. These commands show the Codex path; record exact client/model/effort before the run. Readiness is version-specific. `--included-plan` is an account declaration, and `--acknowledge-setup` may be added only after the displayed prerequisites are actually completed.

```sh
node "$ACK_KIT_DIR/dist/src/cli.js" doctor --project "$ACK_PILOT_DIR" --task impossible-sculpture@desktop-v2 --agent codex --model "$ACK_MODEL" --included-plan
node "$ACK_KIT_DIR/dist/src/cli.js" start --project "$ACK_PILOT_DIR" --task impossible-sculpture@desktop-v2 --agent codex --model "$ACK_MODEL" --included-plan --mode workspace-write --limit-seconds 180
```

The first `start` previews the run. Repeat the reviewed command with `--confirm-run` only when that particular bounded inference is authorized. For a planned interruption control, preserve the actual run directory and use `status`, `stop`, `recover` and, when supported, `resume --confirm-run`; unchanged same-session recovery is the only allowed continuation. Do not repair a failed trial by starting another model inside it. Native hook-review prompts must be reviewed truthfully.

Review the recorded outcome and original files before sealing. Use complete outcome/selection JSON from the helper; a produced starter normally selects `sculpture.svg` as role `artwork` and `SCORECARD.md` as role `scorecard`. If a file is absent, record the permitted absence instead of fabricating it. Retain poor, zero-byte or incomplete originals and label the actual outcome. Creative quality does not determine evidence eligibility.

```sh
node "$ACK_KIT_DIR/dist/src/cli.js" outcome --run "$ACK_RUN_DIR" --report "$ACK_OUTCOME_JSON"
node "$ACK_KIT_DIR/dist/src/cli.js" seal --run "$ACK_RUN_DIR" --artifacts "$ACK_SELECTION_JSON"
node "$ACK_KIT_DIR/dist/src/cli.js" package --run "$ACK_RUN_DIR" --out "$ACK_PACKAGE_DIR" --reviewed
node "$ACK_KIT_DIR/dist/src/cli.js" check-package --package "$ACK_PACKAGE_DIR"
node "$ACK_KIT_DIR/dist/src/cli.js" submit --package "$ACK_PACKAGE_DIR" --publish-reviewed-files
```

For a produced result, include truthful full-source rebuild metadata with `package --metadata` if needed; the SVG is the editable source, and the instruction artifact must actually exist. Never invent rebuild instructions as an original model output. A failed trial may retain absent source/deliverables honestly, but cannot prove successful source reconstruction. Public upload includes only the reviewed export. Transfer retries reuse the same package/run and existing journal, with no additional inference or duplicate credit.

## Accept, retrieve and show the result

Record the donor PR number and exact current head from GitHub. Review the hosted trusted check, outcome and public file list. A local validator result alone is not a hosted check. Revalidate if head/base or trusted policy changes.

```sh
node "$ACK_KIT_DIR/dist/src/cli.js" validate --project "$ACK_PILOT_DIR" --pr "$ACK_PR" --head "$ACK_HEAD"
node "$ACK_KIT_DIR/dist/src/cli.js" accept --project "$ACK_PILOT_DIR" --pr "$ACK_PR" --head "$ACK_HEAD" --decision accepted_record --merge-reviewed-head --journal "$ACK_PRIVATE_JOURNAL"
node "$ACK_KIT_DIR/dist/src/cli.js" inspect --repository philipbankier/agent-contribution-pilot --run "$ACK_RUN_ID"
node "$ACK_KIT_DIR/dist/src/cli.js" download --repository philipbankier/agent-contribution-pilot --run "$ACK_RUN_ID" --artifact "$ACK_ARTIFACT_ID" --out "$ACK_NEW_DOWNLOAD_PATH"
node "$ACK_KIT_DIR/dist/src/cli.js" publish-site --repository philipbankier/agent-contribution-pilot --out "$ACK_NEW_SITE_DIR"
```

`accept` performs custody/readback and the protected exact-head merge; do not bypass it with a manual merge. Inspect the creator receipt, actual merge parents, canonical hashes and public credit. Separately verify retrieval from a fresh unauthenticated environment. `publish-site` above publishes no network content and selects no media; inspect its local output before the separately approved Pages deployment.

An optional complete evaluation record can be checked with `evaluate --repository philipbankier/agent-contribution-pilot --run "$ACK_RUN_ID" --record "$ACK_EVALUATION_JSON"`; add `--publish` only for the reviewed creator-data PR. Keep admission, trial outcome, visual judgment and creator decision distinct. The starter has no device or source-adoption claim.

## Evidence to retain and limits on claims

| Pilot control | Observable evidence |
| --- | --- |
| Real contribution | Native root/descendant session identities, exact declaration/seed, reviewed evidence hashes, donor fork/PR, hosted check, exact accepted head/base/merge, creator receipt, anonymous canonical download and result credit. |
| Honest poor/failed trial | Preserve the real failure and its outputs/absence reasons. Accept only if execution evidence is eligible. A timeout, missing scorecard or refusal does not become a successful artwork. If no real failed trial occurs within the allowance, this control remains unmet. |
| Evidence/stale-head rejection | Use a clearly labeled disposable copy/control PR with altered seed or missing essential evidence, then a stale head/base control. Record refusal and absence of merge/new acceptance receipt. Keep the genuine run and canonical files untouched. |
| Recovery | Record same-session interruption/resume and separate transport interruption/corruption controls, with part/whole hashes and no new inference during transfer retry. Small hosted controls do not prove a >4 GiB remote transfer. |
| Creator custody | After canonical copies are independently verified, remove or deny only dedicated disposable staging copies and retrieve anonymously again. For the source-available SVG, open/edit/re-render the retained source without its donor copy. This starter has no external baseline and cannot prove OpenPop baseline-plus-delta reconstruction. |

Keep the private original evidence plus a reviewed public evidence index. Record observations against the actual candidate and URLs; never populate audit attestations from this plan or from fixture results. The schema-v2 live audit remains read-only with `certified: false`. It still requires D1–D10 and H1, including the exact hand/map identities and independent/human requirements.

## Package for the approved publication

The destinations and MIT license are approved. Complete these concrete review items while executing that scope; do not request the same approval again:

1. Exact dev.3 manifest, source commit/tag, ZIP hash/size, MIT license and preserved notices; reviewed source/history and archive file inventories.
2. Reviewed initial pilot task/project files, reduced per-run limits, proposed repository/settings and optional Pages destination. Record actual workflow IDs during the authorized repository bootstrap; the final init preview and verify-setup must pass before opening contributions. No fake numeric IDs or successful setup claims.
3. Reviewed initial public files and clearly separated private evidence; a measured storage ledger within 512 MiB and bounded native-run declarations.
4. Named distinct donor with their own access, creator/evaluation owner, and explicit public operations to perform. Missing participants remain dependencies, not substituted test passes.
5. Expected pilot evidence and remaining milestone A/B requirements. Public release text says development prerelease/uncertified; no claim of full V1, all-client certification, playable OpenPop or independent usability.

Complete the approved scope without repeated requests for the same authorized action. Do not silently expand it to domain assets, paid capacity, additional inference or the separately budgeted large remote transfer.

## Release pin boundary

The existing dev.3 pilot is intentionally fixed to its reviewed pin: the creator checker requires candidate pin/checker bytes to match the trusted base. A maintenance PR cannot upgrade that pin. Keep its protection intact and use its exact dev.3 donor instructions. The separately packaged dev.4 candidate is for new creator projects and independent testing; initialize a new project with that candidate's measured archive pin. Do not describe a dev.3 pilot run as a dev.4 lifecycle test. No protection bypass or fabricated success is part of this release process.
