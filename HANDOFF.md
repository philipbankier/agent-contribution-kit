# Agent Contribution Kit: Codex handoff

This is a development candidate. Read the supplied `release-manifest.json` beside the ZIP for its exact source commit, archive checksum, tested scope and open requirements. A missing manifest or a green local test suite does not establish V1 completion. A package explicitly marked `local_review` may be inspected now, but does not satisfy milestone A or authorize public trials while its listed dependencies remain open.

## Start here

Give Codex this instruction:

> Read HANDOFF.md, the supplied release-manifest.json, docs/completion-plan.md and docs/battle-testing.md. Verify the delivered archive before making changes. Test this exact candidate on this machine and preserve its first failures. Use my own accounts and the concrete task, execution limits and public destination I authorize. Complete local checks immediately; continue independent work when another check lacks an input. Return report.json, ISSUES.md and reviewed evidence with hashes. Fixes must be separate changes with a new candidate identity. Do not claim other clients, platforms or human workflows passed because this machine passed.

The creator deferred the other-machine/account pilot until this handoff. Start the applicable tests with the supplied candidate and record the open criteria honestly. The existing public starter project remains pinned to dev.3; follow its exact donor handoff for that historical pilot. Use the new candidate and its own archive pin when configuring a new creator project. Use the release tag and digest pinned in the destination project’s JOIN.md. Preserve receipts from earlier releases under their original identities.

Use Node 22.19 or a newer supported LTS. Git, GitHub CLI and the chosen signed-in native client are external prerequisites; the kit does not include account credentials. Specialized tools are needed only for tasks that declare them. See [compatibility](docs/compatibility.md).

## Codex privacy checks

Use the [donor guide](docs/donor.md) for the prepared-workspace context check and native hook review. Keep raw prompts, command history and private evidence local. Inspect the actual redacted derivative. A prior accepted run can be rechecked with this version without running the model again. Fresh submissions require a compatible creator validator.

## Extracted ZIP

Extract into a new directory, including a path with spaces for the portability check. Runtime dependencies are bundled; do not reinstall them.

```sh
node "/absolute/extracted kit/dist/src/cli.js" --help
```

Start with the [small SVG example](examples/starter/README.md). Follow the [creator guide](docs/creator.md) to configure your own benchmark, or the [donor guide](docs/donor.md) to join an existing one. Example repository names must be replaced with the actual authorized destination before submission.

The [hand](examples/hand/README.md) and [OpenPop](docs/openpop.md) examples use the same contribution flow. Run the [hand functional controls](docs/hand.md) before a long hand trial. No game or VR tools are required for a generic writing or SVG task.

## Source checkout

Use the manifest's exact commit in a separate checkout when running development tests or preparing fixes. If the packet supplies a source bundle, clone that bundle locally and check out the manifest's commit; no public repository is required for local checks. The ZIP omits those test sources and development dependencies.

```sh
npm ci --ignore-scripts
node node_modules/playwright/cli.js install --with-deps chromium
npm run verify
npm run test:integration
```

The actual Linux worker and large-file controls are separate, with explicit host/storage prerequisites described in [the runbook](docs/battle-testing.md). Neither ordinary tests nor local format controls start a model or publish files.

## Return evidence

Copy [the report template](docs/battle-report.template.json), fill every BT01–BT12 row, and attach reproducible issues plus bounded evidence. `blocked`, `unsupported` and `not_run` never count as passing a mandatory criterion. Any maintainer rescue prevents a zero-rescue usability pass.

Keep original benchmark outputs, including poor results. Do not repair a sealed result in place or omit failed runs. Execution validity, creative quality, device playability and source adoption are separate findings.

The [completion plan](docs/completion-plan.md) defines the finish lines. [Release readiness](docs/releases/STATUS.md) records the remaining live requirements. Other-machine reports inform acceptance; they never certify all of V1 automatically.

## Existing Mac installations

Use the installed CLI and run `doctor` first. Keep the client and subscription settings intact. See [Mac discovery and compatibility](docs/clients.md#existing-mac-installations) in the verified archive.
