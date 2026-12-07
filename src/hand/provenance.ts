import { createHash, randomUUID } from 'node:crypto';
import { lstat, mkdir, mkdtemp, realpath, rm, writeFile } from 'node:fs/promises';
import { dirname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import { tmpdir } from 'node:os';
import { assertSafeRelativePath, canonicalJson, parseJsonStrict } from '../contracts/index.js';
import { readBounded, resolveWithin } from '../shared/io.js';
import { handError, regularRoot, runTool, toolEnvironment, validateTool, type HandTool } from './process.js';

const MAX_RECORD = 16 * 1024 ** 2, MAX_FILE = 128 * 1024 ** 2, MAX_TOTAL = 1024 ** 3, MAX_FILES = 10_000;
const digest = (value: string | Buffer) => createHash('sha256').update(value).digest('hex');
const object = (value: unknown): value is Record<string, unknown> => value !== null && typeof value === 'object' && !Array.isArray(value);
const sha = (value: unknown) => typeof value === 'string' && /^[a-f0-9]{64}$/.test(value);
export interface SourceFile { path: string; tracked: boolean; index_object: string | null; mode: string | null; sha256: string | null; size_bytes: number | null; state: 'present' | 'missing' | 'unsupported'; matches_index: boolean | null }
export interface SourceChange { status: string; path: string; original_path: string | null }
export interface HandSourceObservation {
  schema_version: 1; kind: 'hand-source-observation'; observation_id: string; phase: 'initial' | 'final'; observed_at: string;
  repository: string; commit: string; tree: string; git_version: string; origin: { url: string | null; redacted: boolean };
  initial_observation_sha256: string | null; status: SourceChange[]; status_sha256: string;
  files: SourceFile[]; inventory_sha256: string; blockers: string[];
  local_editable_observation: true; proves_before_method_study: false;
}
export interface ObserveHandSourceOptions { repository: string; outputFile: string; phase: 'initial' | 'final'; initialObservationFile?: string; git?: HandTool }
export interface HandSourceVerification {
  schema_version: 1; status: 'consistent-observations' | 'changed' | 'incomplete' | 'invalid';
  initial_observation_present: boolean; same_observed_source: boolean; identical_inputs_proven: false; before_method_study_proven: false;
  initial_sha256: string | null; final_sha256: string | null; reasons: string[]; limitations: string[];
}
function inside(path: string, root: string) { const rel = relative(root, path); return rel === '' || rel !== '..' && !rel.startsWith(`..${sep}`) && !isAbsolute(rel); }
function safeOrigin(raw: string): { url: string | null; redacted: boolean } {
  const value = raw.trim(); if (!value) return { url: null, redacted: false };
  try {
    const url = new URL(value); if (!['https:', 'http:', 'ssh:', 'git:'].includes(url.protocol)) return { url: null, redacted: true };
    const redacted = Boolean(url.username || url.password || url.search || url.hash); url.username = ''; url.password = ''; url.search = ''; url.hash = '';
    return { url: url.href, redacted };
  } catch {
    const ssh = /^(?:[^\s@]+@)?([A-Za-z0-9.-]+):([A-Za-z0-9._/-]+)$/.exec(value);
    if (ssh && !ssh[2]!.includes('..')) return { url: `ssh://${ssh[1]}/${ssh[2]}`, redacted: value.includes('@') && !value.startsWith('git@') };
    return { url: null, redacted: true };
  }
}
function parseStatus(bytes: Buffer): SourceChange[] {
  const entries = bytes.toString('utf8').split('\0'); entries.pop(); const changes: SourceChange[] = [];
  for (let i = 0; i < entries.length; i++) {
    const entry = entries[i]!, status = entry.slice(0, 2), path = entry.slice(3).replace(/\/$/, '');
    if (entry[2] !== ' ' || !/^[ MTADRCU?!]{2}$/.test(status)) handError('HAND_GIT_STATUS', 'Git status could not be safely interpreted.');
    assertSafeRelativePath(path); let original: string | null = null;
    if (status.includes('R') || status.includes('C')) { original = entries[++i] ?? ''; assertSafeRelativePath(original); }
    changes.push({ status, path, original_path: original });
  }
  return changes;
}
async function readObservation(path: string): Promise<{ observation: HandSourceObservation; sha256: string }> {
  const bytes = await readBounded(path, MAX_RECORD), value = parseJsonStrict(bytes, { maxBytes: MAX_RECORD, maxNodes: 200_000, maxDepth: 12 });
  const exact = (v: Record<string, unknown>, keys: string[]) => Object.keys(v).sort().join('|') === keys.sort().join('|');
  if (!object(value) || !exact(value, ['schema_version','kind','observation_id','phase','observed_at','repository','commit','tree','git_version','origin','initial_observation_sha256','status','status_sha256','files','inventory_sha256','blockers','local_editable_observation','proves_before_method_study']) || value.schema_version !== 1 || value.kind !== 'hand-source-observation' || !['initial','final'].includes(String(value.phase)) || typeof value.observation_id !== 'string' || !/^[a-f0-9-]{36}$/.test(value.observation_id) || typeof value.observed_at !== 'string' || !Number.isFinite(Date.parse(value.observed_at)) || typeof value.repository !== 'string' || !isAbsolute(value.repository) || typeof value.commit !== 'string' || !/^(?:[a-f0-9]{40}|[a-f0-9]{64})$/.test(value.commit) || typeof value.tree !== 'string' || value.tree.length !== value.commit.length || !/^[a-f0-9]+$/.test(value.tree) || typeof value.git_version !== 'string' || !/^\d+\.\d+\.\d+[A-Za-z0-9.+-]*$/.test(value.git_version) || value.local_editable_observation !== true || value.proves_before_method_study !== false || !object(value.origin) || !exact(value.origin, ['url','redacted']) || typeof value.origin.redacted !== 'boolean' || value.origin.url !== null && typeof value.origin.url !== 'string' || value.initial_observation_sha256 !== null && !sha(value.initial_observation_sha256) || !Array.isArray(value.status) || !Array.isArray(value.files) || value.files.length > MAX_FILES || !Array.isArray(value.blockers) || value.blockers.some(b => typeof b !== 'string' || b.length > 1000) || value.blockers.length > MAX_FILES || !sha(value.status_sha256) || !sha(value.inventory_sha256)) handError('HAND_OBSERVATION_INVALID', 'The source observation is malformed or unsupported.');
  for (const change of value.status) {
    if (!object(change) || !exact(change, ['status','path','original_path']) || typeof change.status !== 'string' || !/^[ MTADRCU?!]{2}$/.test(change.status) || typeof change.path !== 'string' || change.original_path !== null && typeof change.original_path !== 'string') handError('HAND_OBSERVATION_INVALID', 'A source change is malformed.');
    assertSafeRelativePath(change.path); if (change.original_path !== null) assertSafeRelativePath(change.original_path);
  }
  const paths = new Set<string>();
  for (const file of value.files) {
    if (!object(file) || !exact(file, ['path','tracked','index_object','mode','sha256','size_bytes','state','matches_index']) || typeof file.path !== 'string' || typeof file.tracked !== 'boolean' || !['present','missing','unsupported'].includes(String(file.state)) || file.index_object !== null && (typeof file.index_object !== 'string' || !/^(?:[a-f0-9]{40}|[a-f0-9]{64})$/.test(file.index_object)) || file.mode !== null && typeof file.mode !== 'string' || file.matches_index !== null && typeof file.matches_index !== 'boolean' || file.sha256 !== null && !sha(file.sha256) || file.size_bytes !== null && (!Number.isSafeInteger(file.size_bytes) || Number(file.size_bytes) < 0 || Number(file.size_bytes) > MAX_FILE) || file.state === 'present' && (!sha(file.sha256) || file.size_bytes === null) || paths.has(file.path)) handError('HAND_OBSERVATION_INVALID', 'A source file measurement is malformed.');
    assertSafeRelativePath(file.path); paths.add(file.path);
  }
  if (digest(canonicalJson(value.status)) !== value.status_sha256 || digest(canonicalJson(value.files)) !== value.inventory_sha256 || value.phase === 'initial' && value.initial_observation_sha256 !== null) handError('HAND_OBSERVATION_INVALID', 'A source observation digest or initial link differs.');
  return { observation: value as unknown as HandSourceObservation, sha256: digest(bytes) };
}
/** Observe now; the caller's phase label cannot establish when the model studied source. No fetch/checkout/hooks/filters. */
export async function observeHandSource(options: ObserveHandSourceOptions): Promise<{ observation: HandSourceObservation; path: string; sha256: string }> {
  const repository = await regularRoot(options.repository), output = resolve(options.outputFile);
  if (!['initial', 'final'].includes(options.phase) || options.phase === 'initial' && options.initialObservationFile !== undefined || !isAbsolute(options.outputFile) || inside(output, repository) || await realpath(dirname(output)) !== dirname(output)) handError('HAND_OBSERVATION_PATH', 'Write a new observation outside the source checkout; only final observations may link an initial file.');
  const tool = options.git ? validateTool(options.git) : { executable: process.platform === 'win32' ? 'git.exe' : 'git' };
  // Resolve the default from PATH without shell execution, then all invocations use the resolved absolute file.
  if (!isAbsolute(tool.executable)) {
    const { delimiter } = await import('node:path'); let found: string | undefined;
    for (const path of (process.env.PATH ?? '').split(delimiter)) { if (!path || !isAbsolute(path)) continue; const candidate = join(path, tool.executable); try { const target = await realpath(candidate); if ((await lstat(target)).isFile()) { found = target; break; } } catch { /* try next explicit PATH directory */ } }
    if (!found) handError('HAND_GIT_UNAVAILABLE', 'Git is unavailable on the selected PATH.'); tool.executable = found;
  }
  const temporary = await mkdtemp(join(tmpdir(), 'contribute-hand-source-'));
  try {
    const hooks = join(temporary, 'hooks'), empty = join(temporary, 'empty-config'); await mkdir(hooks); await writeFile(empty, '', { flag: 'wx', mode: 0o600 });
    const env = { ...toolEnvironment(temporary), GIT_CONFIG_NOSYSTEM: '1', GIT_CONFIG_GLOBAL: empty, GIT_CONFIG_SYSTEM: empty, GIT_TERMINAL_PROMPT: '0', GIT_OPTIONAL_LOCKS: '0', GIT_NO_REPLACE_OBJECTS: '1' };
    const overrides = ['--no-pager', '--literal-pathspecs', '-c', `core.hooksPath=${hooks}`, '-c', 'core.fsmonitor=false', '-c', 'core.untrackedCache=false', '-c', 'submodule.recurse=false', '-c', `core.attributesFile=${empty}`];
    const git = async (args: string[], allowAbsent = false): Promise<Buffer> => { const result = await runTool(tool, [...overrides, ...args], { cwd: repository, env, timeoutMs: 15_000, captureBytes: 8 * 1024 ** 2 }); if (result.reason !== 'exited' || result.code !== 0 && !(allowAbsent && result.code === 1)) handError('HAND_GIT_FAILED', 'A bounded read-only Git observation failed. No raw Git output is published.'); return result.stdout; };
    const version = (await git(['--version'])).toString().match(/^git version (\d+\.\d+\.\d+[A-Za-z0-9.+-]*)/m)?.[1];
    if (!version || await realpath((await git(['rev-parse', '--show-toplevel'])).toString().trim()) !== repository) handError('HAND_GIT_ROOT', 'Select the actual root of a supported Git checkout.');
    const filterNames = (await git(['config', '--name-only', '--get-regexp', '^filter\\..*\\.(process|smudge|clean|required)$'], true)).toString().trim().split(/\r?\n/).filter(Boolean);
    for (const name of filterNames) { if (!/^filter\.[A-Za-z0-9_.-]+\.(process|smudge|clean|required)$/.test(name)) handError('HAND_GIT_FILTER', 'A source filter cannot be safely disabled.'); overrides.push('-c', `${name}=${name.endsWith('.required') ? 'false' : ''}`); }
    const identity = async () => { const commit = (await git(['rev-parse', '--verify', 'HEAD'])).toString().trim(), tree = (await git(['rev-parse', '--verify', 'HEAD^{tree}'])).toString().trim(); if (!/^(?:[a-f0-9]{40}|[a-f0-9]{64})$/.test(commit) || !/^[a-f0-9]+$/.test(tree) || tree.length !== commit.length) handError('HAND_GIT_IDENTITY', 'No valid committed source identity was observed.'); return { commit, tree }; };
    const before = await identity(), observedAt = new Date().toISOString();
    const statusArgs = ['status', '--porcelain=v1', '-z', '--untracked-files=all', '--ignored=matching', '--ignore-submodules=all'];
    const rawStatus = await git(statusArgs), status = parseStatus(rawStatus), indexed = await git(['ls-files', '--stage', '-z']), untracked = await git(['ls-files', '--others', '--exclude-standard', '-z']);
    const blockers: string[] = [], files: SourceFile[] = []; let total = 0;
    const fingerprint = (s: Awaited<ReturnType<typeof lstat>>) => `${s.dev}:${s.ino}:${s.size}:${s.mtimeMs}:${s.ctimeMs}`;
    const measured = new Map<string, string>();
    const measure = async (path: string, tracked: boolean, mode: string | null, index: string | null) => {
      assertSafeRelativePath(path); if (files.length >= MAX_FILES || files.some(f => f.path === path)) handError('HAND_SOURCE_LIMIT', 'The source inventory is too large or contains conflicting index entries.');
      const item: SourceFile = { path, tracked, mode, index_object: index, sha256: null, size_bytes: null, state: 'unsupported', matches_index: null };
      if (mode !== null && !['100644', '100755'].includes(mode)) blockers.push(`Unsupported tracked source type: ${path}`);
      else try {
        const source = await resolveWithin(repository, path), stat = await lstat(source); if (!stat.isFile()) throw new Error('not a file');
        total += stat.size; if (total > MAX_TOTAL) handError('HAND_SOURCE_LIMIT', 'The source observation exceeds its 1 GiB total byte ceiling.');
        const bytes = await readBounded(source, MAX_FILE);
        if (fingerprint(stat) !== fingerprint(await lstat(source))) handError('HAND_SOURCE_CHANGED', 'A measured source file changed during observation.');
        measured.set(path, fingerprint(stat)); item.sha256 = digest(bytes); item.size_bytes = bytes.length; item.state = 'present';
        if (index) item.matches_index = createHash(index.length === 64 ? 'sha256' : 'sha1').update(`blob ${bytes.length}\0`).update(bytes).digest('hex') === index;
      } catch (error) { if (['HAND_SOURCE_LIMIT', 'HAND_SOURCE_CHANGED', 'FILE_CHANGED'].includes((error as { code?: string }).code ?? '')) throw error; item.state = (error as NodeJS.ErrnoException).code === 'ENOENT' ? 'missing' : 'unsupported'; blockers.push(`Source path unavailable or unsafe: ${path}`); }
      files.push(item);
    };
    for (const line of indexed.toString().split('\0').filter(Boolean)) { const match = /^(\d{6}) ([a-f0-9]{40}|[a-f0-9]{64}) ([0-3])\t([\s\S]+)$/.exec(line); if (!match || match[3] !== '0') handError('HAND_GIT_INDEX', 'The source index contains unresolved or unsupported entries.'); await measure(match[4]!, true, match[1]!, match[2]!); }
    for (const path of untracked.toString().split('\0').filter(Boolean)) await measure(path, false, null, null);
    files.sort((a, b) => a.path.localeCompare(b.path));
    if (status.some(s => s.status === '!!')) blockers.push('Ignored paths exist and were not inventoried.');
    const after = await identity();
    if (canonicalJson(before) !== canonicalJson(after) || !(await git(statusArgs)).equals(rawStatus) || !(await git(['ls-files', '--stage', '-z'])).equals(indexed)) handError('HAND_SOURCE_CHANGED', 'The source changed during observation; record a new observation after it is stable.');
    for (const [path, expected] of measured) {
      let unchanged = false;
      try { unchanged = fingerprint(await lstat(await resolveWithin(repository, path))) === expected; } catch { /* disappearing or redirected source changed */ }
      if (!unchanged) handError('HAND_SOURCE_CHANGED', 'A measured source file changed before observation finished.');
    }
    const origin = safeOrigin((await git(['config', '--get', 'remote.origin.url'], true)).toString());
    const initial = options.initialObservationFile ? await readObservation(options.initialObservationFile) : null;
    if (initial && initial.observation.phase !== 'initial') handError('HAND_INITIAL_OBSERVATION', 'The prior source observation is not an initial observation.');
    const observation: HandSourceObservation = { schema_version: 1, kind: 'hand-source-observation', observation_id: randomUUID(), phase: options.phase, observed_at: observedAt, repository, ...before, git_version: version, origin, initial_observation_sha256: initial?.sha256 ?? null, status, status_sha256: digest(canonicalJson(status)), files, inventory_sha256: digest(canonicalJson(files)), blockers, local_editable_observation: true, proves_before_method_study: false };
    const encoded = canonicalJson(observation); if (Buffer.byteLength(encoded) > MAX_RECORD) handError('HAND_SOURCE_LIMIT', 'The source observation report exceeds its byte ceiling.');
    await writeFile(output, encoded, { flag: 'wx', mode: 0o600 }); return { observation, path: output, sha256: digest(encoded) };
  } finally { await rm(temporary, { recursive: true, force: true }); }
}
/** Compares measurements, never upgrades phase labels/local clocks into proof of prior model context. */
export async function verifyHandSourceProvenance(options: { initialObservationFile?: string; finalObservationFile: string }): Promise<HandSourceVerification> {
  const result: HandSourceVerification = { schema_version: 1, status: 'incomplete', initial_observation_present: false, same_observed_source: false, identical_inputs_proven: false, before_method_study_proven: false, initial_sha256: null, final_sha256: null, reasons: [], limitations: ['Local files, timestamps and phase labels are editable observations, not attestation.', 'Separate reviewed native-event timing is required to establish whether the initial observation preceded method study.', 'Matching observations do not exclude unobserved edits, different external references or different tool conditions.'] };
  try {
    const final = await readObservation(options.finalObservationFile); result.final_sha256 = final.sha256;
    if (final.observation.phase !== 'final') handError('HAND_OBSERVATION_PHASE', 'Expected a final source observation.');
    if (!options.initialObservationFile) { result.reasons.push('No separately captured initial source observation was supplied. A final HEAD cannot reconstruct earlier source.'); return result; }
    const initial = await readObservation(options.initialObservationFile); result.initial_sha256 = initial.sha256;
    if (initial.observation.phase !== 'initial' || final.observation.observation_id === initial.observation.observation_id || final.observation.initial_observation_sha256 !== initial.sha256 || Date.parse(initial.observation.observed_at) > Date.parse(final.observation.observed_at)) handError('HAND_OBSERVATION_BINDING', 'Initial/final phase, identity, time ordering or exact-file link differs.');
    result.initial_observation_present = true;
    const a = initial.observation, b = final.observation;
    if (a.repository !== b.repository || a.commit !== b.commit || a.tree !== b.tree || canonicalJson(a.origin) !== canonicalJson(b.origin) || a.inventory_sha256 !== b.inventory_sha256 || a.status_sha256 !== b.status_sha256) { result.status = 'changed'; result.reasons.push('Source identity, working bytes, checkout location, origin or status changed between observations.'); return result; }
    if (a.blockers.length || b.blockers.length || a.status.length || b.status.length || [...a.files, ...b.files].some(f => f.state !== 'present' || !f.tracked || f.matches_index !== true)) { result.reasons.push('Dirty, missing, ignored, unsupported or non-index source bytes prevent a clean-source consistency finding.'); return result; }
    result.status = 'consistent-observations'; result.same_observed_source = true; result.reasons.push('Both linked observations measured the same clean commit/tree and tracked source bytes; study timing remains unproven.'); return result;
  } catch { result.status = 'invalid'; result.reasons.push('An observation is missing, malformed, changed or incorrectly linked. Preserve the original evidence and review the discrepancy.'); return result; }
}
