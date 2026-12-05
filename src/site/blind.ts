import { randomUUID } from 'node:crypto';
import { mkdtemp, writeFile, lstat, rm, realpath, unlink, rename } from 'node:fs/promises';
import { dirname, join, relative, resolve, isAbsolute, sep } from 'node:path';
import { canonicalJson } from '../contracts/index.js';
import { GitHubClient } from '../github/index.js';
import { inspectRun, downloadCanonicalArtifact } from '../creator/inspect.js';
import { fail, escapeHtml as h } from './safety.js';
export interface PlayerCard {
    app_name: string;
    install_steps: string[];
    map_steps: string[];
    host_steps: string[];
    join_steps: string[];
    reviewed_for_identity_leaks: true;
}
export interface BlindOptions {
    repository: string;
    run_id: string;
    artifact_id: string;
    out_directory: string;
    private_mapping_path: string;
    player_card: PlayerCard;
    reviewer_already_knows_identity: boolean;
}
export interface BlindResult {
    directory: string;
    entry_id: string;
    apk_sha256: string;
    private_mapping_path: string;
    blindness: 'assisted_blind' | 'unblinded';
}
function outside(child: string, root: string): boolean { const path = relative(root, child); return path === '..' || path.startsWith(`..${sep}`) || isAbsolute(path); }
function cardText(card: PlayerCard): string[] { if (!card || typeof card !== 'object' || card.reviewed_for_identity_leaks !== true || Object.keys(card).sort().join(',') !== 'app_name,host_steps,install_steps,join_steps,map_steps,reviewed_for_identity_leaks' || typeof card.app_name !== 'string' || !card.app_name || card.app_name.length > 200)
    fail('BLIND_CARD', 'Provide a reviewed player card with an anonymous app name.'); const text = [card.app_name]; for (const steps of [card.install_steps, card.map_steps, card.host_steps, card.join_steps]) {
    if (!Array.isArray(steps) || !steps.length || steps.length > 20 || steps.some(s => typeof s !== 'string' || !s || s.length > 1000))
        fail('BLIND_CARD', 'Each player-card section needs bounded plain-text instructions.');
    text.push(...steps);
} return text; }
export async function blindPacket(client: GitHubClient, options: BlindOptions): Promise<BlindResult> {
    const accepted = await inspectRun(client, { repository: options.repository, runId: options.run_id }), artifact = accepted.submission.artifacts.find(a => a.id === options.artifact_id);
    if (!artifact || artifact.media_type !== 'application/vnd.android.package-archive')
        fail('BLIND_APK', 'Select the exact accepted APK artifact.');
    const card = options.player_card, text = cardText(card).join('\n'), identities = [accepted.submission.contributor, accepted.submission.configuration.requested.model, accepted.submission.configuration.observed.model.value, accepted.repository.full_name, accepted.submission.run_id, accepted.receipt.id].filter((x): x is string => !!x);
    if (/https?:|www\.|mailto:|github\.com|<\s*(script|iframe|img|svg)|[\x00-\x08\x0b\x0c\x0e-\x1f]/i.test(text) || identities.some(value => new RegExp(`(^|[^\\p{L}\\p{N}])${value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?=$|[^\\p{L}\\p{N}])`, 'iu').test(text)))
        fail('BLIND_IDENTITY', 'The reviewed player card still contains identifying text or a provenance link.');
    const output = resolve(options.out_directory), mapping = resolve(options.private_mapping_path);
    if (!outside(mapping, output))
        fail('BLIND_MAPPING', 'Keep the private identity mapping outside the player packet.');
    for (const path of [output, mapping]) {
        try {
            await lstat(path);
            fail('BLIND_EXISTS', 'Player packet and private mapping destinations must be new.', 7);
        }
        catch (e) {
            if ((e as NodeJS.ErrnoException).code !== 'ENOENT')
                throw e;
        }
    }
    if (await realpath(dirname(output)) !== dirname(output) || await realpath(dirname(mapping)) !== dirname(mapping))
        fail('BLIND_PATH', 'Player packet and mapping parents cannot cross symbolic links.');
    const entry = `entry-${randomUUID().replaceAll('-', '').slice(0, 12)}`, apk = `${entry}.apk`, blindness = options.reviewer_already_knows_identity ? 'unblinded' : 'assisted_blind';
    let mappingWritten = false;
    const temporary = await mkdtemp(join(dirname(output), '.contribute-blind-'));
    try {
        const file = await downloadCanonicalArtifact(client, { accepted, artifactId: artifact.id, destination: join(temporary, apk) });
        await writeFile(join(temporary, 'SHA256SUMS'), `${file.sha256}  ${apk}\n`, { flag: 'wx', mode: 0o644 });
        const section = (name: string, steps: string[]) => `<section><h2>${name}</h2><ol>${steps.map(step => `<li>${h(step)}</li>`).join('')}</ol></section>`;
        const html = `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'self'; base-uri 'none'; form-action 'none'"><title>Player card · ${entry}</title><link rel="stylesheet" href="player.css"></head><body><main><p>Offline player packet · ${entry}</p><h1>${h(card.app_name)}</h1><p>Use the included <strong>${apk}</strong>. Both players use the same APK.</p>${section('Install', card.install_steps)}${section('Select the map', card.map_steps)}${section('Host', card.host_steps)}${section('Join', card.join_steps)}<section><h2>Before you score</h2><p>Keep the public results and private identity mapping closed until you record your evaluation.</p><p>${blindness === 'unblinded' ? 'The reviewer already knows the model or contributor. Record this evaluation as unblinded.' : 'This is assisted blinding. Public provenance and identifying content inside the original build can still reveal its identity.'}</p><p>Record the APK hash and whether you recognized the entry. Do not treat a successful install as a completed playtest.</p></section></main></body></html>\n`;
        await writeFile(join(temporary, 'player-card.html'), html, { flag: 'wx', mode: 0o644 });
        await writeFile(join(temporary, 'player.css'), `body{margin:0;background:#f4f1e9;color:#20241f;font:17px/1.6 Georgia,serif}main{max-width:760px;margin:auto;padding:40px 24px}h1{font-size:42px}section{border-top:1px solid #c9cec0;margin-top:30px;padding-top:20px}li{margin-bottom:10px}strong{overflow-wrap:anywhere}`, { flag: 'wx', mode: 0o644 });
        await writeFile(mapping, canonicalJson({ schema_version: 1, entry_id: entry, run_id: accepted.submission.run_id, repository: accepted.repository.full_name, receipt_id: accepted.receipt.id, admission: accepted.report.admission, artifact_id: artifact.id, apk_sha256: file.sha256, contributor: accepted.submission.contributor, model: accepted.submission.configuration.observed.model.value, blindness, reviewer_already_knows_identity: options.reviewer_already_knows_identity }), { flag: 'wx', mode: 0o600 });
        mappingWritten = true;
        try {
            await lstat(output);
            fail('BLIND_EXISTS', 'The player packet destination appeared during preparation.', 7);
        }
        catch (error) {
            if ((error as NodeJS.ErrnoException).code !== 'ENOENT')
                throw error;
        }
        await rename(temporary, output);
        return { directory: output, entry_id: entry, apk_sha256: file.sha256, private_mapping_path: mapping, blindness };
    }
    catch (error) {
        if (mappingWritten)
            await unlink(mapping).catch(() => undefined);
        await rm(temporary, { recursive: true, force: true });
        throw error;
    }
}
