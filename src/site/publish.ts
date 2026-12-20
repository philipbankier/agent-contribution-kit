import { mkdir, mkdtemp, rename, rm, lstat, writeFile, realpath, open } from 'node:fs/promises';
import { dirname, join, resolve, posix } from 'node:path';
import { parseRecord, parseJsonStrict, assertSafeRelativePath, sha256Bytes, type EvaluationV1, type ReferenceEntryV1 } from '../contracts/index.js';
import { GitHubClient } from '../github/index.js';
import { GitHubError } from '../github/errors.js';
import { ContributeError } from '../shared/errors.js';
import { readBounded } from '../shared/io.js';
import { inspectRun, listAcceptedRuns, downloadCanonicalArtifact } from '../creator/inspect.js';
import { verifyEvaluation } from '../creator/evaluate.js';
import { renderSite } from './render.js';
import { fail, validateToolchainPin } from './safety.js';
import { renderSvgPreview, SVG_LIMITS } from './svg-preview.js';
import type { MediaSelection, PublicDownload, PublicRun, PublicSiteInput, PublishedMedia, PublicTask, SiteResult, ToolchainPin } from './types.js';
export interface PublishOptions {
    repository: string;
    out_directory: string;
    media?: MediaSelection[];
    task_notes?: Record<string, {
        recommendation?: string;
        setup_minutes?: number;
    }>;
    now?: () => Date;
}
async function missing(path: string): Promise<void> { try {
    await lstat(path);
    fail('PUBLICATION_EXISTS', 'Choose a new site output directory; existing files are preserved.', 7);
}
catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT')
        throw error;
} }
async function creatorRecords(client: GitHubClient, repo: string, commit: string, directory: 'references' | 'evaluations'): Promise<(ReferenceEntryV1 | EvaluationV1)[]> {
    const tree = await client.tree(repo, (await client.gitCommit(repo, commit)).tree_sha), entry = tree.find(e => e.path === directory);
    if (!entry)
        return [];
    if (entry.mode !== '040000' || entry.type !== 'tree')
        fail('PUBLICATION_PATH', 'Creator records must be in a regular Git directory.');
    const entries = await client.tree(repo, entry.sha);
    if (entries.length > 512)
        fail('PUBLICATION_LIMIT', 'Creator record inventory exceeds the publication ceiling.');
    const records: (ReferenceEntryV1 | EvaluationV1)[] = [];
    let total = 0;
    for (const row of entries) {
        if (!/^[a-z0-9][a-z0-9_-]*\.json$/.test(row.path) || row.mode !== '100644' || row.type !== 'blob')
            fail('PUBLICATION_PATH', 'Creator records must be regular JSON files.');
        const bytes = await client.readFileAt(repo, commit, `${directory}/${row.path}`, 1024 * 1024);
        total += bytes.length;
        if (total > 32 * 1024 * 1024)
            fail('PUBLICATION_LIMIT', 'Creator record bytes exceed the publication ceiling.');
        const record = directory === 'references' ? parseRecord('reference-entry', bytes) : parseRecord('evaluation', bytes);
        if (row.path !== `${record.id}.json` || records.some(r => r.id === record.id))
            fail('PUBLICATION_RECORD_ID', 'Creator record filename and unique ID must agree.');
        records.push(record);
    }
    return records;
}
async function downloads(client: GitHubClient, run: Awaited<ReturnType<typeof inspectRun>>): Promise<PublicDownload[]> {
    const repositories = new Map<number, Awaited<ReturnType<GitHubClient['repository']>>>(), releases = new Map<string, {
        tag: string;
        assets: Awaited<ReturnType<GitHubClient['listAssets']>>;
    }>();
    const result: PublicDownload[] = [];
    for (const canonical of run.receipt.canonical_artifacts) {
        const original = run.submission.artifacts.find(a => a.id === canonical.artifact_id);
        if (!original)
            fail('PUBLICATION_BINDING', 'The accepted artifact mapping is incomplete.');
        const parts: PublicDownload['parts'] = [];
        for (const part of canonical.parts) {
            let url: string | null = null;
            try {
                let repo = repositories.get(part.canonical.repository_id);
                if (!repo) {
                    repo = await client.publicRepository(part.canonical.repository_id);
                    repositories.set(repo.id, repo);
                }
                if (repo.private || repo.id !== run.repository.id)
                    fail('CANONICAL_REPOSITORY', 'Canonical artifact is outside the creator repository.');
                const key = `${repo.id}/${part.canonical.release_id}`;
                let release = releases.get(key);
                if (!release) {
                    const value = await client.publicRelease(repo.full_name, part.canonical.release_id);
                    if (value.draft || value.published_at === null)
                        fail('CANONICAL_RELEASE', 'Canonical artifact is not published.');
                    release = { tag: value.tag_name, assets: await client.publicAssets(repo.full_name, value.id) };
                    releases.set(key, release);
                }
                const matches = release.assets.filter(a => a.id === part.canonical.asset_id);
                if (matches.length !== 1 || matches[0]!.size !== part.size_bytes || matches[0]!.state !== 'uploaded' || matches[0]!.digest !== null && matches[0]!.digest !== `sha256:${part.sha256}`)
                    fail('CANONICAL_ASSET', 'Canonical artifact metadata is unavailable or differs.');
                url = `https://github.com/${repo.full_name}/releases/download/${encodeURIComponent(release.tag)}/${encodeURIComponent(matches[0]!.name)}`;
            }
            catch {
                url = null;
            }
            parts.push({ index: part.index, size_bytes: part.size_bytes, sha256: part.sha256, url });
        }
        result.push({ artifact_id: original.id, name: original.name, media_type: original.media_type, sha256: canonical.sha256, size_bytes: canonical.size_bytes, availability: parts.every(p => p.url !== null) ? 'available' : 'unavailable', parts });
    }
    return result;
}
async function referenceDownloads(client: GitHubClient, reference: ReferenceEntryV1): Promise<PublicDownload[]> {
    const result: PublicDownload[] = [];
    for (const artifact of reference.artifact_refs) {
        const parts: PublicDownload['parts'] = [];
        for (const part of artifact.parts) {
            let url: string | null = null;
            try {
                const repo = await client.publicRepository(part.repository_id), release = await client.publicRelease(repo.full_name, part.release_id), assets = await client.publicAssets(repo.full_name, part.release_id), asset = assets.find(a => a.id === part.asset_id);
                if (repo.private || release.draft || !asset || asset.state !== 'uploaded' || asset.size !== part.size_bytes || asset.digest !== null && asset.digest !== `sha256:${part.sha256}`)
                    fail('REFERENCE_DOWNLOAD', 'Reference asset is unavailable.');
                url = `https://github.com/${repo.full_name}/releases/download/${encodeURIComponent(release.tag_name)}/${encodeURIComponent(asset.name)}`;
            }
            catch {
                url = null;
            }
            parts.push({ index: part.index, sha256: part.sha256, size_bytes: part.size_bytes, url });
        }
        result.push({ artifact_id: artifact.id, name: artifact.name, media_type: artifact.media_type, sha256: artifact.sha256, size_bytes: artifact.size_bytes, availability: parts.every(p => p.url) ? 'available' : 'unavailable', parts });
    }
    return result;
}
function mediaExtension(bytes: Buffer, kind: 'image' | 'video'): string {
    if (kind === 'image') {
        if (bytes.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10])))
            return 'png';
        if (bytes[0] === 255 && bytes[1] === 216 && bytes[2] === 255)
            return 'jpg';
        if (bytes.subarray(0, 4).toString() === 'RIFF' && bytes.subarray(8, 12).toString() === 'WEBP')
            return 'webp';
    }
    else {
        if (bytes.subarray(4, 8).toString() === 'ftyp')
            return 'mp4';
        if (bytes.subarray(0, 4).equals(Buffer.from([0x1a, 0x45, 0xdf, 0xa3])))
            return 'webm';
    }
    fail('PUBLICATION_MEDIA', 'Preview format is unsupported. SVG, HTML and script-bearing media are not published.');
}
/** Writes a new standalone site. Rendering does not certify caller-supplied records; use publishSite for accepted data. */
export async function writeRenderedSite(input: PublicSiteInput, outDirectory: string, mediaFiles: Map<string, string> = new Map()): Promise<SiteResult> {
    const rendered = renderSite(input), output = resolve(outDirectory);
    await missing(output);
    const parent = dirname(output);
    if (await realpath(parent) !== parent)
        fail('PUBLICATION_PATH', 'The site output parent cannot cross symbolic links.');
    for (const run of input.runs)
        for (const media of run.media) {
            const path = mediaFiles.get(media.path);
            if (!path)
                fail('PUBLICATION_MEDIA', 'An explicitly published preview file is missing.');
            const { hashFile } = await import('../artifacts/index.js');
            await hashFile(path, { expectedSha256: media.sha256, maxBytes: 256 * 1024 * 1024 });
            const headerFile = await open(path, 'r'), header = Buffer.alloc(32);
            try { await headerFile.read(header, 0, 32, 0); } finally { await headerFile.close(); }
            if (!media.path.endsWith(`.${mediaExtension(header, media.kind)}`))
                fail('MEDIA_BINDING', 'Preview extension must match its file signature.');
            if (media.derivation) {
                const png = await readBounded(path, SVG_LIMITS.output_bytes);
                if (png.length < 24 || mediaExtension(png, 'image') !== 'png' || png.readUInt32BE(16) !== media.derivation.width || png.readUInt32BE(20) !== media.derivation.height)
                    fail('MEDIA_BINDING', 'Derived preview dimensions must match the PNG bytes.');
            }
        }
    const temp = await mkdtemp(join(parent, '.contribute-site-'));
    try {
        for (const [path, text] of rendered.files) {
            assertSafeRelativePath(path);
            await mkdir(dirname(join(temp, path)), { recursive: true });
            await writeFile(join(temp, path), text, { flag: 'wx', mode: 0o644 });
        }
        for (const [path, source] of mediaFiles) {
            assertSafeRelativePath(path);
            if (!input.runs.some(r => r.media.some(m => m.path === path)))
                fail('PUBLICATION_MEDIA', 'An unselected media file cannot enter the public site.');
            await mkdir(dirname(join(temp, path)), { recursive: true });
            const selected = input.runs.flatMap(r => r.media).find(m => m.path === path)!;
            const { snapshotFile } = await import('../artifacts/index.js');
            await snapshotFile(source, join(temp, path), { expectedSha256: selected.sha256, maxBytes: 256 * 1024 * 1024 });
        }
        await missing(output);
        await rename(temp, output);
        return { directory: output, index_path: join(output, 'index.html'), results_path: join(output, 'results.json'), accepted_runs: rendered.accepted_runs, eligible_runs: rendered.eligible_runs, reference_entries: rendered.reference_entries };
    }
    finally {
        await rm(temp, { recursive: true, force: true });
    }
}
/** Fetches acceptance history through W08 before generating a local site; never deploys or creates a repository. */
export async function publishSite(client: GitHubClient, options: PublishOptions): Promise<SiteResult> {
    const repo = await client.repository(options.repository), user = await client.user();
    if (repo.private || await client.permission(repo.full_name, user.login) !== 'write')
        fail('PUBLICATION_PERMISSION', 'Publishing requires your own public repository and current write permission.', 4);
    const head = await client.branchHead(repo.full_name, repo.default_branch), project = parseRecord('project', await client.readFileAt(repo.full_name, head, 'project.json', 1024 * 1024));
    if (project.repository.toLowerCase() !== repo.full_name.toLowerCase())
        fail('PUBLICATION_REPOSITORY', 'The trusted project repository differs.');
    const toolchain = validateToolchainPin(parseJsonStrict(await client.readFileAt(repo.full_name, head, '.github/contribute/toolchain.json', 16384)) as unknown as ToolchainPin);
    const tasks: PublicTask[] = [];
    for (const path of project.tasks) {
        const definition = parseRecord('task', await client.readFileAt(repo.full_name, head, path, 1024 * 1024)), seed = (await client.readFileAt(repo.full_name, head, posix.join(posix.dirname(path), definition.seed.path), 1024 * 1024)).toString('utf8');
        tasks.push({ definition, seed, ...options.task_notes?.[`${definition.id}@${definition.revision}`] });
    }
    const accepted = await listAcceptedRuns(client, { repository: repo.full_name }), evaluations = await creatorRecords(client, repo.full_name, head, 'evaluations') as EvaluationV1[], references = await creatorRecords(client, repo.full_name, head, 'references') as ReferenceEntryV1[];
    if (evaluations.some(evaluation => !accepted.some(entry => entry.submission.run_id === evaluation.run_id)))
        fail('PUBLICATION_EVALUATION_RUN', 'A creator evaluation does not identify a verified accepted run.');
    const reference_downloads: Record<string, PublicDownload[]> = {};
    for (const reference of references)
        reference_downloads[reference.id] = await referenceDownloads(client, reference);
    const runs: PublicRun[] = [];
    for (const entry of accepted) {
        if (entry.repository.id !== repo.id)
            fail('PUBLICATION_REPOSITORY', 'An inspected result belongs to another creator.');
        const verifiedEvaluations: EvaluationV1[] = [];
        const unverifiedEvaluations: NonNullable<PublicRun['unverified_evaluations']> = [];
        for (const evaluation of evaluations.filter(e => e.run_id === entry.submission.run_id)) {
            try {
                verifiedEvaluations.push(await verifyEvaluation(client, { repository: repo.full_name, runId: entry.submission.run_id, evaluation }));
            } catch (error) {
                const unavailable = error instanceof GitHubError && ([401, 403, 404, 429].includes(error.status) || error.status >= 500)
                    || error instanceof ContributeError && error.code === 'GITHUB_UNAVAILABLE';
                if (!unavailable) throw error;
                unverifiedEvaluations.push({ record: evaluation, reason: 'proof_unavailable' });
            }
        }
        runs.push({ submission: entry.submission, task: entry.task, report: entry.report, receipt: entry.receipt, evaluations: verifiedEvaluations, unverified_evaluations: unverifiedEvaluations, downloads: await downloads(client, entry), media: [] });
    }
    if (options.media !== undefined && (!Array.isArray(options.media) || options.media.length > 512))
        fail('PUBLICATION_MEDIA_LIMIT', 'Select at most 512 previews for one site generation.');
    const mediaFiles = new Map<string, string>(), parent = dirname(resolve(options.out_directory)), temp = await mkdtemp(join(parent, '.contribute-preview-'));
    let totalMedia = 0;
    try {
        for (const selection of options.media ?? []) {
            if (!selection || typeof selection.caption !== 'string' || selection.caption.length > 2000 || selection.approved_for_publication !== true || !['image', 'video'].includes(selection.kind) || !['result', 'before', 'after'].includes(selection.placement) || selection.render !== undefined && selection.render !== 'svg-to-png')
                fail('PUBLICATION_MEDIA', 'Every preview must be explicitly selected for publication.');
            const acceptedRun = accepted.find(a => a.submission.run_id === selection.run_id), run = runs.find(r => r.submission.run_id === selection.run_id), artifact = run?.submission.artifacts.find(a => a.id === selection.artifact_id);
            if (!acceptedRun || !run || !artifact)
                fail('PUBLICATION_MEDIA', 'The preview is not part of an accepted trial.');
            if (selection.render && (selection.kind !== 'image' || artifact.media_type !== 'image/svg+xml'))
                fail('PUBLICATION_MEDIA', 'Offline SVG rendering needs an explicitly selected accepted SVG image.');
            const max = selection.kind === 'image' ? 32 * 1024 * 1024 : 256 * 1024 * 1024;
            totalMedia += artifact.size_bytes;
            if (artifact.size_bytes > max || totalMedia > 512 * 1024 * 1024)
                fail('PUBLICATION_MEDIA_LIMIT', 'Selected previews exceed the publication byte ceiling.');
            if (selection.render && artifact.size_bytes > SVG_LIMITS.input_bytes)
                fail('SVG_LIMIT', 'SVG source exceeds the preview byte limit.');
            const destination = join(temp, `${run.submission.run_id}-${artifact.sha256}-${run.media.length}`);
            await downloadCanonicalArtifact(client, { accepted: acceptedRun, artifactId: artifact.id, destination });
            if (selection.render === 'svg-to-png') {
                const source = await readBounded(destination, SVG_LIMITS.input_bytes);
                if (source.length !== artifact.size_bytes || sha256Bytes(source) !== artifact.sha256)
                    fail('PUBLICATION_BINDING', 'The SVG source changed before rendering.');
                const preview = await renderSvgPreview(source);
                totalMedia += preview.png.length;
                if (totalMedia > 512 * 1024 * 1024) fail('PUBLICATION_MEDIA_LIMIT', 'Derived previews exceed the publication byte ceiling.');
                const digest = sha256Bytes(preview.png), path = `media/${digest}.png`, pngPath = `${destination}.png`;
                await writeFile(pngPath, preview.png, { flag: 'wx', mode: 0o600 });
                run.media.push({ artifact_id: artifact.id, sha256: digest, path, kind: 'image', placement: selection.placement, caption: selection.caption,
                    derivation: { kind: 'svg-to-png', source_sha256: artifact.sha256, renderer: 'resvg-wasm-2.6.2', width: preview.width, height: preview.height } });
                mediaFiles.set(path, pngPath);
                continue;
            }
            const handle = await open(destination, 'r'), header = Buffer.alloc(32);
            try {
                await handle.read(header, 0, 32, 0);
            }
            finally {
                await handle.close();
            }
            const ext = mediaExtension(header, selection.kind), path = `media/${artifact.sha256}.${ext}`;
            const media: PublishedMedia = { artifact_id: artifact.id, sha256: artifact.sha256, path, kind: selection.kind, placement: selection.placement, caption: selection.caption };
            run.media.push(media);
            mediaFiles.set(path, destination);
        }
        if (await client.branchHead(repo.full_name, repo.default_branch) !== head)
            fail('PUBLICATION_STALE', 'Creator data changed while generating the site. Retry from the current revision.', 7);
        return await writeRenderedSite({ project, tasks, toolchain, runs, references, reference_downloads, generated_at: (options.now?.() ?? new Date()).toISOString() }, options.out_directory, mediaFiles);
    }
    finally {
        await rm(temp, { recursive: true, force: true });
    }
}
