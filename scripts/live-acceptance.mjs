import { parseArgs } from 'node:util';
import { dirname, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { spawnSync } from 'node:child_process';
import { mkdir, mkdtemp, rm } from 'node:fs/promises';
import { assertCheckoutIdentity } from './checkout-identity.mjs';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
let compiled;
try {
  const { values } = parseArgs({ options: { help: { type: 'boolean' }, manifest: { type: 'string' }, 'evidence-directory': { type: 'string' }, 'implementation-commit': { type: 'string' }, 'verify-github': { type: 'boolean' } } });
  if (values.help) {
    process.stdout.write('Usage: node scripts/live-acceptance.mjs --manifest FILE --implementation-commit SHA [--evidence-directory DIR] [--verify-github]\n\nReads reviewed schema-v2 evidence for D1-D10 and H1 hand/video delivery. --verify-github additionally reads current receipts and anonymously downloads selected canonical artifacts within the manifest byte ceiling. Never starts inference or publishes. Exit 0 means complete for independent review; it never certifies the product.\n');
  } else if (!values.manifest || !/^[a-f0-9]{40}$/.test(values['implementation-commit'] ?? '')) {
    process.stdout.write(JSON.stringify({ ok: false, code: 'AUDIT_ARGUMENTS_REQUIRED', message: 'Provide a reviewed manifest and its exact implementation commit.', next_action: 'Run npm run test:acceptance -- --help.' }) + '\n'); process.exitCode = 2;
  } else {
    assertCheckoutIdentity(root, values['implementation-commit']);
    await mkdir(resolve(root, '.unlazy'), { recursive: true });
    compiled = await mkdtemp(resolve(root, '.unlazy/acceptance-audit-'));
    const build = spawnSync(process.execPath, ['node_modules/typescript/bin/tsc', '--outDir', compiled], { cwd: root, encoding: 'utf8', timeout: 60_000, maxBuffer: 2 * 1024 * 1024 });
    if (build.status !== 0) throw new Error('Audit build failed');
    assertCheckoutIdentity(root, values['implementation-commit']);
    const load = path => import(pathToFileURL(resolve(compiled, path)).href);
    const [{ auditLiveEvidence }, { readBounded }, { parseJsonStrict }, { GitHubClient, GitHubRestApi, githubCliToken }] = await Promise.all([load('tests/acceptance/live/audit.js'), load('src/shared/io.js'), load('src/contracts/index.js'), load('src/github/index.js')]);
    const manifest = resolve(values.manifest);
    const report = await auditLiveEvidence(parseJsonStrict(await readBounded(manifest, 4 * 1024 * 1024), { maxBytes: 4 * 1024 * 1024 }), {
      evidenceDirectory: resolve(values['evidence-directory'] ?? dirname(manifest)), expectedImplementationCommit: values['implementation-commit'],
      ...(values['verify-github'] ? { client: new GitHubClient(new GitHubRestApi({ token: githubCliToken })) } : {}),
    });
    assertCheckoutIdentity(root, values['implementation-commit']);
    process.stdout.write(JSON.stringify(report, null, 2) + '\n'); process.exitCode = report.complete_for_review ? 0 : 1;
  }
} catch {
  process.stdout.write(JSON.stringify({ ok: false, code: 'ACCEPTANCE_AUDIT_FAILED', message: 'The read-only evidence audit could not complete.', next_action: 'Use a clean source checkout at the exact reviewed commit; check the build, command flags and local evidence. No inference or publication was requested.' }) + '\n'); process.exitCode = 2;
} finally {
  if (compiled) await rm(compiled, { recursive: true, force: true });
}
