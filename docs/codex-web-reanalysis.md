# Codex 0.164.0 web evidence and immutable reanalysis

The supported native interpretation is `codex-0.164.0-web-search-duplicate-id-v1`. It handles only the observed duplicate `/item/id` web envelope. The global JSON parser stays strict. Both literal ID occurrences, byte coordinates and raw records are retained. Current root/turn hooks and an owning strict transcript must corroborate the complete started/completed pair and complete query/action/ordered results. Only the observed `openPage` → `open_page` and null-query omission conversions are allowed. Unknown shapes, additional duplicates, reused IDs, inherited/foreign context, altered results and incomplete pairs remain gaps.

New adapter 1.1.0 trials can use ordinary seal, export and package commands. The exporter independently corroborates raw web records before inspecting the special envelope; it scans both IDs and every nested value for secrets. Original supported lines remain byte-for-byte unchanged. A privacy edit to a compatibility source rejects that export. Ordinary unknown/malformed records remain unexportable. No provider attestation is claimed.

## Historical reanalysis

`reanalyze` supports a stopped, unsealed, single-root, single-segment Codex 0.164.0 / adapter 1.0.0 capture with a null original outcome, an exact bound historical parser finding, and a recorder-proved wall-time limit. It creates a distinct private `VerifiedDerivedEvidenceView`, never a relocated `RunState`.

```sh
node /absolute/kit/dist/src/cli.js reanalyze \
  --source-run '/absolute/original run' \
  --out '/absolute/new private analysis' \
  --outcome '/absolute/reviewed-limit-outcome.json' \
  --artifacts '/absolute/original-output-selection.json'
node /absolute/kit/dist/src/cli.js inspect-analysis --analysis '/absolute/new private analysis'
node /absolute/kit/dist/src/cli.js package-derived \
  --analysis '/absolute/new private analysis' \
  --out '/absolute/new package' --reviewed
node /absolute/kit/dist/src/cli.js check-derived-package --package '/absolute/new package'
```

The outcome JSON uses the existing reported-outcome structure, with `status: "limit_reached"`, `terminal_reason: "wall_time_limit"`, truthful missing-deliverable reasons and observed violations. The artifact JSON is an array of `{ "id", "role", "path" }` entries; each path is relative to the original workspace. Original outputs are copied without repairs, including poor or zero-byte outputs. Only roles declared by the task are accepted. Supporting files selected under a declared role must be described accurately; their presence does not establish deliverable quality. A separate `--project /absolute/project.json` can select a reviewed destination that retains this exact task revision. Rebuild metadata can be supplied with `--metadata`.

Nothing in these commands starts or resumes inference, changes an original outcome, seals the old run, or uploads files. All snapshots, export records, chunks and later transport journals live outside the original run and workspace. Existing lifecycle commands reject the derived directory. Source mutation, a changed installed analysis implementation, or modified snapshots requires investigation and a fresh reviewed analysis; package reopen never silently repairs it.

## What admission verifies

The public `derived-analysis` proof and exact `historical-normalized` artifact preserve the historical adapter, null outcome, normalized SHA, original collection sequence/hash, `complete:false`, source identities and original recorder SHA. The later reported outcome is separate. The installed analysis JavaScript inventory has a distinct implementation digest; it does not replace the historical execution version.

The validator independently reopens the historical artifact, checks its SHA against the unchanged recorder event, and reproduces every strict-parser failure from retained raw sources. For bounded N complete corroborated pairs, only the exact 2N normalization gaps plus the single known collector summary can resolve. The complete historical gap multiset must match; equal-count different findings, extra gaps, changed sources, unsupported versions and redacted witnesses fail. The remaining root terminal absence requires the existing independent recorder-limit checks. No natural completion or successful artifact delivery is invented.

`private_inventory_sha256` is explicitly labeled `inventory_assurance: "private-source-binding-only"`. Local reopens verify that digest against the original private inventory. It is declared provenance in the public proof, not independently verified admission evidence: the recorder did not bind that inventory digest. Private absolute inventory paths are not exported. Public gap verification relies on the recorder-bound historical normalized bytes and raw sources.

This first profile requires unchanged evidence. Explicit redaction rules, detected secrets, or ambiguous duplicate-ID pointer requests revoke export; they cannot turn duplicate-key JSON into a last-value replacement. Human review must also cover contextual private information that automated secret detection cannot identify. Missing task deliverables and limited/poor outcomes stay visible.

With four native sources, a selected set of M original outputs produces M + 9 public artifacts (four native files, recorder, historical normalized, derived normalized, proof and redaction manifest). The original count/byte/part ceilings still apply. Operator observations written after the trial are not original model outputs. Keep their original JSON private and record any later creator evaluation separately, tied to accepted artifact digests. Observation hashes in evaluation extensions are declared operator provenance, not receipt-covered canonical artifacts or independently verified admission proof.

## Explicit publication and limits

After review, `submit-derived --package '/absolute/new package' --publish-reviewed-files` uses the normal fork transport and the original run ID/one-PR convention. Retry state stays in the derived package and never restarts inference. `check-package` / ordinary `submit` deliberately do not accept a derived package. Creator-side admission must use the same reviewed analysis implementation before it can verify this proof.

Reusing the same run ID prevents duplicate credit. Immutable source/recorder bindings and the absence of lifecycle execution establish that this is a later analysis of the same attempt. Local consistency evidence is not cryptographic provider attestation. Synthetic tests do not certify actual hand media, task quality, external clients or public acceptance. An actual historical run must be reanalyzed and separately reviewed before publication; this implementation does not rewrite any existing public release or historical report.
