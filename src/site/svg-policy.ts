import { SaxesParser } from 'saxes';
import { fail } from './safety.js';

export const SVG_LIMITS = { input_bytes: 2 * 1024 * 1024, output_bytes: 8 * 1024 * 1024,
  source_dimension: 4096, preview_dimension: 1024, nodes: 10_000, depth: 64, timeout_ms: 10_000 } as const;
const namespace = 'http://www.w3.org/2000/svg';
const elements = new Set('svg g defs title desc path rect circle ellipse line polyline polygon text tspan linearGradient radialGradient stop clipPath'.split(' '));
const attributes = new Set(('id version viewBox width height x y x1 x2 y1 y2 dx dy cx cy r rx ry d points transform ' +
  'fill fill-opacity fill-rule stroke stroke-width stroke-linecap stroke-linejoin stroke-miterlimit stroke-dasharray stroke-dashoffset stroke-opacity ' +
  'opacity clip-path clip-rule gradientUnits gradientTransform spreadMethod offset stop-color stop-opacity fx fy fr ' +
  'font-family font-size font-weight font-style text-anchor dominant-baseline alignment-baseline letter-spacing word-spacing preserveAspectRatio').split(' '));
const styles = new Set('fill fill-opacity fill-rule stroke stroke-width stroke-linecap stroke-linejoin stroke-miterlimit stroke-dasharray stroke-dashoffset stroke-opacity opacity stop-color stop-opacity font-family font-size font-weight font-style text-anchor dominant-baseline letter-spacing word-spacing'.split(' '));

/** A conservative static SVG subset. Parse decoded XML attributes, not regexes over raw markup. */
export function inspectSvg(bytes: Uint8Array): { width: number; height: number } {
  if (!bytes.length || bytes.length > SVG_LIMITS.input_bytes) fail('SVG_LIMIT', 'SVG source exceeds the preview byte limit.');
  let text: string;
  try { text = new TextDecoder('utf-8', { fatal: true }).decode(bytes); }
  catch { fail('SVG_UNSAFE', 'SVG previews require UTF-8 XML.'); }
  const parser = new SaxesParser({ xmlns: true });
  let nodes = 0, depth = 0, dimensions: { width: number; height: number } | undefined;
  const unsafe = () => fail('SVG_UNSAFE', 'SVG preview contains unsupported active, external or complex content.');
  function valueAllowed(value: string): void {
    // CSS escapes, imports, URI schemes and data URLs are not part of this static subset.
    if (/[\\@\u0000-\u0008\u000b\u000c\u000e-\u001f]/.test(value) || /(?:[a-z][a-z\d+.-]*:|\/\/)/i.test(value)) unsafe();
    if (/url\s*\(/i.test(value) && !/^url\(\s*#[A-Za-z_][\w.-]*\s*\)$/.test(value)) unsafe();
  }
  parser.on('doctype', unsafe);
  parser.on('processinginstruction', unsafe);
  parser.on('error', unsafe);
  parser.on('opentag', tag => {
    if (++nodes > SVG_LIMITS.nodes || ++depth > SVG_LIMITS.depth) fail('SVG_LIMIT', 'SVG preview structure exceeds its limit.');
    if ((tag.uri !== namespace && tag.uri !== '') || !elements.has(tag.local) || (depth === 1 && tag.local !== 'svg') || (depth > 1 && tag.local === 'svg')) unsafe();
    if (Object.keys(tag.attributes).length > 64) fail('SVG_LIMIT', 'SVG has too many attributes.');
    for (const a of Object.values(tag.attributes)) {
      if (a.uri === 'http://www.w3.org/2000/xmlns/') {
        if (a.value !== namespace) unsafe();
        continue;
      }
      if (a.uri || a.prefix) unsafe();
      if (a.local === 'style') {
        for (const entry of a.value.split(';').filter(v => v.trim())) {
          const split = entry.indexOf(':');
          if (split < 0 || !styles.has(entry.slice(0, split).trim())) unsafe();
          valueAllowed(entry.slice(split + 1).trim());
        }
      } else {
        if (!attributes.has(a.local)) unsafe();
        valueAllowed(a.value);
      }
    }
    if (depth === 1) {
      const attr = (name: string) => Object.values(tag.attributes).find(a => a.local === name)?.value;
      const box = attr('viewBox')?.trim().split(/[\s,]+/).map(Number);
      if (box && (box.length !== 4 || box.some(v => !Number.isFinite(v) || Math.abs(v) > SVG_LIMITS.source_dimension) || box[2]! <= 0 || box[3]! <= 0)) fail('SVG_LIMIT', 'SVG viewBox exceeds the preview dimension limit.');
      const size = (raw: string | undefined, fallback: number) => {
        if (raw !== undefined && !/^\s*\d+(?:\.\d+)?(?:px)?\s*$/.test(raw)) fail('SVG_LIMIT', 'SVG preview dimensions must be bounded pixel values.');
        const n = raw === undefined ? fallback : Number(raw.trim().replace(/px$/, ''));
        if (!Number.isFinite(n) || n < 1 || n > SVG_LIMITS.source_dimension) fail('SVG_LIMIT', 'SVG exceeds the preview dimension limit.');
        return n;
      };
      dimensions = { width: size(attr('width'), box?.[2] ?? 300), height: size(attr('height'), box?.[3] ?? 150) };
    }
  });
  parser.on('closetag', () => { depth--; });
  parser.write(text).close();
  if (!dimensions || depth !== 0) unsafe();
  return dimensions!;
}
