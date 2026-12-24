import { Ajv2020 } from 'ajv/dist/2020.js';
import addFormats from 'ajv-formats';
import type { ValidateFunction } from 'ajv';
import { ContributeError } from '../shared/errors.js';
import { recordSchemas, recordSchemasV2, type V2RecordKind } from './schema.js';
import { canonicalJson, parseJsonStrict } from './json.js';
import { isSafeRelativePath, isSafeRelativePattern } from './paths.js';
import { checkExecutionTimeline, DEFAULT_LIMITS, invariantIssues, type ExecutionTimeline } from './invariants.js';
import type { ValidationIssue, ValidationOptions } from './invariants.js';
import type { RecordKind, RecordMap } from './types.js';

export * from './types.js';
export * from './json.js';
export * from './paths.js';
export { recordSchemas, recordSchemasV2, V2_RECORD_KINDS } from './schema.js';
export * from './evidence-policy.js';
export { DEFAULT_LIMITS } from './invariants.js';
export type { ValidationIssue, ValidationOptions } from './invariants.js';

const ajv = new Ajv2020({ strict: true, allErrors: true, coerceTypes: false, removeAdditional: false, useDefaults: false, ownProperties: true, validateFormats: true });
// ajv-formats is CommonJS. Its call signature is exposed through the default member under NodeNext.
const formats = addFormats as unknown as (instance: Ajv2020) => void;
formats(ajv);
ajv.addFormat('safe-path', { type: 'string', validate: isSafeRelativePath });
ajv.addFormat('safe-pattern', { type: 'string', validate: isSafeRelativePattern });
ajv.addFormat('safe-basename', { type: 'string', validate: (v: string) => !v.includes('/') && isSafeRelativePath(v) });
ajv.addFormat('uuid-v4', /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
ajv.addFormat('utc-timestamp', { type: 'string', validate: (value: string) => {
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,3})?Z$/.test(value)) return false;
  const date = new Date(value); if (!Number.isFinite(date.getTime())) return false;
  return date.toISOString() === value.replace(/(?:\.(\d{1,3}))?Z$/, (_, fraction: string | undefined) => `.${(fraction ?? '').padEnd(3, '0')}Z`);
} });
const validators = new Map<string, ValidateFunction>();
const getValidator = (kind: RecordKind, version: unknown = 1): ValidateFunction => {
  if (!Object.hasOwn(recordSchemas, kind)) throw new ContributeError('UNKNOWN_RECORD', 'The record kind is unsupported.', 2, 'Use a documented record kind.');
  const key = `${kind}:${version}`;
  const existing = validators.get(key); if (existing) return existing;
  const schema = version === 2 && Object.hasOwn(recordSchemasV2, kind) ? recordSchemasV2[kind as V2RecordKind] : recordSchemas[kind];
  const compiled = ajv.compile(schema); validators.set(key, compiled); return compiled;
};
export type RecordValidation<K extends RecordKind> = { valid: true; value: RecordMap[K]; issues: [] } | { valid: false; issues: ValidationIssue[] };
/** Validate structure and consistency only. This never attests a model or grants admission. */
export function validateRecord<K extends RecordKind>(kind: K, value: unknown, options: ValidationOptions = {}): RecordValidation<K> {
  try { canonicalJson(value); }
  catch (error) { return { valid: false, issues: [{ code: error instanceof ContributeError ? error.code : 'NOT_JSON', path: '', message: 'The record contains a non-JSON or unbounded value.' }] }; }
  if (options.limits && (Object.keys(options.limits).length !== Object.keys(DEFAULT_LIMITS).length || Object.keys(DEFAULT_LIMITS).some(key => { const v = options.limits![key as keyof typeof DEFAULT_LIMITS]; return !Object.hasOwn(options.limits!, key) || !Number.isSafeInteger(v) || v <= 0; }))) return { valid: false, issues: [{ code: 'INVALID_LIMIT', path: '', message: 'Trusted limits must specify every supported ceiling as a positive safe integer.' }] };
  if (options.task && (!getValidator('task')(options.task) || invariantIssues('task', options.task).length)) return { valid: false, issues: [{ code: 'TRUSTED_TASK_INVALID', path: '', message: 'The supplied trusted task does not satisfy its own contract.' }] };
  const validate = getValidator(kind, (value as { schema_version?: unknown } | null)?.schema_version);
  if (!validate(value)) return { valid: false, issues: (validate.errors ?? []).slice(0, 64).map(error => ({ code: 'SCHEMA_INVALID', path: error.instancePath.slice(0, 512), message: `Record violates ${error.keyword} constraint.` })) };
  const typed = value as RecordMap[K];
  const issues = invariantIssues(kind, typed, options);
  return issues.length ? { valid: false, issues } : { valid: true, value: typed, issues: [] };
}
export function assertRecord<K extends RecordKind>(kind: K, value: unknown, options: ValidationOptions = {}): asserts value is RecordMap[K] {
  const result = validateRecord(kind, value, options);
  if (!result.valid) throw new ContributeError(result.issues[0]!.code, 'The record does not satisfy its versioned contract.', 2, 'Correct the reported record fields and validate again.', { issues: result.issues });
}
/** Validate the original segments without constructing a package or assigning provider IDs. */
export function validSealedTimeline(header: ExecutionTimeline & { schema_version: 1 | 2 }): boolean {
  const schemas = header.schema_version === 2 ? recordSchemasV2 : recordSchemas;
  getValidator('submission', header.schema_version);
  const validate = ajv.getSchema(`${schemas.submission.$id as string}#/properties/segments`);
  if (!validate?.(header.segments)) return false;
  let valid = true;
  checkExecutionTimeline(header, () => { valid = false; });
  return valid;
}

/** Structural check for delivery components before provider IDs exist. Admission still validates the complete record. */
export function assertDeliveryComponent(kind: 'rebuild' | 'improvementResult' | 'reportedOutcome', value: unknown): void {
  if (!['rebuild', 'improvementResult', 'reportedOutcome'].includes(kind)) throw new ContributeError('UNKNOWN_RECORD_COMPONENT', 'The delivery component is unsupported.', 2, 'Use a documented delivery component.');
  canonicalJson(value); getValidator('submission');
  const validator = ajv.getSchema(`${recordSchemas.submission.$id as string}#/$defs/${kind}`);
  if (!validator || !validator(value)) throw new ContributeError('DELIVERY_METADATA_INVALID', 'Delivery metadata does not satisfy its V1 structure.', 2, 'Correct the rebuild or improvement fields before uploading.');
}
export function parseRecord<K extends RecordKind>(kind: K, input: string | Uint8Array, options: ValidationOptions & { maxBytes?: number } = {}): RecordMap[K] {
  const maxBytes = options.maxBytes ?? (kind === 'submission' ? (options.limits ?? DEFAULT_LIMITS).submission_bytes : 16 * 1024 * 1024);
  // One native record becomes one event of about 18 values, so a trial of a few hours passes the parser's default count.
  const value = parseJsonStrict(input, { maxBytes, ...(kind === 'normalized-evidence' ? { maxNodes: 1_000_000 } : {}) }); assertRecord(kind, value, options); return value;
}
