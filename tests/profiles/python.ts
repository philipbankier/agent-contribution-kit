import {spawnSync} from 'node:child_process';

/** Real interpreter discovery; a missing dependency is a test failure, never a skipped check. */
export function testPython():string {
  for(const executable of [process.env.CONTRIBUTE_TEST_PYTHON,'python3','python'].filter((v):v is string=>!!v)) {
    const found=spawnSync(executable,['-c','import sys; assert sys.version_info >= (3,10); print(sys.executable)'],{encoding:'utf8',timeout:10_000});
    if(found.status===0&&found.stdout.trim())return found.stdout.trim();
  }
  throw new Error('Profile tests require Python 3.10+ on PATH or CONTRIBUTE_TEST_PYTHON.');
}
