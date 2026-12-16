# dev.10: public verification without unnecessary anonymous API calls

The real dev.9 starter submission exposed a transfer issue after its PR merged and its receipt was published: final verification exhausted GitHub’s anonymous metadata quota despite an existing signed-in creator account. The acceptance journal and canonical files remained intact.

This patch uses the existing GitHub session for public metadata resolution where available, while downloading public artifact bytes without credentials. Public repository status, published release state, numeric asset membership, exact lengths and hashes remain required. Explicit anonymous API requests remain anonymous. Unsigned public readers still work without a new account or sign-in requirement.

The reviewed/strict evidence policy, task definitions and seeds are unchanged. Existing saved packages and receipts remain readable; recovery reuses the same run, PR and receipt. New project bundles identify dev.10. The hand project’s pin and joining prompt will be updated together with this archive’s exact checksum.

The live starter [PR #10](https://github.com/philipbankier/cagematch-hand-benchmark/pull/10) recovered the original `receipt-c60ac26b4d0eab97a1cec72d01fdd4cc`, including all seven canonical artifacts, without a second model run or duplicate acceptance. Its poor, time-limited outcome is accepted with limited evidence. Independent review, deterministic checks, hand acceptance and result labels are verified separately. The final observations and links are recorded on the [dev.10 prerelease page](https://github.com/philipbankier/agent-contribution-kit/releases/tag/v0.1.0-dev.10). Claude Code Terminal/app testing still requires an entitled machine and remains pending. This remains an uncertified prerelease.
