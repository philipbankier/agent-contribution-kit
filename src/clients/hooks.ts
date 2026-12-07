import { mkdir, lstat, open, writeFile } from 'node:fs/promises';
import { constants } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { randomUUID } from 'node:crypto';
import { parseJsonStrict, sha256Bytes } from '../contracts/index.js';
import type { ClientId, JsonObject } from '../contracts/types.js';
import { ContributeError } from '../shared/errors.js';
import { readBounded, writeAtomic, withFileLock } from '../shared/io.js';
import { object } from './probe.js';

const events: Record<ClientId, string[]> = {
  'claude-code': ['SessionStart', 'UserPromptSubmit', 'PreToolUse', 'PostToolUse', 'SubagentStart', 'SubagentStop', 'Stop', 'SessionEnd'],
  codex: ['SessionStart', 'UserPromptSubmit', 'PreModelRequest', 'PostModelRequest', 'SubagentStart', 'SubagentStop', 'Stop', 'Interrupt', 'SessionEnd'],
  'antigravity-cli': ['SessionStart', 'PreInvocation', 'PostInvocation', 'PreToolUse', 'PostToolUse', 'Stop'],
};
// Concurrent native descendants serialize durable sequence allocation. Slow
// disks must not turn a short healthy backlog into missing execution evidence.
const LOCK_WAIT_MS = 20_000;
const NATIVE_HOOK_TIMEOUT_SECONDS = 30;
// Codex 0.164.0 enforces a 3-second cap on termination hooks. Leave
// time for a durable failure marker instead of waiting until native kill.
const TERMINAL_LOCK_WAIT_MS = 2_000;
const TERMINAL_HOOK_TIMEOUT_SECONDS = 3;
const isTerminalHook = (event: unknown): boolean => event === 'Interrupt' || event === 'SessionEnd';
function shellWord(value: string): string {
  if (value.includes('\0') || /[\r\n]/.test(value)) throw new Error('Invalid hook argument');
  if (process.platform === 'win32') {
    if (/["%!^&|<>]/.test(value)) throw new ContributeError('HOOK_PATH_UNSUPPORTED', 'The installed hook path contains unsupported Windows command characters.', 3, 'Install the kit in a path with letters, numbers and spaces.');
    return `"${value}"`;
  }
  return `'${value.replace(/'/g, `'"'"'`)}'`;
}
/** A stable command per installation: each run supplies only a private output directory through its environment. */
export function recorderHookCommand(): string {
  return `${shellWord(process.execPath)} ${shellWord(fileURLToPath(new URL('./hook-entry.js', import.meta.url)))}`;
}
export function hookDefinition(client: ClientId): JsonObject {
  const command = recorderHookCommand(), hooks: JsonObject = {};
  for (const event of events[client]) {
    const handler = { type: 'command', command, timeout: client === 'codex' && isTerminalHook(event) ? TERMINAL_HOOK_TIMEOUT_SECONDS : NATIVE_HOOK_TIMEOUT_SECONDS };
    hooks[event] = client === 'antigravity-cli' && !['PreToolUse', 'PostToolUse'].includes(event) ? [handler] : [{ hooks: [handler] }];
  }
  return client === 'antigravity-cli' ? { 'contribute-recorder': hooks } : { hooks };
}
export function hookDefinitionDigest(client: ClientId): string { return sha256Bytes(Buffer.from(JSON.stringify(hookDefinition(client)))); }
/** Adds only this named recorder. Existing hooks remain and are inventoried by the run. */
export async function installWorkspaceHooks(client: ClientId, workspace: string): Promise<{ path: string; sha256: string }> {
  const path = join(workspace, client === 'codex' ? '.codex' : '.agents', 'hooks.json');
  let existing: JsonObject = {};
  try { existing = object(parseJsonStrict(await readBounded(path, 2 * 1024 * 1024))); }
  catch (error) { if (object(error).code !== 'ENOENT') throw error; }
  const recorder = hookDefinition(client);
  if (client === 'antigravity-cli') {
    if (existing['contribute-recorder'] && JSON.stringify(existing['contribute-recorder']) !== JSON.stringify(recorder['contribute-recorder'])) throw new ContributeError('HOOK_NAME_CONFLICT', 'The workspace already defines a different contribution recorder.', 3, 'Review that hook before preparing a new workspace.');
    existing['contribute-recorder'] = recorder['contribute-recorder']!;
  } else {
    const combined = { ...object(existing.hooks) };
    for (const [event, groups] of Object.entries(object(recorder.hooks))) {
      const previous = combined[event];
      if (previous !== undefined && !Array.isArray(previous)) throw new ContributeError('HOOK_CONFIG_INVALID', 'The existing hook configuration is malformed.', 3, 'Fix the native hook configuration before starting.');
      const existingGroups = Array.isArray(previous) ? previous : [];
      combined[event] = [...existingGroups, ...(groups as []).filter(group => !existingGroups.some(prior => JSON.stringify(prior) === JSON.stringify(group)))];
    }
    existing.hooks = combined;
  }
  await mkdir(dirname(path), { recursive: true, mode: 0o700 });
  const bytes = Buffer.from(`${JSON.stringify(existing, null, 2)}\n`); await writeAtomic(path, bytes);
  return { path, sha256: sha256Bytes(bytes) };
}
/** Native hooks write bounded private envelopes; output never changes agent context or tool decisions. */
export async function captureHook(input: AsyncIterable<Buffer | string>, environment = process.env): Promise<JsonObject> {
  const output = environment.CONTRIBUTE_HOOK_DIRECTORY;
  const parts: Buffer[] = []; let size = 0;
  for await (const raw of input) { const bytes = Buffer.isBuffer(raw) ? raw : Buffer.from(raw); size += bytes.length; if (size > 2 * 1024 * 1024) throw new Error('Hook input exceeds limit'); parts.push(bytes); }
  const value = parseJsonStrict(Buffer.concat(parts), { maxBytes: 2 * 1024 * 1024 });
  if (Array.isArray(value) || value === null || typeof value !== 'object') throw new Error('Hook input is not an object');
  // Antigravity requires an explicit neutral decision. "allow" delegates to
  // subsequent hooks and the normal permission policy; it is not auto_approve.
  const response: JsonObject = value.hookEventName === 'PreToolUse' ? { decision: 'allow' } : {};
  if (!output) return response;
  const directory = resolve(output), info = await lstat(directory);
  if (!info.isDirectory() || info.isSymbolicLink()) throw new Error('Unsafe recorder directory');
  const waitMs = isTerminalHook(value.hook_event_name ?? value.hookEventName ?? value.event) ? TERMINAL_LOCK_WAIT_MS : LOCK_WAIT_MS;
  const receivedAt = new Date().toISOString(), deadline = performance.now() + waitMs;
  while (true) {
    try {
      await withFileLock(join(directory, '.sequence.lock'), async () => {
        let next = 0, total = 0;
        try {
          const state = object(parseJsonStrict(await readBounded(join(directory, '.sequence.json'), 4096)));
          if (!Number.isSafeInteger(state.next) || !Number.isSafeInteger(state.total_bytes) || Number(state.next) < 0 || Number(state.total_bytes) < 0) throw new Error('Invalid hook sequence');
          next = Number(state.next); total = Number(state.total_bytes);
        } catch (error) { if (object(error).code !== 'ENOENT') throw error; }
        const bytes = Buffer.from(`${JSON.stringify({ sequence: next, received_at: receivedAt, payload: value })}\n`);
        if (next >= 100_000 || total + bytes.length > 1024 * 1024 * 1024) throw new Error('Hook capture ceiling reached');
        // Allocate before writing: a crash becomes a detectable missing sequence, never a silently reordered event.
        await writeAtomic(join(directory, '.sequence.json'), `${JSON.stringify({ next: next + 1, total_bytes: total + bytes.length })}\n`);
        const path = join(directory, `${String(next).padStart(12, '0')}-${randomUUID()}.json`);
        const file = await open(path, constants.O_WRONLY | constants.O_CREAT | constants.O_EXCL | (constants.O_NOFOLLOW ?? 0), 0o600);
        try { await file.writeFile(bytes); await file.sync(); } finally { await file.close(); }
      });
      return response;
    } catch (error) {
      if (object(error).code !== 'STATE_LOCKED' || performance.now() >= deadline) throw error;
      await new Promise(resolveWait => setTimeout(resolveWait, 10));
    }
  }
}
export async function captureHookFailure(environment = process.env): Promise<void> {
  const directory = environment.CONTRIBUTE_HOOK_DIRECTORY;
  if (!directory) return;
  const info = await lstat(directory); if (!info.isDirectory() || info.isSymbolicLink()) return;
  await writeFile(join(directory, `failure-${randomUUID()}.json`), '{"capture_failed":true}\n', { flag: 'wx', mode: 0o600 });
}
