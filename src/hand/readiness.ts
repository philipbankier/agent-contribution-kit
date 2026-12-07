import { createHash } from 'node:crypto';
import { mkdir, open, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { canonicalJson, parseJsonStrict } from '../contracts/index.js';
import { hashFile } from '../artifacts/index.js';
import { readBounded, resolveWithin } from '../shared/io.js';
import { BLENDER_CONTROL } from './control.js';
import { freshDirectory, handError, runTool, toolEnvironment, validateTool, type HandTool, type ToolRun } from './process.js';
export interface HandReadinessOptions { directory: string; blender: HandTool; ffmpeg: HandTool; ffprobe: HandTool; timeoutSeconds?: number; signal?: AbortSignal }
export interface HandReadinessReport {
  schema_version: 1; kind: 'hand-functional-readiness'; directory: string; started_at: string; ended_at: string;
  status: 'pass' | 'fail'; tools: { id: string; executable: string; version: string | null }[];
  checks: { id: string; status: 'pass' | 'fail' | 'not_run'; detail: string }[];
  outputs: { path: string; size_bytes: number; sha256: string }[];
  control_sha256: string; reference_generation: 'requires-separate-scored-client-verification';
  limitations: string[];
}
const success = (r: ToolRun) => r.reason === 'exited' && r.code === 0;
async function head(path: string, size: number): Promise<Buffer> { const fd = await open(path, 'r'); try { const bytes = Buffer.alloc(size); const result = await fd.read(bytes, 0, size, 0); return bytes.subarray(0, result.bytesRead); } finally { await fd.close(); } }
function object(value: unknown): value is Record<string, unknown> { return value !== null && typeof value === 'object' && !Array.isArray(value); }
export async function runHandReadiness(options: HandReadinessOptions): Promise<HandReadinessReport> {
  const seconds = options.timeoutSeconds ?? 180;
  if (!Number.isSafeInteger(seconds) || seconds < 1 || seconds > 600) handError('HAND_LIMIT', 'Use a per-tool timeout between 1 and 600 seconds.');
  const tools = { blender: validateTool(options.blender), ffmpeg: validateTool(options.ffmpeg), ffprobe: validateTool(options.ffprobe) };
  const directory = await freshDirectory(options.directory), home = join(directory, 'private-home'); await mkdir(home, { mode: 0o700 });
  const env = { ...toolEnvironment(home), BLENDER_USER_CONFIG: home, BLENDER_USER_SCRIPTS: home, BLENDER_USER_DATAFILES: home };
  const report: HandReadinessReport = { schema_version: 1, kind: 'hand-functional-readiness', directory, started_at: new Date().toISOString(), ended_at: '', status: 'fail', tools: [], checks: [], outputs: [], control_sha256: createHash('sha256').update(BLENDER_CONTROL).digest('hex'), reference_generation: 'requires-separate-scored-client-verification', limitations: ['Authored CPU control only; not a scored hand, GPU performance test or anatomy check.', 'Reference generation must be separately verified in the scored client under its authorized access.', 'Local editable report and tool outputs are not provider attestation.', 'Tools are trusted local executables; this helper is not a sandbox for candidate scripts.'] };
  const check = (id: string, status: 'pass' | 'fail' | 'not_run', detail: string) => report.checks.push({ id, status, detail });
  const invoke = async (id: string, tool: HandTool, args: string[], timeout = seconds * 1000) => {
    const run = await runTool(tool, args, { cwd: directory, env, timeoutMs: timeout, ...(options.signal ? { signal: options.signal } : {}) });
    await writeFile(join(directory, `${id}.stdout.log`), run.stdout, { flag: 'wx', mode: 0o600 }); await writeFile(join(directory, `${id}.stderr.log`), run.stderr, { flag: 'wx', mode: 0o600 });
    return run;
  };
  for (const [id, tool] of Object.entries(tools)) {
    const run = await invoke(`${id}-version`, tool, [id === 'blender' ? '--version' : '-version'], Math.min(seconds * 1000, 10_000));
    const pattern = id === 'blender' ? /^Blender (\d+\.\d+\.\d+(?:[A-Za-z0-9.+-]*)?)(?:\s|$)/m : new RegExp(`^${id} version ([A-Za-z0-9.+_-]{1,100})(?:\\s|$)`, 'm');
    const version = run.stdout.toString('utf8').match(pattern)?.[1] ?? null;
    const valid = success(run) && version !== null && (id !== 'blender' || version.startsWith('5.'));
    report.tools.push({ id, executable: tool.executable, version });
    check(`${id}-version`, valid ? 'pass' : 'fail', valid ? 'Bounded version response observed.' : `Tool unavailable, unsupported or unsuccessful (${run.reason}).`);
  }
  if (report.checks.every(c => c.status === 'pass')) {
    await writeFile(join(directory, 'control.py'), BLENDER_CONTROL, { flag: 'wx', mode: 0o600 });
    const run = await invoke('blender-control', tools.blender, ['--background', '--factory-startup', '--disable-autoexec', '--python-exit-code', '7', '--python', join(directory, 'control.py'), '--', directory]);
    try {
      if (!success(run)) throw new Error('control failed');
      const facts = parseJsonStrict(await readBounded(await resolveWithin(directory, 'blender-control.json'), 64 * 1024));
      if (!object(facts) || facts.schema_version !== 1 || facts.blender_version !== report.tools.find(t => t.id === 'blender')!.version || facts.engine !== 'CYCLES' || facts.device !== 'CPU' || facts.render_width !== 128 || facts.render_height !== 128 || !Number.isSafeInteger(facts.blend_reopened_meshes) || Number(facts.blend_reopened_meshes) < 1 || !Number.isSafeInteger(facts.glb_reopened_meshes) || Number(facts.glb_reopened_meshes) < 1 || !Number.isSafeInteger(facts.glb_reopened_vertices) || Number(facts.glb_reopened_vertices) < 8) throw new Error('invalid control facts');
      const blend = await head(await resolveWithin(directory, 'control.blend'), 12), png = await readBounded(await resolveWithin(directory, 'control.png'), 4 * 1024 ** 2), glb = await readBounded(await resolveWithin(directory, 'control.glb'), 32 * 1024 ** 2);
      if (blend.subarray(0, 7).toString() !== 'BLENDER' || png.length < 33 || !png.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10])) || png.toString('ascii', 12, 16) !== 'IHDR' || png.readUInt32BE(16) !== 128 || png.readUInt32BE(20) !== 128 || glb.length < 20 || glb.toString('ascii', 0, 4) !== 'glTF' || glb.readUInt32LE(4) !== 2 || glb.readUInt32LE(8) !== glb.length) throw new Error('invalid output headers');
      check('save-render-export-reopen', 'pass', 'Blender saved/reopened its scene, rendered 128×128 PNG and exported/reopened a GLB with mesh geometry.');
    } catch { check('save-render-export-reopen', 'fail', `The authored Blender control did not produce verified functional outputs (${run.reason}).`); }
  } else check('save-render-export-reopen', 'not_run', 'All required tool versions must pass before functional execution.');
  if (report.checks.find(c => c.id === 'save-render-export-reopen')?.status === 'pass') {
    const encode = await invoke('ffmpeg-encode', tools.ffmpeg, ['-nostdin', '-v', 'error', '-n', '-loop', '1', '-framerate', '4', '-i', join(directory, 'control.png'), '-t', '1', '-an', '-c:v', 'mpeg4', '-q:v', '4', '-pix_fmt', 'yuv420p', join(directory, 'control.mp4')]);
    check('encode-mp4', success(encode) ? 'pass' : 'fail', success(encode) ? 'Local PNG encoded as a one-second MP4 control.' : `MP4 encoding failed (${encode.reason}).`);
    if (success(encode)) {
      const probe = await invoke('ffprobe-control', tools.ffprobe, ['-v', 'error', '-count_frames', '-show_entries', 'format=format_name,duration:stream=codec_type,codec_name,width,height,nb_read_frames', '-of', 'json', join(directory, 'control.mp4')]);
      try {
        if (!success(probe)) throw new Error('probe failed');
        const data = parseJsonStrict(probe.stdout), format = object(data) && object(data.format) ? data.format : null, streams = object(data) && Array.isArray(data.streams) ? data.streams : [];
        const videos = streams.filter(v => object(v) && v.codec_type === 'video');
        const video = videos[0];
        if (!format || typeof format.format_name !== 'string' || !format.format_name.split(',').includes('mp4') || !Number.isFinite(Number(format.duration)) || Number(format.duration) < 0.75 || Number(format.duration) > 1.5 || videos.length !== 1 || !object(video) || video.codec_name !== 'mpeg4' || video.width !== 128 || video.height !== 128 || !Number.isInteger(Number(video.nb_read_frames)) || Number(video.nb_read_frames) < 3) throw new Error('invalid media');
        const mp4 = await head(await resolveWithin(directory, 'control.mp4'), 12); if (mp4.toString('ascii', 4, 8) !== 'ftyp') throw new Error('invalid MP4');
        check('probe-mp4', 'pass', 'ffprobe decoded/counts the expected video stream, dimensions, duration and frames.');
      } catch { check('probe-mp4', 'fail', 'MP4 probe did not establish the expected stream, dimensions, duration and decoded frame count.'); }
    } else check('probe-mp4', 'not_run', 'Encoding must succeed before probing.');
  } else { check('encode-mp4', 'not_run', 'Blender functional control must pass first.'); check('probe-mp4', 'not_run', 'No verified MP4 is available.'); }
  for (const name of ['control.py', 'control.blend', 'control.png', 'control.glb', 'blender-control.json', 'control.mp4']) {
    try { const path = await resolveWithin(directory, name), digest = await hashFile(path, { maxBytes: 64 * 1024 ** 2 }); report.outputs.push({ path: name, size_bytes: digest.size_bytes, sha256: digest.sha256 }); }
    catch (error) {
      const required = report.checks.find(c => c.id === (name === 'control.mp4' ? 'probe-mp4' : 'save-render-export-reopen'))?.status === 'pass';
      if (required || (error as NodeJS.ErrnoException).code !== 'ENOENT') check(`hash-${name}`, 'fail', 'Required output is missing, unsafe, changed or exceeds its bounded size.');
    }
  }
  report.status = report.checks.every(c => c.status === 'pass') ? 'pass' : 'fail'; report.ended_at = new Date().toISOString();
  await writeFile(join(directory, 'readiness.json'), canonicalJson(report), { flag: 'wx', mode: 0o600 }); return report;
}
