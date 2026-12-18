# Artifact engine

Import the public API from `src/artifacts/index.ts`. Every file operation streams data; ordinary tests never upload artifacts or invoke a model.

## Files and parts

- `hashFile(path, options)` checks a regular file's SHA-256, byte ceiling and stable identity while reading.
- `snapshotFile(source, destination, options)` makes a new read-only snapshot. It never replaces an existing destination or changes the source.
- `writeVerifiedFile(asyncBytes, destination, {expectedSha256, expectedSizeBytes, ...options})` verifies a provider response while writing. A wrong, short or oversized response leaves no published file.
- `chunkFile(source, directory, options)` creates at most 900 parts of at most 256 MiB. The default artifact ceiling is 20 GiB; a trusted task can choose a different byte ceiling before execution. Repeating the command rehashes existing parts against the same source, reuses intact parts and replaces corrupt parts. A changed source or part boundary requires another directory.
- `reassembleParts(artifact, destination, options)` validates ordered indices, each part and the whole digest before publishing a new file. `verifyParts` validates without reconstructing.

A `LocalPart` contains `{index, name, path, size_bytes, sha256}`. `path` is local bookkeeping, never a public provider locator. The GitHub layer adds repository/release/asset IDs only after upload. Call `assertArtifactBudget` across all artifacts before uploading to enforce the aggregate 128-artifact/900-part ceiling.

Chunk journals are canonical JSON bound to the source digest and part boundaries. Atomic replacement follows completed part writes. Existing bytes are always verified; journal claims alone cannot bless them. Dead-process locks are recoverable, concurrent live ownership is refused, and incomplete engine temporary files are discarded during recovery. If lock recovery itself was killed, an ambiguous recovery lock requires inspection rather than guessing another process is dead. Transfers do not rerun model work.

## Archives

`createArchive(sourceDirectory, destination, options)` creates ZIP64 output using stable file inventory, bounded reads and deterministic timestamps. The destination must be outside the source tree. Links and special files are rejected. `compress` is false by default and can be enabled for source archives.

`extractArchive(archive, newDirectory, options)` first scans all declared entries, paths and resource limits. Only then does it create a new private destination. It verifies actual expanded bytes and CRCs, produces file digests, and removes its disposable output on failure. It never runs member files, restores executable permissions, or overwrites an existing destination.

Both directions enforce entry, expanded-byte, compressed-byte and metadata ceilings. Extraction rejects traversal, reserved device names, case collisions, duplicate/file-directory aliases, symlinks, special files, encryption, unsupported compression and unexpected roots. `allowedRoots` contains canonical relative prefixes such as `source` or `assets/textures`.

These checks are data handling, not a sandbox for executing submitted programs. Rebuilds, APK installation and game tests belong to a separate disposable execution boundary. Same-user filesystem access can still alter local evidence; digests bind bytes, not authorship.

## Verification

`node scripts/run-tests.mjs artifacts` runs positive and adversarial fixtures, including cancellation, corrupt-part recovery and a child process that exits mid-transfer.

During parallel implementation, `node tests/artifacts/check.mjs` builds and tests only this module; full repository integration remains a separate required check.

After building, `node dist/tests/artifacts/large-transfer.js` explicitly exercises a 4,311,744,512-byte synthetic file, interrupted/corrupt chunk recovery, independent whole-file hashing, ZIP64 creation/extraction, and sampled memory bounds. It needs at least 22 GiB free temporary disk and cleans up its files. It is intentionally separate from the ordinary unit suite.

Empty files keep their verified local chunk for compatibility with saved packages. Staging represents them with `size_bytes: 0`, the SHA-256 of zero bytes and `parts: []`, so neither donor staging nor creator custody uploads a zero-byte GitHub asset. Download reconstructs the empty file locally after validating that exact identity. Nonempty files without parts, wrong empty-file hashes and empty chunks inside multipart files are rejected.
