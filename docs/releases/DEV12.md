# dev.12: Claude Code submissions

Use this version to submit Claude Code runs. In dev.11 and earlier, every Claude Code Terminal run included an empty evidence file that GitHub refused to upload, so the submission stopped partway, and a retry created a second draft release and stopped again.

- **Empty files no longer stop the upload.** They're recorded with size 0 and the empty-file SHA-256, and every check still rejects a file that claims content but has none.
- **Retried submissions resume.** A retry finds its own draft staging release instead of creating another.

Checks and the archive checksum are on the [dev.12 release page](https://github.com/philipbankier/agent-contribution-kit/releases/tag/v0.1.0-dev.12). This remains an uncertified development release.
