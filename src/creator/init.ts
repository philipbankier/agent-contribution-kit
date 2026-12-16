import { GitHubError } from '../github/errors.js';
import { createHash, randomUUID } from 'node:crypto';
import { lstat, mkdir, writeFile, unlink, rmdir, readdir, realpath, rm } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { assertRecord, canonicalJson, assertSafeRelativePath, parseJsonStrict, type ProjectV1, type TaskV1 } from '../contracts/index.js';
import { readBounded, resolveWithin } from '../shared/io.js';
import { GitHubClient, parseTrustedPolicy, assertAcceptanceConfiguration, type TrustedPolicy } from '../github/index.js';
import { extractArchive } from '../artifacts/index.js';
import { tmpdir } from 'node:os';
import { mkdtemp } from 'node:fs/promises';
import { participationPolicy } from '../core/participation.js';
import { createJoinPrompt } from '../site/join.js';
import { fail, validateToolchainPin } from '../site/safety.js';
import type { ToolchainPin } from '../site/types.js';
export interface TaskBundle {
    path: string;
    definition: TaskV1;
    seed: string;
    files?: Record<string, string>;
}
export interface CreatorReadiness {
    redistribution_confirmed: boolean;
    evaluation_owner: string;
    storage_budget_bytes: number;
    resource_readiness: 'measured' | 'engineering_allowance';
    notes: string;
    baseline_custody: 'full_source' | 'canonical_baseline_required';
}
export interface InitOptions {
    directory: string;
    project: ProjectV1;
    tasks: TaskBundle[];
    toolchain: ToolchainPin;
    policy: TrustedPolicy;
    readiness: CreatorReadiness;
}
export interface InitFile {
    path: string;
    contents: string;
    sha256: string;
    action: 'create' | 'unchanged' | 'conflict';
}
export interface InitPlan {
    schema_version: 1;
    directory: string;
    files: InitFile[];
    conflicts: string[];
    plan_sha256: string;
    status: 'configuration_preview';
}
const digest = (value: string | Uint8Array) => createHash('sha256').update(value).digest('hex');
const body = (p: Omit<InitPlan, 'plan_sha256'>) => canonicalJson(p);
async function regularRoot(root: string): Promise<boolean> { try {
    const info = await lstat(root);
    if (!info.isDirectory() || info.isSymbolicLink())
        fail('INIT_PATH', 'Project destination must be a regular directory.');
    return true;
}
catch (e) {
    if ((e as NodeJS.ErrnoException).code === 'ENOENT')
        return false;
    throw e;
} }
async function templateFiles(root: string, prefix = ''): Promise<{
    path: string;
    contents: string;
}[]> { const result: {
    path: string;
    contents: string;
}[] = []; for (const entry of await readdir(join(root, prefix), { withFileTypes: true })) {
    const path = prefix ? `${prefix}/${entry.name}` : entry.name;
    if (entry.isSymbolicLink())
        fail('TEMPLATE_PATH', 'Starter templates cannot contain links.');
    if (entry.isDirectory())
        result.push(...await templateFiles(root, path));
    else if (entry.isFile())
        result.push({ path, contents: (await readBounded(join(root, path), 1024 * 1024)).toString('utf8') });
    else
        fail('TEMPLATE_PATH', 'Starter templates must be regular files.');
} return result; }
/** Computes concrete local changes only. The CLI displays this preview before applying it. */
export async function planProjectInitialization(options: InitOptions): Promise<InitPlan> {
    options = { ...options, policy: { acceptance_mode: 'reviewed', ...options.policy } };
    assertRecord('project', options.project);
    validateToolchainPin(options.toolchain);
    parseTrustedPolicy(options.policy);
    if (options.policy.repository.toLowerCase() !== options.project.repository.toLowerCase())
        fail('INIT_REPOSITORY', 'Project and workflow policy must identify the same repository.');
    const ready = options.readiness;
    if (!ready || Object.keys(ready).sort().join(',') !== 'baseline_custody,evaluation_owner,notes,redistribution_confirmed,resource_readiness,storage_budget_bytes' || !ready.redistribution_confirmed || !options.project.maintainers.includes(ready.evaluation_owner) || !Number.isSafeInteger(ready.storage_budget_bytes) || ready.storage_budget_bytes < options.project.limits.artifact_total_bytes || !['measured', 'engineering_allowance'].includes(ready.resource_readiness) || !['full_source', 'canonical_baseline_required'].includes(ready.baseline_custody) || typeof ready.notes !== 'string' || ready.notes.length > 4096)
        fail('CREATOR_READINESS', 'Resolve redistribution, evaluation ownership and the artifact storage budget before configuring this project.', 2);
    if (!options.tasks.length || options.tasks.length !== options.project.tasks.length)
        fail('INIT_TASKS', 'Provide every configured task bundle exactly once.', 2);
    const generated = new Map<string, string>();
    for (const bundle of options.tasks) {
        assertRecord('task', bundle.definition);
        // Supplied task revisions are immutable; configureTask creates reviewed defaults for new revisions.
        const task = bundle.definition;
        participationPolicy(task);
        if (bundle.path !== `tasks/${task.id}/${task.revision}/task.json` || !options.project.tasks.includes(bundle.path) || generated.has(bundle.path))
            fail('INIT_TASK_PATH', 'Task definitions must use their exact immutable ID and revision path.');
        if (typeof bundle.seed !== 'string')
            fail('INIT_SEED', 'Provide the exact seed as text.', 2);
        if (digest(bundle.seed) !== task.seed.sha256)
            fail('INIT_SEED_HASH', 'The task seed bytes do not match the declared SHA-256.');
        if (Buffer.byteLength(bundle.seed) > 1024 * 1024)
            fail('INIT_SEED_LIMIT', 'The seed exceeds its byte ceiling.');
        const base = dirname(bundle.path).replaceAll('\\', '/');
        generated.set(bundle.path, canonicalJson(task));
        if (generated.has(`${base}/${task.seed.path}`))
            fail('INIT_FILE_COLLISION', 'The seed collides with the task definition.');
        generated.set(`${base}/${task.seed.path}`, bundle.seed);
        for (const [path, text] of Object.entries(bundle.files ?? {})) {
            assertSafeRelativePath(path);
            if (typeof text !== 'string')
                fail('INIT_FILE', 'Starter task file contents must be text.', 2);
            const target = `${base}/${path}`;
            if (generated.has(target))
                fail('INIT_FILE_COLLISION', 'Two task files use the same path.');
            if (Buffer.byteLength(text) > 1024 * 1024)
                fail('INIT_FILE_LIMIT', 'Starter task files must be small text files.');
            generated.set(target, text);
        }
        for (const file of [...task.instructions.skills, ...task.instructions.scoped_files]) {
            const contents = generated.get(`${base}/${file.path}`);
            if (contents === undefined || digest(contents) !== file.sha256)
                fail('INIT_INSTRUCTION_HASH', 'Provide the exact approved skill and instruction files.');
        }
        if (task.inputs.some(input => input.locator.provider === 'local'))
            fail('INIT_LOCAL_INPUT', 'A public task cannot depend on a creator-local input path.');
        if (task.kind === 'improvement' && ready.baseline_custody !== 'canonical_baseline_required')
            fail('INIT_BASELINE_CUSTODY', 'An improvement task needs a declared canonical baseline custody plan.');
    }
    const templateRoot = fileURLToPath(new URL('../../../templates/project/', import.meta.url));
    for (const file of await templateFiles(templateRoot)) {
        if (generated.has(file.path))
            fail('INIT_FILE_COLLISION', 'A task file collides with a starter file.');
        generated.set(file.path, file.contents);
    }
    generated.set('project.json', canonicalJson(options.project));
    generated.set('.github/contribute/toolchain.json', canonicalJson(options.toolchain));
    generated.set('.github/contribute/policy.json', canonicalJson(options.policy));
    generated.set('creator-setup.json', canonicalJson({ schema_version: 1, ...ready, status: 'configured_not_verified', next_action: 'Verify the released kit, public repository and workflows before opening contributions. Protected enforcement is optional.' }));
    generated.set('JOIN.md', `# Contribute with your agent\n\nCopy the text below into your agent.\n\n\`\`\`text\n${createJoinPrompt(options.project, options.toolchain, options.tasks.find(b => b.path === options.project.tasks[0] && b.definition.extensions?.participation)?.definition)}\`\`\`\n`);
    const root = resolve(options.directory), exists = await regularRoot(root);
    if (exists && await realpath(root) !== root)
        fail('INIT_PATH', 'Project destination cannot cross symbolic links.');
    const files: InitFile[] = [];
    for (const [path, contents] of [...generated].sort(([a], [b]) => a.localeCompare(b))) {
        assertSafeRelativePath(path);
        let action: InitFile['action'] = 'create';
        if (exists) {
            const target = await resolveWithin(root, path, true);
            try {
                action = (await readBounded(target, 2 * 1024 * 1024)).equals(Buffer.from(contents)) ? 'unchanged' : 'conflict';
            }
            catch (e) {
                if ((e as NodeJS.ErrnoException).code !== 'ENOENT')
                    throw e;
            }
        }
        files.push({ path, contents, sha256: digest(contents), action });
    }
    const partial = { schema_version: 1 as const, directory: root, files, conflicts: files.filter(f => f.action === 'conflict').map(f => f.path), status: 'configuration_preview' as const };
    return { ...partial, plan_sha256: digest(body(partial)) };
}
export async function applyProjectInitialization(plan: InitPlan, options: {
    expected_plan_sha256: string;
}): Promise<{
    directory: string;
    created: string[];
    unchanged: string[];
    status: 'configured_not_verified';
}> {
    const { plan_sha256, ...partial } = plan;
    if (plan_sha256 !== options.expected_plan_sha256 || digest(body(partial)) !== plan_sha256)
        fail('INIT_PREVIEW_CHANGED', 'The local changes differ from the reviewed preview.', 7);
    if (plan.conflicts.length || plan.files.some(f => f.action === 'conflict'))
        fail('INIT_CONFLICT', 'Existing files differ. Preserve them and explicitly resolve the preview conflicts.', 7);
    const existed = await regularRoot(plan.directory);
    if (!existed) {
        const parent = dirname(plan.directory);
        if (await realpath(parent) !== parent)
            fail('INIT_PATH', 'Project parent cannot cross symbolic links.');
        await mkdir(plan.directory, { mode: 0o700 });
    }
    if (await realpath(plan.directory) !== plan.directory)
        fail('INIT_PATH', 'Project destination changed or crosses symbolic links.');
    const created: string[] = [];
    try {
        for (const file of plan.files) {
            assertSafeRelativePath(file.path);
            if (digest(file.contents) !== file.sha256)
                fail('INIT_PREVIEW_CHANGED', 'A preview file changed.', 7);
            const target = await resolveWithin(plan.directory, file.path, true);
            if (file.action === 'unchanged') {
                if (!(await readBounded(target, 2 * 1024 * 1024)).equals(Buffer.from(file.contents)))
                    fail('INIT_PREVIEW_CHANGED', 'An existing file changed after preview.', 7);
                continue;
            }
            await mkdir(dirname(target), { recursive: true, mode: 0o755 });
            await resolveWithin(plan.directory, file.path, true);
            await writeFile(target, file.contents, { flag: 'wx', mode: 0o644 });
            created.push(target);
        }
        return { directory: plan.directory, created: plan.files.filter(f => f.action === 'create').map(f => f.path), unchanged: plan.files.filter(f => f.action === 'unchanged').map(f => f.path), status: 'configured_not_verified' };
    }
    catch (error) {
        for (const file of created)
            await unlink(file).catch(() => undefined);
        const dirs = [...new Set(created.map(file => dirname(file)))].sort((a, b) => b.length - a.length);
        for (const dir of dirs)
            if (dir !== plan.directory)
                await rmdir(dir).catch(() => undefined);
        if (!existed)
            await rmdir(plan.directory).catch(() => undefined);
        throw error;
    }
}
/** Read-only readiness verification. It neither creates a repository nor publishes artifacts. */
async function checkSetupResource<T>(operation: Promise<T>, label: string): Promise<T> {
    try { return await operation; }
    catch (error) {
        if (error instanceof GitHubError && error.status === 404)
            fail('SETUP_RESOURCE_MISSING', `GitHub could not find or show ${label} to the current account.`, 4);
        throw error;
    }
}

export async function verifyCreatorSetup(client: GitHubClient, options: {
    project: ProjectV1;
    policy: TrustedPolicy;
    toolchain: ToolchainPin;
}): Promise<{
    status: 'github_verified';
    repository_id: number;
    kit_sha256: string;
}> {
    assertRecord('project', options.project);
    parseTrustedPolicy(options.policy);
    validateToolchainPin(options.toolchain);
    if (options.project.repository !== options.policy.repository)
        fail('INIT_REPOSITORY', 'Project and workflow repositories differ.');
    const repo = await checkSetupResource(client.repository(options.project.repository), `repository ${options.project.repository}`), user = await client.user();
    if (repo.private || await client.permission(repo.full_name, user.login) !== 'write')
        fail('CREATOR_PERMISSION', 'Creator setup needs your own public repository with write access.', 4);
    await checkSetupResource(assertAcceptanceConfiguration(client, repo, options.policy), `branch protection for ${repo.full_name}/${repo.default_branch}`);
    for (const path of [options.policy.advisory_workflow_path, options.policy.validator_workflow_path]) {
        const workflow = await checkSetupResource(client.workflow(repo.full_name, path), `workflow ${path} in ${repo.full_name}`);
        if (workflow.path !== path || workflow.state !== 'active')
            fail('SETUP_WORKFLOW', 'Install the trusted workflows on the default branch before opening contributions.');
    }
    const release = await client.releaseByTag(options.toolchain.repository, options.toolchain.tag);
    if (!release || release.draft)
        fail('SETUP_TOOL_RELEASE', 'The reviewed kit release is not publicly published.');
    const assets = await client.listAssets(options.toolchain.repository, release.id, true), matches = assets.filter(a => a.name === options.toolchain.asset);
    if (matches.length !== 1 || matches[0]!.size > 128 * 1024 * 1024)
        fail('SETUP_TOOL_RELEASE', 'The pinned kit archive is absent, ambiguous or too large.');
    const temp = await mkdtemp(join(tmpdir(), 'contribute-setup-'));
    try {
        await client.downloadAsset(options.toolchain.repository, matches[0]!.id, join(temp, 'kit.zip'), { size_bytes: matches[0]!.size, sha256: options.toolchain.sha256 }, { anonymous: true });
        const extracted = await extractArchive(join(temp, 'kit.zip'), join(temp, 'kit'), { maxArchiveBytes: 128 * 1024 * 1024, maxExpandedBytes: 512 * 1024 * 1024, maxEntries: 100000 });
        const required = ['package.json', 'dist/src/cli.js', 'dist/src/github/index.js', 'dist/src/contracts/index.js', 'dist/src/validation/workflow.js', 'skills/contribute-join/SKILL.md'];
        if (required.some(path => !extracted.files.some(file => file.path === path)))
            fail('SETUP_TOOL_CONTENTS', 'The pinned archive is not a complete supported kit distribution.');
        const metadata = parseJsonStrict(await readBounded(join(temp, 'kit/package.json'), 16384));
        if (!metadata || typeof metadata !== 'object' || Array.isArray(metadata) || metadata.name !== 'agent-contribution-kit' || metadata.version !== options.project.kit_version)
            fail('SETUP_TOOL_VERSION', 'The kit archive version differs from the project configuration.');
    }
    finally {
        await rm(temp, { recursive: true, force: true });
    }
    return { status: 'github_verified', repository_id: repo.id, kit_sha256: options.toolchain.sha256 };
}
