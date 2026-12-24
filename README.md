# Agent Contribution Kit

**New projects** · Start with [participation choices](docs/participation.md). Paste a joining prompt into your existing Codex or Claude session, complete one fresh attempt, review the proposed public files and approve submission. Missing execution proof can be accepted with an honest limited-evidence label. Restrict a reproducible experiment explicitly. Claude app collection is experimental until a real app trial completes.

Publish a task, let supporters run it with their own agent subscription, and collect evidence-backed benchmark records or reviewed improvements.

This is a development kit for independent testing. The release manifest identifies the exact tested candidate and remaining live checks. Passing local or CI tests does not certify public custody, hardware playability or human usability.

Creators publish a versioned seed and its requirements. A contributor pastes the joining prompt into their agent, runs one whole attempt, reviews the evidence, and submits one PR. Acceptance checks preserved files, the declared task conditions and available execution evidence. Strict evidence requirements are optional for new tasks; published historical requirements stay intact. Quality, playability and source adoption are separate decisions, so an honestly recorded poor result remains useful.

The kit includes native Claude Code, Codex and Antigravity CLI adapters; resumable recording and artifact transfers; policy-aware GitHub validation and creator custody; static result pages and blind player packets; and OpenPop map/character profiles. Exact live verification limits are in [compatibility](docs/compatibility.md).

Start with the [creator guide](docs/creator.md) or [contributor guide](docs/donor.md). [OpenPop requirements](docs/openpop.md) explain the original and community conditions. [Release readiness](docs/releases/STATUS.md) lists the required live demonstrations still outstanding.

The [Codex handoff](HANDOFF.md) and supplied candidate manifest identify what to test. The [completion plan](docs/completion-plan.md) gives verifiable criteria for the portable testing handoff and full V1 acceptance. The [Codex battle-testing runbook](docs/battle-testing.md) defines what other machines should test and report.

Try the [three examples](examples/README.md): a tiny SVG sculpture, the exact Cagematch hand benchmark, and OpenPop. The hand and starter templates use the same contribution flow without game or VR requirements. [Cross-project validation](docs/examples.md) distinguishes configuration tests from the real demonstrations still required.

From an extracted offline release, run `node dist/src/cli.js --help` inside that directory. Runtime dependencies are included; do not reinstall them. Node 22.19 or a newer supported LTS, and the chosen signed-in native client are external prerequisites for local work. GitHub access and GitHub CLI are needed only for submission. Unity, Android tools and licenses are required only for tasks that declare them.

To work on the source checkout:

```sh
npm ci --ignore-scripts
node node_modules/playwright/cli.js install --with-deps chromium
npm run build
node dist/src/cli.js --help
npm run verify
npm run test:integration
```

Portable tests make no model requests or public writes. Real Linux worker canaries run separately with `node scripts/run-tests.mjs worker` on the [documented execution host](docs/worker.md). `npm run test:acceptance -- --help` explains the read-only live-evidence audit; it cannot certify the product from fixtures.

`npm run release:build -- --out releases` creates the offline ZIP and SHA-256. It includes four reviewed verification/measurement/selection JSON records, not private native traces, build logs, credentials, or synthetic fixture programs. Local paths in verification metadata identify retained developer evidence; they are not public downloads. The GitHub release workflow prepares artifacts and optionally a development draft. Publication remains a separate action.

[Local verification](docs/releases/local-verification.json) records the newer hand format and transfer controls. [Third-party notices](THIRD_PARTY_NOTICES.md) inventory bundled dependencies and publisher-supplied OpenPop material. The manifest records the project's license and publication status separately.

The authored kit code is available under the [MIT License](LICENSE). Bundled dependencies and publisher-supplied benchmark material retain their own terms; see [third-party notices](THIRD_PARTY_NOTICES.md).

## Check an existing private run

Use [`check-package --sealed-run`](docs/donor.md#check-a-private-seal-without-exporting) to verify a local seal and assess evidence coverage without creating a package or export. To run the read-only regression test after building, set `ACK_TEST_SEALED_RUN` to an authorized original run directory and run `node --test dist/tests/scaffold/sealed-receipt.test.js`. Set `ACK_TEST_SEAL_SHA256` to the digest from a separate receipt for an independent comparison. Without a run directory the tests use only the public verification records and CLI input checks.

## Recheck an existing privacy incident

After building the source, a maintainer with a real sealed Codex run, its rejected local export and its approved package can run a private regression check. Use original package directories on the donor machine. The check requires the specific pattern of a retained workstation snapshot and a recorded plugin skill read. It fails if the evidence is missing or the automatic selection does not reproduce the approved bytes. It makes no model requests or uploads.

```sh
node scripts/verify-privacy-replay.mjs --run "$RUN" --rejected "$UNSAFE_PACKAGE" \
  --reviewed "$APPROVED_PACKAGE" --out "$NEW_PRIVATE_DIRECTORY"
```

For new Codex trials see [the native context check](docs/donor.md#check-the-destination-model-and-recorder).

## Existing Mac installations

Start with your installed Claude Code or Codex CLI. On Mac the kit also looks in common app bundles, Homebrew and user locations. Run `doctor` to check your CLI features, sign-in and task requirements. [Client rules and limits](docs/clients.md#existing-mac-installations).
