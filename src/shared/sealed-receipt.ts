import { assertDeliveryComponent, assertUniquePaths, DEFAULT_LIMITS, parseRecord, recordDigest, sha256Bytes } from '../contracts/index.js';
import { assertEvidenceSlug } from '../core/inventory.js';
import { verifyRunSeal } from '../core/seal.js';
import { getRun, verifySealedDefinitions } from '../core/state.js';
import type { RunState } from '../core/types.js';
import { observedUsage } from '../evidence/usage.js';
import { ContributeError, type ExitCode } from './errors.js';
import { readBounded, resolveWithin } from './io.js';
import { contentType, executionHeader, validateLocalEvidence } from './package.js';

class ReceiptError extends ContributeError {
  constructor(code: string, message: string, exit: ExitCode) {
    super(code, message, exit, 'Keep the original private run intact and compare it with the recorded receipt.');
  }
}

/** Bind to an independently retained digest when supplied. Self-consistency alone cannot establish provenance. */
export function checkSealPin(actual: string, expected: string): void {
  if (!/^[0-9a-f]{64}$/.test(expected))
    throw new ReceiptError('INVALID_ARGUMENT', 'The expected seal must be a lowercase SHA-256 digest.', 2);
  if (expected !== actual)
    throw new ReceiptError('SEAL_MISMATCH', 'The seal differs from the expected receipt.', 7);
}

function checkInventory(run: RunState): void {
  const files = run.sealed_files;
  const bytes = files.reduce((sum, file) => sum + file.size_bytes, 0);
  if (!Number.isSafeInteger(bytes) || bytes > Math.min(run.limits.artifact_total_bytes, DEFAULT_LIMITS.artifact_total_bytes) ||
      files.length > Math.min(run.limits.artifact_count, DEFAULT_LIMITS.artifact_count))
    throw new ReceiptError('ARTIFACT_LIMIT', 'Sealed files exceed the local inspection limits.', 8);
  assertUniquePaths(files.map(file => file.path));
  for (const file of files) {
    assertEvidenceSlug(file.id);
    assertEvidenceSlug(file.role);
  }
  if (new Set(files.map(file => file.id)).size !== files.length ||
      !files.some(file => file.id === 'normalized' && file.role === 'normalized-evidence' && file.path === 'sealed/normalized.json') ||
      !files.some(file => file.id === 'recorder' && file.role === 'recorder' && file.path === 'sealed/recorder.ndjson') ||
      files.some(file => !file.path.startsWith('sealed/') || !Number.isSafeInteger(file.size_bytes) || file.size_bytes < 0))
    throw new ReceiptError('INVALID_SEAL', 'The sealed inventory is incomplete or inconsistent.', 7);
}

/** Read the pinned definitions and original sealed bytes only. No workspace, project checkout or export is needed. */
async function inspectReceipt(directory: string, expected?: string) {
  const run = await getRun(directory);
  if (!run.sealed_at || !run.seal_sha256)
    throw new ReceiptError('RUN_NOT_SEALED', 'The selected run has no completed seal.', 7);
  if (expected !== undefined) checkSealPin(run.seal_sha256, expected);
  checkInventory(run);
  await verifySealedDefinitions(run);
  await verifyRunSeal(run);
  assertDeliveryComponent('reportedOutcome', run.outcome);
  const read = async (path: string) => readBounded(await resolveWithin(run.run_directory, path), 16 * 1024 * 1024);
  const seed = await read('private/seed.txt');
  if (sha256Bytes(seed) !== run.seed_sha256 || run.seed_sha256 !== run.task.seed.sha256)
    throw new ReceiptError('SEALED_SEED_CHANGED', 'The original seed does not match the recorded task.', 7);
  const normalized = parseRecord('normalized-evidence', await read('sealed/normalized.json'));
  const header = executionHeader(run, {
    normalized, metadata: { rebuild: null },
    ...(run.task.extensions?.participation ? { usage: await observedUsage(run) } : {}),
  }, null);
  const segments = header.segments;
  if (!['stopped', 'interrupted', 'packaged', 'submitted'].includes(run.lifecycle) ||
      normalized.run_id !== run.run_id || header.started_at !== segments[0]?.started_at ||
      new Set(segments.map(s => s.id)).size !== segments.length ||
      new Set(header.inputs.map(i => i.id)).size !== header.inputs.length ||
      segments.some((s, i) => s.launch_configuration_sha256 !== run.execution_declaration_sha256 ||
        !(Date.parse(s.ended_at) >= Date.parse(s.started_at)) ||
        !(Date.parse(s.started_at) >= Date.parse(i ? segments[i - 1]!.ended_at : run.execution_declaration.sealed_at))) ||
      header.outcome.terminal_reason !== header.segments.at(-1)?.termination_reason)
    throw new ReceiptError('SEAL_CHANGED', 'Recorded execution and sealed evidence disagree.', 7);
  const artifacts = await Promise.all(run.sealed_files.map(async file => ({
    ...file, path: await resolveWithin(run.run_directory, file.path), media_type: contentType(run, file),
  })));
  const verdict = await validateLocalEvidence(run, header, artifacts, seed, 'sealed-run');

  // Native evidence, diagnostic text, output names and account details stay private.
  const findingCounts = { missing_evidence: 0, condition_violation: 0, integrity_violation: 0, task_outcome: 0 };
  for (const finding of verdict.findings) findingCounts[finding.kind]++;
  return {
    mode: 'sealed-run', package_checked: false, run_id: run.run_id, seal_sha256: run.seal_sha256,
    seal_pin_checked: expected !== undefined, sealed_files: artifacts.length,
    task_id: run.task.id, task_revision: run.task.revision, task_definition_sha256: run.task_sha256,
    seed_sha256: run.seed_sha256, outcome: header.outcome.status, outcome_sha256: recordDigest(header.outcome),
    admission: verdict.admission, evidence_policy: verdict.evidence_policy, evidence_coverage: verdict.evidence_coverage,
    finding_counts: findingCounts, checks: verdict.checks.map(({ id, status }) => ({ id, status })),
  };
}

export async function validateSealedReceipt(directory: string, expected?: string) {
  try { return await inspectReceipt(directory, expected); }
  catch (error) {
    // Lower-level diagnostics can include fields from unredacted private sources.
    if (error instanceof ReceiptError) throw error;
    if (error instanceof ContributeError) {
      throw new ReceiptError(error.code, 'The sealed receipt could not be verified.', error.exitCode);
    }
    throw new ReceiptError('SEALED_RUN_UNREADABLE', 'The private run or a required file is missing or unreadable.', 7);
  }
}
