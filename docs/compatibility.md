# Compatibility and verification limits

This is an **uncertified development build**. The source kit and offline archive are implemented; the full V1 definition of done remains open. A passing parser, synthetic integration test or CI job does not certify a native subscription client, operating system, headset or nontechnical workflow.

| Component | Implemented / observed | Remaining release evidence |
| --- | --- | --- |
| Runtime | Node 22.19 or newer; TypeScript ESM; production dependencies bundled in the offline ZIP | Verify the exact release ZIP on every advertised platform. CI configuration alone is not a recorded result. |
| Codex 0.164.0 | Linux x64 fresh root/child, nested and reawakened descendants, and actual stop/exact-session recovery passed. Captures were sealed and independently validated with no gaps. Earlier broken captures remain separately incomplete. A native image-generation control also produced an inspected PNG; this is not a hand trial. | Actual public submission/acceptance and independent-machine execution. |
| Claude Code 2.1.337 | Version/auth probing implemented. The actual request on this machine returned OAuth 401 and remains interrupted evidence. | External tester with their own Claude subscription; full live client and public submission path. No API-key substitute. |
| Antigravity CLI 1.5.25 | Four real Linux x64 development checks passed recording, sealing, packaging and independent evidence checks: root/child, nested/reawakened resume, timed recovery, and honest tool denial. | Actual public acceptance and independent donor usability. |
| Disposable execution worker | Actual Linux namespace/cgroup canaries exercised. Requires bubblewrap, cgroup v2 and delegated systemd user manager. | This is a Linux boundary only; it does not certify Windows/macOS execution or a candidate Unity build. |
| OpenPop 1.0.4 profiles | Six versioned map definitions; full input hashing; original-character parsing; native Linux build, matched captures and two-peer/character checks have development evidence. | The separate focused stock baseline produces a signed APK with independently matched runtime inventory and preserved source. The original all-content APK still exceeds ZIP32. Fresh-machine reproduction, real map/skin contributions, Quest playtests and preferred skin adoption remain open. |

The authoritative changing records are [native client details](clients.md), `fixtures/clients/live-verification.json`, [OpenPop details](openpop.md), and `fixtures/profiles/native-verification.json`. Their hashes/run identities provide a review trail; raw private traces are not automatically included in the release. The compatibility table must be refreshed after those records change.

[Dated pilot observations](releases/PILOT-RESULTS.md) also record the public dev.3 download/setup, partial hand trial and local Cinder candidate. Dev.3 rejects Codex 0.164.0 web-tool records with duplicate `item.id` keys. Adapter 1.2.0 supports the separately versioned array-query and scalar-query interpretations, requiring matching current-root transcript/hook evidence; it does not weaken the shared JSON parser. Historical adapter 1.0.0 identities remain historical. See the [separate reanalysis contract](codex-web-reanalysis.md) before processing an old rejected capture; never edit its raw files or recorder to clear a gap.

Codex 0.164.0 caps Interrupt and SessionEnd hooks at three seconds. The recorder respects that cap and records a failure marker when a terminal event cannot acquire its lock in time; normal events allow a longer bounded backlog. A timeout is evidence loss, never a successful capture.

New Claude Code and Codex trials use [native feature checks](clients.md#existing-mac-installations). Historical receipts retain their original CLI restrictions. Linux x64 development results do not imply compatibility on macOS, Windows, another client version or a desktop-only agent surface. The portable unit/CI matrix excludes the real Linux worker suite; that exclusion is never a security pass.

Use the [creator instructions](creator.md) and [donor instructions](donor.md) for supported commands. OpenPop requires its published Unity/SDK/license, disk, graphics and hardware condition; the offline kit does not include Unity, Android tools, model clients or account credentials. A no-headset map trial is a separate condition and cannot claim the original headset promise. Software-rendered captures are not Quest performance measurements.

Native traces, hooks, local clocks and worker records are editable local evidence. They support consistency checks and review; they are not provider attestation. Evidence eligibility, task quality, device results, creator approval and source adoption remain separate.

Release status and required real demonstrations are tracked in [release readiness](releases/STATUS.md). None of D1–D10 can be silently waived by a green build.
