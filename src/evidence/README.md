# Evidence capture and publication

`readNdjson(path,{maxLineBytes?,maxTotalBytes?,includeRaw?})` streams source records with source-local ordinal, byte offset, raw length and SHA-256. Invalid, oversized, unterminated or changing records become explicit gaps. Oversized lines are hashed without accumulation; the untouched private source remains available as opaque evidence. The optional raw bytes are bounded by the per-line limit.

`exportEvidence({runDirectory,outputDirectory,reviewed,rules?,secretValues?})` accepts a sealed run and explicit donor review. It exports selected run sources only; it cannot discover or bundle an entire client history. Filesystem source paths must already have been captured beneath this run's private directory. Generated files are copied unchanged from sealed snapshots.

Supported native stream/transcript/hook files are NDJSON. Sources whose normalized format ends in `:stderr` are explicitly treated as UTF-8 text; binary or oversized records block automatic publication rather than being uploaded blindly. Standard credential patterns and sensitive JSON property names are redacted. Extra exact secret literals may be supplied in memory. Unknown secret formats still require the donor's review; this is not a universal secret classifier.

Explicit field rules use the sealed artifact ID, zero-based source ordinal, JSON pointer, category and optional required-evidence flag. Plain stderr supports whole-line rules. A redaction overlapping seed, response, model/effort or terminal evidence automatically removes the affected normalized claim and adds a required gap. A caller cannot waive that downgrade. Any recorder redaction also degrades evidence, because the original hash-linked event no longer verifies.

Safe source bytes are copied byte-for-byte. Modified records retain source order and native JSON structure, with typed redaction markers. The public manifest records exported digests, changed field locations/categories and evidence impact. Original file digests remain in a private export journal; secret values and separate secret-value hashes never enter the public manifest. Normalized references are rebound to exported digests. Original recorder byte offsets refer to the private capture; transformed source lengths must be interpreted with the disclosed redaction manifest, not treated as byte-identical raw logs.

Export admission is `pending` or `needs_evidence`, never `eligible`. Trusted admission must still read and validate the submitted source bytes. A redacted export, native file or local recorder is inspectable evidence, not provider attestation.

Same-root continuation prefix proofs bind exact transcript bytes. Redacting either transcript is therefore a required-evidence change, even if the changed field is otherwise nonessential. Export restores the historical required terminal gap, removes that resolution and its private-original hashes from the public extension, and returns `needs_evidence`.
