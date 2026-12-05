# Open a contribution project

Start with one concrete task and a tiny end-to-end trial. The same kit supports a whole benchmark attempt or a reviewed improvement proposal; another creator supplies configuration rather than editing shared code.

1. Define your task: exact seed/revision, input hashes, approved skills, hardware condition, tested environment, tool access, permitted ending/continuation policy and deliverables. For skins, select the actual original character and reference, allowed source paths and baseline/capture policy.
2. Resolve your public repository, maintainers, evaluation owner, redistribution rights, storage budget and durable source-delivery policy. A retained baseline plus delta must remain reconstructible if the original download disappears.
3. Pin an actual reviewed kit ZIP and its SHA-256. Creator setup produces a file preview before writing. Resolve conflicts explicitly; existing files are preserved. The generated state is `configured_not_verified`.
4. Verify GitHub setup: your own write permission, public release retrieval, installed active workflows and strict protected branch with the required app-bound status. Configure real ordinary code checks before maintenance review. A ruleset-only or bypass-only merge configuration is not silently treated as supported.
5. Complete a tiny real donor submission, acceptance and public download before inviting long runs. A local fixture or generated page is not proof of live compatibility or nontechnical usability.

`planProjectInitialization` and `applyProjectInitialization` back the CLI's local preview/apply flow. The typed input includes `ProjectV1`, complete task bundles, the exact toolchain pin, `TrustedPolicy` and creator readiness declarations. Seeds and approved instruction files must match their hashes. Task definitions live under `tasks/<id>/<revision>/`; changed conditions get a new immutable revision. Public tasks cannot depend on a creator-local input path.

The kit uses your donor's fork Releases for staging and your repository's Releases for accepted copies. Large files split into verified parts. GitHub has storage, bandwidth and Actions constraints; configure your per-run budget before people spend allowance. No paid object store is a launch dependency, and GitHub is not a permanent archival guarantee.

The trusted validator reads bounded data from the PR. It never executes submitted source, APKs or PR workflow code. Missing fork association uses an exact-head maintainer dispatch fallback. Maintenance/source PRs need explicit creator review and real ordinary checks; creator-authored evaluation/reference additions use their own schema/permission route. No route automatically merges maintenance.

## Accept, evaluate, adopt

Acceptance independently validates the current head, copies and anonymously verifies canonical files, performs a protected exact-head merge, verifies the actual merge and finally publishes its receipt. A final-window mismatch remains pending revalidation. Retry uses existing verified copies rather than generating another run or credit entry.

Evidence eligibility is separate from outcome. Preserve eligible failed trials, refusals and permitted limit endings. A build report does not establish headset comfort, Quest performance or a complete two-player match.

Record evaluations against the exact artifact hash, including reviewer, rubric and blindness. A skin candidate can be approved without adoption. Apply prepares the reviewed source change after baseline checks; only actual integration at a source commit is adopted.

## Publish and blind review

`publishSite` generates a new local static directory from API-inspected merged manifests and creator receipts. It retains separate evidence, outcome, evaluation, decision and hardware labels. Download availability can change without rewriting the historical task score. Every repeat trial stays visible. The root CLI handles any later deployment as a separate action.

Publication rechecks each evaluation, including the actual source merge and exact candidate bytes for adoption. If GitHub cannot currently supply that proof, the site keeps the record as explicitly unverified history and shows no adoption or device-success badge from it. Contradictory merge identities, hashes or scope stop publication for review.

Only explicitly selected accepted media can be copied into the site. PNG, JPEG, WebP, MP4 and WebM are supported; SVG/HTML/script media are refused. Untrusted titles and descriptions are escaped. There are no external fonts, tracking requests or automatically fetched contributor URLs. A `results.json` export accompanies the pages.

`importReference` writes a creator-authorized legacy record with explicit evidence limits. Older videos/results do not gain new-admission badges, count as evidence-checked trials or enter fresh scored sessions.

`blindPacket` retrieves the exact accepted APK without changing its bytes, names it with a random entry ID and writes an offline player card. Supply reviewed anonymous install/map/host/join instructions. Keep the private mapping outside the player folder; it contains provenance and must not be shared with the player before scoring. A reviewer who already knows the model is labeled unblinded. This is assisted blinding: public provenance and identity inside the original APK can still reveal the entry. Do not edit the APK to manufacture blindness.

## Installed command reference

Use the binary from the checksum-verified kit. Replace capitalized values with the exact reviewed values; these examples are not a ready project configuration.

```sh
contribute init --config creator-config.json
contribute init --config creator-config.json --apply PREVIEW_SHA256
contribute verify-setup --project ./my-project
contribute validate --project ./my-project --pr PR_NUMBER --head HEAD_SHA
```

`creator-config.json` contains `directory`, a complete `project`, `tasks` (each with `path`, `definition`, exact `seed` text and any approved text `files`), `toolchain`, `policy` and `readiness`. Readiness includes `redistribution_confirmed`, `evaluation_owner`, `storage_budget_bytes`, `resource_readiness`, `notes` and `baseline_custody`. The setup skill can gather these inputs and write the file. `verify-setup` checks the released ZIP's checksum, required contents and exact kit version as well as GitHub controls; it does not certify Unity, hardware or donor usability.

After reviewing the exact head and the concrete public acceptance action:

```sh
contribute accept --project ./my-project --pr PR_NUMBER --head HEAD_SHA --decision accepted_record --merge-reviewed-head
contribute inspect --repository OWNER/PROJECT --run RUN_UUID
contribute download --repository OWNER/PROJECT --run RUN_UUID --artifact ARTIFACT_ID --out ./verified-file.apk
contribute evaluate --repository OWNER/PROJECT --run RUN_UUID --record evaluation.json
```

Use `--decision approved_candidate` for an improvement. `--journal` selects its private recovery journal. `--supersedes RECEIPT_ID` is an explicit audit correction: it can update the evidence finding without changing the original trial or custody. `inspect --receipt RECEIPT_ID` selects historical receipt evidence. `inspect` checks provenance; `download` retrieves and reassembles exact canonical bytes.

`evaluate` checks a complete `EvaluationV1` record against the accepted run and exact artifact hash. It records reviewer, rubric, scores/findings, blindness and creator decision separately from evidence admission. Add `--publish` to open the reviewed evaluation as a creator-data PR; the default checks it without publishing. Recording adoption additionally requires verified source-integration evidence.

```sh
contribute import-reference --project ./my-project --record reference-entry.json
contribute publish-site --repository OWNER/PROJECT --out ./site-review --media selected-media.json
contribute blind-packet --repository OWNER/PROJECT --run RUN_UUID --artifact APK_ARTIFACT_ID --out ./players --private-mapping ./private-key.json --card player-card.json
contribute apply --repository OWNER/PROJECT --run RUN_UUID --source ./game-source --out ./skin-review
```

`publish-site` creates **local files only**. Deployment is a separate reviewed action. Omit `--media` to publish no previews. Its JSON is an array of explicit selections with `run_id`, `artifact_id`, `kind` (`image` or `video`), `placement` (`before`, `after` or `result`), `caption` and `approved_for_publication: true`. Limits are 32 MiB per image, 256 MiB per video, 512 MiB total and 512 selections. These limits bound publication; they do not change the accepted artifact.

`player-card.json` contains `app_name`, arrays named `install_steps`, `map_steps`, `host_steps`, `join_steps`, and `reviewed_for_identity_leaks: true`. The creator reviews these anonymous instructions. Add `--reviewer-knows-identity` when appropriate; this creates an explicitly unblinded packet. `apply` prepares a separate review worktree; add `--publish` only when you intend to push the proposal and open its source PR. Neither operation means the candidate was adopted.
