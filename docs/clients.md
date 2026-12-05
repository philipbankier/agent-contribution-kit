# Native clients: implementation and verification status

The adapters run the donor's installed CLI and existing subscription sign-in. They never share credentials, silently select API billing, purchase credits, or treat exit code zero as a successful benchmark. This development build is **not yet release certified**.

| Client | Parser/CLI pin | Live evidence so far |
| --- | --- | --- |
| Codex | 0.164.0 | Real Linux development trial passed fresh root/child execution, exact-session continuation, sealing, packaging and independent native evidence checks. Timed interruption, nested/reawakened children and public submission acceptance remain required. |
| Claude Code | 2.1.337 | Read-only auth status passed, but the actual development request returned OAuth 401. Its error was retained as an interrupted capture. This machine has no Claude entitlement available; successful live verification requires an external tester with their own access. |
| Antigravity CLI | 1.5.25 | Four real Linux development checks passed common recording, sealing, packaging and independent native evidence checks: fresh root/child; nested and reawakened children with exact-session resume; timed interruption with exact-session recovery; and an honest tool-denied failure admitted without an output artifact. Public acceptance is still pending. |

An installed client or a passing synthetic test is not a compatibility certification. Unknown versions stop before inference. The public release matrix must identify client version, operating system and the actual verified scenarios. Native files, hooks, clocks and recorder records are locally editable evidence, not provider attestation.

`fixtures/clients/live-verification.json` records the development run IDs, artifact hashes, outcomes and independent checks. Raw traces remain private. The interrupted trial preserves both original segments; prefix verification connects the later native completion to the original run. The tool-denied trial remains a failed outcome, with its absent output and permission denial recorded explicitly.

## Starting and continuing

Choose an explicit model and supported effort. The task must allow the selected native access mode. Claude supports `default`, `acceptEdits`, `auto`, and `plan`; Codex supports `read-only`, `workspace-write`, and explicitly selected `danger-full-access`; Antigravity supports `accept-edits`, `auto`, and `plan`. The adapters do not choose bypass flags. A supported access mode does not prove isolation from previous work; task boundaries state whether exclusion is enforced, evidenced or declared.

Each scored trial starts in a fresh native session. Claude allocates an explicit UUID; Codex and Antigravity record the newly emitted native ID. Continuation uses only that exact ID, the same client release and the sealed configuration. It never selects the most recent chat. Codex workspaces initialize an empty Git repository with an empty template directory when needed; this satisfies the native CLI's normal repository check without bypassing it.

Claude receives the exact seed on stdin and a session settings overlay that disables automatic memory and fallback chains. Codex receives stdin and explicit model/provider/login/memory overrides. Antigravity receives one native `user` stream message whose string is the exact UTF-8 seed; closing stdin lets the current turn finish. Its session overlay sets `useG1Credits:false` and uses the default Google-account provider. Ordinary tools, skills, MCP and native subagents remain available.

## Recorder review

The recorder hook only stores bounded JSON inputs in the run's private capture directory. It injects no context and never asks the model to continue. Antigravity PreToolUse returns its neutral `decision: allow`, which delegates to the native permission policy without auto-approving tools; other events return empty JSON. No capture files are written when no contribution output directory is set. Existing hooks remain configured.

Codex requires native review of new hooks. Open Codex in the prepared workspace, review the exact recorder command in `/hooks`, trust only the reviewed definitions, and exit without a task prompt. `acknowledgeHookReview` records who reviewed it (`donor` or `setup-agent`) and its digest; that declaration does not bypass Codex trust. The start path checks it before appending a model segment. Missing actual hook events still cause an evidence gap. Never use `--dangerously-bypass-hook-trust`.

## Evidence and privacy

The collector snapshots stdout, stderr and only the native root/descendants reached through observed links. It bounds bytes and record sizes, rejects remote/traversing/symlink paths, and checks native session metadata before copying a full transcript. It does not copy a history directory. A missing child remains missing evidence.

The Codex 0.164.0 fixture establishes that a forked child file may contain a copy of its parent's history. The index labels this prefix `inherited:` context instead of counting those tools twice. Native `agent_path` metadata resolves the canonical task-name alias to the child UUID. The original bytes remain intact. Hook `agent_id` determines child ownership even when the payload also carries the parent's `session_id`.

On Codex continuation, historical spawn results may contain only task names while current hooks omit old child IDs. Earlier hash-checked captures supply root-linked metadata hints; the collector then reads the exact children's current native traces. Earlier completion is never used to settle a reawakened child. Changed prior captures block continuation before inference. A recorder-review pause can retry the same prepared continuation only when its saved bytes are unchanged.

Observed model/effort fields retain source-local ordinals and JSON pointers; missing observations stay null. Hooks can expose scoped settings without proving every generated token used them. For historical native files, the normalized `received_at` is the indexing time; original timestamps remain `native_at`. Live hook envelopes retain their capture time, and the recorder separately timestamps stdout/stderr byte ranges. The index does not infer a total causal order from wall-clock timestamps.

Raw records stay private. The separate evidence exporter requires review and writes redacted derivatives with explicit completeness effects. Stderr is not assumed to be JSON. A redaction that removes required evidence cannot retain a complete-evidence claim. Authentication probes inspect credential-source presence without returning credential values; an auth status can still be stale, as the live Claude test demonstrated.

## Sources

Native behavior is version specific. Primary references: [Claude CLI](https://code.claude.com/docs/en/cli-reference), [Claude hooks](https://code.claude.com/docs/en/hooks), [Claude authentication](https://code.claude.com/docs/en/authentication), [Codex hooks](https://learn.chatgpt.com/docs/hooks), [Codex noninteractive execution](https://learn.chatgpt.com/docs/non-interactive-mode), [Antigravity headless execution](https://antigravity.google/docs/cli/headless/), [Antigravity hooks](https://antigravity.google/docs/hooks/), [Antigravity settings](https://antigravity.google/docs/settings/).
