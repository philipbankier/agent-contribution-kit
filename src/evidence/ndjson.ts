import { constants } from 'node:fs';
import { open } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { DEFAULT_LIMITS, parseJsonStrict } from '../contracts/index.js';
import type { JsonValue } from '../contracts/types.js';
export type NdjsonItem =
  | { kind: 'record'; ordinal: number; offset: number; length: number; sha256: string; value: JsonValue; raw?: Buffer }
  | { kind: 'gap'; ordinal: number; offset: number; length: number; sha256: string | null; raw?: Buffer; reason: 'oversized_line' | 'invalid_json' | 'unterminated_line' | 'source_limit' | 'source_changed' };
export interface NdjsonOptions { maxLineBytes?: number; maxTotalBytes?: number; includeRaw?: boolean }
/** Index native bytes without changing them. Oversized records stay in the source as explicit opaque gaps. */
export async function* readNdjson(path: string, options: NdjsonOptions = {}): AsyncGenerator<NdjsonItem> {
  const maxLine = options.maxLineBytes ?? DEFAULT_LIMITS.ndjson_line_bytes;
  const maxTotal = options.maxTotalBytes ?? DEFAULT_LIMITS.native_export_bytes;
  if (!Number.isSafeInteger(maxLine) || maxLine < 1 || !Number.isSafeInteger(maxTotal) || maxTotal < 1) throw new RangeError('Invalid NDJSON limits');
  const source = await open(path, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0) | (constants.O_NONBLOCK ?? 0));
  try {
    const before = await source.stat();
    if (!before.isFile() || before.size > maxTotal) { yield { kind: 'gap', ordinal: 0, offset: 0, length: before.size, sha256: null, reason: 'source_limit' }; return; }
    const buffer = Buffer.alloc(64 * 1024); let parts: Buffer[] = [], length = 0, offset = 0, ordinal = 0, total = 0, oversized = false;
    let hash = createHash('sha256');
    const consume = (bytes: Buffer) => { length += bytes.length; hash.update(bytes); if (length > maxLine) { oversized = true; parts = []; } else if (!oversized) parts.push(Buffer.from(bytes)); };
    while (true) {
      const { bytesRead } = await source.read(buffer, 0, buffer.length, null); if (!bytesRead) break;
      total += bytesRead;
      if (total > maxTotal) { yield { kind: 'gap', ordinal, offset, length: total - offset, sha256: null, reason: 'source_limit' }; return; }
      let start = 0;
      for (let i = 0; i < bytesRead; i++) if (buffer[i] === 10) {
        consume(buffer.subarray(start, i + 1)); const digest = hash.digest('hex');
        if (oversized) yield { kind: 'gap', ordinal, offset, length, sha256: digest, reason: 'oversized_line' };
        else {
          const line = Buffer.concat(parts, length); let end = line.length - 1; if (line[end - 1] === 13) end--;
          try { yield { kind: 'record', ordinal, offset, length, sha256: digest, value: parseJsonStrict(line.subarray(0, end), { maxBytes: maxLine }), ...(options.includeRaw ? { raw: line } : {}) }; }
          catch { yield { kind: 'gap', ordinal, offset, length, sha256: digest, reason: 'invalid_json', ...(options.includeRaw ? { raw: line } : {}) }; }
        }
        ordinal++; offset += length; length = 0; parts = []; oversized = false; hash = createHash('sha256'); start = i + 1;
      }
      if (start < bytesRead) consume(buffer.subarray(start, bytesRead));
    }
    if (length) { yield { kind: 'gap', ordinal, offset, length, sha256: hash.digest('hex'), reason: oversized ? 'oversized_line' : 'unterminated_line', ...(options.includeRaw && !oversized ? { raw: Buffer.concat(parts, length) } : {}) }; ordinal++; offset += length; }
    const after = await source.stat();
    if (total !== before.size || after.size !== before.size || before.mtimeMs !== after.mtimeMs || before.ctimeMs !== after.ctimeMs) yield { kind: 'gap', ordinal, offset, length: 0, sha256: null, reason: 'source_changed' };
  } finally { await source.close(); }
}
