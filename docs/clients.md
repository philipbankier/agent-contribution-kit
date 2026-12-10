# Native clients: implementation and verification status

[Participation tasks](participation.md) preserve existing context by default, enable Codex sandbox networking when allowed, and support Claude’s native mode and experimental app collection. Dedicated profiles and strict historical tasks have different controls. Treat the table below as historical evidence.

The adapters run the donor's installed CLI and existing subscription sign-in. They never share credentials, silently select API billing, purchase credits, or treat exit code zero as a successful benchmark. This development build is **not yet release certified**.

| Client | Historical CLI | Live evidence so far |
| --- | --- | --- |
| Codex | 0.164.0 | Real Linux controls passed fresh root/child execution and exact-session continuation; nested/reawakened children; and deliberate interruption with exact-session recovery. Each passed sealing, packaging and independent native evidence checks. A separate image-reference tool control produced a PNG. Public submission acceptance remains pending. |
| Claude Code | 2.1.337 | Read-only auth status passed, but the actual development request returned OAuth 401. Its error was retained as an interrupted capture. This machine has no Claude entitlement available; successful live verification requires an external tester with their own access. |
| Antigravity CLI | 1.5.25 | Four real Linux development checks passed common recording, sealing, packaging and independent native evidence checks: fresh root/child; nested and reawakened children with exact-session resume; timed interruption with exact-session recovery; and an honest tool-denied failure admitted without an output artifact. Two later image-reference probes retained failed outcomes with no required output. Public acceptance is still pending. |

An installed client or a passing synthetic test is not a compatibility certification. The table reports past observations. The current policy below governs new trials. The public release matrix must identify client version, operating system and the actual verified scenarios. Native files, hooks, clocks and recorder records are locally editable evidence, not provider attestation.

`fixtures/clients/live-verification.json` records the development run IDs, artifact hashes, outcomes and independent checks. Raw traces remain private. Interrupted trials preserve both original segments; prefix verification connects later native completion to the original run. The tool-denied trial remains a failed outcome, with its absent output and permission denial recorded explicitly.

The first Codex nested trial (`0be89c7b-e2bc-4204-9598-dd78a7a98111`) remains incomplete because its seal lacks the grandchild capture. The successful retry (`fca62baa-e657-4cde-a594-56099dbd36ab`) is a new trial; the earlier evidence was not repaired. The later Codex interruption control (`b946cc91-058c-4225-8109-5caacadd1fb5`) retains the stopped first segment and completed continuation under the same native ID.

The Codex image-reference control (`e69ca85b-0361-4d10-89b7-c7b04481e14b`) contains a native `tools.image_gen__imagegen` call and produced a visually inspected 1536×1024 PNG of a gray sphere. The fixture records its exact hash separately: the sealed task output was a text report, and the PNG is not a canonical accepted artifact. This checks one reference-generation tool path; it is not a hand benchmark trial or provider billing attestation. Both Antigravity low/high reference probes remain failed outcomes despite eligible execution evidence, so they do not establish successful reference generation.

## Starting and continuing

Choose an explicit model and supported effort. The task must allow the selected native access mode. Claude supports `default`, `acceptEdits`, `auto`, and `plan`; Codex supports `read-only`, `workspace-write`, and explicitly selected `danger-full-access`; Antigravity supports `accept-edits`, `auto`, and `plan`. The adapters do not choose bypass flags. A supported access mode does not prove isolation from previous work; task boundaries state whether exclusion is enforced, evidenced or declared.

Each scored trial starts in a fresh native session. Claude allocates an explicit UUID; Codex and Antigravity record the newly emitted native ID. Continuation uses only that exact ID, the same client release and the sealed configuration. It never selects the most recent chat. Codex workspaces initialize an empty Git repository with an empty template directory when needed; this satisfies the native CLI's normal repository check without bypassing it.

Claude receives the exact seed on stdin and a session settings overlay that disables automatic memory and fallback chains. Codex receives stdin and explicit model/provider/login/memory overrides. Antigravity receives one native `user` stream message whose string is the exact UTF-8 seed; closing stdin lets the current turn finish. Its session overlay sets `useG1Credits:false` and uses the default Google-account provider. Ordinary tools, skills, MCP and native subagents remain available.

## Codex skill controls since adapter 1.4.0

For each Codex segment the adapter removes inherited desktop session and tool-bridge variables. It preserves native account selection, the requested sandbox and normal recorder review. Plugin and app discovery are disabled for the invocation. The adapter checks the native catalog and inspects the model-visible context with `debug prompt-input` before passing the seed on stdin. Creator skill paths must match the task. The preview rejects other catalogs and unpinned local instruction blocks. Raw prompt text stays out of the report.

After a run, `status` and `review-privacy` report what the linked native transcripts show. A successful direct file read requires a recorded nonempty response. The audit can miss indirect reads, unavailable descendants and unrecognized formats. Review any coverage gaps. This is a launch control and evidence check, not a new filesystem sandbox.

Publish a compatible validator before accepting new 1.5.0 submissions. Continue existing trials with their original kit. Previous admission records retain their original versions. Antigravity keeps adapter 1.3.0.

## Recorder review

The recorder hook only stores bounded JSON inputs in the run's private capture directory. It injects no context and never asks the model to continue. Antigravity PreToolUse returns its neutral `decision: allow`, which delegates to the native permission policy without auto-approving tools; other events return empty JSON. No capture files are written when no contribution output directory is set. Existing hooks remain configured.

Codex requires native review of new hooks. Open Codex in the prepared workspace, review the exact recorder command in `/hooks`, trust only the reviewed definitions, and exit without a task prompt. `acknowledgeHookReview` records who reviewed it (`donor` or `setup-agent`) and its digest; that declaration does not bypass Codex trust. The start path checks it before appending a model segment. Missing actual hook events still cause an evidence gap. Never use `--dangerously-bypass-hook-trust`.

## Evidence and privacy

The collector snapshots stdout, stderr and only the native root/descendants reached through observed links. It bounds bytes and record sizes, rejects remote/traversing/symlink paths, and checks native session metadata before copying a full transcript. It does not copy a history directory. A missing child remains missing evidence.

The Codex 0.164.0 controls establish that a forked child file may contain a copy of its parent's history. The index labels this prefix `inherited:` context instead of counting those tools twice. Only a native `thread_settings_applied` marker whose `thread_id` matches the owning child ends that prefix; a parent's marker or old completion cannot settle a grandchild. Native `agent_path` metadata resolves the canonical task-name alias to the child UUID. The original bytes remain intact.

Codex hook `session_id` associates even a grandchild with the root. It does not identify the immediate parent. The collector reads bounded owning metadata for exact hook-linked UUIDs, requires their parent chain to reach that root, and then copies their current transcripts. A nested Stop hook's parent transcript is not attributed to the root merely because its `session_id` names the root. Missing or contradictory ancestry remains an evidence gap.

On Codex continuation, historical spawn results may contain only task names while current hooks omit old child IDs. Earlier hash-checked captures supply root-linked metadata hints before current hooks are inspected; this also handles a segment with only grandchild hooks. The collector then reads the exact children's current native traces. Earlier completion is never used to settle a reawakened child. Changed prior captures block continuation before inference. A recorder-review pause can retry the same prepared continuation only when its saved bytes are unchanged.

Observed model/effort fields retain source-local ordinals and JSON pointers; missing observations stay null. Hooks can expose scoped settings without proving every generated token used them. For historical native files, the normalized `received_at` is the indexing time; original timestamps remain `native_at`. Live hook envelopes retain their capture time, and the recorder separately timestamps stdout/stderr byte ranges. The index does not infer a total causal order from wall-clock timestamps.

Raw records stay private. The separate evidence exporter requires review and writes redacted derivatives with explicit completeness effects. Stderr is not assumed to be JSON. A redaction that removes required evidence cannot retain a complete-evidence claim. Authentication probes inspect credential-source presence without returning credential values; an auth status can still be stale, as the live Claude test demonstrated.

## Sources

Native behavior is version specific. Primary references: [Claude CLI](https://code.claude.com/docs/en/cli-reference), [Claude hooks](https://code.claude.com/docs/en/hooks), [Claude authentication](https://code.claude.com/docs/en/authentication), [Codex hooks](https://learn.chatgpt.com/docs/hooks), [Codex noninteractive execution](https://learn.chatgpt.com/docs/non-interactive-mode), [Antigravity headless execution](https://antigravity.google/docs/cli/headless/), [Antigravity hooks](https://antigravity.google/docs/hooks/), [Antigravity settings](https://antigravity.google/docs/settings/).

## Existing Mac installations

Start with the installed CLI. The kit looks on PATH, in common Homebrew and user locations, and in supported desktop app bundles. The GUI alone does not supply a recorded CLI session. Use `--client-executable /absolute/path` to select an existing binary. Never replace the user's client or change billing to satisfy a version check.

Adapter 1.5.0 checks Claude Code 2.x and Codex CLI 0.x for the required native features. Each installed release must pass the feature checks. Inspect `doctor` for the selected version, CLI features, sign-in and task prerequisites. Resolve the first blocker before retrying skipped checks. Keep the same executable, version, account, model, settings and kit throughout each run. Existing submissions use their original rules. Antigravity retains its separate version requirement.

For Codex, verify the prepared prompt and review the workspace hooks before inference. For Claude Code, verify native Claude subscription sign-in and inspect the resulting stream, hooks and transcript. Check actual skill and instruction exposure before publication. Keep the kit archive checksum pinned. Do not add a deadline unless the contributor asks or the task requires it.

When a task allows the contributor to choose a model, Claude Code can record `haiku`, `sonnet` or `opus` alongside one resolved model ID in that family. The validator checks all root observations. A second resolved ID fails a no-switch trial. Use an exact ID for fixed configurations. Choose only an effort setting the selected model supports.

From a source checkout on a Mac, build the CLI and run `node scripts/check-mac-clients.mjs --claude /path/to/claude --codex /path/to/codex`. Either executable alone also works. This command checks real CLI features, task seeds and platform rules in temporary profiles. Review subscription, disk and tool results separately. It makes no model request.
