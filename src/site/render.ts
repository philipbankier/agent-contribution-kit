import { assertRecord, canonicalJson, recordDigest, sha256Bytes, evidencePolicy } from '../contracts/index.js';
import type { CheckResult, EvaluationV1 } from '../contracts/index.js';
import type { PublicSiteInput, PublicRun, PublicTask, PublishedMedia } from './types.js';
import { participationPolicy } from '../core/participation.js';
import { createJoinPrompt } from './join.js';
import { escapeHtml as h, fail, formatBytes, safeDownloadUrl, validateToolchainPin } from './safety.js';
import { SITE_CSS, SITE_JS } from './static.js';
import { SVG_LIMITS } from './svg-policy.js';
export interface RenderedSite {
    files: Map<string, string>;
    accepted_runs: number;
    eligible_runs: number;
    reference_entries: number;
}
function evidenceLabel(run: PublicRun): string {
    if (run.report.schema_version !== 2 || run.report.admission !== 'eligible') return run.report.admission;
    return run.report.evidence_coverage === 'limited' ? 'Accepted · limited evidence' : 'Accepted · complete evidence';
}
function evidenceDetails(run: PublicRun): string {
    if (run.report.schema_version !== 2) return '';
    return `<section class="section"><h2>Execution evidence</h2><p>Policy: ${h(run.report.evidence_policy)} · Coverage: ${h(run.report.evidence_coverage)}</p>${run.report.limitations.length ? `<ul>${run.report.limitations.map(item => `<li>${h(item)}</li>`).join('')}</ul>` : '<p>No required execution evidence is missing.</p>'}<p>Evidence coverage describes what was recorded. It does not grade the work or prove provider identity.</p></section>`;
}
function evidenceCounts(runs: PublicRun[]) {
    return { accepted_limited_evidence_count: runs.filter(run => run.report.schema_version === 2 && run.report.admission === 'eligible' && run.report.evidence_coverage === 'limited').length,
        accepted_complete_evidence_count: runs.filter(run => run.report.schema_version === 2 && run.report.admission === 'eligible' && run.report.evidence_coverage === 'complete').length,
        historical_eligible_trial_count: runs.filter(run => run.report.schema_version === 1 && run.report.admission === 'eligible').length };
}
const label = (value: string) => value.replaceAll('_', ' ');
function badge(value: string, kind = 'neutral'): string { return `<span class="badge ${h(kind)}">${h(label(value))}</span>`; }
function validation(input: PublicSiteInput): void {
    assertRecord('project', input.project);
    validateToolchainPin(input.toolchain);
    if (!Number.isFinite(Date.parse(input.generated_at)))
        fail('PUBLICATION_DATE', 'Publication needs a valid generated time.');
    const ids = new Set<string>();
    for (const entry of input.tasks) {
        assertRecord('task', entry.definition);
        if (sha256Bytes(entry.seed) !== entry.definition.seed.sha256)
            fail('PUBLICATION_SEED', 'Published seed bytes do not match the task definition.');
        const key = `${entry.definition.id}@${entry.definition.revision}`;
        if (ids.has(key))
            fail('PUBLICATION_DUPLICATE', 'A task revision is duplicated.');
        ids.add(key);
        if (entry.recommendation !== undefined && (typeof entry.recommendation !== 'string' || entry.recommendation.length > 2000))
            fail('PUBLICATION_RECOMMENDATION', 'Task recommendations must be bounded text.');
        if (entry.setup_minutes !== undefined && (!Number.isSafeInteger(entry.setup_minutes) || entry.setup_minutes < 0))
            fail('PUBLICATION_ESTIMATE', 'Setup estimates must be nonnegative minutes.');
    }
    ids.clear();
    for (const run of input.runs) {
        for (const [kind, record] of [['submission', run.submission], ['task', run.task], ['validation-report', run.report], ['acceptance-receipt', run.receipt]] as const)
            assertRecord(kind, record);
        const s = run.submission, r = run.receipt, v = run.report;
        if (ids.has(s.run_id))
            fail('PUBLICATION_DUPLICATE', 'A trial appears twice; resolve superseded receipts before publication.');
        ids.add(s.run_id);
        if (s.project_id !== input.project.id || r.run_id !== s.run_id || v.run_id !== s.run_id || recordDigest(s) !== r.submission_sha256 || recordDigest(v) !== r.report_sha256 || v.submission_sha256 !== r.submission_sha256 || v.head_sha !== r.head_sha || v.base_sha !== r.validated_base_sha || v.repository_id !== r.repository_id || v.pr_number !== r.pr_number || v.rules_sha256 !== r.rules_sha256 || v.task_definition_sha256 !== r.task_definition_sha256 || s.task_definition_sha256 !== recordDigest(run.task) || r.task_definition_sha256 !== recordDigest(run.task) || s.condition_id !== run.task.condition.id)
            fail('PUBLICATION_BINDING', 'The public record is not bound to its task, report and acceptance receipt.');
        if (v.schema_version === 2 && v.evidence_policy !== evidencePolicy(run.task))
            fail('PUBLICATION_EVIDENCE_BINDING', 'The report evidence policy differs from the immutable task.');
        if (r.schema_version === 2 && (v.schema_version !== 2 || r.evidence_policy !== v.evidence_policy || r.evidence_coverage !== v.evidence_coverage || canonicalJson(r.limitations) !== canonicalJson(v.limitations)))
            fail('PUBLICATION_EVIDENCE_BINDING', 'Receipt evidence labels must agree with the bound validation report.');
        if (r.schema_version === 1 && v.schema_version !== 1)
            fail('PUBLICATION_EVIDENCE_BINDING', 'V2 validation needs a V2 receipt.');
        const artifactIds = new Set(s.artifacts.map(a => a.id)), evaluationIds = new Set<string>();
        if (run.unverified_evaluations?.some(entry => entry.reason !== 'proof_unavailable'))
            fail('EVALUATION_BINDING', 'An unverified evaluation needs its explicit verification state.');
        for (const evaluation of [...run.evaluations, ...(run.unverified_evaluations ?? []).map(entry => entry.record)]) {
            assertRecord('evaluation', evaluation);
            if (evaluationIds.has(evaluation.id))
                fail('EVALUATION_DUPLICATE', 'An evaluation is listed more than once.');
            evaluationIds.add(evaluation.id);
            if (evaluation.run_id !== s.run_id || !r.canonical_artifacts.some(a => a.sha256 === evaluation.artifact_sha256) || evaluation.findings.some(finding => finding.artifact_sha256 !== null && !r.canonical_artifacts.some(a => a.sha256 === finding.artifact_sha256)))
                fail('EVALUATION_BINDING', 'An evaluation refers to another run or artifact.');
        }
        if (run.downloads.length !== s.artifacts.length)
            fail('DOWNLOAD_BINDING', 'Every accepted artifact needs an availability record.');
        const downloaded = new Set<string>();
        for (const download of run.downloads) {
            const original = s.artifacts.find(a => a.id === download.artifact_id), canonical = r.canonical_artifacts.find(a => a.artifact_id === download.artifact_id);
            if (!original || !canonical || downloaded.has(download.artifact_id) || download.name !== original.name || download.media_type !== original.media_type || download.sha256 !== canonical.sha256 || download.size_bytes !== canonical.size_bytes || download.parts.length !== canonical.parts.length)
                fail('DOWNLOAD_BINDING', 'A download is not bound to canonical accepted bytes.');
            downloaded.add(download.artifact_id);
            for (const part of download.parts) {
                const expected = canonical.parts.find(p => p.index === part.index);
                if (!expected || expected.sha256 !== part.sha256 || expected.size_bytes !== part.size_bytes)
                    fail('DOWNLOAD_BINDING', 'A download part differs from its accepted identity.');
                if (part.url !== null)
                    safeDownloadUrl(part.url);
            }
            if (download.availability === 'available' && download.parts.some(p => p.url === null))
                fail('DOWNLOAD_BINDING', 'Available downloads need every canonical part.');
        }
        const mediaPaths = new Set<string>();
        for (const media of run.media) {
            const artifact = s.artifacts.find(a => a.id === media.artifact_id);
            const derived = media.derivation;
            if (artifact?.media_type === 'image/svg+xml' && !derived)
                fail('MEDIA_BINDING', 'An SVG can be shown only as a kit-rendered PNG preview.');
            if (derived && (derived.kind !== 'svg-to-png' || derived.renderer !== 'resvg-wasm-2.6.2' || artifact?.media_type !== 'image/svg+xml' || artifact.sha256 !== derived.source_sha256 || media.kind !== 'image' || !media.path.endsWith('.png') ||
                !Number.isSafeInteger(derived.width) || !Number.isSafeInteger(derived.height) || derived.width < 1 || derived.height < 1 || derived.width > SVG_LIMITS.preview_dimension || derived.height > SVG_LIMITS.preview_dimension))
                fail('MEDIA_BINDING', 'Derived PNG previews must identify their accepted SVG source and bounded rendering.');
            if (!artifactIds.has(media.artifact_id) || (!derived && artifact?.sha256 !== media.sha256) || !/^media\/[a-f0-9]{64}\.(png|jpg|webp|mp4|webm)$/.test(media.path) || media.path.slice(6, 70) !== media.sha256 || mediaPaths.has(`${media.path}:${media.placement}:${media.artifact_id}`) || !['image', 'video'].includes(media.kind) || (media.kind === 'image' ? !/\.(png|jpg|webp)$/.test(media.path) : !/\.(mp4|webm)$/.test(media.path)) || !['result', 'before', 'after'].includes(media.placement) || typeof media.caption !== 'string' || media.caption.length > 2000)
                fail('MEDIA_BINDING', 'A published preview must identify a selected accepted artifact.');
            mediaPaths.add(`${media.path}:${media.placement}:${media.artifact_id}`);
        }
    }
    const references = new Set<string>();
    for (const entry of input.references) {
        assertRecord('reference-entry', entry);
        if (references.has(entry.id))
            fail('PUBLICATION_DUPLICATE', 'A reference entry appears twice.');
        references.add(entry.id);
        for (const download of input.reference_downloads?.[entry.id] ?? []) {
            const original = entry.artifact_refs.find(a => a.id === download.artifact_id);
            if (!original || original.sha256 !== download.sha256 || original.size_bytes !== download.size_bytes || original.parts.length !== download.parts.length)
                fail('REFERENCE_DOWNLOAD', 'Reference download identity differs.');
            for (const part of download.parts) {
                const expected = original.parts.find(p => p.index === part.index);
                if (!expected || expected.sha256 !== part.sha256 || expected.size_bytes !== part.size_bytes)
                    fail('REFERENCE_DOWNLOAD', 'Reference part identity differs.');
                if (part.url)
                    safeDownloadUrl(part.url);
            }
        }
    }
}
function frame(input: PublicSiteInput, title: string, body: string, detail = false): string { const root = detail ? '../' : ''; return `<!doctype html>\n<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'self'; script-src 'self'; img-src 'self'; media-src 'self'; connect-src 'none'; base-uri 'none'; form-action 'none'; object-src 'none'"><meta name="referrer" content="no-referrer"><title>${h(title)} · ${h(input.project.publication.site_title)}</title><link rel="stylesheet" href="${root}styles.css"><script src="${root}site.js" defer></script></head><body><a class="skip" href="#main">Skip to content</a><header class="masthead"><a class="wordmark" href="${root}index.html"><span class="mark" aria-hidden="true">↗</span>${h(input.project.publication.site_title)}</a><nav aria-label="Main"><a href="${root}index.html#tasks">Contribute</a><a href="${root}index.html#results">Trials</a><a href="${root}index.html#references">References</a></nav></header><main id="main">${body}</main><footer><span>Built together. Every trial keeps its own record.</span><a href="${root}results.json">Download results JSON</a><span>Updated ${h(input.generated_at.slice(0, 10))}</span></footer></body></html>\n`; }
function taskCard(entry: PublicTask, index: number, input: PublicSiteInput): string { const t = entry.definition; return `<article class="task-card"><div class="eyebrow"><span>0${index + 1} / ${h(t.kind)}</span>${badge(t.condition.hardware.length ? 'Hardware required' : 'No hardware required')}</div><h3>${h(t.title)}</h3><p class="muted">${h(t.id)} · ${h(t.revision)}</p><p class="condition">${h(t.condition.id)}</p>${t.improvement ? `<p>Improve <strong>${h(t.improvement.target_id)}</strong>. Compare with the approved reference and keep changes within this target’s scope.</p>` : '<p>Run one complete attempt with your chosen supported model. Useful evidence includes attempts that fail.</p>'}<dl class="requirements"><div><dt>Evidence policy</dt><dd>${h(t.extensions?.evidence_policy === 'reviewed' ? 'Creator reviewed; limited evidence permitted' : 'Strict; complete required evidence')}</dd></div><div><dt>Environment</dt><dd>${h(participationPolicy(t)?.platforms === 'any' ? 'Any platform passing required checks' : t.prerequisites.platforms.map(p => `${p.os} ${p.arch}`).join(', '))}</dd></div><div><dt>Free disk</dt><dd>${h(formatBytes(t.prerequisites.disk_reserve_bytes))} <small>${t.prerequisites.disk_measurement === 'measured' ? 'measured reserve' : 'engineering allowance'}</small></dd></div><div><dt>Downloads</dt><dd>${h(formatBytes(t.prerequisites.input_download_bytes))}</dd></div><div><dt>Hardware</dt><dd>${h(t.condition.hardware.join(', ') || 'None required by this condition')}</dd></div>${entry.setup_minutes !== undefined ? `<div><dt>Setup estimate</dt><dd>${entry.setup_minutes} minutes; varies by machine</dd></div>` : ''}</dl>${entry.recommendation ? `<p class="recommendation">${h(entry.recommendation)}</p>` : ''}${t.prerequisites.human_steps.length ? `<details><summary>Account and setup steps</summary><ul>${t.prerequisites.human_steps.map(step => `<li>${h(step)}</li>`).join('')}</ul></details>` : ''}<details><summary>Read the exact seed</summary><pre>${h(entry.seed)}</pre></details><textarea class="copy-source" id="task-${index}" readonly aria-label="Joining prompt for ${h(t.title)}">${h(createJoinPrompt(input.project, input.toolchain, t))}</textarea><button class="button secondary copy-button" data-copy="task-${index}">Copy this task’s joining prompt <span aria-hidden="true">↗</span></button></article>`; }
function mediaHtml(media: PublishedMedia[], detail = false): string { const root = detail ? '../' : ''; if (!media.length)
    return '<div class="preview-empty"><span aria-hidden="true">◌</span><p>Preview not published</p></div>'; return `<div class="previews">${media.map(m => `<figure>${m.kind === 'image' ? `<img src="${root}${h(m.path)}" alt="${h(m.caption)}" loading="lazy">` : `<video src="${root}${h(m.path)}" controls preload="none" aria-label="${h(m.caption)}"></video>`}<figcaption><span>${h(label(m.placement))}</span> ${h(m.caption)}${m.derivation ? '<small>Kit-rendered preview · SVG converted offline to PNG</small>' : ''}</figcaption></figure>`).join('')}</div>`; }
function decision(run: PublicRun): string { return [...run.evaluations].filter(e => e.creator_decision !== 'pending').sort((a, b) => a.evaluated_at.localeCompare(b.evaluated_at) || a.id.localeCompare(b.id)).at(-1)?.creator_decision ?? run.receipt.creator_decision; }
function unverifiedHistory(run: PublicRun): string { return (run.unverified_evaluations ?? []).map(entry => `<aside class="audit-note"><h3>${entry.record.creator_decision === 'adopted' ? 'Adoption verification unavailable' : 'Evaluation verification unavailable'}</h3><p>Evaluation ${h(entry.record.id)} records a claim of ${h(label(entry.record.creator_decision))}. Its proof could not currently be retrieved. This unverified history does not establish adoption, quality or device findings.</p></aside>`).join(''); }
function setupLabel(run: PublicRun): string {
    const p = run.submission.execution_declaration.extensions?.participation;
    const value = p && typeof p === 'object' && !Array.isArray(p) && p.setup;
    return value === 'existing' || value === 'dedicated' ? value : 'legacy setup unspecified';
}
function recordingLabel(run: PublicRun): string {
    const s = run.submission, desktop = s.extensions?.desktop;
    const evidence = desktop && typeof desktop === 'object' && !Array.isArray(desktop) && typeof desktop.evidence === 'string' ? desktop.evidence : '';
    return [setupLabel(run), s.harness.surface, evidence].filter(Boolean).join(' · ');
}
function usageDetails(run: PublicRun): string {
    const usage = run.submission.extensions?.usage;
    if (!usage || typeof usage !== 'object' || Array.isArray(usage)) return '';
    const names = (v: unknown) => Array.isArray(v) ? v.filter(x => typeof x === 'string').join(', ') : '';
    return `<p>Observed usage (${h(String(usage.coverage))}) · Tools ${h(names(usage.tools_used) || 'unobserved')} · Skills ${h(names(usage.skills_used) || 'unobserved')}</p>`;
}
function contributorPath(login: string): string { return `contributors/${sha256Bytes(login.toLowerCase())}.html`; }
function contributorLink(run: PublicRun, root = ''): string {
    return `<a href="${root}${contributorPath(run.submission.contributor)}">${h(run.submission.contributor)}</a>`;
}
function trialRow(run: PublicRun, root = ''): string {
    const s = run.submission, model = s.configuration.observed.model.value ?? 'Unavailable', effort = s.configuration.observed.effort.value ?? 'Unavailable';
    return `<article class="trial-row trial-card" data-trial data-run="${h(s.run_id)}" data-setup="${h(setupLabel(run))}" data-task="${h(s.task_id)}" data-condition="${h(s.condition_id)}" data-client="${h(s.harness.client)}" data-model="${h(model)}" data-effort="${h(effort)}" data-admission="${h(run.report.admission)}" data-outcome="${h(s.outcome.status)}">
      <div class="trial-main"><span class="eyebrow">${h(s.task_id)} / ${h(s.task_revision)}</span><h3><a href="${root}runs/${h(s.run_id)}.html">${h(run.task.title)} <span aria-hidden="true">↗</span></a></h3>
      <p class="muted">${h(s.condition_id)} · ${h(recordingLabel(run))} · ${h(s.started_at.slice(0, 10))}</p>
      <p class="credit">Contributed by <strong>${contributorLink(run, root)}</strong></p>
      ${run.receipt.supersedes ? '<p class="audit-note">Updated evidence finding; historical record preserved.</p>' : ''}
      ${mediaHtml([run.media.find(m => m.placement === 'result' || m.placement === 'after') ?? run.media[0]].filter((m): m is PublishedMedia => m !== undefined), Boolean(root))}</div>
      <dl class="card-facts"><div><dt>Client</dt><dd>${h(s.harness.client)}</dd></div><div><dt>Observed model</dt><dd>${h(model)}</dd></div><div><dt>Observed effort</dt><dd>${h(effort)}</dd></div></dl>
      <div><span class="field-label">Evidence admission</span>${badge(evidenceLabel(run), run.report.admission === 'eligible' && !(run.report.schema_version === 2 && run.report.evidence_coverage === 'limited') ? 'positive' : 'warning')}<span class="field-label second">Task outcome</span>${badge(s.outcome.status, s.outcome.status === 'produced' ? 'neutral' : 'warning')}</div>
      <div><span class="field-label">Creator decision</span>${badge(decision(run))}<small>${run.evaluations.length ? `${run.evaluations.length} recorded evaluation${run.evaluations.length === 1 ? '' : 's'}` : run.unverified_evaluations?.length ? 'Recorded evaluation awaits verification' : 'Evaluation not yet recorded'}</small>${run.unverified_evaluations?.length ? '<small>Evaluation verification unavailable</small>' : ''}<small>${run.downloads.some(d => d.availability === 'unavailable') ? 'Some downloads unavailable' : 'Canonical artifacts retained'}</small></div>
      <label class="compare-choice"><input type="checkbox" data-compare-select="${h(s.run_id)}" aria-label="Select trial ${h(s.run_id)} for comparison"> Compare this trial</label>
    </article>`;
}
function groupedTrials(runs: PublicRun[], root = ''): string {
    const groups = new Map<string, PublicRun[]>();
    for (const run of runs) { const id = run.submission.task_id; groups.set(id, [...(groups.get(id) ?? []), run]); }
    return [...groups].map(([id, group]) => `<section class="task-trials" data-task-group="${h(id)}"><h3>${h(group[0]!.task.title)}</h3><p class="muted">${h(id)} · Each card retains its revision and conditions.</p><div class="trial-grid">${group.map(run => trialRow(run, root)).join('')}</div></section>`).join('');
}
function comparisonControls(): string {
    return `<div class="comparison-controls"><p id="selection-count" role="status" aria-live="polite">Select at least two trials to compare.</p><button class="button" id="compare-selected" disabled>Compare selected trials</button><button class="reset-button" id="clear-selection" type="button">Clear selection</button></div>
    <section id="comparison" class="section" hidden aria-labelledby="comparison-heading"><h2 id="comparison-heading" tabindex="-1">Selected trials</h2><p class="muted">Compare the recorded conditions and evidence as well as the output.</p><div class="comparison-grid" id="comparison-cards" tabindex="0" aria-label="Selected trials side by side"></div></section>`;
}
function contributorPage(input: PublicSiteInput, runs: PublicRun[]): string {
    const login = runs[0]!.submission.contributor;
    return frame(input, `Contributions by ${login}`, `<div class="back"><a href="../index.html#results">← All recorded trials</a></div><section class="run-hero"><p class="eyebrow">Contributor</p><h1>${h(login)}</h1><p>${runs.length} accepted trial${runs.length === 1 ? '' : 's'} across ${new Set(runs.map(run => run.submission.task_id)).size} task${new Set(runs.map(run => run.submission.task_id)).size === 1 ? '' : 's'}.</p><p class="muted">Built from accepted public records. Evidence acceptance is separate from output quality.</p></section>${comparisonControls()}${groupedTrials(runs, '../')}`, true);
}
function filters(runs: PublicRun[]): string { const fields: [
    string,
    string,
    (r: PublicRun) => string
][] = [['setup', 'Setup', setupLabel], ['task', 'Task', r => r.submission.task_id], ['condition', 'Condition', r => r.submission.condition_id], ['client', 'Client', r => r.submission.harness.client], ['model', 'Observed model', r => r.submission.configuration.observed.model.value ?? 'Unavailable'], ['effort', 'Observed effort', r => r.submission.configuration.observed.effort.value ?? 'Unavailable'], ['outcome', 'Outcome', r => r.submission.outcome.status], ['admission', 'Evidence', r => r.report.admission]]; return `<form class="filters" aria-label="Filter recorded trials">${fields.map(([key, name, value]) => `<label>${name}<select data-filter="${key}" aria-label="${name}"><option value="">All</option>${[...new Set(runs.map(value))].sort().map(v => `<option value="${h(v)}">${h(label(v))}</option>`).join('')}</select></label>`).join('')}<button type="reset" class="reset-button">Reset filters</button></form>`; }
function findings(title: string, checks: CheckResult[], evaluation?: EvaluationV1): string { return `<section class="findings"><h3>${h(title)}</h3>${evaluation ? `<p class="muted">${h(evaluation.reviewer)} · ${h(evaluation.evaluated_at.slice(0, 10))} · ${h(label(evaluation.blindness))}</p>` : ''}${checks.length ? `<ul>${checks.map(c => `<li>${badge(c.status, c.status === 'pass' ? 'positive' : c.status === 'fail' ? 'warning' : 'neutral')}<div><strong>${h(c.id)}</strong><p>${h(c.message)}</p><small>${h(c.actor)} · ${h(c.revision)}</small></div></li>`).join('')}</ul>` : '<p>Not yet recorded.</p>'}</section>`; }
function runPage(input: PublicSiteInput, run: PublicRun): string { const s = run.submission, hasApk = run.task.deliverables.some(d => d.media_type === 'application/vnd.android.package-archive'), deviceIds = new Set(run.task.checks.filter(c => c.stage === 'device' || c.stage === 'human').map(c => c.id)); const deviceFindings = run.evaluations.flatMap(e => e.findings.filter(f => deviceIds.has(f.id))); const body = `<div class="back"><a href="../index.html#results">← All recorded trials</a></div><section class="run-hero"><p class="eyebrow">Recorded trial · ${h(s.task_revision)}</p><h1>${h(run.task.title)}</h1><p class="lede">${h(s.condition_id)} · ${h(recordingLabel(run))}. Contributed by <strong>${contributorLink(run, '../')}</strong>.</p>${usageDetails(run)}<div class="status-strip"><div><span>Evidence admission</span>${badge(evidenceLabel(run), run.report.admission === 'eligible' && !(run.report.schema_version === 2 && run.report.evidence_coverage === 'limited') ? 'positive' : 'warning')}</div><div><span>Task outcome</span>${badge(s.outcome.status, s.outcome.status === 'produced' ? 'neutral' : 'warning')}</div><div><span>Creator decision</span>${badge(decision(run))}</div><div><span>Hardware condition</span><strong>${h(run.task.condition.hardware.join(', ') || 'No hardware required')}</strong></div></div></section>${mediaHtml(run.media, true)}${evidenceDetails(run)}${run.receipt.supersedes ? `<p class="audit-note">This receipt supersedes ${h(run.receipt.supersedes)}. The current evidence finding is ${h(label(run.report.admission))}; the original trial, historical creator decision and canonical files remain recorded.</p>` : ''}${s.improvement ? `<section class="section"><p class="eyebrow">Improvement proposal</p><h2>${h(s.improvement.target_id)}</h2><p>${h(s.improvement.summary)}</p><p>${decision(run) === 'adopted' ? 'The creator recorded integration at the source commit shown in the evaluation.' : 'Candidate preserved for review. Acceptance does not change the project’s source.'}</p></section>` : ''}<section class="section detail-grid"><div><h2>The recorded conditions</h2><dl class="facts"><div><dt>Requested model</dt><dd>${h(s.configuration.requested.model)}</dd></div><div><dt>Observed model</dt><dd>${h(s.configuration.observed.model.value ?? 'Unavailable')} <small>${h(s.configuration.observed.model.source)}</small></dd></div><div><dt>Requested effort</dt><dd>${h(s.configuration.requested.effort ?? 'Not specified')}</dd></div><div><dt>Observed effort</dt><dd>${h(s.configuration.observed.effort.value ?? 'Unavailable')} <small>${h(s.configuration.observed.effort.source)}</small></dd></div><div><dt>Client</dt><dd>${h(s.harness.client)} ${h(s.harness.client_version)}</dd></div><div><dt>Declared limit</dt><dd>${s.execution_declaration.limit.kind === 'none' ? 'No imposed wall-time ceiling' : `${s.execution_declaration.limit.seconds} seconds, including permitted downtime`}</dd></div><div><dt>Continuation</dt><dd>${h(label(s.execution_declaration.continuation_policy))}</dd></div><div><dt>Terminal reason</dt><dd>${h(label(s.outcome.terminal_reason))}</dd></div><div><dt>Run ID</dt><dd class="mono">${h(s.run_id)}</dd></div></dl></div><div>${findings(hasApk ? 'Device and playtest findings' : 'Task verification findings', deviceFindings)}<p class="small-note">${hasApk ? 'A file hash, build, or desktop test does not establish headset comfort or two-player success.' : 'Evidence acceptance does not establish output quality or completion of the task’s substantive checks.'}</p></div></section><section class="section"><h2>Outcome notes</h2>${s.outcome.missing_deliverables.length ? `<ul>${s.outcome.missing_deliverables.map(m => `<li>${h(m.role)}: ${h(label(m.reason))}</li>`).join('')}</ul>` : '<p>No missing task deliverables were declared.</p>'}${s.outcome.observed_violations.length ? `<h3>Recorded task violations</h3><ul>${s.outcome.observed_violations.map(v => `<li>${h(v)}</li>`).join('')}</ul>` : ''}</section><section class="section"><h2>Original accepted files</h2><p class="muted">These links use creator-owned copies. Availability is separate from the historical trial outcome.</p>${run.downloads.length ? run.downloads.map(d => `<article class="download"><div><h3>${h(d.name)}</h3><p>${h(formatBytes(d.size_bytes))} · ${h(d.media_type)} · ${h(d.availability)}</p><code>${h(d.sha256)}</code></div><div>${d.parts.map(p => p.url ? `<a href="${h(safeDownloadUrl(p.url))}" rel="noreferrer">Download ${d.parts.length > 1 ? `part ${p.index + 1}` : 'file'} <span aria-hidden="true">↓</span></a>` : `<span>Part ${p.index + 1} unavailable</span>`).join('')}</div></article>`).join('') : '<p>No task deliverable was produced. The accepted record retains its available evidence and disclosed limitations.</p>'}<p class="small-note">For split files, use the kit’s download command to reassemble and verify the complete SHA-256 before opening them.</p></section><section class="section"><h2>Evaluation, separately recorded</h2>${unverifiedHistory(run)}${run.evaluations.length ? run.evaluations.map(e => `${findings(`Evaluation ${e.id}`, e.findings, e)}${e.adoption ? `<p>Adopted in ${h(e.adoption.repository)} at <code>${h(e.adoption.commit)}</code>.</p>` : ''}`).join('') : '<p>No verified creator evaluation is currently available.</p>'}</section><section class="section">${findings('Evidence checks', run.report.checks)}${run.report.evidence_gaps.length ? `<ul>${run.report.evidence_gaps.map(g => `<li>${h(g)}</li>`).join('')}</ul>` : ''}<p class="small-note">Native traces and the receipt are evidence and creator assertions, not provider attestation. ${hasApk ? 'Public provenance is not confidential; use an offline player packet for assisted blind evaluation.' : 'Public provenance may reveal the model. Record whether the evaluator knew its identity.'}</p></section>`; return frame(input, run.task.title, body, true); }
/** Pure rendering of already inspected records. Public publication uses publishSite's API verification. */
export function renderSite(input: PublicSiteInput): RenderedSite {
    validation(input);
    const primary = input.tasks.find(t => 'tasks/' + t.definition.id + '/' + t.definition.revision + '/task.json' === input.project.tasks[0])?.definition;
    const prompt = createJoinPrompt(input.project, input.toolchain, primary?.extensions?.participation ? primary : undefined);
    const body = `<section class="hero"><div class="hero-copy"><p class="eyebrow">An open invitation to make something useful</p><h1>${h(input.project.title)}</h1><p class="lede">${h(input.project.description)}</p><a href="#join" class="button">Contribute with your agent <span aria-hidden="true">↗</span></a><p class="hero-note">Your account. One full attempt. A shared contribution.</p></div><aside class="field-note"><span class="note-number" aria-hidden="true">01—∞</span><h2>Spare AI time.<br>Shared progress.</h2><p>Pick a task, bring your agent, and add what it discovers. Thoughtful work helps. Honest failures do, too.</p><div class="stats"><div><strong>${input.runs.length}</strong><span>recorded trials</span></div><div><strong>${input.runs.filter(r => r.report.admission === 'eligible').length}</strong><span>eligible contributions</span><small>${evidenceCounts(input.runs).accepted_limited_evidence_count} with limited evidence</small></div><div><strong>${input.tasks.length}</strong><span>task revisions</span></div></div></aside></section><section id="join" class="section join-section"><div><p class="eyebrow">Start with one message</p><h2>Your agent handles<br>the technical steps.</h2><p>Copy this prompt into your agent. It checks your setup, helps you choose a task and explains any access it needs before work begins.</p><ol class="steps"><li>Choose a task and supported model.</li><li>Run one complete, recorded attempt.</li><li>Review the export and submit your contribution.</li></ol></div><div class="join-box"><label for="join-prompt">Your joining prompt</label><textarea id="join-prompt" readonly>${h(prompt)}</textarea><button class="button copy-button" data-copy="join-prompt">Copy joining prompt <span aria-hidden="true">↗</span></button><p class="small-note">Uses your existing subscription. No shared credentials, automatic purchases, or silent API-billing fallback.</p></div></section><section id="tasks" class="section"><div class="section-heading"><div><p class="eyebrow">Find your next contribution</p><h2>Pick one full attempt.</h2></div><p>Each condition is separate. Choose the setup you can actually provide.</p></div><div class="task-grid">${input.tasks.map((t, i) => taskCard(t, i, input)).join('')}</div></section><section id="results" class="section"><div class="section-heading"><div><p class="eyebrow">The shared record</p><h2>Results, including<br>the rough ones.</h2></div><p>Evidence quality and task quality are different. Repeat trials stay visible; there is no best-only replacement.</p></div>${filters(input.runs)}<p id="result-count" class="result-count" role="status" aria-live="polite">${input.runs.length} recorded trial${input.runs.length === 1 ? '' : 's'}</p>${comparisonControls()}<div id="trials">${groupedTrials(input.runs)}</div><p id="empty-results" ${input.runs.length ? 'hidden' : ''}>${input.runs.length ? 'No trials match these filters.' : 'No accepted trials yet. Your attempt could be the first.'}</p></section><section id="references" class="section"><div class="section-heading"><div><p class="eyebrow">Context, with its limits intact</p><h2>Earlier reference work.</h2></div><p>These entries lack full new-trial evidence. They do not count as evidence-checked trials and are kept out of fresh scored sessions.</p></div>${input.references.length ? `<div class="reference-grid">${input.references.map(r => `<article><span class="badge warning">Legacy reference · uncertified</span><h3>${h(r.task_label)}</h3><p>${h(r.source_description)}</p><p class="muted">Imported by ${h(r.imported_by)} · ${h(r.imported_at.slice(0, 10))}</p><ul>${r.evidence_limits.map(limit => `<li>${h(limit)}</li>`).join('')}</ul>${(input.reference_downloads?.[r.id] ?? []).map(d => `<p>${h(d.name)} · ${h(d.availability)} ${d.parts.map(p => p.url ? `<a href="${h(safeDownloadUrl(p.url))}" rel="noreferrer">Download${d.parts.length > 1 ? ` part ${p.index + 1}` : ''}</a>` : '').join(' ')}</p>`).join('')}</article>`).join('')}</div>` : '<p>No reference entries published.</p>'}</section><p class="copy-status" id="copy-status" role="status" aria-live="polite"></p>`;
    const files = new Map<string, string>([['index.html', frame(input, input.project.title, body)], ['styles.css', SITE_CSS], ['site.js', SITE_JS], ['results.json', canonicalJson({ schema_version: 2, ...evidenceCounts(input.runs), project: input.project, generated_at: input.generated_at, recorded_trial_count: input.runs.length, eligible_trial_count: input.runs.filter(r => r.report.admission === 'eligible').length, reference_count: input.references.length, tasks: input.tasks.map(t => t.definition), runs: input.runs, references: input.references, reference_downloads: input.reference_downloads ?? {} })]]);
    for (const run of input.runs)
        files.set(`runs/${run.submission.run_id}.html`, runPage(input, run));
    const contributors = new Map<string, PublicRun[]>();
    for (const run of input.runs) {
        const key = run.submission.contributor.toLowerCase();
        contributors.set(key, [...(contributors.get(key) ?? []), run]);
    }
    for (const runs of contributors.values()) files.set(contributorPath(runs[0]!.submission.contributor), contributorPage(input, runs));
    return { files, accepted_runs: input.runs.length, eligible_runs: input.runs.filter(r => r.report.admission === 'eligible').length, reference_entries: input.references.length };
}
