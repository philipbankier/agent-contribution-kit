/** A short-lived view of public resources for one operation. Its caller isolates credential modes. */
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
    if (entry && entry.bytes <= limit && entry.expires > Date.now()) {
      const value: unknown = JSON.parse(entry.json);
      this.learnAssetURLs(path, value, entry.expires);
      return value;
    }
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
      const data = record(value);
      const named = repoPath.exec(path)?.[1], numeric = /^\/repositories\/(\d+)$/.exec(path)?.[1];
      if (data?.private !== false || !Number.isSafeInteger(data.id) || typeof data.full_name !== 'string' || !new RegExp(`^${repository}$`).test(data.full_name) ||
        named && named.toLowerCase() !== data.full_name.toLowerCase() || numeric && String(data.id) !== numeric) return;
      this.put(path, value, bytes);
      this.put(`/repositories/${data.id}`, value, bytes);
      this.put(`/repos/${data.full_name}`, value, bytes);
      return;
    }
    const releaseMatch = releasePath.exec(path);
    if (releaseMatch) {
      const data = record(value), repo = record(this.get(`/repos/${releaseMatch[1]}`, maxBytes));
      if (repo?.private !== false || data?.id !== Number(releaseMatch[2]) || data.draft !== false || !data.published_at || typeof data.tag_name !== 'string') return;
      this.put(path, value, bytes);
    }
    if (gitObjects.test(path)) this.put(path, value, bytes);
    const inventory = assetInventory.exec(path);
    if (!inventory || !Array.isArray(value)) return;
    const [, repo, releaseId] = inventory;
    const repoInfo = record(this.get(`/repos/${repo}`, maxBytes));
    const release = record(this.get(`/repos/${repo}/releases/${releaseId}`, maxBytes));
    if (repoInfo?.private !== false || release?.draft !== false || !release.published_at || typeof release.tag_name !== 'string') return;
    this.put(path, value, bytes);
    this.learnAssetURLs(path, value, this.entries.get(path)?.expires ?? Date.now());
  }

  private learnAssetURLs(path: string, value: unknown, inventoryExpires: number): void {
    const inventory = assetInventory.exec(path);
    if (!inventory || !Array.isArray(value)) return;
    const [, repo, releaseId] = inventory;
    const repoPath = `/repos/${repo}`, releasePath = `/repos/${repo}/releases/${releaseId}`;
    const repoInfo = record(this.get(repoPath, maxBytes)), release = record(this.get(releasePath, maxBytes));
    if (repoInfo?.private !== false || release?.draft !== false || !release.published_at || typeof release.tag_name !== 'string') return;
    const expires = Math.min(inventoryExpires, this.entries.get(repoPath)!.expires, this.entries.get(releasePath)!.expires);
    for (const item of value) {
      const asset = record(item);
      if (asset?.state !== 'uploaded' || !Number.isSafeInteger(asset.id) || typeof asset.name !== 'string') continue;
      const expected = `https://github.com/${repo}/releases/download/${encodeURIComponent(release.tag_name)}/${encodeURIComponent(asset.name)}`;
      if (asset.browser_download_url !== expected) continue;
      if (this.assetUrls.size >= 2000) this.assetUrls.delete(this.assetUrls.keys().next().value!);
      const url = new URL(expected);
      if (url.href !== expected) continue;
      this.assetUrls.set(`/repos/${repo}/releases/assets/${asset.id}`, { url, expires });
    }
  }

  assetURL(path: string): URL | undefined {
    const route = this.assetUrls.get(path);
    if (route && route.expires > Date.now()) return route.url;
    return undefined;
  }
}
