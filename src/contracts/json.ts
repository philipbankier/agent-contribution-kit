import { createHash } from 'node:crypto';
import { ContributeError } from '../shared/errors.js';
import type { JsonValue } from './types.js';

export interface JsonParseOptions { maxBytes?: number; maxDepth?: number; maxNodes?: number }
function fail(code: string, message: string): never {
  throw new ContributeError(code, message, 2, 'Correct the JSON record and retry.');
}
function wellFormed(value: string): boolean {
  for (const char of value) { const code = char.codePointAt(0)!; if (code >= 0xd800 && code <= 0xdfff) return false; }
  return true;
}
/** Parses JSON without the duplicate-key loss inherent in JSON.parse. No eval/reviver. */
export function parseJsonStrict(input: string | Uint8Array, options: JsonParseOptions = {}): JsonValue {
  const limit = options.maxBytes ?? 1024 * 1024;
  if (!Number.isSafeInteger(limit) || limit <= 0) fail('INVALID_LIMIT', 'JSON byte limit must be a positive safe integer.');
  const bytes = typeof input === 'string' ? Buffer.byteLength(input, 'utf8') : input.byteLength;
  if (bytes > limit) fail('RECORD_TOO_LARGE', 'The JSON record exceeds its permitted byte limit.');
  let text: string;
  try { text = typeof input === 'string' ? input : new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(input); }
  catch { fail('INVALID_UTF8', 'The JSON record is not valid UTF-8.'); }
  if (!wellFormed(text)) fail('INVALID_UNICODE', 'The JSON record contains an unpaired Unicode surrogate.');
  const maxDepth = options.maxDepth ?? 64;
  const maxNodes = options.maxNodes ?? 200_000;
  if (!Number.isSafeInteger(maxDepth) || maxDepth < 1 || maxDepth > 256 || !Number.isSafeInteger(maxNodes) || maxNodes < 1) fail('INVALID_LIMIT', 'JSON parser bounds are invalid.');
  let at = 0, nodes = 0;
  const whitespace = () => { while (at < text.length && /[\x20\x09\x0a\x0d]/.test(text[at]!)) at++; };
  const string = (): string => {
    if (text[at] !== '"') fail('INVALID_JSON', 'A JSON string was expected.');
    const start = at++;
    while (at < text.length) {
      const char = text[at++]!;
      if (char === '"') {
        let value: string;
        try { value = JSON.parse(text.slice(start, at)) as string; } catch { fail('INVALID_JSON', 'A JSON string escape is malformed.'); }
        if (!wellFormed(value)) fail('INVALID_UNICODE', 'A JSON string contains an unpaired Unicode surrogate.');
        return value;
      }
      if (char === '\\') at++;
      else if (char.charCodeAt(0) < 32) fail('INVALID_JSON', 'A JSON string contains an unescaped control character.');
    }
    return fail('INVALID_JSON', 'A JSON string is unterminated.');
  };
  const value = (depth: number): JsonValue => {
    if (++nodes > maxNodes || depth > maxDepth) fail('JSON_COMPLEXITY', 'The JSON record exceeds parsing complexity bounds.');
    whitespace();
    const char = text[at];
    if (char === '"') return string();
    if (char === '{') {
      at++; whitespace(); const result: { [key: string]: JsonValue } = Object.create(null) as { [key: string]: JsonValue };
      if (text[at] === '}') { at++; return result; }
      while (true) {
        whitespace(); const key = string();
        if (Object.hasOwn(result, key)) fail('DUPLICATE_JSON_KEY', 'The JSON record contains a duplicate object key.');
        whitespace(); if (text[at++] !== ':') fail('INVALID_JSON', 'A JSON property separator is missing.');
        result[key] = value(depth + 1); whitespace();
        const separator = text[at++]; if (separator === '}') return result;
        if (separator !== ',') fail('INVALID_JSON', 'A JSON object separator is malformed.');
      }
    }
    if (char === '[') {
      at++; whitespace(); const result: JsonValue[] = [];
      if (text[at] === ']') { at++; return result; }
      while (true) {
        result.push(value(depth + 1)); whitespace();
        const separator = text[at++]; if (separator === ']') return result;
        if (separator !== ',') fail('INVALID_JSON', 'A JSON array separator is malformed.');
      }
    }
    for (const [token, result] of [['true', true], ['false', false], ['null', null]] as const) {
      if (text.startsWith(token, at)) { at += token.length; return result; }
    }
    const match = /^-?(?:0|[1-9]\d*)(?:\.\d+)?(?:[eE][+-]?\d+)?/.exec(text.slice(at));
    if (!match) fail('INVALID_JSON', 'A JSON value is malformed.');
    at += match[0].length; const number = Number(match[0]);
    if (!Number.isFinite(number) || (Number.isInteger(number) && !Number.isSafeInteger(number))) fail('UNSAFE_JSON_NUMBER', 'A JSON number is outside the supported exact range.');
    return number;
  };
  const result = value(0); whitespace();
  if (at !== text.length) fail('INVALID_JSON', 'Unexpected bytes follow the JSON record.');
  return result;
}

/** Deterministic recursive lexicographic object-key ordering, two spaces, LF and one final LF. */
export function canonicalJson(input: unknown): string {
  const ancestors = new Set<object>();
  const serialize = (value: unknown, depth: number): string => {
    if (depth > 64) fail('JSON_COMPLEXITY', 'The value exceeds canonical JSON depth bounds.');
    if (value === null) return 'null';
    if (typeof value === 'string') { if (!wellFormed(value)) fail('INVALID_UNICODE', 'The value contains an unpaired Unicode surrogate.'); return JSON.stringify(value); }
    if (typeof value === 'boolean') return String(value);
    if (typeof value === 'number') {
      if (!Number.isFinite(value) || (Number.isInteger(value) && !Number.isSafeInteger(value))) fail('UNSAFE_JSON_NUMBER', 'The value contains an unsupported number.');
      return JSON.stringify(value);
    }
    if (typeof value !== 'object') fail('NOT_JSON', 'The value is not a JSON value.');
    if (ancestors.has(value)) fail('NOT_JSON', 'The value contains a circular reference.');
    const prototype: unknown = Object.getPrototypeOf(value);
    if (!Array.isArray(value) && prototype !== null && prototype !== Object.prototype) fail('NOT_JSON', 'Only plain objects can be serialized as records.');
    if (Object.getOwnPropertySymbols(value).length) fail('NOT_JSON', 'Symbol properties cannot be serialized as records.');
    ancestors.add(value);
    const indent = '  '.repeat(depth), next = `${indent}  `;
    let result: string;
    if (Array.isArray(value)) {
      const descriptors = Object.getOwnPropertyDescriptors(value);
      if (Object.keys(descriptors).length !== value.length + 1) fail('NOT_JSON', 'Sparse arrays or additional array properties are not valid record values.');
      const entries: string[] = [];
      for (let i = 0; i < value.length; i++) {
        const descriptor = descriptors[String(i)];
        if (!descriptor || !('value' in descriptor) || !descriptor.enumerable) fail('NOT_JSON', 'Array entries must be own enumerable data properties.');
        entries.push(`${next}${serialize(descriptor.value, depth + 1)}`);
      }
      result = entries.length ? `[\n${entries.join(',\n')}\n${indent}]` : '[]';
    } else {
      const descriptors = Object.getOwnPropertyDescriptors(value);
      const keys = Object.keys(descriptors).sort();
      const items = keys.map(key => {
        const descriptor = descriptors[key]!;
        if (!wellFormed(key) || !('value' in descriptor) || !descriptor.enumerable) fail('NOT_JSON', 'Record properties must be enumerable JSON values.');
        return `${next}${JSON.stringify(key)}: ${serialize(descriptor.value, depth + 1)}`;
      });
      result = items.length ? `{\n${items.join(',\n')}\n${indent}}` : '{}';
    }
    ancestors.delete(value); return result;
  };
  return `${serialize(input, 0)}\n`;
}
export function sha256Bytes(bytes: string | Uint8Array): string { return createHash('sha256').update(bytes).digest('hex'); }
export function recordDigest(record: unknown): string { return sha256Bytes(canonicalJson(record)); }
