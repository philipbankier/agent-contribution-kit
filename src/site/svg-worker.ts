import { parentPort, workerData } from 'node:worker_threads';
import { readFile } from 'node:fs/promises';
import { initWasm, Resvg } from '@resvg/resvg-wasm';
import { inspectSvg, SVG_LIMITS } from './svg-policy.js';

// SVG is data for a WASM renderer, never a browser document. The WASM renderer has
// no script engine, filesystem or network imports. Only these fixed local assets
// are supplied by the host. No font/image URLs or system font discovery are used.
globalThis.fetch = async () => { throw new Error('Offline SVG renderer'); };
try {
  const bytes = new Uint8Array(workerData), size = inspectSvg(bytes);
  const [wasm, font] = await Promise.all([
    readFile(new URL(import.meta.resolve('@resvg/resvg-wasm/index_bg.wasm'))),
    readFile(new URL('../../../profiles/site-preview/NotoSans.ttf', import.meta.url))
  ]);
  await initWasm(wasm);
  const scale = Math.min(1, SVG_LIMITS.preview_dimension / Math.max(size.width, size.height));
  const renderer = new Resvg(bytes, { fitTo: { mode: 'zoom', value: scale },
    font: { fontBuffers: [font], defaultFontFamily: 'Noto Sans', sansSerifFamily: 'Noto Sans', serifFamily: 'Noto Sans', monospaceFamily: 'Noto Sans' } });
  try {
    if (renderer.imagesToResolve().length) throw new Error('External image');
    const image = renderer.render();
    try {
      const png = image.asPng();
      if (png.length > SVG_LIMITS.output_bytes || image.width < 1 || image.height < 1 || image.width > SVG_LIMITS.preview_dimension || image.height > SVG_LIMITS.preview_dimension) throw new Error('Output limit');
      parentPort!.postMessage({ png, width: image.width, height: image.height });
    } finally { image.free(); }
  } finally { renderer.free(); }
} catch (error) {
  // Contributor-controlled parser errors and text never become public diagnostics.
  const code = (error as { code?: string })?.code;
  parentPort!.postMessage({ error: code === 'SVG_UNSAFE' || code === 'SVG_LIMIT' ? code : 'SVG_RENDER_FAILED' });
}
