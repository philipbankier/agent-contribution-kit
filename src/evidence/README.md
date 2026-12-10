# Evidence capture and publication

`readNdjson(path,{maxLineBytes?,maxTotalBytes?,includeRaw?})` streams source records with source-local ordinal, byte offset, raw length and SHA-256. Invalid, oversized, unterminated or changing records become explicit gaps. Oversized lines are hashed without accumulation; the untouched private source remains available as opaque evidence. The optional raw bytes are bounded by the per-line limit.

`exportEvidence({runDirectory,outputDirectory,reviewed,rules?,secretValues?})` accepts a sealed run and explicit donor review. It exports selected run sources only; it cannot discover or bundle an entire client history. Filesystem source paths must already have been captured beneath this run's private directory. Generated files are copied unchanged from sealed snapshots.

Supported native stream/transcript/hook files are NDJSON. Sources whose normalized format ends in `:stderr` are explicitly treated as UTF-8 text; binary or oversized records block automatic publication rather than being uploaded blindly. Standard credential patterns and sensitive JSON property names are redacted. Extra exact secret literals may be supplied in memory. Unknown secret formats still require the donor's review; this is not a universal secret classifier.

Explicit field rules use the sealed artifact ID, zero-based source ordinal, JSON pointer, category and optional required-evidence flag. Plain stderr supports whole-line rules. A redaction overlapping seed, response, model/effort or terminal evidence automatically removes the affected normalized claim and adds a required gap. A caller cannot waive that downgrade. Any recorder redaction also degrades evidence, because the original hash-linked event no longer verifies.

Safe source bytes are copied byte-for-byte. Modified records retain source order and native JSON structure, with typed redaction markers. The public manifest records exported digests, changed field locations/categories and evidence impact. Original file digests remain in a private export journal; secret values and separate secret-value hashes never enter the public manifest. Normalized references are rebound to exported digests. Original recorder byte offsets refer to the private capture; transformed source lengths must be interpreted with the disclosed redaction manifest, not treated as byte-identical raw logs.

Export admission is `pending` or `needs_evidence`, never `eligible`. Trusted admission must still read and validate the submitted source bytes. A redacted export, native file or local recorder is inspectable evidence, not provider attestation.

Same-root continuation prefix proofs bind exact transcript bytes. Redacting either transcript is therefore a required-evidence change, even if the changed field is otherwise nonessential. Export restores the historical required terminal gap, removes that resolution and its private-original hashes from the public extension, and returns `needs_evidence`.

## Participation disclosures and local review

For tasks with `extensions.participation`, the submission records a small usage summary computed from that trial's sealed sources. A tool in `tools_used` means that a call was observed. An attempted tool call can fail. A skill in `skills_used` needs evidence of a successful direct read or invocation. Merely appearing in a catalog does not count. Indirect reads, opaque wrappers and external processes can escape observation. Availability counts are null when the source did not establish them. `instructions_observed` counts identifiable instruction blocks and confirmed direct reads, without their text. Only known public labels are emitted. Unknown labels contribute to hidden-name counts. MCP calls may be grouped as MCP.

The summary is donor-supplied evidence derived before privacy export. A reviewer cannot independently recover details removed from the public trace. The public desktop summary includes the evidence source type and number of published follow-up replies. The verifier compares those fields to the submitted transcript and any hook records.

Suggested rules cover native skill and instruction catalogs, private labels, private tool arguments, tool results and duplicate output fields. Tool IDs, turn order and protocol text remain available for replay. A desktop working directory is reduced to the public run ID when it matches the prepared workspace. The reviewer should still open every file, including generated outputs, free-form text, and metadata. A model may repeat private material in its own words. Keep the trial private if the required evidence cannot safely be shared.

### Optional skill documents

The default package includes no separate skill files. To share a document you have permission to publish, inspect the exact contents of its regular `SKILL.md`, compute its SHA-256 and create a **private** UTF-8 JSON array. Each entry has exactly two fields, `path` (canonical absolute path) and `sha256` (64 lowercase hexadecimal characters). A path through a symlink is refused. No adjacent files, directories or support scripts are selected.

Pass this array with `package --share-skills <private-selection.json>` alongside the normal reviewed packaging arguments. The kit accepts at most 16 distinct documents of up to 1 MiB each, subject to the project's lower package limits. It checks the digest and common credential, account and local path markers. It never rewrites a selected document. The export contains numbered Markdown copies as separate `shared-skill` artifacts. Only the reviewed bytes, names, sizes and digests are published. Contents can still identify an author or disclose confidential instructions. Do not publish an unsafe file. Remove the selection and package into a new directory instead.

Run `review-privacy --package` and `preview-submit` before publication. Verify the exact files, usage summary, account, destination, pull request title and body, and any contributor note. Participation-enabled trials require the approved `--review-sha256` for submission. A changed selection requires a fresh preview and approval.
