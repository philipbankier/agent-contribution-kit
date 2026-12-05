/** Local files only. Provider IDs are added by the GitHub transport layer. */
export interface FileDigest { path: string; size_bytes: number; sha256: string }
export interface LocalPart extends FileDigest { index: number; name: string }
export interface ChunkedFile {
  schema_version: 1;
  size_bytes: number;
  sha256: string;
  part_size_bytes: number;
  parts: LocalPart[];
}
export interface FileOptions {
  maxBytes?: number;
  expectedSha256?: string;
  expectedSizeBytes?: number;
  signal?: AbortSignal;
  onProgress?: (bytes: number) => void | Promise<void>;
}
export interface ChunkOptions extends FileOptions {
  partSizeBytes?: number;
  maxParts?: number;
  onPart?: (part: LocalPart, reused: boolean) => void | Promise<void>;
}
export interface ArchiveOptions {
  maxEntries?: number;
  maxExpandedBytes?: number;
  maxArchiveBytes?: number;
  maxMetadataBytes?: number;
  allowedRoots?: readonly string[];
  signal?: AbortSignal;
  /** Store by default; callers may choose deflate for source archives. */
  compress?: boolean;
  onEntry?: (path: string) => void | Promise<void>;
}
export interface ArchiveEntryDigest { path: string; size_bytes: number; sha256: string }
export interface ArchiveResult extends FileDigest {
  entries: number;
  expanded_size_bytes: number;
  files: ArchiveEntryDigest[];
}
export interface ExtractionResult {
  path: string;
  entries: number;
  expanded_size_bytes: number;
  files: ArchiveEntryDigest[];
}
export const ARTIFACT_LIMITS = Object.freeze({
  partSizeBytes: 256 * 1024 * 1024,
  totalBytes: 20 * 1024 * 1024 * 1024,
  maxParts: 900,
  maxArtifacts: 128,
  maxArchiveEntries: 100_000,
  maxMetadataBytes: 32 * 1024 * 1024,
  nativeExportBytes: 1024 * 1024 * 1024,
  ioBufferBytes: 1024 * 1024,
});
