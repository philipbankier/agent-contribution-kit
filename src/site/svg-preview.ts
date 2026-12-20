import { Worker } from 'node:worker_threads';
import { SVG_LIMITS } from './svg-policy.js';
import { ContributeError } from '../shared/errors.js';

export { SVG_LIMITS } from './svg-policy.js';
export interface SvgPreview { png: Buffer; width: number; height: number }

/** A disposable worker bounds parser/render runtime. Callers cannot increase the ceiling. */
export async function renderSvgPreview(bytes: Uint8Array, timeoutMs: number = SVG_LIMITS.timeout_ms): Promise<SvgPreview> {
  if (!Number.isSafeInteger(timeoutMs) || timeoutMs < 1 || timeoutMs > SVG_LIMITS.timeout_ms) throw new ContributeError('SVG_LIMIT', 'Invalid SVG preview deadline.', 8, 'Use the default bounded renderer.');
  if (!bytes.length || bytes.length > SVG_LIMITS.input_bytes) throw new ContributeError('SVG_LIMIT', 'SVG source exceeds the preview byte limit.', 8, 'Select a smaller static SVG.');
  const worker = new Worker(new URL('./svg-worker.js', import.meta.url), {
    workerData: bytes, resourceLimits: { maxOldGenerationSizeMb: 64, maxYoungGenerationSizeMb: 16, stackSizeMb: 4 },
    env: {}, execArgv: []
  });
  try {
    return await new Promise<SvgPreview>((resolve, reject) => {
      const fail = (code: string) => reject(new ContributeError(code, 'The selected SVG could not be rendered within the offline preview limits.', 8, 'Select a supported static SVG or omit this preview.'));
      const timer = setTimeout(() => fail('SVG_TIMEOUT'), timeoutMs);
      const clear = () => clearTimeout(timer);
      worker.once('error', () => { clear(); fail('SVG_RENDER_FAILED'); });
      worker.once('exit', () => { clear(); fail('SVG_RENDER_FAILED'); });
      worker.once('message', (value: unknown) => {
        clear();
        const v = value as Partial<SvgPreview> & { error?: unknown };
        if (v && ['SVG_UNSAFE', 'SVG_LIMIT', 'SVG_RENDER_FAILED'].includes(String(v.error))) return fail(String(v.error));
        if (!(v?.png instanceof Uint8Array) || v.png.length > SVG_LIMITS.output_bytes ||
            !Number.isSafeInteger(v.width) || !Number.isSafeInteger(v.height) || v.width! < 1 || v.height! < 1 ||
            v.width! > SVG_LIMITS.preview_dimension || v.height! > SVG_LIMITS.preview_dimension) return fail('SVG_RENDER_FAILED');
        const png = Buffer.from(v.png);
        if (png.length < 24 || !png.subarray(0, 8).equals(Buffer.from([137,80,78,71,13,10,26,10])) || png.readUInt32BE(16) !== v.width || png.readUInt32BE(20) !== v.height) return fail('SVG_RENDER_FAILED');
        resolve({ png, width: v.width!, height: v.height! });
      });
    });
  } finally { await worker.terminate(); }
}
