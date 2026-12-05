import { ContributeError } from '../shared/errors.js';
import type { ToolchainPin } from './types.js';
export function fail(code: string, message: string, exit: 2 | 4 | 5 | 6 | 7 | 8 = 8): never { throw new ContributeError(code, message, exit, 'Review the creator configuration or verified record, then retry.'); }
export function escapeHtml(value: unknown): string { return String(value).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]!)); }
export function validateToolchainPin(value: ToolchainPin): ToolchainPin {
    if (!value || Object.keys(value).sort().join(',') !== 'asset,repository,sha256,tag' || !/^[a-z\d-]+\/[a-z\d_.-]+$/i.test(value.repository) || !/^v?[a-z\d][a-z\d_.-]{0,99}$/i.test(value.tag) || !/^[a-z\d][a-z\d_.-]*\.zip$/i.test(value.asset) || !/^[a-f0-9]{64}$/.test(value.sha256) || /^([a-f0-9])\1{63}$/.test(value.sha256))
        fail('TOOLCHAIN_PIN', 'Supply the exact reviewed kit release and its SHA-256.', 2);
    return value;
}
export function githubUrl(repository: string, path: string): string { if (!/^[a-z\d-]+\/[a-z\d_.-]+$/i.test(repository))
    fail('REPOSITORY_URL', 'The GitHub repository name is invalid.'); return `https://github.com/${repository}/${path}`; }
export function safeDownloadUrl(value: string): string {
    let url: URL;
    try {
        url = new URL(value);
    }
    catch {
        fail('DOWNLOAD_URL', 'A download link is malformed.');
    }
    if (url.origin !== 'https://github.com' || url.username || url.password || url.search || url.hash || !/^\/[a-z\d-]+\/[a-z\d_.-]+\/releases\/download\/[^/]+\/[^/]+$/i.test(url.pathname))
        fail('DOWNLOAD_URL', 'Public download links must name GitHub release assets.');
    return url.href;
}
export function formatBytes(bytes: number): string { const units = ['B', 'KiB', 'MiB', 'GiB', 'TiB']; let n = bytes, i = 0; while (n >= 1024 && i < units.length - 1) {
    n /= 1024;
    i++;
} return `${n.toLocaleString('en-US', { maximumFractionDigits: i ? 1 : 0 })} ${units[i]}`; }
