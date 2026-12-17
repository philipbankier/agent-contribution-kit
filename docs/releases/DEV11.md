# dev.11: Claude Code privacy and recording fixes

Use this version for Claude Code runs. It replaces v0.1.0-dev.8, which can publish private Claude setup text, as the Latest release.

- **Paraphrased instructions are caught.** When Claude describes your CLAUDE.md or skill files in its own words, that text is now kept out of the public files during the run and in most closing messages. dev.9 and dev.10 caught only direct quotes.
- **Terminal runs are recorded again.** Claude Code runs started from Terminal can get complete evidence instead of the "limited evidence" label.
- **Known limit:** in a test with 74 made-up private phrases, 5 still reached the closing message, each in a separate paragraph that didn't name the file. Always read the publication preview before you submit.

Checks and the archive checksum are on the [dev.11 release page](https://github.com/philipbankier/agent-contribution-kit/releases/tag/v0.1.0-dev.11). This remains an uncertified development release.
