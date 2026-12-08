# Codex battle-testing runbook

Use this with the exact candidate and its completed handoff manifest. The creator has deferred the other-machine/account test until the work here is handed off, so the manifest may truthfully leave public and participant criteria open. Run the applicable tests to collect that missing evidence; do not wait for those same criteria to pass first. This is the independent test procedure, not a record of successful other-machine use.

## Startup prompt to give Codex

> Test the supplied Agent Contribution Kit release candidate on this machine. Read HANDOFF.md, release-manifest.json, docs/completion-plan.md and this runbook first. Verify the ZIP hash and record the exact source commit and machine/client versions. Test the delivered candidate before fixing it; preserve original failures. Use my own installed accounts and the concrete task/access/budget/public-destination authorization in the handoff. Do not copy credentials from another machine, enable paid overflow, execute donor code in the credentialed validator or alter sealed outputs. Run local non-inference checks immediately. Complete authorized live tests; if a required authorization or input is missing, prepare the concrete action and ask once while continuing independent checks. Record pass/fail/blocked/unsupported/not_run with evidence. Put proposed fixes in a separate checkout/branch and test a new candidate after repair. Return the filled test report, concise issues with reproduction steps, evidence hashes and any resulting PR/receipt/result URLs. A successful test on this machine must not be generalized to untested clients, platforms or humans.

## Inputs the operator supplies

| Input | Required value |
| --- | --- |
| Candidate | Exact ZIP and expected SHA-256, source repository/commit, completed `release-manifest.json` |
| Account/client | Own native subscription sign-in; selected supported client/model/effort and exact version; own GitHub account for public tests |
| Execution scope | Permitted task, access mode, workspace location and explicit elapsed limit if the task permits one. Tiny smoke tests should use a declared limit of at most 180 seconds. Long benchmarks use their separately agreed condition/limit. |
| Public scope | Explicit pilot repository, contributor/creator role, reviewed upload contents and storage budget; authorization for the listed public operations |
| Specialized prerequisites | Blender/reference/video tools for hand; Unity/SDK/device/build condition for OpenPop; target/reference and source repository for an improvement |

Record unavailable inputs as blocked. Continue unrelated tests. Never ask the user to paste tokens or license secrets into the report.

## Run the right checks for the delivered artifact

The offline ZIP contains compiled runtime dependencies, not the test source/compiler/browser installation. Extract it into a fresh path containing spaces, outside any development checkout. Use the Node executable's absolute path if needed; do not reinstall bundled dependencies.

```sh
node "/absolute/extracted kit/dist/src/cli.js" --help
```

Replace the example absolute path with the actual extraction path. Use the extracted examples and documented creator/joining skills. The literal `example/*` project identities are placeholders, not public destinations. A local example must be configured against the concrete pilot before upload.

Source development tests require a separate checkout at the exact candidate commit and its locked development dependencies:

```sh
npm ci --ignore-scripts
node node_modules/playwright/cli.js install --with-deps chromium
npm run verify
npm run test:integration
```

The actual Linux worker canaries are separate: `node scripts/run-tests.mjs worker` on the documented supported host. An unsupported worker environment must refuse clearly; that is an expected rejection, not a successful isolation/platform test. Review the scripts and their environment before running them. The release-evidence audit is also source-only; follow `docs/releases/EVIDENCE.md` and require A04's hand-aware audit revision before interpreting completeness.

## Test set

Each row needs its own result. Read-only/fixture controls must use disposable copies, never alter the only real evidence or stock source.

| Test | Expected result |
| --- | --- |
| BT01 — exact offline artifact | Checksum matches; extracted CLI and all example revisions load from the fresh path without the author's checkout, a global kit install or dependency download. |
| BT02 — readiness failures | Missing login/tool and unsupported version yield specific next steps before inference. Record zero model launches and no credential leakage. Restore valid setup and confirm the positive readiness control. |
| BT03 — a different creator task | Configure a small original task through documented data/skills. No shared-code edit or hidden author path is needed. Record every setup change and intervention. |
| BT04 — complete starter attempt | One fresh recorded trial produces original outputs or a truthful failure. Seed/model/session evidence, seal and reviewed package agree; no post-run repair is hidden. |
| BT05 — execution/transfer recovery | A declared interruption retains evidence; allowed continuation uses the exact session and unchanged conditions. Upload retry does not rerun inference or create duplicate PR/credit. |
| BT06 — evidence negatives | A copied package with changed seed, essential trace omission or modified sealed output is rejected. The original valid control still passes and remains unchanged. |
| BT07 — real public contribution | Authorized fork/PR/check/acceptance/receipt/result path works with reviewed exact head and contributor credit. The validator never executes the submitted source. |
| BT08 — durable download | After verified creator custody, only dedicated staging copies become unavailable. An unauthenticated reader retrieves matching complete bytes and retained editable source. No last copy is deleted. |
| BT09 — each claimed native client | Exercise the actual client under its own subscription, including descendant and recovery cases. Record exact version/platform and declared/observed settings. Codex operating the test does not substitute for a Claude or Antigravity run. |
| BT10 — hand/video benchmark | Run the manifest's exact required-video hand revision after functional readiness. Preserve source/tool/reference evidence and all delivered roles/absence reasons. Record anatomy/contact/video findings separately from evidence eligibility. |
| BT11 — OpenPop and improvement | Use approved task/content/target conditions. Preserve stock data. Keep desktop checks, two-Quest playtest, technical candidate approval, creator preference and actual source merge as separate findings. |
| BT12 — independent human sessions | Observe the unfamiliar creator and the same nontechnical donor completing both task types without maintainer rescue. Record assistance honestly; Codex alone cannot attest these humans completed the flows. |

A target environment absent from the advertised support matrix can produce a useful exploratory report, but not a supported-platform pass. An unsupported result on an environment the manifest advertises as supported is a failed compatibility claim that must be fixed or explicitly removed before public release review.

## Report format

Return `report.json`, an `ISSUES.md` with exact reproduction steps and an `evidence/` directory or bounded index of retrievable evidence. The report template below is intentionally `not_run` and must never be submitted as passing evidence.

```json
{
  "schema_version": 1,
  "candidate": {
    "source_commit": "REQUIRED_ACTUAL_COMMIT",
    "zip_sha256": "REQUIRED_ACTUAL_SHA256",
    "manifest_sha256": "REQUIRED_ACTUAL_SHA256"
  },
  "machine": {
    "label": "NONSECRET_TEST_MACHINE_LABEL",
    "os": "RECORD_ACTUAL_OS_AND_VERSION",
    "arch": "RECORD_ACTUAL_ARCH",
    "versions": {}
  },
  "scope": {
    "task_revisions": [],
    "access_mode": "NOT_YET_AUTHORIZED",
    "elapsed_limit_seconds": null,
    "public_repository": null,
    "public_operations_authorized": false
  },
  "tests": [
    {
      "id": "BT01",
      "criteria": ["A14", "B01"],
      "result": "not_run",
      "expected": "Exact archive works independently of the development checkout",
      "observed": null,
      "commands": [],
      "exit_codes": [],
      "task_sha256": null,
      "seed_sha256": null,
      "run_id": null,
      "native_session_ids": [],
      "pr_url": null,
      "receipt_id": null,
      "evidence": [],
      "elapsed_seconds": null,
      "rescue_count": null,
      "interventions": [],
      "candidate_modified": false,
      "issue_ids": []
    }
  ],
  "release_certified": false
}
```

Include every row BT01–BT12; explain all `blocked`, `unsupported` and `not_run` results, including tests assigned to other participants. Each result names the completion-plan criteria it informs; a partial subtest does not pass the whole criterion. Each evidence entry contains `{path,sha256,size_bytes,description}`; paths are relative to the evidence directory, or include a separately verified public URL plus its exact identity/hash. Include substantive command output needed to verify the result, after reviewing/redacting secrets. Do not export entire account history, home directories or unrelated native sessions.

For human sessions, also record time to first useful work, upload retries, review time, confusing steps and who performed each action. Any maintainer rescue counts, whether disclosed or not, and prevents passing the zero-rescue criterion. Ordinary documented sign-in and task choices are not rescue. A failed session remains useful; fixes require a new test attempt rather than rewriting the first report.

## What happens after failures

Preserve the tested candidate and report. Diagnose the smallest reproducible issue; propose a fix separately. If authorized to repair, use a separate checkout/branch, produce a new commit/ZIP/hash and rerun affected tests. Do not merge a fix into the tested package and call the original candidate passed. A performance or quality complaint does not automatically make a faithfully recorded benchmark ineligible.

Return the machine report even if one environment blocks further progress. The primary project review consolidates reports against completion-plan A/B and D1–D10 plus hand. The final release requires all mandatory evidence and a human review; this report never certifies the whole product automatically.
