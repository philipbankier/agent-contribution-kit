import { configureTask } from '../creator/participation.js';
import { Command, Option } from 'commander';
import { resolve, join } from 'node:path';
import { parseJsonStrict, parseRecord } from '../contracts/index.js';
import { ContributeError } from './errors.js';
import { readBounded, resolveWithin } from './io.js';
import { GitHubClient, GitHubRestApi, githubCliSessionToken, optionalGithubCliSessionToken, parseTrustedPolicy, prepareTrustedContext } from '../github/index.js';
import { planProjectInitialization, applyProjectInitialization, verifyCreatorSetup, type InitOptions } from '../creator/init.js';
import { importReference } from '../creator/reference.js';
import { inspectRun, downloadAcceptedRun } from '../creator/inspect.js';
import { acceptRun } from '../creator/accept.js';
import { applyImprovement } from '../creator/apply.js';
import { evaluateRun } from '../creator/evaluate.js';
import { validateForWorkflow } from '../validation/workflow.js';
import { publishSite, blindPacket, type PlayerCard, type ToolchainPin } from '../site/index.js';

type Output = (data: unknown, message: string, next?: string | null) => void;
const client = () => new GitHubClient(new GitHubRestApi({ token: githubCliSessionToken() }));
const publicClient = () => new GitHubClient(new GitHubRestApi({ token: optionalGithubCliSessionToken() }));
const json = async (path: string, bytes = 16 * 1024 * 1024) => parseJsonStrict(await readBounded(resolve(path), bytes), { maxBytes: bytes });
async function setup(path: string) {
  const root = resolve(path);
  return { root, project: parseRecord('project', await readBounded(await resolveWithin(root, 'project.json'), 1024 * 1024)), policy: parseTrustedPolicy(await json(await resolveWithin(root, '.github/contribute/policy.json'), 1024 * 1024)), toolchain: await json(await resolveWithin(root, '.github/contribute/toolchain.json'), 1024 * 1024) as unknown as ToolchainPin };
}
function positive(value: string): number {
  const number = Number(value); if (!Number.isSafeInteger(number) || number < 1) throw new ContributeError('INVALID_PR_NUMBER', 'Choose a positive pull request number.', 2, 'Use the PR number shown on GitHub.'); return number;
}
export function registerCreatorCommands(program: Command, output: Output): void {
  program.command('configure-task').description('Create a new easy-entry task revision and report any explicit restrictions')
    .requiredOption('--task-file <path>').requiredOption('--revision <id>').requiredOption('--out <new-directory>')
    .option('--strict <path>', 'Creator restrictions JSON').action(async o => {
      const result = await configureTask(resolve(o.taskFile), o.revision, resolve(o.out), o.strict ? await json(o.strict) : {});
      output(result, 'Created a local task revision. Check the seed, boundaries and retained requirements before adding it to project.json.');
    });
  program.command('init').description('Preview or apply a creator project configuration locally')
    .requiredOption('--config <path>', 'Creator setup JSON with project, tasks, toolchain, policy and readiness')
    .option('--apply <preview-sha256>', 'Apply exactly the displayed preview digest')
    .action(async options => {
      const configuration = await json(options.config) as unknown as InitOptions;
      if (!configuration || typeof configuration !== 'object' || typeof configuration.directory !== 'string' || !Array.isArray(configuration.tasks) || !configuration.readiness) throw new ContributeError('INIT_CONFIG_INVALID', 'The creator setup file is incomplete.', 2, 'Provide the documented creator configuration and rerun the preview.');
      const plan = await planProjectInitialization(configuration);
      if (!options.apply) output(plan, 'Creator configuration preview; no files changed.', `Review these files, then repeat with --apply ${plan.plan_sha256}.`);
      else output(await applyProjectInitialization(plan, { expected_plan_sha256: options.apply }), 'Project configured locally; GitHub readiness is not yet verified.', configuration.policy.acceptance_mode === 'protected'
        ? 'Publish the reviewed starter files and configure the selected branch protection, then run verify-setup.'
        : 'Publish the reviewed starter files, then run verify-setup. Existing repository protections remain in effect.');
    });
  program.command('verify-setup').description('Verify public repository, protection, workflows and exact kit release')
    .requiredOption('--project <path>', 'Configured creator project directory').action(async options => {
      const configuration = await setup(options.project); output(await verifyCreatorSetup(client(), configuration), 'GitHub creator setup verified.');
    });
  program.command('validate').description('Read and independently validate the exact PR head without running submitted code')
    .requiredOption('--project <path>', 'Creator project containing trusted policy').requiredOption('--pr <number>', 'Pull request number').requiredOption('--head <sha>', 'Exact reviewed head commit')
    .action(async options => {
      const configuration = await setup(options.project), github = client();
      const context = await prepareTrustedContext(github, configuration.policy, { kind: 'local', pr_number: positive(options.pr), head_sha: options.head });
      const report = await validateForWorkflow(context, github); output(report, `Admission: ${report.admission}.`); if (report.admission !== 'eligible') process.exitCode = 6;
    });
  program.command('accept').description('Retain canonical artifacts, verify and merge the exact head, then issue its receipt')
    .requiredOption('--project <path>', 'Creator project containing trusted policy').requiredOption('--pr <number>', 'Pull request number').requiredOption('--head <sha>', 'Exact reviewed head commit')
    .addOption(new Option('--decision <decision>', 'Explicit creator decision').choices(['accepted_record', 'approved_candidate']).makeOptionMandatory())
    .requiredOption('--merge-reviewed-head', 'Confirm this exact public acceptance and merge').option('--journal <path>', 'Private resumable acceptance journal').option('--supersedes <receipt-id>', 'Explicit correction of an existing receipt')
    .action(async options => {
      const configuration = await setup(options.project);
      output(await acceptRun(client(), { policy: configuration.policy, prNumber: positive(options.pr), headSha: options.head, decision: options.decision, journalDirectory: resolve(options.journal ?? join(configuration.root, '.contribute/acceptance', `pr-${positive(options.pr)}`)), ...(options.supersedes ? { supersedes: options.supersedes } : {}) }), options.supersedes ? 'Correction receipt issued; inspect its current admission finding.' : 'Exact head accepted; canonical custody, merge and receipt verified.');
    });
  program.command('inspect').description('Verify an accepted run from creator-owned records and retained artifacts')
    .requiredOption('--repository <owner/name>', 'Public contribution repository').requiredOption('--run <uuid>', 'Accepted run UUID').option('--receipt <id>', 'Historical receipt ID')
    .action(async options => output(await inspectRun(publicClient(), { repository: options.repository, runId: options.run, ...(options.receipt ? { receiptId: options.receipt } : {}) }), 'Canonical receipt and provenance checked.'));
  program.command('download').description('Download one artifact or the complete verified run from public creator custody')
    .requiredOption('--repository <owner/name>', 'Public contribution repository').requiredOption('--run <uuid>', 'Accepted run UUID')
    .addOption(new Option('--artifact <id>', 'Artifact ID, saved to a new file').conflicts('all'))
    .option('--all', 'Save every artifact under its ID and original filename in a new directory').requiredOption('--out <path>', 'New destination file or directory')
    .action(async options => {
      if (!options.all && !options.artifact) throw new ContributeError('ARTIFACT_SELECTION_REQUIRED', 'Select an artifact or the complete accepted run.', 2, 'Use --artifact <id> or --all.');
      const result = await downloadAcceptedRun(publicClient(), { repository: options.repository, runId: options.run, destination: resolve(options.out), ...(options.artifact ? { artifactId: options.artifact } : {}) });
      output(result, options.all ? 'Canonical artifacts downloaded and hash verified.' : 'Canonical artifact downloaded and hash verified.');
    });
  program.command('apply').description('Prepare a reviewed improvement in a separate worktree for source-project review')
    .requiredOption('--repository <owner/name>', 'Contribution repository').requiredOption('--run <uuid>', 'Accepted improvement run UUID').requiredOption('--source <path>', 'Existing source-project checkout').requiredOption('--out <path>', 'New review worktree').option('--publish', 'Push the candidate and open a source-project PR')
    .action(async options => output(await applyImprovement(client(), { repository: options.repository, runId: options.run, sourceDirectory: resolve(options.source), outputDirectory: resolve(options.out), publish: options.publish === true }), 'Improvement prepared for review; adoption requires the source-project decision.'));
  program.command('evaluate').description('Validate a creator quality review and optionally open its data PR')
    .requiredOption('--repository <owner/name>', 'Public contribution repository').requiredOption('--run <uuid>', 'Accepted run UUID').requiredOption('--record <path>', 'Reviewed evaluation JSON').option('--publish', 'Open the reviewed evaluation as a creator-data PR')
    .action(async options => {
      const evaluation = parseRecord('evaluation', await readBounded(resolve(options.record), 1024 * 1024));
      output(await evaluateRun(client(), { repository: options.repository, runId: options.run, evaluation, publish: options.publish === true }), options.publish ? 'Evaluation PR prepared; trial admission is unchanged.' : 'Evaluation checked; nothing published.');
    });
  program.command('import-reference').description('Add an explicitly labeled legacy reference without granting benchmark admission')
    .requiredOption('--project <path>', 'Local creator project').requiredOption('--record <path>', 'Reviewed reference-entry JSON')
    .action(async options => {
      const root = resolve(options.project), project = parseRecord('project', await readBounded(await resolveWithin(root, 'project.json'), 1024 * 1024)), record = parseRecord('reference-entry', await readBounded(resolve(options.record), 1024 * 1024));
      output(await importReference(client(), { directory: root, project, record }), 'Legacy reference record created locally; it is not an admitted trial.');
    });
  program.command('publish-site').description('Generate local public-site files from verified canonical history')
    .requiredOption('--repository <owner/name>', 'Public contribution repository').requiredOption('--out <path>', 'New generated-site directory').option('--media <path>', 'Reviewed media selections JSON')
    .action(async options => output(await publishSite(client(), { repository: options.repository, out_directory: resolve(options.out), ...(options.media ? { media: await json(options.media) as unknown as NonNullable<Parameters<typeof publishSite>[1]['media']> } : {}) }), 'Public-site files generated locally.', 'Review the generated site before deploying it.'));
  program.command('blind-packet').description('Package the exact accepted APK with a reviewed player card and private identity mapping')
    .requiredOption('--repository <owner/name>', 'Public contribution repository').requiredOption('--run <uuid>', 'Accepted run UUID').requiredOption('--artifact <id>', 'APK artifact ID').requiredOption('--out <path>', 'New player packet directory').requiredOption('--private-mapping <path>', 'Private mapping file outside the packet').requiredOption('--card <path>', 'Reviewed player-card JSON').option('--reviewer-knows-identity', 'Disclose that this reviewer already knows the model identity')
    .action(async options => output(await blindPacket(client(), { repository: options.repository, run_id: options.run, artifact_id: options.artifact, out_directory: resolve(options.out), private_mapping_path: resolve(options.privateMapping), player_card: await json(options.card, 64 * 1024) as unknown as PlayerCard, reviewer_already_knows_identity: options.reviewerKnowsIdentity === true }), 'Player packet prepared with exact APK bytes and an explicit blindness label.'));
}
