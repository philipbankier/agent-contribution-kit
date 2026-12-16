import type { ClientId } from '../contracts/types.js';

// Previous releases accepted one exact CLI per adapter. Keep those receipts
// readable without broadening what a historical adapter is allowed to attest.
export const PINNED_CLIENTS = { 'claude-code': '2.1.337', codex: '0.164.0', 'antigravity-cli': '1.5.25' } as const;
export const CLIENT_EFFORTS: Record<ClientId, readonly string[]> = {
  'claude-code': ['low', 'medium', 'high', 'xhigh', 'max'],
  codex: ['none', 'minimal', 'low', 'medium', 'high', 'xhigh', 'ultra', 'persistent'],
  'antigravity-cli': ['low', 'medium', 'high', 'xhigh', 'max'],
};
export const ADAPTER_VERSION = '1.6.0';
const historical = ['1.0.0', '1.1.0', '1.2.0', '1.3.0', '1.4.0'];
export const VERIFIED_ADAPTER_VERSIONS: readonly string[] = [...historical, '1.5.0', ADAPTER_VERSION];
const versionPattern = /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(?:-[0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*)?(?:\+[0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*)?$/;

export function adapterVersion(client: ClientId): string {
  return client === 'antigravity-cli' ? '1.3.0' : ADAPTER_VERSION;
}

// This is the outer envelope of a protocol, not proof the installed release
// works. The CLI probe, prompt checks and independent evidence checks still run.
export function compatibleClient(client: ClientId, version: string, adapter: string): boolean {
  if (historical.includes(adapter)) return version === PINNED_CLIENTS[client];
  if ((adapter !== '1.5.0' && adapter !== ADAPTER_VERSION) || version.length > 128) return false;
  const parts = versionPattern.exec(version);
  if (!parts) return false;
  if (client === 'claude-code') return parts[1] === '2';
  if (client === 'codex') return parts[1] === '0';
  return false;
}
