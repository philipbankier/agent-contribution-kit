import { mkdir, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import type { ClientCapabilities } from '../core/client.js';
import type { PrepareRunOptions } from '../core/types.js';
import type { TaskV1 } from '../contracts/types.js';
import { canonicalJson } from '../contracts/index.js';
import { hookDefinition } from '../clients/hooks.js';
import { ADAPTER_VERSION } from '../clients/compatibility.js';
import { object } from '../clients/probe.js';
import { ContributeError } from '../shared/errors.js';
import { resolveWithin } from '../shared/io.js';

export function desktopProtocol(task: TaskV1): { background: string; reply: string } {
  const { desktop_background: background, desktop_reply: reply } = object(task.extensions?.participation);
  if (!task.condition.allowed_surfaces.includes('desktop') || typeof background !== 'string' || typeof reply !== 'string' ||
      [background, reply].some(text => !text.trim() || /[\r\n\0]/.test(text)) || background === reply)
    throw new ContributeError('DESKTOP_PROTOCOL_MISSING', 'Desktop trials need separate published background and reply lines.', 3, 'Use a desktop-enabled task revision.');
  return { background, reply };
}

/** No CLI probe or implied application login. The actual version is read from the trial transcript. */
export function desktopCapabilities(options: PrepareRunOptions): ClientCapabilities {
  const blockers: ClientCapabilities['blockers'] = [];
  const mode = object(options.probeOptions?.participation);
  if (options.adapter.id !== 'claude-code' || mode.setup !== 'existing' || mode.surface !== 'desktop' ||
      options.accessMode !== 'native' || mode.access !== 'native' || (options.limit && options.limit.kind !== 'none'))
    blockers.push({ code: 'DESKTOP_MODE', message: 'App sessions require existing Claude Code, native permissions and no kit deadline.', next_action: 'Select the existing desktop setup and --mode native, or choose the CLI for a timed trial.' });
  try { desktopProtocol(options.task); }
  catch (error) { if (!(error instanceof ContributeError)) throw error; blockers.push({ code: error.code, message: error.message, next_action: 'Use a task with a published desktop protocol.' }); }
  const attested = options.probeOptions?.includedPlanDeclared === true;
  return {
    client: 'claude-code', version: 'pending', adapter_version: ADAPTER_VERSION, executable: 'Claude.app',
    supported: blockers.length === 0, blockers,
    authentication: { client: 'claude-code', provider: 'anthropic', account_mode: attested ? 'subscription' : 'unknown',
      source: attested ? 'declared' : 'unavailable', included_plan_declared: attested, evidence: null },
    capabilities: ['native-evidence', 'native-transcripts', 'fresh-session'].map(id => ({ id, available: options.task.extensions?.evidence_policy === 'reviewed' ? id === 'fresh-session' : true, assurance: options.task.extensions?.evidence_policy === 'reviewed' ? 'declared' : 'evidenced' })),
  };
}

/** Only the fresh trial folder is changed. Never alter a contributor's trust or permission settings. */
export async function installDesktopHooks(workspace: string, directory: string): Promise<void> {
  const path = await resolveWithin(workspace, '.claude/settings.json', true);
  const output = join(directory, 'private', 'hooks', 'segment-1');
  await mkdir(output, { recursive: true, mode: 0o700 });
  await mkdir(dirname(path), { recursive: true, mode: 0o700 });
  const settings = { ...hookDefinition('claude-code'), env: { CONTRIBUTE_HOOK_DIRECTORY: output } };
  await writeFile(path, canonicalJson(settings), { flag: 'wx', mode: 0o600 });
}
