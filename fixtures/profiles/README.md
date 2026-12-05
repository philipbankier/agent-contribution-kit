# Profile verification fixtures

`preparation-baseline` is deliberately small synthetic content plus exact publisher tool snapshots. Its inventory is incomplete and **must fail** production `prepareOpenPopWorkspace`. Positive copier tests use a separately audited fixture fingerprint through the lower-level `prepareAuditedInventory` API. It is not a source archive or a runnable game.

`trusted-format-tools` contains the original `forge_install.py` and `host_presets.py` from the pinned OpenPop authoring archive. Their hashes are enforced before importing the checker. `forge-maps` is a small generated format fixture with ordinary geometry/environment/gameplay records, not a benchmark entry.

`original-character-measurements.json` contains independently read metadata/hashes for all 24 original source characters. It is structural evidence bound to the published full ZIP hashes, not evidence of visual quality or adoption. Texture and binary mesh adversarial fixtures are generated in `tests/profiles/fixtures.ts` without shipping the large source assets.

Actual native build/capture/rig receipts are summarized in `native-verification.json` when available. Local verification outputs remain outside the repository; source/game redistribution still requires the creator's publication policy. Synthetic tests never satisfy real contribution, human playtest or adoption gates.
