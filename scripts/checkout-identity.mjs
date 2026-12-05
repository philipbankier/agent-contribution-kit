import { spawnSync } from 'node:child_process';
import { realpathSync } from 'node:fs';

/** Bind a maintainer audit to the actual clean source checkout, not a caller's label. */
export function assertCheckoutIdentity(root, expectedCommit) {
  if (!/^[a-f0-9]{40}$/.test(expectedCommit)) throw new Error('Invalid implementation commit');
  const env = Object.fromEntries(Object.entries(process.env).filter(([key]) => !key.toUpperCase().startsWith('GIT_')));
  const git = args => {
    const result = spawnSync('git', ['-c', 'core.fsmonitor=false', ...args], { cwd: root, env, encoding: 'utf8', timeout: 15_000, maxBuffer: 2 * 1024 * 1024 });
    if (result.status !== 0) throw new Error('Cannot verify implementation checkout');
    return result.stdout.trim();
  };
  if (realpathSync(git(['rev-parse', '--show-toplevel'])) !== realpathSync(root) || git(['rev-parse', 'HEAD']) !== expectedCommit)
    throw new Error('Implementation checkout differs from reviewed commit');
  if (git(['status', '--porcelain=v1', '--untracked-files=all'])) throw new Error('Implementation checkout is not clean');
}
