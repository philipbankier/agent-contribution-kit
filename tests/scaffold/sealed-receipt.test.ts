import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { recordDigest } from '../../src/contracts/index.js';
import { recorderRangeChecks } from '../../src/contracts/invariants.js';
import { getRun } from '../../src/core/state.js';
import { checkSealPin } from '../../src/shared/sealed-receipt.js';

const cases: { seal_sha256: string }[] = JSON.parse(readFileSync('fixtures/clients/live-verification.json', 'utf8')).cases;
const pins = [...new Set(cases.map(item => item.seal_sha256))];

const directory = process.env.ACK_TEST_SEALED_RUN;
function check(...args: string[]) {
  // Read only the kit checkout and the opt-in private run. No writes or subprocesses.
  const grants = [process.cwd(), ...(directory ? [resolve(directory)] : [])];
  const result = spawnSync(process.execPath, ['--permission', ...grants.map(path => `--allow-fs-read=${path}`), 'dist/src/cli.js',
    '--json', 'check-package', ...args], { encoding: 'utf8', timeout: 60_000 });
  assert.equal(result.error, undefined);
  assert.equal(result.stderr, '');
  return { exit: result.status, ...JSON.parse(result.stdout) };
}

test('the recorded live seal pins distinguish runs and reject truncated digests', () => {
  assert.ok(pins.length > 1);
  for (const [i, digest] of pins.entries()) {
    checkSealPin(digest, digest);
    assert.throws(() => checkSealPin(digest, pins[(i + 1) % pins.length]!), { code: 'SEAL_MISMATCH' });
    assert.throws(() => checkSealPin(digest, digest.slice(1)), { code: 'INVALID_ARGUMENT' });
  }
});

test('check-package requires exactly one source and permits a seal pin only on sealed runs', () => {
  for (const args of [[], ['--sealed-run', '.', '--package', '.'], ['--package', '.', '--sealed-run', '.'],
    ['--package', '.', '--expect-seal-sha256', pins[0]!], ['--expect-seal-sha256', pins[0]!]]) {
    const response = check(...args);
    assert.equal(response.exit, 2);
    assert.equal(response.code, 'INVALID_ARGUMENT');
    assert.equal(response.data, null);
  }
});

test('a source checkout cannot stand in for a sealed run and its location stays private', () => {
  const result = check('--sealed-run', process.cwd());
  assert.equal(result.exit, 7);
  assert.equal(result.code, 'SEALED_RUN_UNREADABLE');
  assert.equal(result.data, null);
  assert.ok(!JSON.stringify(result).includes(process.cwd()));
});

// Opt in with an existing private run. Never discover runs or create test captures.
test('recorder bounds stay paired, ordered and disjoint', { skip: !directory }, async () => {
  const { segments } = await getRun(directory!);
  assert.ok(segments.length > 0);
  let previous: number | null = null;
  for (const { recorder_seq_start: start, recorder_seq_end: end } of segments) {
    const bounds = recorderRangeChecks(start, end, previous);
    assert.ok(!bounds.incomplete && !bounds.reversed && !bounds.overlaps);
    previous = bounds.lastKnownEnd;
    if (start === null || end === null) continue;
    // Use only the recorded endpoints. Do not modify or reseal the run.
    assert.ok(recorderRangeChecks(start, null, null).incomplete);
    assert.ok(recorderRangeChecks(null, end, null).incomplete);
    if (start < end) assert.ok(recorderRangeChecks(end, start, null).reversed);
    const gap = recorderRangeChecks(null, null, end);
    assert.ok(!gap.incomplete && !gap.reversed && !gap.overlaps);
    assert.ok(recorderRangeChecks(start, end, gap.lastKnownEnd).overlaps);
  }
});

test('a retained seal gives repeatable local verdicts with filesystem writes denied', { skip: !directory }, () => {
  const seal = JSON.parse(readFileSync(join(directory!, 'sealed', 'seal.json'), 'utf8'));
  // If supplied, the pin comes from a separate receipt, outside the original run.
  const digest = process.env.ACK_TEST_SEAL_SHA256 ?? recordDigest(seal);
  assert.ok(recordDigest(seal) === digest, 'The original seal must match the retained digest.');
  const first = check('--sealed-run', directory!);
  const pinned = check(`--sealed-run=${directory}`, '--expect-seal-sha256', digest);
  assert.equal(first.data?.mode, 'sealed-run');
  assert.equal(first.data.package_checked, false);
  assert.equal(first.data.seal_pin_checked, false);
  assert.equal(first.data.seal_sha256, digest);
  assert.equal(first.data.run_id, seal.run_id);
  assert.equal(first.data.outcome_sha256, seal.outcome_sha256);
  assert.equal(first.data.sealed_files, seal.files.length);
  assert.ok(['complete', 'limited'].includes(first.data.evidence_coverage));
  assert.ok(['eligible', 'needs_evidence', 'ineligible'].includes(first.data.admission));
  assert.equal(first.exit, first.data.admission === 'eligible' ? 0 : 6);
  assert.equal(first.code, first.exit === 0 ? 'OK' : 'SEALED_EVIDENCE_INELIGIBLE');
  assert.deepEqual(pinned, { ...first, data: { ...first.data, seal_pin_checked: true } });
  assert.ok(!JSON.stringify(first).includes(directory!));
  assert.ok(!('evidence' in first.data));
  for (const item of first.data.checks) assert.deepEqual(Object.keys(item).sort(), ['id', 'status']);
  const wrong = check('--sealed-run', directory!, '--expect-seal-sha256', pins.find(pin => pin !== digest)!);
  assert.equal(wrong.exit, 7);
  assert.equal(wrong.code, 'SEAL_MISMATCH');
  assert.equal(wrong.data, null);
});
