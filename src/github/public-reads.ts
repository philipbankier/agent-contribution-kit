/** A short-lived view of successful public GETs for one operation. Never stores tokens or asset bytes. */
const maxEntries = 256;
const maxBytes = 32 * 1024 * 1024;
const lifetimeMs = 5 * 60_000;
type Entry = { json: string; bytes: number; expires: number };
const repository = String.raw`[A-Za-z0-9-]+\/[A-Za-z0-9_.-]+`;
const repoPath = new RegExp(`^/repos/(${repository})$`);
const releasePath = new RegExp(`^/repos/(${repository})/releases/(\\d+)$`);
const assetInventory = new RegExp(`^/repos/(${repository})/releases/(\\d+)/assets\\?per_page=100&page=\\d+$`);
const gitObjects = new RegExp(`^/repos/${repository}/git/(commits|trees|blobs)/[a-f0-9]{40}$`);

function record(value: unknown): Record<string, unknown> | undefined {
  if (value && typeof value === 'object' && !Array.isArray(value)) return value as Record<string, unknown>;
  return undefined;
}

export class PublicReads {
  private readonly entries = new Map<string, Entry>();
  private readonly assetUrls = new Map<string, { url: URL; expires: number }>();
  private size = 0;

  clear(): void { this.entries.clear(); this.assetUrls.clear(); this.size = 0; }

  get(path: string, limit: number): unknown | undefined {
    const entry = this.entries.get(path);
    if (entry && entry.bytes <= limit && entry.expires > Date.now()) return JSON.parse(entry.json);
    return undefined;
  }

  private put(path: string, value: unknown, bytes: number): void {
    if (bytes > maxBytes) return;
    const old = this.entries.get(path);
    if (old) { this.size -= old.bytes; this.entries.delete(path); }
    while (this.entries.size >= maxEntries || this.size + bytes > maxBytes) {
      const first = this.entries.entries().next().value;
      if (!first) break;
      this.size -= first[1].bytes;
      this.entries.delete(first[0]);
    }
    this.entries.set(path, { json: JSON.stringify(value), bytes, expires: Date.now() + lifetimeMs });
    this.size += bytes;
  }

  remember(path: string, value: unknown, bytes: number): void {
    if (repoPath.test(path) || /^\/repositories\/\d+$/.test(path)) {
      this.put(path, value, bytes);
      const data = record(value);
      if (data?.private === false && Number.isSafeInteger(data.id)) this.put(`/repositories/${data.id}`, value, bytes);
      return;
    }
    if (releasePath.test(path) || gitObjects.test(path)) this.put(path, value, bytes);
    const inventory = assetInventory.exec(path);
    if (!inventory || !Array.isArray(value)) return;
    this.put(path, value, bytes);
    const [, repo, releaseId] = inventory;
    const release = record(this.get(`/repos/${repo}/releases/${releaseId}`, maxBytes));
    if (release?.draft !== false || !release.published_at || typeof release.tag_name !== 'string') return;
    for (const item of value) {
      const asset = record(item);
      if (asset?.state !== 'uploaded' || !Number.isSafeInteger(asset.id) || typeof asset.name !== 'string') continue;
      const expected = `https://github.com/${repo}/releases/download/${encodeURIComponent(release.tag_name)}/${encodeURIComponent(asset.name)}`;
      if (asset.browser_download_url !== expected) continue;
      if (this.assetUrls.size >= 2000) this.assetUrls.delete(this.assetUrls.keys().next().value!);
      this.assetUrls.set(`/repos/${repo}/releases/assets/${asset.id}`, { url: new URL(expected), expires: Date.now() + lifetimeMs });
    }
  }

  assetURL(path: string): URL | undefined {
    const route = this.assetUrls.get(path);
    if (route && route.expires > Date.now()) return route.url;
    return undefined;
  }
}
