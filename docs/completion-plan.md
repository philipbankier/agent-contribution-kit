# Completion and independent-testing plan

Plan date: 2026-12-07. Planning baseline: source commit `983320202fb69d45392fe436340fc6d1de8dd1ff`. This document plans the remaining work; it does not claim that the acceptance criteria below have passed.

Execution update: configuration-only setup tests, hand readiness/provenance helpers, the hand-aware audit, nested Codex evidence fixes and portable handoff documents are implemented. Real local rendering, native image generation, nested/reawakened execution, interrupted recovery, Linux isolation and large-file controls have evidence. See [local verification](releases/local-verification.json), [current release readiness](releases/STATUS.md) and the supplied candidate manifest for exact scope. The baseline counts and “already built” section below describe the planning snapshot; neither milestone is complete while its public/participant/creator decisions remain open.

Sequencing update, 2026-12-08: the creator deferred the other-machine/account pilot until work on this machine is finished. Complete the implementation, available local checks, public kit/project setup and portable handoff without waiting for that participant. The final handoff must identify the unrun cross-account, external-client, human, device and adoption checks. This changes when the handoff occurs; it does not turn those original A/B requirements into passes or certify V1.

The product is a reusable contribution kit: a creator defines a benchmark or improvement task, a contributor spends their own agent allowance on one whole attempt, and the project receives preserved outputs, execution evidence and credit through a reviewed PR. Evidence eligibility, output quality and adoption are separate. Poor results must remain useful.

## Two finish lines

| Milestone | Meaning | Required evidence |
| --- | --- | --- |
| **A — ready to hand to Codex on other machines** | Remaining implementation is finished, the real public pilot works, available local domain checks are complete, and a portable candidate plus test instructions is ready. This is a development prerelease for independent testing. | Every A criterion below passes for an identified candidate. External requirements remain listed, with owners and exact instructions. |
| **B — complete public V1** | Independent machines, actual client accounts and human participants have completed the promised workflows; remaining device and adoption evidence is reviewed. | All A and B criteria pass, original D1–D10 and the added hand requirement are reconciled, and no release-blocking defect remains. |

Completing A is the point at which Philip hands the package to Codex on other machines. It is not permission to label external Claude support, untested platforms, human usability or Quest playability verified. The independent tests complete B. None of the earlier requirements are waived or silently replaced by the starter example.

The implementation ledger currently records 24 met, 9 open and 0 abandoned gates. Those gates overlap in scope; the counts are not an estimate of remaining effort. Existing passing evidence stays recorded. Reuse requires an explicit relationship to the candidate, not relabeling an old run as a new one.

## What is already built

The shared task records, native adapters, fresh-run recording, evidence review, sealing, chunked transport, GitHub acceptance/custody code, isolated Linux worker, creator setup, result pages and offline archive are implemented. Local automated checks pass. The examples include a small SVG task, both hand prompt revisions and OpenPop. Several real local Codex/Antigravity runs have been recorded; the starter's missing scorecard was correctly preserved as failure.

At the planning baseline there was no real hosted contribution, hand run, complete OpenPop demonstration or independent participant evidence. Since then the public dev.3 download and protected starter setup have passed, a partial hand attempt and separate Cinder candidate have been preserved, and the audit has been extended for the hand. [Dated pilot observations](releases/PILOT-RESULTS.md) distinguish these advances from the still-open public acceptance, custody, device, adoption and independent participant criteria below.

## Work sequence and pass/fail criteria

### 1. Close the known implementation gaps

Do A01–A05 before inviting expensive benchmark runs. Generic setup and hand preparation can proceed while OpenPop decisions are being resolved.

| ID | Work | Observable pass condition | Required proof |
| --- | --- | --- | --- |
| A01 | Make configuration-only creation work through the documented path | Initialize a fresh non-game project from a new task definition and a reviewed release pin; prepare its run and render its task page without editing shared code or using developer-machine paths. A missing prerequisite and unsupported client version fail before inference with an actionable error. | Generated configuration/file diff; command results; zero model launches in the negative controls. This is local functional proof; independent creator proof is B03. |
| A02 | Finish hand readiness and provenance collection | Before the scored run, the selected machine actually saves a Blender scene, renders an image, exports/reopens a GLB and encodes/probes an MP4. The scored client can use the authorized reference-generation tool. Capture the actual upstream commit/tree and changes when observed, before studying the method and at delivery, plus exact tool/reference provenance. Missing or contradictory provenance cannot become a claim of identical inputs. | Small functional control artifacts and hashes; exact executable versions; native/tool evidence linking reference generation and repository identities. Test a changed checkout and missing initial observation. A final HEAD alone must fail the initial-source proof. |
| A03 | Resolve and implement the OpenPop delivery condition | Record the creator-approved APK content policy; build an installable baseline under that policy with complete editable source. Use a separate package identity and preserve the stock installation and personal data. Original published task revisions remain intact; changed conditions receive new revisions/hashes. | Approved content inventory, preparation diff, build report, APK hash, retained source and rebuild instructions. No silent map pruning. |
| A04 | Make the final audit cover the actual promised scope | The audit requires the exact required hand revision/condition and an OpenPop map, plus original D1–D10 bindings. A generic starter alone cannot satisfy the hand gate. A claimed produced hand without required video fails; a documented whole failed hand remains a failed trial, not a successful video delivery. Missing, changed, stale and wrong-candidate evidence fails. | Positive/negative audit tests, evidence schema/template updates and a report listing every unmet requirement. Machine verification still does not attest subjective human observations. |
| A05 | Reverify the shared runtime and available clients | The final candidate passes the portable suite, integration suite and actual supported Linux worker canaries. Codex and Antigravity pass their local fresh root/child, nested or reawakened child, interrupted exact-session recovery and no-API-fallback scenarios. A broken/missing child trace remains incomplete. | Candidate-bound test results; real native run/session IDs and reviewed trace hashes; worker denial and cleanup evidence. External Claude and other-machine claims remain B02. |

The original hand prompt and `video-required-v1` stay separate. Both currently disclose a live upstream clone. If enforcing a frozen checkout or adding new mandatory evidence changes the execution condition, publish a new explicit condition/revision; do not change an existing seed or pretend that `inspection.json` enforces the clone. The hand's references must be generated within its documented tool/access condition, not silently supplied by a separate assistant doing creative work outside the trial.

Custom task configuration is supported. Arbitrary custom **admission code** is not a plug-in promise in V1: use the supported shared evidence checks, and separately run reviewed task-quality checks in the isolated worker or record a human evaluation. Do not execute donor-supplied validators in the credentialed acceptance process.

### 2. Prove the real public contribution path

Start with the small SVG task. Prepare the exact repository names, release contents and public files before any required publication confirmation. Once authorized, finish the whole pilot without repeatedly asking for the same authorization.

| ID | Work | Observable pass condition | Required proof |
| --- | --- | --- | --- |
| A06 | Publish a development pilot and complete one real contribution | The kit is anonymously downloadable at its pinned hash; the tag resolves to the reviewed commit. A real native attempt goes through a donor fork, one-run PR, hosted trusted check, protected exact-head acceptance, creator-owned receipt and public credited result. | Public kit URL/hash, repository/workflow settings, hosted check URL, PR/head/base/merge identities, receipt and result URL. An unpublished draft or mocked provider does not pass. |
| A07 | Demonstrate honest failure and evidence rejection | One real faithfully recorded poor/incomplete-output attempt is accepted as failed. A disposable copy with changed seed or missing essential evidence is refused; original evidence remains untouched. A stale head/base cannot gain an acceptance receipt or merge through a bypass. | Paired accepted-failure and rejected-evidence reports; preserved originals; check/PR identities; unchanged canonical acceptance state for the rejected case. A green native process exit alone is insufficient. |
| A08 | Exercise execution and transfer recovery | Interrupt a bounded real run and recover only under its unchanged same-session policy. Interrupt a multi-part upload, then resume without another inference call or duplicate PR/credit. Corrupt one part and verify repair/rejection. Reconstruct a file exceeding 4 GiB exactly, within the published resource ceiling. | Before/after root session IDs and sealed declarations; upload journal; launch count; part and whole hashes; measured resource record. Use a dedicated test artifact/repository within the reviewed storage budget. |
| A09 | Prove creator custody survives loss of donor/upstream copies | After canonical copies and receipt are independently verified, make dedicated staging copies unavailable and deny access to the upstream source. A fresh unauthenticated reader retrieves matching outputs and reconstructs the promised editable source using only retained canonical data and documented external tools. | Anonymous retrieval logs and exact hashes; baseline/delta inventory; documented rebuild result. Never destroy the only copy or unrelated user data to conduct this test. |
| A10 | Verify an improvement can be reviewed without changing the source | An accepted target-only candidate creates a separate review worktree/proposal. A changed baseline refuses application. Original checkout/index/HEAD remain unchanged; the proposed bytes match the accepted candidate. Approval does not display as adoption before an actual source merge. | Before/after hashes, conflict control, review branch diff, candidate identity and public state labels. Actual creator preference and adoption remain B06. |

Distinct creator/donor accounts are required to exercise fork permissions. If only one account is available here, A06 remains blocked on a participant; a self-submission is not substituted for the fork demonstration. This role/permission test can be coordinated, while independent no-rescue usability is measured later.

For A08's local size/resource control, the existing source-only command is `node dist/tests/artifacts/large-transfer.js` after building. It exercises 4,311,744,512 bytes, interrupted/corrupt-part recovery, independent hashes and ZIP64. Pass requires its assertions and `ARTIFACT LARGE PASS`, including sampled RSS growth below 384 MiB; reserve at least 22 GiB temporary space. This local synthetic control does not establish a real remote upload. Record the approved remote storage/transfer byte ceiling before the hosted test; exceeding it blocks the test rather than automatically raising the limit.

### 3. Exercise the real project examples and freeze the handoff

| ID | Work | Observable pass condition | Required proof |
| --- | --- | --- | --- |
| A11 | Run the real hand benchmark | After A02, a fresh native session receives the exact required-video seed and completes one whole attempt. Its original outputs or explicit absence reasons, source/tool/reference provenance and evidence go through the public contribution path. Inspect delivered `.blend`, GLB, comparisons, measurements, scorecard and MP4 when produced. | Exact seed/task/run/receipt identities; original output hashes; truthful seven-task video/measurement findings. A poor hand can pass evidence admission. If the attempt lacks an output format, exercise that format with a separately labeled delivery control; it is never presented as a scored hand result. |
| A12 | Run an OpenPop map benchmark | With the approved build condition, a real map attempt goes through public acceptance and source delivery. Desktop/rig checks and any device checks are separately labeled. An actual installable submitted map is available for B05; a failed attempt is retained but cannot close the playtest requirement. | Task and preparation hashes, native run, accepted source/APK identity if produced, rig/build reports, outstanding device checks. One real map pilot is sufficient; both supplied map definitions remain configured. |
| A13 | Prepare the selected real skin proposal | Use the creator-selected original character/reference. Run a real target-only improvement attempt and retain matched before/after captures, editable changes and technical compatibility findings. Present the exact candidate for preference/adoption review. | Selected IDs/baseline hash, accepted candidate, allowed-path diff, capture conditions and check reports. No fixture character is substituted for the user's choice. |
| A14 | Freeze a portable release candidate | A clean source commit builds two byte-identical archives. The extracted ZIP runs using bundled runtime dependencies from an unrelated path containing spaces, without this source checkout or a global kit installation. All task definitions/seed hashes validate. No credentials/private traces or developer-only runtime paths are required. | Commit, dependency lock, archive inventory, SHA-256, reproducibility result, clean-directory smoke log and explicit platform/client matrix. Include the agreed project license and required third-party notices. |
| A15 | Deliver a self-contained Codex test packet | A new Codex chat can identify the exact candidate, choose the correct source-vs-ZIP instructions, run the tests, preserve failures and return the required evidence report using only the packet. Every external requirement is assigned, not hidden. | The handoff inventory below, completed manifest, startup prompt, machine checklist and report template. A dry run here confirms every command/path/link in the packet resolves. |

The benchmark pilots test the kit's handling of authentic work. They do not require a beautiful hand or a winning map score. Missing outputs and poor quality must remain visible. Functional promises such as playable multiplayer, valid video delivery or adopted source still need their own positive evidence; a faithful failure cannot satisfy those different claims.

## Handoff packet delivered at milestone A

| File or link | Required contents |
| --- | --- |
| Exact candidate ZIP plus SHA-256; source URL/commit | Usable CLI, bundled dependencies, examples, skills and documentation. The source is separately available for development tests and fixes. |
| `HANDOFF.md` | One startup prompt; supported paths; known limitations; concrete public pilot; which credentials, tools, devices and actions the operator supplies. No values depend on this chat. |
| `release-manifest.json` | Candidate version/commit/ZIP hash; task revision hashes; tested client/platform matrix; existing evidence index; A/B status; public kit and project URLs. No placeholder success or invented IDs. |
| `docs/battle-testing.md` and a results template | Reproducible tests, expected results, escalation rules and exact return format. ZIP instructions do not invoke omitted source test scripts. |
| Reviewed evidence and issue list | Evidence file hashes and public receipt/PR/check URLs; retained private-evidence location/access instructions where needed; unresolved B assignments and known limitations. No raw credential directories. |

These are deliverables to complete before handoff. The current development ZIP is a useful baseline, not proof that this packet or milestone A is already complete. The A packet may identify Claude as implemented but externally unverified; it cannot advertise all-three-client certification until B02 passes.

## Other-machine battle testing and final acceptance

Use [the detailed runbook](battle-testing.md). Codex on a second machine is an independent operator/environment check. It does not substitute for an unfamiliar human creator or a nontechnical donor.

| ID | Required test | Observable pass condition | Owner/evidence |
| --- | --- | --- | --- |
| B01 | Portable use on other machines | At least one separate machine, with its own paths and accounts, completes exact-archive setup, starter run, sealing and submission. Each platform advertised as supported has an actual matching report; untested/unsupported environments are labeled honestly. | Codex tester; exact machine/client/candidate report. Windows/macOS support is not inferred from Linux or a configured CI matrix. |
| B02 | All three native clients and recovery | Actual entitled Codex, Antigravity and external Claude users complete tiny runs and the public path for the exact advertised versions. Required descendant, interruption/resume and transfer-retry cases pass. No API or paid-overflow substitution. | Client testers; real native and public evidence. Codex orchestrating a test does not count as running the other clients. |
| B03 | Independent creator | A creator unfamiliar with the internals publishes a different small task using only documented configuration/skills, accepts a real donor contribution and sees working downloads/credit, without shared-code edits or maintainer rescue. | Independent creator plus donor; setup diff, elapsed time, interventions and public result. |
| B04 | Nontechnical donor | The same nontechnical person completes one benchmark and one improvement contribution from the public join instructions on supported prerequisites, using their own accounts, with zero maintainer rescue. | Human participant; timings, retries, confusing steps and intervention log. Ordinary sign-in and documented choices are allowed; hidden maintainer operation is rescue. |
| B05 | Exact-APK Quest/two-player review | Two players use the exact accepted APK: select the map, host/join, spawn safely, move/use equipment, see peer actions, complete/restart a stock-mode match. Record comfort/performance and identity/blinding limits separately. Preserve stock data. | Philip/players with required hardware; APK hash, playtest checklist and actual observations. A desktop rig cannot pass this gate. |
| B06 | Actual preferred skin adoption | The creator prefers a real candidate, approves it and merges its exact allowed changes into the source project at a verified commit. A later site read verifies that integration before showing adopted status. | Creator/source maintainer; preference record, source PR/merge identity and byte-level adoption verification. |
| B07 | Final V1 review | All A/B and D1–D10 plus hand requirements have valid evidence for the release candidate. Required failures are fixed and affected tests rerun on a new candidate. No unresolved defect can cause false acceptance, evidence loss, unintended source/device mutation, credential exposure or a broken promised onboarding/submission path. | Independent final reviewer; exact audit report, checked human evidence, release notes and complete compatibility matrix. Cosmetic/nonblocking limitations may be disclosed, never used to waive a required criterion. |

## Decisions, dependencies and sequencing

| Needed input | Why it is needed | Work that can proceed without it |
| --- | --- | --- |
| Public kit/project destination and publication authorization | Real hosted fork/check/custody tests and a usable release URL | Local engineering, configuration previews, packaging and test instructions |
| OpenPop APK content choice | The full retained runtime currently exceeds the final APK packaging limit. Recommended: separately versioned focused trial APK with the submitted map and necessary stock content, preserving full source and the existing stock install. | Starter, hand and shared public-flow preparation |
| Original character target and reference | A real improvement must match the creator's intended target | Generic improvement/adoption checks and other pilots |
| Actual reference-image tool access for the scored hand client | The hand seed requires generated references; upstream hosted helpers have separate service requirements | Blender/video functional checks and source-provenance implementation |
| External participants/accounts/devices and agreed license | Distinct-account hosted tests, Claude, independent usability, Quest review, actual adoption and redistribution | All checks not dependent on those inputs; prepare concrete choices rather than repeatedly requesting broad permission |

Execution order: A01–A05 → public starter A06–A10 → real examples A11–A13 → freeze/packet A14–A15 → other-machine/participant B01–B06 → final B07. Independent engineering/read-only reviews can run in parallel. Do not spend a long model run to discover a basic auth, recorder, rendering or upload failure.

## Evidence and failure rules

Every criterion starts `not_run`. Allowed results are `pass`, `fail`, `blocked`, `unsupported` and `not_run`; only `pass` satisfies a required gate. A blocked sign-in, absent device, missing participant or unsupported client is not a skip/pass. A handoff report distinguishes an expected rejection test from supported execution.

Each result records criterion ID, candidate commit/ZIP hash, machine and exact versions, task/config/seed hashes, native run/session and public PR/receipt identities where relevant, exact command, expected/observed result, exit code, evidence paths/SHA-256 values and reviewer. Record timings and interventions. A script's exit code alone cannot prove a substantive model, device or human outcome.

Test the delivered candidate before repairing it. Preserve the initial failure. An implementation fix produces a new commit and candidate hash, with a fresh test record; never silently edit a sealed benchmark output or overwrite a failed report. Rerun the affected checks and shared lifecycle/trust integrations when their boundary changes. Avoid repeating expensive inference solely for a documentation edit: retain the original run identity and explicitly review which changed code affects its evidence. Do not claim an old run occurred on new code.

Only the defined task, access, storage, model budget and public destination are authorized for a test. Use each tester's own native sign-in. Do not copy this machine's credentials, grant bypass modes, purchase credits or increase budgets implicitly. Ordinary portable tests make no model calls/public writes; live operations remain explicit. All user-owned and stock files stay outside destructive controls.

The schema-version 2 audit implements A04's hand/map requirements, but a passing schema test supplies no real hand or device observation. No numeric gate count, generated page, screenshot, test fixture or self-authored scorecard is a substitute for the specified evidence.

## Traceability to the existing definition of done

| Existing requirement | Completion criteria |
| --- | --- |
| D1 creator reuse; D6 nontechnical participation | A01, A15, B03, B04 |
| D2 whole benchmark; D3 map definitions; added hand/video | A02–A04, A06, A11, A12, B05, B07 |
| D4 useful failures and evidence rejection | A07, A11, B07 |
| D5 creative improvement and actual adoption | A10, A13, B06 |
| D7 three clients; D8 recovery; D9 trusted evaluation; D10 durable source | A05–A10, A14, B01, B02, B05, B07 |

The existing implementation ledgers remain the execution history. This plan organizes the remaining work and adds the handoff milestone; it does not erase unmet gates or declare the product complete.
