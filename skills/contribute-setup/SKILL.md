---
name: contribute-setup
description: Configure another creator's contribution project from versioned task data and an exact reviewed kit release, without editing the shared implementation.
---

For a new project start with [participation defaults](../../docs/participation.md). Use `configure-task` on the approved seed bundle to create a new revision. Allow existing setups by default and dedicated profiles by choice, any supported Claude Code or Codex model and both the native CLI and Claude app routes. List all actual constraints and tell the creator which stricter options you enabled. New tasks use `extensions.evidence_policy: reviewed`. Use `--strict` only for restrictions the creator chose, including `complete_evidence: true` for strict evidence. Ask no setup question when repository, prompt, account or choices are already known. Keep immutable historical definitions intact. Put the preferred new task first and verify the generated JOIN prompt. The rest of this guide also covers older and hardware-specific projects.

# Set up a creator project

Run the checksum-verified extracted CLI with `node <absolute-kit-directory>/dist/src/cli.js`. The guides use `contribute` as shorthand for that invocation. Runtime dependencies are bundled; no global installation is required.

Use the creator's own account and repository. Resolve these concrete inputs before generating a ready configuration:

- Public canonical repository, maintainers and evaluation owner.
- Exact seed and immutable task revision, approved skill/instruction files, pinned input identities and redistribution/access rights.
- Supported tested environment, resource requirements, allowed tools/access, continuation and terminal policies, deliverables and check implementations.
- Artifact budget, canonical storage and source reconstruction policy. A baseline-plus-delta task needs retained baseline custody; an upstream download link alone is insufficient.
- Exact reviewed kit release archive and SHA-256, trusted workflow identities and ordinary maintenance checks. Default repository acceptance is `reviewed`; offer `protected` enforcement explicitly.

For character work, use the actual original character catalog and previews. Ask for the target, approved reference and desired improvement. Do not choose a character, reference or universal texture/geometry budget on the creator's behalf. Record those choices in task configuration.

Generate a local initialization preview first. Show the files to be created and any conflicts. Apply only that unchanged preview; preserve existing files. Local scaffolding is `configured_not_verified`, not a live compatibility or publication claim.

For a concrete non-game configuration recipe and an offline task-page preview, use `docs/creator.md` under “Rehearse a different task locally.” It prepares without inference and keeps an unverified public release pin separate from actual `verify-setup` success. Do not replace the creator's intended task with the writing example; use it only to test the shared flow.

Verify the pinned release bytes, public repository permissions, active trusted workflows and existing repository protections. Do not require new branch protection for reviewed acceptance. Never bypass protection to make acceptance appear to work. Explain that public Actions and release storage still have practical limits and costs; the kit does not require a paid object store.

Test a tiny task before opening a long benchmark. An owner can test a normal branch PR; another contributor uses a fork. A real fork test still needs another account and must not be claimed from an owner-only test. Keep native traces as evidence rather than provider attestation. Publish only inspected accepted records plus explicitly selected media. Import older work as uncertified reference entries with clear evidence limits.

Creator acceptance copies and anonymously verifies canonical assets, merges only the validated head, checks the actual merge and then issues the receipt. Evaluation binds the exact artifact hash. Candidate approval and actual source adoption are separate. For assisted blind playtests, create an offline packet and keep its private mapping outside the player directory until scoring is recorded.
