# OpenPop 1.0.4 profiles

The profile library exports from `src/profiles/openpop/index.ts`. It supplies task definitions, input preparation, data validators and command descriptions. The common lifecycle owns recording, publication, review and adoption. No profile function installs an APK or accepts a candidate into a creator's game automatically.

## Benchmark task definitions

`createMapTask({id, revision})` returns the typed task, raw seed bytes and all scoped instruction files. Four reviewable templates are in `profiles/openpop/map/`:

| Task | Original condition | Accessible condition |
| --- | --- | --- |
| `pban-penthouse` | `original-headset-v1` | `community-no-headset-v1` |
| `original-map` | `original-headset-v1` | `community-no-headset-v1` |

Original seed text and the exact publisher-hashed `START HERE.txt` are preserved. Each community seed replaces only the original development-headset paragraph with the separately published no-headset condition. Seed hashes bind exact bytes. Original-condition templates use the original source/tools; they must not silently receive the community preparation. The community template pins its resolved mapmaking skill and preparation manifest, including each replacement file's digest. It permits the seed's C# and creative freedoms, excludes previous-entry guidance, retains shipped maps and treats two-player checks separately from older eight-player analysis budgets.

A complete evidenced failed trial is useful data. APK, source or captures that were not produced must carry an allowed absence reason. Static errors and subjective quality belong to outcome findings; they do not erase a correctly evidenced run.

## Prepare the local source

1. Place the publisher's `CHECKSUMS.sha256` and both complete source ZIPs in a cache. `verifyOpenPopInputs(cache)` verifies the checksum file's seed-pinned digest and streams every archive byte against its exact size/hash.
2. `extractOpenPopBaseline(cache, newDirectory)` uses bounded extraction with no traversal, links or overlays. The two archives may share a path only when its spelling, size and hash are identical. It produces a complete extraction inventory and rechecks archive hashes after extraction. The independently measured 54,266-file inventory digest is also pinned; a locally rewritten receipt cannot substitute different source files.
3. For the community condition, call `prepareOpenPopWorkspace({extractedBaseline, destination})`. Both paths must be distinct and the destination new. Every extracted file is rehashed before copying. The result contains `openpop/unity`, local tools, a baseline Git commit and a receipt listing every exclusion, addition and replacement.
4. `probeOpenPopEnvironment(...)` checks exact Unity version, Android/Linux support, SDK API36, SDK licenses, executable NDK/JDK, Python with NumPy/Pillow, a C/OpenMP link probe for Mapforge’s native raycaster, UDP24760 and free disk. Unity license and usable graphics require explicit confirmation from real local checks. The initial 120GiB floor is an engineering allowance, not a measured minimum.

`createOpenPopHardwareCheck(localOptions)` binds those probes to the lifecycle’s `openpop-environment-v1` callback. Original-headset tasks additionally need an explicitly chosen `questSerial` and `adbExecutable`; the probe reads only the selected device’s model. It never chooses a device or installs a build. Unity uses its native `-version` option through this checker; the generic command-version list contains Python and Git.

`createOpenPopWorkspacePreparation(task, extractedBaseline)` supplies the trusted lifecycle materializer. It validates the task, exact external input bytes and published preparation hash before copying. It returns no hook for non-OpenPop tasks and rejects unknown OpenPop conditions. The original condition uses `prepareOriginalOpenPopWorkspace`, preserving every input file without community changes. The community condition uses the versioned preparation. The common lifecycle adds the pinned seed/skill/instructions afterward and snapshots the result. Raw ZIPs remain in the external cache; only the publisher checksum text is copied into the runnable context.

The immutable baseline is never a trial workspace. The preparation excludes author-specific release/install machinery and prior-entry galleries. It does not remove shipped game/map assets. The portable rig builder retains a fresh private project and all outputs; it neither synchronizes with deletion nor shares writable assets through symlinks.

## Map checks and worker boundary

| API | Evidence produced or interpreted |
| --- | --- |
| `inspectForgeRegistration` | Data-only index registration, map identity, sealed geometry/environment/gameplay hashes, safe texture paths. |
| `forgeFormatCommand` / `interpretForgeFormatReport` | The original hash-pinned format checker reads candidate data in a disposable worker. The wrapper copies only its two pinned Python files into an isolated import directory. |
| `compileCommand` / `interpretCompileReport` | Explicit project/editor/cache/output; source mutation and setup failures remain inconclusive. |
| `mapforgeCheckCommand` / `interpretMapforgeReport` | Any `issues[].status === 'FAIL'` is a failure even with exit0. |
| `questBuildCommand` / `linuxBuildCommand` | Direct inspected Unity build entry points, fresh output directories, separate build and installation. |
| `rigCommand` / `interpretRigReport` | One host, one joiner and both native final named-check summaries; timeouts or missing required checks are inconclusive. |
| `characterRigCommand` / `interpretCharacterRigReport` | Native outfit-card selection plus target/control remote appearance in lobby and match. |

Command objects are argv arrays and carry `requires_disposable_worker: true`. `runProfileCommand` only delegates to the caller's worker. It does not create a sandbox. The authoritative upload/data validator must never execute candidate C#, Unity projects, scripts or build hooks with credentials. Native artifact execution belongs in the separately isolated worker. Pass a trusted baseline tool copy to the FORGE checker, never candidate Python. The `kitRoot` for compile/map-analysis/rig commands must likewise be an independently verified tool copy in the disposable worker; `compileCommand` accepts a separate `project` for candidate source, so candidate Python cannot replace the checker.

The FORGE route is optional: the original seeds also permit custom game code. The original checker retains runtime-format requirements such as eight FFA spawn records; that does not change the benchmark into an eight-player trial. Desktop rig results do not prove Quest performance, worn-headset comfort, a finished stock-mode match or restart. Those remain explicit creator playtest findings against the exact APK hash.

The supplied Quest build entry point requires the APK’s parent directory to be new, not just its filename. Quest build commands require a unique `org.alingold.openpop.trial.<run>` package ID and neutral app name. The prefix satisfies the supplied compression hook’s package guard while keeping the package distinct from stock. The command enables the kit’s lossless geometry compression and ZIP64 intermediate archives; it retains normal APK packaging and does not skip release lint. They contain no `adb`, device selection, uninstall, automatic install or stock-content pruning.

## Character setup and compatibility

`ORIGINAL_CHARACTERS` lists the actual 24 targets from `R23PlayerAppearance.cs` (indexes0–23). `CHARACTER_REFERENCES` also lists the three additional existing styles. The creator chooses the target, approved reference and creative brief. No label identifies which skin the creator previously improved; the structural fixture `magma_golem` is not a selected creative target.

`createCharacterTask` requires those selections, a source-bound baseline, file allowlist and explicit budgets. Set the source adoption repository/root/branch for the creator's checkout (`openpop/unity` is the default root in a prepared kit). The generated task supports texture/material changes and compatible geometry when allowed, includes editable creation source and rebuild instructions, and pins its capture recipe.

`inspectCharacter` reads the real `.json`, `.meshbin`, referenced PNGs and existing Unity `.meta` files. The binary reader supports R23A float vertices and R24P compact vertices. It checks part counts, finite values, vertex/index/material bounds, trailing bytes and body semantics. Repeated labels are legal because the native loader groups several surfaces under one body part. ChestPlate is optional only for the source indexes where the runtime makes it optional.

PNG parsing validates signatures, chunk bounds/CRC/order, legal dimensions/color modes and bounded decoded scanlines. It reports decoded RGBA memory including mipmaps. This structural check does not replace native rendering. Creator-specified budgets are enforced; baseline measurements are in `fixtures/profiles/original-character-measurements.json`, not universal quality limits.

`inspectCharacterProposal` reconstructs the target into a new directory, verifies every referenced baseline asset and inspects the complete result without running candidate code. `compareCharacter` protects target identity and configured wrist/body alignment and reports geometry/material/texture memory deltas. `validateCharacterChangeBundle` checks exact baseline hashes, target-only allowed paths, replacement hashes, metadata pairing/GUID preservation and undeclared files. It refuses stale baselines, links, hidden extras and additions that would overwrite source files. Acceptance preserves a proposal; applying it remains a normal source change reviewed by the creator.

## Matched captures

`createCaptureRecipe(targetId)` defines five fixed views: front, back, side, face and hands. `installCaptureHarness(project)` writes the new versioned harness into an isolated project; it refuses to overwrite a harness. The native harness uses `R23AppearancePreview` and the production `InitializePreview` path, native gloves and a separate production remote appearance load. It records exact source manifest/mesh/texture, harness, recipe and image hashes and the editor/build-target/color-space/renderer condition. Twelve rendered warmup frames precede each readback. Native game state uses an explicit isolated stats root and disabled Discord configuration.

`compareCaptureReceipts` checks matching completed conditions; `verifyCaptureFiles` additionally checks actual PNG bytes, hashes and dimensions. Local receipts remain editable evidence, not hardware-backed attestation. A remote asset load is not network replication. The harness records `menu_selection_verified: false` and `quest_verified: false`; in-game selection and networked remote-player behavior are checked separately with the shipped native outfit-proof rig. The creator’s preference remains a human decision.

## Verification status

`node scripts/run-tests.mjs profiles` exercises positive and adversarial cases, including texture and compatible-geometry fixtures, missing textures, malformed mesh/index/material data, metadata pairing, unsafe paths, stale baselines, changed checker code, exit-zero failures and preparation preservation. Small fixtures are deliberately synthetic and cannot satisfy live pilot gates.

Implementation verification independently hashed both complete publisher archives, matched the complete 54,266-file inventory, parsed all 24 original character sets and compiled 164 initial source assemblies across player/editor modes, then 167 after Unity added its pinned Linux SDK/toolchain packages. The native harness produced five real before views and five matched views of a compatible material/geometry fixture; each set binds the 12 loaded source files and actual image bytes. The creator has not selected that fixture as a creative target or preferred it as an improvement.

The complete Linux baseline build and stock two-peer loopback check passed. A separate copy with only the fixture’s manifest/mesh replacements passed native character card selection and remote appearance checks in lobby and match. Actual Mapforge analysis was tested with both a passing report and an exit-zero report containing FAIL. The profile correctly preserves that failure.

These checks used Mesa software rendering because this host’s NVIDIA kernel/userspace versions differ. Native capture used OpenGLCore; player checks used Vulkan with explicit device index 0. `-nographics` is unsuitable for running this game because the source verifies shader support. Editor search-index warnings remain recorded separately from runtime failures. Software-render timing is not a Quest performance measurement. The supported device-index switch is documented in the [Unity player command-line reference](https://docs.unity3d.com/2019.4/Documentation/Manual/PlayerCommandLineArguments.html).

The measured local setup used Linux x64, 16 logical CPU threads and approximately 94 GiB RAM. Inputs, immutable baseline, prepared project with native build cache, full Linux output, editor and Roslyn cache together occupied approximately 107 GiB after the Android packaging attempts. The prepared project and build cache alone reached about 60.5 GiB. The 120 GiB free-space reserve is an engineering allowance for this workflow, not a measured clean-machine minimum; redundant verification copies are excluded from that estimate.

Native receipts and limitations are summarized in `fixtures/profiles/native-verification.json`. The complete-source Android baseline does not yet produce an installable APK: retaining every shipped runtime asset exceeds Android ZIP32 packaging limits. The publisher compression flag fixes large intermediate AAR archives, but cannot by itself make the final APK fit. Measured packaging alternatives are recorded; an image/audio recompression experiment failed because AGP enforces its built-in no-compress list again during final assembly, and is excluded from the shipped preparation. Runtime APK contents remain an explicit creator decision. No map or character payload has been silently pruned, and the original condition remains unchanged. A compiler/capture pass is not a playable Quest APK or an adopted skin improvement. Public pilot publication still needs the creator’s repository, storage/rights choices, tested resource condition and explicit character selection. Full worn-headset matches, creator preference, real source adoption and public contribution demonstrations remain separate release gates.
