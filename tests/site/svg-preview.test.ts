import test, { type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, readdir, realpath, rm, stat, writeFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { renderSvgPreview, SVG_LIMITS } from '../../src/site/svg-preview.js';
import { publishSite, writeRenderedSite } from '../../src/site/publish.js';
import { renderSite } from '../../src/site/render.js';
import { AcceptedFixture } from './accepted-fixture.js';
import { siteInput } from './fixtures.js';
import { sha256Bytes } from '../../src/contracts/index.js';
import type { MediaSelection, PublicSiteInput } from '../../src/site/types.js';

const safe = '<svg xmlns="http://www.w3.org/2000/svg" width="120" height="80"><rect width="120" height="80" fill="#234d3a"/><text x="8" y="40" font-size="18" fill="white">Example</text></svg>';
// macOS exposes its temporary directory through /var -> /private/var. Tests must
// supply a canonical output parent without weakening publication's symlink guard.
async function temporary(t: TestContext) { const dir = await realpath(await mkdtemp(join(tmpdir(), 'svg-preview-'))); t.after(() => rm(dir, { recursive: true, force: true })); return dir; }
function fixture(svg = safe) {
  const client = new AcceptedFixture({ preview: true }), bytes = Buffer.from(svg);
  const artifact = client.run.submission.artifacts.find(a => a.id === 'preview')!;
  artifact.name = 'artwork.svg'; artifact.media_type = 'image/svg+xml'; artifact.sha256 = sha256Bytes(bytes); artifact.size_bytes = bytes.length;
  artifact.parts[0]!.sha256 = artifact.sha256; artifact.parts[0]!.size_bytes = bytes.length;
  client.bodyByArtifact.set(artifact.id, bytes); client.rebind();
  const selection: MediaSelection = { run_id: client.run.submission.run_id, artifact_id: artifact.id, kind: 'image', placement: 'result', caption: 'Reviewed artwork', approved_for_publication: true, render: 'svg-to-png' };
  return { client, selection };
}
test('offline renderer produces a deterministic bounded PNG with bundled text fonts', async () => {
  const first = await renderSvgPreview(Buffer.from(safe)), second = await renderSvgPreview(Buffer.from(safe));
  assert.deepEqual(first.png, second.png); assert.equal(first.width, 120); assert.equal(first.height, 80);
  assert.equal(first.png.readUInt32BE(16), 120); assert.ok(first.png.length > 200);
  const noText = await renderSvgPreview(Buffer.from(safe.replace(/<text.*<\/text>/, '')));
  assert.notEqual(sha256Bytes(first.png), sha256Bytes(noText.png), 'text must not disappear silently');
});
test('source dimensions are downscaled and the worker enforces a real termination deadline', async () => {
  const large = await renderSvgPreview(Buffer.from(safe.replace('width="120" height="80"', 'width="4096" height="2048"')));
  assert.equal(large.width, 1024); assert.equal(large.height, 512);
  await assert.rejects(renderSvgPreview(Buffer.from(safe), 1), { code: 'SVG_TIMEOUT' });
  await assert.rejects(renderSvgPreview(Buffer.from(safe), SVG_LIMITS.timeout_ms + 1), { code: 'SVG_LIMIT' });
});
const hostile: [string, string][] = [
  ['script', safe.replace('</svg>', '<script>globalThis.svgPwned=true</script></svg>')],
  ['event', safe.replace('<rect ', '<rect onload="globalThis.svgPwned=true" ')],
  ['external image', safe.replace('</svg>', '<image href="https://tracker.invalid/pixel"/></svg>')],
  ['local file', safe.replace('</svg>', '<image href="file:///private/file.png"/></svg>')],
  ['encoded external URL', safe.replace('fill="#234d3a"', 'fill="url(&#104;ttps://tracker.invalid/x)"')],
  ['CSS escape', safe.replace('fill="#234d3a"', 'style="fill:u\\72l(https://tracker.invalid/x)"')],
  ['CSS import', safe.replace('</svg>', '<style>@import "https://tracker.invalid/a.css";</style></svg>')],
  ['foreign HTML', safe.replace('</svg>', '<foreignObject><iframe src="https://tracker.invalid"/></foreignObject></svg>')],
  ['doctype', '<!DOCTYPE svg [<!ENTITY x SYSTEM "file:///private/file">]>' + safe],
  ['stylesheet PI', '<?xml-stylesheet href="https://tracker.invalid/a.css"?>' + safe],
  ['data URI', safe.replace('</svg>', '<image href="data:image/svg+xml;base64,AAAA"/></svg>')],
  ['external namespace', safe.replace('xmlns="http://www.w3.org/2000/svg"', 'xmlns="https://tracker.invalid/"')],
  ['huge dimensions', safe.replace('width="120"', 'width="999999999"')],
  ['huge viewBox', safe.replace('width="120"', 'viewBox="0 0 1e30 80" width="120"')],
  ['invalid XML', safe.replace('</svg>', '')],
  ['deep structure', '<svg>' + '<g>'.repeat(65) + '</g>'.repeat(65) + '</svg>'],
  ['huge node count', '<svg>' + '<path/>'.repeat(10_001) + '</svg>'],
];
for (const [name, svg] of hostile) test(`hostile SVG ${name} is rejected before it can execute or enter site output`, async t => {
  const dir = await temporary(t), { client, selection } = fixture(svg);
  await assert.rejects(renderSvgPreview(Buffer.from(svg)), (error: unknown) => /^SVG_(UNSAFE|LIMIT)$/.test((error as { code: string }).code));
  await assert.rejects(publishSite(client, { repository: client.canonical.full_name, out_directory: join(dir, 'site'), media: [selection] }));
  await assert.rejects(stat(join(dir, 'site')), { code: 'ENOENT' });
  assert.equal(Object.hasOwn(globalThis, 'svgPwned'), false);
});
test('network trap receives no requests from hostile or safe rendering', async t => {
  let requests = 0; const server = createServer((_request, response) => { requests++; response.end('hostile'); });
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
  t.after(() => new Promise<void>(resolve => server.close(() => resolve())));
  const port = (server.address() as { port: number }).port;
  await assert.rejects(renderSvgPreview(Buffer.from(safe.replace('</svg>', `<image href="http://127.0.0.1:${port}/payload"/></svg>`))));
  await renderSvgPreview(Buffer.from(safe)); assert.equal(requests, 0);
});
test('oversized source fails before worker launch or output allocation', async () => {
  await assert.rejects(renderSvgPreview(Buffer.alloc(SVG_LIMITS.input_bytes + 1, 32)), { code: 'SVG_LIMIT' });
});
test('unselected SVG stays unpublished; direct SVG image publication remains refused', async t => {
  const dir = await temporary(t), { client, selection } = fixture();
  const plain = await publishSite(client, { repository: client.canonical.full_name, out_directory: join(dir, 'plain') });
  assert.ok(!(await readdir(plain.directory)).includes('media'));
  assert.deepEqual(JSON.parse(await readFile(plain.results_path, 'utf8')).runs[0].media, []);
  const { render: ignored, ...direct } = selection;
  await assert.rejects(publishSite(client, { repository: client.canonical.full_name, out_directory: join(dir, 'direct'), media: [direct] }), { code: 'PUBLICATION_MEDIA' });
  await assert.rejects(publishSite(client, { repository: client.canonical.full_name, out_directory: join(dir, 'unapproved'), media: [{ ...selection, approved_for_publication: false } as unknown as MediaSelection] }), { code: 'PUBLICATION_MEDIA' });
});
test('explicit accepted SVG selection publishes only PNG with separate source/output identities and clear labels', async t => {
  const dir = await temporary(t), { client, selection } = fixture();
  const result = await publishSite(client, { repository: client.canonical.full_name, out_directory: join(dir, 'site'), media: [selection] });
  const data = JSON.parse(await readFile(result.results_path, 'utf8')), media = data.runs[0].media[0];
  assert.deepEqual(await readdir(join(result.directory, 'media')), [`${media.sha256}.png`]);
  assert.equal(sha256Bytes(await readFile(join(result.directory, media.path))), media.sha256);
  assert.equal(media.derivation.source_sha256, sha256Bytes(safe)); assert.notEqual(media.sha256, sha256Bytes(safe));
  for (const path of ['index.html', `runs/${client.run.submission.run_id}.html`, `contributors/${sha256Bytes(client.run.submission.contributor)}.html`]) {
    const html = await readFile(join(result.directory, path), 'utf8'); assert.match(html, /Kit-rendered preview/);
    assert.doesNotMatch(html, /<svg|<script>globalThis|src="[^"\n]+\.svg/);
  }
  const input: PublicSiteInput = { ...siteInput(), project: data.project, tasks: [], runs: data.runs, references: [] };
  input.runs[0]!.media[0]!.derivation!.source_sha256 = 'f'.repeat(64);
  assert.throws(() => renderSite(input), { code: 'MEDIA_BINDING' });
});
test('canonical corruption is still rejected before rendering', async t => {
  const dir = await temporary(t), { client, selection } = fixture();
  const part = client.run.receipt.canonical_artifacts.find(a => a.artifact_id === 'preview')!.parts[0]!;
  client.assets.get(part.canonical.asset_id)!.bytes = Buffer.alloc(Buffer.byteLength(safe), 32);
  await assert.rejects(publishSite(client, { repository: client.canonical.full_name, out_directory: join(dir, 'site'), media: [selection] }));
  await assert.rejects(stat(join(dir, 'site')), { code: 'ENOENT' });
});
test('standalone site writing rejects SVG bytes disguised as a direct PNG', async t => {
  const dir = await temporary(t), input = siteInput(), { client } = fixture();
  const artifact = client.run.submission.artifacts.find(a => a.id === 'preview')!;
  // The hash alone does not establish that an image payload is safe or correctly typed.
  const source = join(dir, 'disguised.png'); await writeFile(source, safe);
  artifact.media_type = 'image/png'; client.rebind(); input.runs = [client.run];
  input.runs[0]!.media = [{ artifact_id: artifact.id, sha256: artifact.sha256, path: `media/${artifact.sha256}.png`, kind: 'image', placement: 'result', caption: 'Selected' }];
  await assert.rejects(writeRenderedSite(input, join(dir, 'site'), new Map([[input.runs[0]!.media[0]!.path, source]])), { code: 'PUBLICATION_MEDIA' });
});

test('derived PNG metadata and bytes must agree at final site write, not just during rendering', async t => {
  const dir = await temporary(t), { client, selection } = fixture();
  const site = await publishSite(client, { repository: client.canonical.full_name, out_directory: join(dir, 'good'), media: [selection] });
  const data = JSON.parse(await readFile(site.results_path, 'utf8'));
  const input: PublicSiteInput = { ...siteInput(), project: data.project, tasks: [], runs: data.runs, references: [] };
  const media = input.runs[0]!.media[0]!; media.derivation!.width += 1;
  await assert.rejects(writeRenderedSite(input, join(dir, 'wrong-size'), new Map([[media.path, join(site.directory, media.path)]])), { code: 'MEDIA_BINDING' });
  media.derivation!.width = SVG_LIMITS.preview_dimension + 1;
  assert.throws(() => renderSite(input), { code: 'MEDIA_BINDING' });
});
