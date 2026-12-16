import { createHash } from 'node:crypto';
import { open, readdir } from 'node:fs/promises';
import { basename, dirname, join, relative, resolve } from 'node:path';
import { clientHome, object } from '../clients/probe.js';
import { canonicalJson, parseJsonStrict } from '../contracts/index.js';
import type { EvidenceInventory, EvidenceSource } from '../core/client.js';
import { hashFile } from '../core/files.js';
import type { RunState } from '../core/types.js';
import { ContributeError } from '../shared/errors.js';
import { readBounded, resolveWithin } from '../shared/io.js';
import { desktopError, sessionPattern } from './evidence.js';
import type { CollectDesktopOptions } from './index.js';

/** Never search an account's other projects. An explicit locator must still be
 * the only root at that project path and match native folder, time and prompt. */
export async function findTranscript(run: RunState, options: CollectDesktopOptions) {
  const project = run.workspace.replace(/[^a-zA-Z0-9]/g, '-');
  const directory = options.transcript ? dirname(resolve(options.transcript)) : join(clientHome('claude-code'), 'projects', project);
  let files: string[];
  try { files = (await readdir(directory)).filter(name => name.endsWith('.jsonl') && sessionPattern.test(name.slice(0, -6))); }
  catch { throw new ContributeError('DESKTOP_TRANSCRIPT_MISSING', 'No readable project folder for this trial was found.', 6, 'Finish the fresh Code tab session in the prepared folder. If the app uses another project location, supply its exact --transcript path.'); }
  if (files.length === 0) throw new ContributeError('DESKTOP_TRANSCRIPT_MISSING', 'No native transcript is available for this trial.', 6, 'Preserve the local output and disclose limited evidence.');
  const file = files[0], id = file?.slice(0, -6);
  if (!file || !id || files.length !== 1 || (options.sessionId !== undefined && id !== options.sessionId) ||
      (options.transcript !== undefined && basename(options.transcript) !== file))
    desktopError('The prepared folder must have exactly one matching native session. No newest-session or user-selected tie breaking is allowed.');
  return { id, path: await resolveWithin(directory, file) };
}

export async function captureHooks(run: RunState, stage?: string): Promise<EvidenceSource | null> {
  let directory: string, files: string[];
  try { directory = await resolveWithin(run.run_directory, 'private/hooks/segment-1'); files = (await readdir(directory)).sort(); }
  catch (error) { if (run.task.extensions?.evidence_policy === 'reviewed' && (error as NodeJS.ErrnoException).code === 'ENOENT') return null; throw error; }
  if (!files.length) return null;
  if (!files.includes('.sequence.json')) desktopError('The app hook sequence journal is missing.');
  const state = object(parseJsonStrict(await readBounded(await resolveWithin(directory, '.sequence.json'), 4096)));
  const records = files.filter(name => /^\d{12}-[a-f0-9-]+\.json$/.test(name));
  if (files.length !== records.length + 1 || !records.length || state.next !== records.length || records.length > 100_000)
    desktopError('A trial hook is still writing, failed or recorded a sequence gap.');
  const path = stage ? join(stage, 'hooks.ndjson') : '';
  const output = stage ? await open(path, 'wx', 0o600) : null;
  const digest = createHash('sha256');
  let bytes = 0;
  try {
    for (const [index, name] of records.entries()) {
      const data = await readBounded(await resolveWithin(directory, name), run.limits.ndjson_line_bytes);
      bytes += data.length;
      if (bytes > run.limits.native_export_bytes || Number(name.slice(0, 12)) !== index || data.indexOf(10) !== data.length - 1)
        desktopError('The private app hook records are incomplete or exceed the capture limit.');
      digest.update(data);
      await output?.writeFile(data);
    }
    await output?.sync();
  } finally { await output?.close(); }
  if (bytes !== state.total_bytes || canonicalJson(files) !== canonicalJson((await readdir(directory)).sort()))
    desktopError('The app hook capture changed before collection completed.');
  return { id: 'hooks', artifact_id: 'hooks', path, format: 'claude-code:hooks', complete: true, sha256: digest.digest('hex') };
}

// Recheck the exact original at seal. Appending guidance or restarting the
// conversation after collection must not leave a stale, apparently clean export.
export async function verifyDesktopCapture(run: RunState, inventory: EvidenceInventory) {
  if (inventory.rootSessionId === null) desktopError('The private desktop capture has no native session identity.');
  const transcript = inventory.sources.find(s => s.format === 'claude-code:transcript');
  if (!transcript) desktopError('The app transcript is missing from the private capture.');
  const locator = relative(run.run_directory, join(dirname(transcript.path), 'locator.json')).split('\\').join('/');
  const origin = object(parseJsonStrict(await readBounded(await resolveWithin(run.run_directory, locator), 16384)));
  if (typeof origin.path !== 'string') desktopError('The private app locator is unavailable.');
  const native = await findTranscript(run, { runDirectory: run.run_directory, transcript: origin.path, sessionId: inventory.rootSessionId });
  if ((await hashFile(native.path, run.limits.native_export_bytes)).sha256 !== transcript.sha256 ||
      (await captureHooks(run))?.sha256 !== inventory.sources.find(s => s.format === 'claude-code:hooks')?.sha256)
    desktopError('The transcript or hooks changed after app collection. Preserve both versions for review.');
}
