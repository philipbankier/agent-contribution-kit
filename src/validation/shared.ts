import { ContributeError } from '../shared/errors.js';
import type { CheckResult, JsonValue } from '../contracts/types.js';
import { VALIDATOR_VERSION } from './types.js';
export function reject(code: string, message: string, exit: 2 | 3 | 4 | 5 | 6 | 7 | 8 = 6): never { throw new ContributeError(code, message, exit, 'Inspect the recorded finding and preserve the original submitted bytes.'); }
export function check(id: string, status: CheckResult['status'], message: string): CheckResult { return { id, status, actor: 'trusted-validator', revision: VALIDATOR_VERSION, evidence: [], artifact_sha256: null, message }; }
export function object(value: unknown): { [key: string]: JsonValue } | null { return value !== null && typeof value === 'object' && !Array.isArray(value) ? value as { [key: string]: JsonValue } : null; }
export function sameLogin(a: string, b: string): boolean { return a.toLowerCase() === b.toLowerCase(); }
export function assertRunId(value: string): void { if (!/^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/.test(value)) reject('RUN_ID_INVALID', 'The run identity must be a UUIDv4.', 2); }
export function safeRepository(value: string): string { if (!/^[A-Za-z0-9-]+\/[A-Za-z0-9._-]+$/.test(value)) reject('REPOSITORY_INVALID', 'The repository identity is invalid.', 2); return value; }
