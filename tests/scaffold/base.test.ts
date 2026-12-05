import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { ContributeError, errorResult } from '../../src/shared/errors.js';

test('CLI has executable help without model activity', () => {
  const r = spawnSync(process.execPath, ['dist/src/cli.js', '--help'], {encoding:'utf8'});
  assert.equal(r.status,0,r.stderr);
  assert.match(r.stdout,/Contribute recorded agent trials/);
});
test('error boundary never prints raw provider exceptions', () => {
  assert.doesNotMatch(JSON.stringify(errorResult(new Error('secret-token-123'))),/secret-token/);
  const safe=new ContributeError('MISSING_TOOL','Install a required tool.',3,'Run doctor.');
  assert.equal(errorResult(safe).code,'MISSING_TOOL');
});
