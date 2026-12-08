# Codex 0.164.0 web evidence and immutable reanalysis

The current native interpretation is `codex-0.164.0-web-search-duplicate-id-v2`; the original `codex-0.164.0-web-search-duplicate-id-v1` remains an explicit frozen interpretation for historical proof. It handles only the observed duplicate `/item/id` web envelope. The global JSON parser stays strict. Both literal ID occurrences, byte coordinates and raw records are retained. Current root/turn hooks and an owning strict transcript must corroborate the complete started/completed pair and complete query/action/ordered results. The observed `openPage` → `open_page` and array-search null-query omission conversions remain unchanged. Version 2 additionally accepts exactly a stream search action `{type:"search",query:string}` corroborated by transcript `{type:"search",query:sameString,queries:null}`; only that null `queries` field is omitted for full comparison. Unknown shapes, additional duplicates, reused IDs, inherited/foreign context, altered results and incomplete pairs remain gaps.

New adapter 1.2.0 trials can use ordinary seal, export and package commands. The exporter independently corroborates raw web records before inspecting the special envelope; it scans both IDs and every nested value for secrets. Original supported lines remain byte-for-byte unchanged. A privacy edit to a compatibility source rejects that export. Ordinary unknown/malformed records remain unexportable. No provider attestation is claimed.

## Historical reanalysis

`reanalyze` supports two distinct unsealed, single-root, single-segment Codex 0.164.0 historical profiles. Both require a null original outcome and exact recorder-bound historical findings. It creates a distinct private `VerifiedDerivedEvidenceView`, never a relocated `RunState`.

| Profile | Historical execution | Separate reported ending |
| --- | --- | --- |
| `codex-web-reanalysis-v1` | Adapter 1.0.0, stopped/interrupted at a proved predeclared wall-time limit, missing natural terminal | `limit_reached` / `wall_time_limit` |
| `codex-web-natural-reanalysis-v2` | Adapter 1.1.0, interrupted only by the scalar-query parser findings, original process/segment reason `unknown`, exit 0 and complete capture; owning raw current-turn terminal already present | `failed`, `produced` or `refused` / `completed`, according to actual delivery |

The natural profile leaves the original lifecycle, process reason, segment reason, collection `complete:false`, normalized bytes and null outcome unchanged. Only the new derived submission segment says `completed`. Its proof explicitly binds the historical `unknown` → derived `completed` interpretation to exact recorder events and stream, transcript, Stop and SessionEnd witnesses. Native completion means inference ended normally; it does not establish that the requested outputs were delivered or work well.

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

The outcome JSON uses the existing reported-outcome structure and the profile-specific ending above, with truthful missing-deliverable reasons and observed violations. For example, a naturally completed response with failed delivery uses `status: "failed"`, `terminal_reason: "completed"`; it is not a wall-time limit. The artifact JSON is an array of `{ "id", "role", "path" }` entries; each path is relative to the original workspace. Original outputs are copied without repairs, including poor or zero-byte outputs. Safe supporting roles may retain original files that do not satisfy a required deliverable, using `application/octet-stream` when no task role supplies a media type. Label them accurately: an original source tar or combined handoff can be retained as supporting evidence, but must not be relabeled as the required ZIP or separately requested documents. Missing required roles still need truthful absence reasons; no file is repaired, repacked or split during reanalysis. If a programmatic historical task has no original `project.json`, supply `reanalyze --project /absolute/reviewed-project.json`. The new view records that later reviewed selection and its digest; it does not create source configuration or pretend the destination was part of the original execution. The exact task revision must be registered. Packaging defaults to that persisted selection. A separately reviewed `package-derived --project` override remains bound by the package plan; rebuild metadata can be supplied with `--metadata`.

Nothing in these commands starts or resumes inference, changes an original outcome, seals the old run, or uploads files. All snapshots, export records, chunks and later transport journals live outside the original run and workspace. Existing lifecycle commands reject the derived directory. Source mutation, a changed installed analysis implementation, or modified snapshots requires investigation and a fresh reviewed analysis; package reopen never silently repairs it.

## What admission verifies

The public `derived-analysis` proof and exact `historical-normalized` artifact preserve the historical adapter, null outcome, normalized SHA, original collection sequence/hash, `complete:false`, source identities and original recorder SHA. The later reported outcome is separate. The installed analysis JavaScript inventory has a distinct implementation digest; it does not replace the historical execution version.

The validator independently reopens the historical artifact, checks its SHA against the unchanged recorder event, and reproduces every strict-parser failure from retained raw sources. For bounded N complete corroborated pairs, only the exact 2N normalization gaps plus the single known collector summary can resolve. The complete historical gap multiset must match; equal-count different findings, extra gaps, changed sources, unsupported versions and redacted witnesses fail. For the adapter 1.0 profile, the remaining root terminal absence requires the existing independent recorder-limit checks. The adapter 1.1 natural profile instead requires frozen v1 to reproduce the scalar-query rejection and v2 to corroborate every pair, with exactly the parser-only historical multiset and no terminal-absence finding. It proves a single current-root/current-turn natural terminal from unchanged raw sources, exit 0, null signal and complete capture; later work, failure, abort, another root/turn, missing Stop/SessionEnd, extra findings or truncated capture reject it. The ordinary recorder checks still require exact captured byte ranges, declaration, times and process identity. Only this fully proved natural profile may resolve the old incomplete-collection flag when independent reanalysis has zero other required gaps. No global schema or condition exception accepts an unknown ending.

`private_inventory_sha256` is explicitly labeled `inventory_assurance: "private-source-binding-only"`. Local reopens verify that digest against the original private inventory. It is declared provenance in the public proof, not independently verified admission evidence: the recorder did not bind that inventory digest. Private absolute inventory paths are not exported. Public gap verification relies on the recorder-bound historical normalized bytes and raw sources.

Both profiles require unchanged evidence. Explicit redaction rules, detected secrets, or ambiguous duplicate-ID pointer requests revoke export; they cannot turn duplicate-key JSON into a last-value replacement. Human review must also cover contextual private information that automated secret detection cannot identify. Missing task deliverables and limited/poor outcomes stay visible.

With four native sources, a selected set of M original outputs produces M + 9 public artifacts (four native files, recorder, historical normalized, derived normalized, proof and redaction manifest). The original count/byte/part ceilings still apply. Operator observations written after the trial are not original model outputs. Keep their original JSON private and record any later creator evaluation separately, tied to accepted artifact digests. Observation hashes in evaluation extensions are declared operator provenance, not receipt-covered canonical artifacts or independently verified admission proof.

## Explicit publication and limits

After review, `submit-derived --package '/absolute/new package' --publish-reviewed-files` uses the normal fork transport and the original run ID/one-PR convention. Retry state stays in the derived package and never restarts inference. `check-package` / ordinary `submit` deliberately do not accept a derived package. Creator-side admission must use the same reviewed analysis implementation before it can verify this proof.

Reusing the same run ID prevents duplicate credit. Immutable source/recorder bindings and the absence of lifecycle execution establish that this is a later analysis of the same attempt. Local consistency evidence is not cryptographic provider attestation. Synthetic tests do not certify actual hand media, task quality, external clients or public acceptance. An actual historical run must be reanalyzed and separately reviewed before publication; this implementation does not rewrite any existing public release or historical report.
