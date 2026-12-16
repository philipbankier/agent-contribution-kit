import type { EvidenceFinding, EvidenceFindingKind } from '../contracts/types.js';

/** Deliberate allowlist: a new validation failure cannot silently become a warning. */
const missingNativeCodes = new Set([
  'hooks-not-observed', 'hook-capture-failed', 'hook-size-limit', 'hook-sequence-gap',
  'metadata-size-limit', 'native-parse-gap', 'normalization-gap', 'normalization-limit',
  'process-capture-incomplete', 'root-session-unavailable', 'session-not-settled', 'unsettled-session',
  'transcript-missing', 'transcript-unreadable', 'transcript-identity-unconfirmed',
  'unresolved-spawn', 'child-parent-unavailable', 'unreachable-child-parent', 'unlinked-hook-session',
  'descendant-count-limit', 'descendant-depth-limit', 'seed-not-observed', 'seed-transcript-unconfirmed',
  'native-terminal-not-observed', 'terminal-not-observed', 'native-response-not-observed',
  'response-not-observed', 'model-not-observed', 'effort-not-observed', 'required-evidence-redacted',
  'native-capture-unavailable', 'native-transcript-unavailable',
  'known-hook-tail-loss', 'recorder-unavailable', 'recorder-truncated', 'recording-unavailable',
]);
export function nativeGapFinding(code: string, message: string): EvidenceFinding {
  const normalized = code.toLowerCase().replaceAll('_', '-');
  return { code: normalized, kind: missingNativeCodes.has(normalized) ? 'missing_evidence' : 'integrity_violation', message };
}
export type EvidenceIssueSink = (message: string, kind?: EvidenceFindingKind, code?: string) => void;
