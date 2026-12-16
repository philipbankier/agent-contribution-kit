# Contribution choices

On a new participation task, use the contributor's normal signed-in setup in a fresh session. This measures the whole setup. The creator decides which tools the task allows. Available tools can be absent or fail. Preserve that outcome. Personal settings, instructions and tool results can contain confidential information. Review all proposed bytes, including artwork and metadata, locally before sharing. Automatic scanning cannot establish confidentiality or redistribution rights.

## For creators

Use the verified CLI. The example below creates a **new directory** from a real immutable task. It never edits an old task or project membership.

```sh
node dist/src/cli.js --json configure-task \
  --task-file examples/starter/tasks/impossible-sculpture/desktop-v4/task.json \
  --revision my-trial-v1 --out ./my-trial-v1
```

Review the emitted rules and copied seed. Register the new path in project.json and include its definition and materials in the init bundle. The first task is the default. Never reinitialize a published revision with changed rules. Generate a new revision when changing evidence policy or participation conditions. No creator restrictions are inferred from historical CLI, platform or disk defaults. Pinned input identities, declared hardware, executable checks, task scope, allowable tools and existing access boundaries still need review.

Use `--strict <json-file>` only for selected restrictions. Combine the following JSON properties. Unknown names fail. Publish the resulting policy and list the restrictions enabled. Never describe a declared constraint as independent proof of enforcement.

| Property | Effect |
| --- | --- |
| `complete_evidence: true` | Set `extensions.evidence_policy` to `strict`; require complete execution proof. |
| `dedicated: true` | Require a separate profile, CLI and explicit grants. |
| `cli_only: true` | Exclude Claude app collection. |
| `listed_platforms: true` | Enforce the source platform list instead of accepting all platforms that pass readiness. |
| `client_versions` | Object with exact semver pins keyed by codex or claude-code. App version comes from the transcript. |
| `models` | Nonempty list of exact allowed identifiers. Include native resolved IDs. Requested and available observed identifiers must match. Add `complete_evidence: true` to require observed proof. |
| `explicit_access: true` | CLI with Claude acceptEdits or Codex workspace-write. |
| `network_off: true` | Remove network from allowed tools and set Codex workspace-write network off. |
| `require_commands: true`, `require_human_steps: true` | Enforce the corresponding source prerequisites. |
| `reserve_bytes` | Extra disk minimum in bytes beyond prepared files. |

For hard offline experiments use an independently verified network boundary. A Claude tool list cannot prevent every network operation from a shell or connector. A dedicated profile isolates personal settings, not the host filesystem. Windows support is unverified. An existing account can still require native trust, sign-in, or provider consent. The helper must respect those prompts. Doctor does not check model entitlement, remaining allowance or a provider's refresh path. A client that omits login expiry can fail on its first request.

## For contributors

Follow [the joining instructions](../skills/contribute-join/SKILL.md). No default time limit applies. A dedicated profile is disposable. The Claude Keychain entry survives disposal for reuse. Reviewed tasks accept missing native proof with an honest limited-evidence label; strict tasks require complete proof. Original private evidence stays local. App trials have a separate background, an exact scored seed and a single allowed reply text published on the task. Transcript-only evidence has weaker coverage. A desktop session cannot prove the app identity, hidden background or settings that native events omit.

Outcome JSON has `status`, `terminal_reason` matching status output from the recorder, `missing_deliverables` (a list of role and reason objects), and `observed_violations` (strings). Use the task's exact allowed reasons, including `unavailable` on these revisions. Use status `failed` for partial delivery, even if the process finished normally. Refusals and interruptions have their own statuses. An evidence gap cannot be repaired by relabeling it as task failure. Artifact selection is an array of objects with distinct `id`, task `role`, and original workspace-relative `path`. Keep raw evidence and redaction rules private.

The package discloses setup, surface, client, model, observed tools and skill use with coverage limits. A catalog entry shows availability only. Unrecognized private names are counted. Raw skills are excluded by default. To volunteer a specific redistributable SKILL.md, first review its contents locally. Pass `package --share-skills <private-selection.json>` with a JSON array of objects containing the exact canonical absolute `path` and lowercase SHA-256 string `sha256`. Only selected files, never their parent directories, are included as supplementary artifacts. Review again before upload. Public release assets can be copied even after deletion.

The project owner submits through a normal branch PR. Other contributors use their own forks. The package, fork, PR and accepted artifacts may be public. Deployment requires publication of the exact kit archive and task revision. A local preview cannot establish public acceptance.

## Evidence and acceptance

New tasks use `extensions.evidence_policy: "reviewed"`. Missing native identifiers or observations stay absent; requested model and effort are never relabeled as observed. Strict tasks use `"strict"`; published tasks with no setting keep historical strict behavior. Integrity and condition violations still block both policies. Task failures are separate from execution proof.

Repository enforcement is a separate creator choice: `acceptance_mode: "reviewed"` needs no new branch-protection setup, while `"protected"` requires the kit’s declared protected checks. Both respect existing repository protections.
