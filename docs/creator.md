# Open a contribution project

For new projects, use [configure-task](participation.md) before init. Select only the restrictions your experiment needs. The following requirements also cover traditional and hardware-specific tasks.

Start with one concrete task and a tiny end-to-end trial. The same kit supports a whole benchmark attempt or a reviewed improvement proposal; another creator supplies configuration rather than editing shared code.

1. Define your task: exact seed/revision, input hashes, approved skills, hardware condition, tested environment, tool access, permitted ending/continuation policy and deliverables. For skins, select the actual original character and reference, allowed source paths and baseline/capture policy.
2. Resolve your public repository, maintainers, evaluation owner, redistribution rights, storage budget and durable source-delivery policy. A retained baseline plus delta must remain reconstructible if the original download disappears.
3. Pin an actual reviewed kit ZIP and its SHA-256. Creator setup produces a file preview before writing. Resolve conflicts explicitly; existing files are preserved. The generated state is `configured_not_verified`.
4. Verify GitHub setup: your own write permission, public release retrieval, installed active workflows and existing repository protections. New projects use creator-reviewed acceptance without requiring new branch-protection setup. Choose `acceptance_mode: "protected"` explicitly to require the kit’s app-bound status and strict branch settings. Neither mode bypasses existing checks or reviews.
5. Complete a tiny real donor submission, acceptance and public download before inviting long runs. A local fixture or generated page is not proof of live compatibility or nontechnical usability.

`planProjectInitialization` and `applyProjectInitialization` back the CLI's local preview/apply flow. The typed input includes `ProjectV1`, complete task bundles, the exact toolchain pin, `TrustedPolicy` and creator readiness declarations. Seeds and approved instruction files must match their hashes. Task definitions live under `tasks/<id>/<revision>/`; changed conditions get a new immutable revision. Public tasks cannot depend on a creator-local input path.

The kit uses your donor's fork Releases for staging and your repository's Releases for accepted copies. Large files split into verified parts. GitHub has storage, bandwidth and Actions constraints; configure your per-run budget before people spend allowance. No paid object store is a launch dependency, and GitHub is not a permanent archival guarantee.

The trusted validator reads bounded data from the PR. It never executes submitted source, APKs or PR workflow code. When GitHub omits a fork PR association, the validator requires a unique PR for the fork branch, verifies that it is open and matches the source run’s exact fork, branch, head and current default-branch base. An unresolved association requires an exact-head maintainer dispatch. Maintenance/source PRs need explicit creator review and real ordinary checks; creator-authored evaluation/reference additions use their own schema/permission route. No route automatically merges maintenance.

## Accept, evaluate, adopt

Acceptance independently validates the current head, copies and anonymously verifies canonical files, performs an exact-head merge respecting the repository’s existing protections, verifies the actual merge and finally publishes its receipt. A final-window mismatch remains pending revalidation. Retry uses existing verified copies rather than generating another run or credit entry.

Evidence eligibility is separate from outcome. New tasks use `extensions.evidence_policy: "reviewed"`: missing execution proof can be accepted with a visible **Accepted · limited evidence** label. Choose `"strict"` to require complete proof. Published tasks without this setting retain their original strict behavior. Wrong hashes, contradictory identities and explicit condition violations remain blockers in either mode. Preserve eligible failed trials, refusals and permitted limit endings. A build report does not establish headset comfort, Quest performance or a complete two-player match.

Record evaluations against the exact artifact hash, including reviewer, rubric and blindness. A skin candidate can be approved without adoption. Apply prepares the reviewed source change after baseline checks; only actual integration at a source commit is adopted.

## Publish and blind review

`publishSite` generates a new local static directory from API-inspected merged manifests and creator receipts. It retains separate evidence, outcome, evaluation, decision and hardware labels. Download availability can change without rewriting the historical task score. Every repeat trial stays visible. The root CLI handles any later deployment as a separate action.

Publication rechecks each evaluation, including the actual source merge and exact candidate bytes for adoption. If GitHub cannot currently supply that proof, the site keeps the record as explicitly unverified history and shows no adoption or device-success badge from it. Contradictory merge identities, hashes or scope stop publication for review.

Only explicitly selected accepted media can be copied into the site. PNG, JPEG, WebP, MP4 and WebM are supported. Original SVG, HTML and script media are never embedded; an accepted SVG can be explicitly rendered offline to a PNG as described below. Untrusted titles and descriptions are escaped. There are no external fonts, tracking requests or automatically fetched contributor URLs. A v2 `results.json` export accompanies the pages, including coverage and limitation fields plus separate limited, complete and historical eligible counts. Historical v1 receipts and reports keep their original meanings.

Accepted trials appear as cards grouped by task. Each card retains its revision and condition, contributor, client, observed model and effort, evidence label, outcome and creator decision. Select two or more cards and choose **Compare selected trials** for a side-by-side view. On a narrow screen, the comparison scrolls within its own region. Selection remains explicit when filters hide a card; **Clear selection** removes it. Comparisons do not normalize scores or treat missing observations as the requested model.

Contributor names link to local profile pages showing that contributor's accepted trials across tasks in this repository. These pages are generated only from accepted public records; no account biographies, avatars or contributor-supplied URLs are fetched. Historical trials with later evidence corrections retain their updated labels.

The submission publication preview includes the exact `commit_identity.author` and `commit_identity.committer`. Kit-authored Git data commits use the signed-in account's login as the name and `ID+login@users.noreply.github.com` as the email. The identity is part of the preview's approval digest. A changed account/login requires a fresh preview; real profile names and primary email addresses are not used.

GitHub creates the final merge commit through its protected PR-merge endpoint, which does not accept author/committer overrides. Its attribution remains controlled by GitHub and the merging account's email settings. This change does not rewrite existing commits or bypass repository protections to replace that merge flow.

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

## Rehearse a different task locally

This example creates a museum-label writing benchmark from configuration. It needs no Blender, game assets or hardware. Run it with the checksum-verified kit, or a built source checkout for development. The paths below may contain spaces; keep the quotes. No command in this rehearsal starts inference or contacts GitHub.

First prepare two JSON files using your reviewed values:

- `release-pin.json`: `repository`, `tag`, `asset` and the archive's 64-character `sha256`. These identify the eventual public kit release. A syntactically valid URL or local archive hash does not establish that the release is publicly available.
- `workflow-policy.json`: your `repository`, `advisory_workflow_path`, `validator_workflow_path`, `required_status_context`, numeric `required_status_app_id`, optional `acceptance_mode` (`reviewed` by default for initialization, or explicit `protected`) and `maintenance_checks` (each with `name`, numeric `app_id` and numeric `workflow_id`). Use the installed trusted workflow paths and actual check identities; do not guess numbers. Public `verify-setup` remains required later.

Save the following as `configure-project.mjs`. It builds complete records from the supplied starter, replaces the creative task, and hashes the exact new seed and instruction bytes. The destination's parent must already exist; choose a new destination outside the kit.

<!-- configuration-recipe:start -->
```js
import { readFile, writeFile } from 'node:fs/promises';
import { resolve, join } from 'node:path';
import { createHash } from 'node:crypto';
const [kit, destination, repository, maintainer, pinPath, policyPath, output] = process.argv.slice(2);
if (!output) throw new Error('Expected kit, destination, repository, maintainer, release pin, workflow policy, output.');
const json = async path => JSON.parse(await readFile(path, 'utf8'));
const hash = value => createHash('sha256').update(value).digest('hex');
const project = await json(join(kit, 'examples/starter/project.json'));
const definition = await json(join(kit, 'examples/starter/tasks/impossible-sculpture/desktop-v4/task.json'));
const seed = 'Read style.md. Write three museum labels for an imaginary everyday object, each for a different audience. Save labels.md and SCORECARD.md. State any missed requirements honestly.\n';
const style = 'Use concrete language. Label the three audiences. Do not invent claims about a real collection.\n';
Object.assign(definition, {
  id: 'museum-labels', revision: 'v1', title: 'One object, three audiences',
  seed: { path: 'seed.txt', sha256: hash(seed) },
  deliverables: ['labels', 'scorecard'].map(role => ({ role, path: role === 'labels' ? 'labels.md' : 'SCORECARD.md', media_type: 'text/markdown', size_ceiling_bytes: 65536, required_for_success: true, allowed_absence_reasons: ['failed', 'refused', 'limit_reached', 'unavailable'] })),
  checks: [
    { id: 'native-trial', implementation_id: 'native-evidence-v1', stage: 'admission', severity: 'error', parameters: {}, timeout_seconds: 30 },
    { id: 'writing-review', implementation_id: 'creator-writing-review-v1', stage: 'human', severity: 'info', parameters: { criteria: ['three-audiences', 'clarity', 'honest-scorecard'] }, timeout_seconds: 600 }
  ],
  extensions: { ...definition.extensions, evidence_policy: 'reviewed', example_status: 'configured_not_live_verified' }
});
definition.condition.id = 'museum-writing-local-v1';
definition.instructions.scoped_files = [{ path: 'style.md', sha256: hash(style) }];
definition.prerequisites.commands = [{ id: 'node', executable: 'node', version_range: '>=22.19.0' }];
definition.extensions.participation.optional_commands = ['node'];
const path = `tasks/${definition.id}/${definition.revision}/task.json`;
Object.assign(project, { id: 'museum-label-lab', title: 'Museum label lab', description: 'Compare complete writing attempts; preserve poor results.', repository, maintainers: [maintainer], tasks: [path], publication: { site_title: 'Museum label lab', blinding_policy: 'unblinded' } });
const policy = { acceptance_mode: 'reviewed', ...await json(policyPath) };
if (policy.repository !== repository) throw new Error('Workflow policy must name this same repository.');
await writeFile(output, JSON.stringify({
  directory: resolve(destination), project,
  tasks: [{ path, definition, seed, files: { 'style.md': style } }],
  toolchain: await json(pinPath), policy,
  readiness: { redistribution_confirmed: false, evaluation_owner: maintainer, storage_budget_bytes: project.limits.artifact_total_bytes, resource_readiness: 'engineering_allowance', notes: 'Local configuration proposal; public readiness and actual trial remain unverified.', baseline_custody: 'full_source' }
}, null, 2) + '\n', { flag: 'wx' });
```
<!-- configuration-recipe:end -->

```sh
node configure-project.mjs "/absolute/kit" "/absolute/my museum project" "OWNER/PROJECT" "OWNER" release-pin.json workflow-policy.json creator-config.json
```

Review the generated file, including the Linux x64 condition, permissions, instruction text, resource allowance and workflow identities. Set `readiness.redistribution_confirmed` to `true` only after confirming the rights for the seed, instructions and inputs. Use a new task revision for later condition changes. `creator-writing-review-v1` describes a separate human evaluation; it is not executable admission code and remains `not_run` during admission.

```sh
node "/absolute/kit/dist/src/cli.js" init --config creator-config.json
node "/absolute/kit/dist/src/cli.js" init --config creator-config.json --apply REVIEWED_PREVIEW_SHA256
node "/absolute/kit/dist/src/cli.js" doctor --project "/absolute/my museum project" --task museum-labels@v1 --agent codex --model MODEL_ID --included-plan --acknowledge-setup
node "/absolute/kit/dist/src/cli.js" start --project "/absolute/my museum project" --task museum-labels@v1 --agent codex --model MODEL_ID --included-plan --acknowledge-setup --prepare-only
```

`--included-plan` is your explicit account declaration, not proof of billing entitlement. `--acknowledge-setup` confirms the displayed human prerequisites. An optional tool or recorder feature is disclosed and does not block a reviewed attempt. An unusable client, an active billing override or an explicit creator requirement still blocks readiness. Inspect the specific check and its next action. A successful prepare creates only the fresh workspace and sealed initial condition. Stop there for this rehearsal: the separate `contribute launch --run "RUN_DIRECTORY" --confirm-run` command starts inference.

To inspect the generated task page offline, save this as `preview-task.mjs`. This uses the public renderer API with **zero runs and zero receipts**; it cannot create an accepted result or certify your release pin. The destination's parent must exist and its output directory must be new.

<!-- preview-recipe:start -->
```js
import { readFile } from 'node:fs/promises';
import { resolve, join } from 'node:path';
import { pathToFileURL } from 'node:url';
const [kit, configPath, output] = process.argv.slice(2);
const { writeRenderedSite } = await import(pathToFileURL(join(resolve(kit), 'dist/src/site/index.js')).href);
const config = JSON.parse(await readFile(configPath, 'utf8'));
const page = await writeRenderedSite({
  project: config.project, toolchain: config.toolchain,
  tasks: config.tasks.map(bundle => ({ definition: bundle.definition, seed: bundle.seed })),
  runs: [], references: [], generated_at: new Date().toISOString()
}, output);
console.log(JSON.stringify({ status: 'local_configuration_preview', ...page }));
```
<!-- preview-recipe:end -->

```sh
node preview-task.mjs "/absolute/kit" creator-config.json "/absolute/task page preview"
```

Open the resulting `index.html` in a browser and inspect the task, exact seed and joining prompt. This checks local configuration and presentation only. Before inviting donors, complete public setup and a real tiny contribution. This rehearsal is not the independent creator test or a successful hand/OpenPop trial.

After reviewing the exact head and the concrete public acceptance action:

```sh
contribute accept --project ./my-project --pr PR_NUMBER --head HEAD_SHA --decision accepted_record --merge-reviewed-head
contribute inspect --repository OWNER/PROJECT --run RUN_UUID
contribute download --repository OWNER/PROJECT --run RUN_UUID --artifact ARTIFACT_ID --out ./verified-file.apk
contribute download --repository OWNER/PROJECT --run RUN_UUID --all --out ./verified-run
contribute evaluate --repository OWNER/PROJECT --run RUN_UUID --record evaluation.json
```

Use `--decision approved_candidate` for an improvement. `--journal` selects its private recovery journal. `--supersedes RECEIPT_ID` is an explicit audit correction: it can update the evidence finding without changing the original trial or custody. `inspect --receipt RECEIPT_ID` selects historical receipt evidence. `inspect` checks provenance; `download` retrieves and reassembles exact canonical bytes.

Anyone can run `inspect` and `download` on a public repository without a GitHub account or the GitHub CLI. Use `--all` to verify the current receipt once and save every submitted artifact at `verified-run/ARTIFACT_ID/ORIGINAL_NAME`. Choose a new directory. The reader verifies public numeric membership through GitHub and checks each part and assembled file against its accepted length and SHA-256. If GitHub exhausts the public metadata quota, `GITHUB_RATE_LIMIT` gives the retry time when the server provides one. Repeat the same command after that time.

`evaluate` checks a complete `EvaluationV1` record against the accepted run and exact artifact hash. It records reviewer, rubric, scores/findings, blindness and creator decision separately from evidence admission. Add `--publish` to open the reviewed evaluation as a creator-data PR; the default checks it without publishing. Recording adoption additionally requires verified source-integration evidence.

```sh
contribute import-reference --project ./my-project --record reference-entry.json
contribute publish-site --repository OWNER/PROJECT --out ./site-review --media selected-media.json
contribute blind-packet --repository OWNER/PROJECT --run RUN_UUID --artifact APK_ARTIFACT_ID --out ./players --private-mapping ./private-key.json --card player-card.json
contribute apply --repository OWNER/PROJECT --run RUN_UUID --source ./game-source --out ./skin-review
```

`publish-site` creates **local files only**. Deployment is a separate reviewed action. Omit `--media` to publish no previews. Its JSON is an array of explicit selections with `run_id`, `artifact_id`, `kind` (`image` or `video`), `placement` (`before`, `after` or `result`), `caption` and `approved_for_publication: true`. Limits are 32 MiB per image, 256 MiB per video, 512 MiB total and 512 selections. These limits bound publication; they do not change the accepted artifact.

For an accepted `image/svg+xml` artifact, explicitly add `"render": "svg-to-png"` to an image selection:

```json
[
  {
    "run_id": "THE_ACCEPTED_RUN_UUID",
    "artifact_id": "artwork",
    "kind": "image",
    "placement": "result",
    "caption": "Selected artwork",
    "approved_for_publication": true,
    "render": "svg-to-png"
  }
]
```

The kit first verifies the original canonical bytes against the acceptance receipt, then renders them with a bundled WebAssembly renderer in a disposable worker. SVG is never loaded in a browser. The renderer has no script execution or network/file-loading interface; the host supplies only the selected bytes, bundled WASM and a bundled Noto Sans fallback font. No system fonts or remote resources are loaded. Text may differ from the original font choice, which is why every resulting image is labeled **Kit-rendered preview**.

The supported static subset includes paths, basic shapes, text, groups, gradients and clipping, with simple inline presentation styles. Scripts, event handlers, images, external references, stylesheets, CSS escapes/imports, foreign HTML, DTDs, processing instructions and unsupported elements/attributes are rejected. Limits: 2 MiB source, 10,000 elements, depth 64, source dimensions/viewBox up to 4,096, output up to 1,024 pixels per dimension and 8 MiB, and a 10-second worker deadline. Unsupported or over-limit selections fail publication rather than silently disappearing. Choose another preview or omit the selection.

Only the resulting PNG enters the site. Its content-addressed filename and digest identify the PNG bytes; `derivation.source_sha256` separately identifies the accepted SVG. Renderer/version and dimensions are carried in `results.json`. The original receipt and canonical download remain unchanged. An unselected SVG is never rendered or copied into the site.

`player-card.json` contains `app_name`, arrays named `install_steps`, `map_steps`, `host_steps`, `join_steps`, and `reviewed_for_identity_leaks: true`. The creator reviews these anonymous instructions. Add `--reviewer-knows-identity` when appropriate; this creates an explicitly unblinded packet. `apply` prepares a separate review worktree; add `--publish` only when you intend to push the proposal and open its source PR. Neither operation means the candidate was adopted.
