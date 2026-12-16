import type { ClientId, JsonObject, TaskV1 } from '../contracts/types.js';
import { ContributeError } from '../shared/errors.js';
import type { NativeParticipation, ProbeOptions } from './client.js';
import type { RunState } from './types.js';

export type Policy = {
  setups: NativeParticipation['setup'][]; platforms: 'any' | 'listed';
  models?: string[]; client_versions?: Partial<Record<ClientId, string>>;
  optional_commands?: string[]; upstream?: string;
  desktop_background?: string; desktop_reply?: string;
};
function object(value: unknown): value is JsonObject {
  return !!value && typeof value === 'object' && !Array.isArray(value);
}
function strings(value: unknown): value is string[] {
  return Array.isArray(value) && value.every(v => typeof v === 'string' && v.trim() === v && !!v) && new Set(value).size === value.length;
}
export function participationPolicy(task: TaskV1): Policy | undefined {
  const p = task.extensions?.participation;
  if (p === undefined) return undefined; // Frozen revisions retain their original rules.
  const fields = ['setups','platforms','models','client_versions','optional_commands','upstream','desktop_background','desktop_reply'];
  if (!object(p) || Object.keys(p).some(k => !fields.includes(k)) ||
      !strings(p.setups) || !p.setups.length || p.setups.some(v => !['existing','dedicated'].includes(v)) ||
      !['any','listed'].includes(String(p.platforms)) || typeof p.platforms !== 'string' ||
      (p.models !== undefined && (!strings(p.models) || !p.models.length)) ||
      (p.client_versions !== undefined && (!object(p.client_versions) || Object.entries(p.client_versions).some(([k,v]) =>
        !['codex','claude-code'].includes(k) || typeof v !== 'string' || !/^\d+\.\d+\.\d+$/.test(v)))) ||
      (p.optional_commands !== undefined && (!strings(p.optional_commands) || p.optional_commands.some(id => !task.prerequisites.commands.some(c => c.id === id)))) ||
      (p.upstream !== undefined && (typeof p.upstream !== 'string' || !/^https:\/\/github\.com\/[a-zA-Z0-9-]+\/[a-zA-Z0-9_.-]+\/?$/.test(p.upstream))) ||
      (task.condition.allowed_surfaces.includes('desktop') && (!p.setups.includes('existing') || !task.condition.allowed_access.includes('native') ||
        ![p.desktop_background,p.desktop_reply].every(v => typeof v === 'string' && v.trim() && !/[\r\n\0]/.test(v)) || p.desktop_background === p.desktop_reply)))
    throw new ContributeError('PARTICIPATION_POLICY', 'The published participation rules are invalid.', 3, 'Correct the task rules before collecting trials.');
  return p as Policy;
}
export function participationProblems(task: TaskV1, value: unknown, client: ClientId, surface: string, version: string, model: string, preflight = false): string[] {
  const p = participationPolicy(task);
  if (!p) return value === undefined ? [] : ['This historical task cannot change recording policy.'];
  if (!object(value) || !['existing','dedicated'].includes(String(value.setup)) || typeof value.setup !== 'string' ||
      !['cli','desktop'].includes(String(value.surface)) || typeof value.surface !== 'string' ||
      typeof value.access !== 'string' || typeof value.network !== 'boolean' || Object.keys(value).length !== 4) return ['Missing or invalid participation declaration.'];
  const mode = value as NativeParticipation, errors: string[] = [];
  if (!p.setups.includes(mode.setup)) errors.push('Setup is not allowed.');
  if (surface !== mode.surface || !task.condition.allowed_surfaces.includes(mode.surface)) errors.push('Surface differs from the task or declaration.');
  const access = client === 'codex' ? (mode.setup === 'existing' ? ['native','read-only','workspace-write','danger-full-access'] : ['read-only','workspace-write']) : client === 'claude-code' ?
    (mode.surface === 'desktop' ? ['native'] : mode.setup === 'dedicated' ? ['acceptEdits'] : ['native','auto','acceptEdits']) : [];
  if (!access.includes(mode.access) || !task.condition.allowed_access.includes(mode.access)) errors.push('Access mode is not allowed for this client and setup.');
  if (client === 'codex' && ['native','danger-full-access'].includes(mode.access) && !mode.network) errors.push('A network-disabled task requires an enforceable sandbox; native or unrestricted access cannot declare network isolation.');
  if (mode.surface === 'desktop' && (client !== 'claude-code' || mode.setup !== 'existing')) errors.push('App collection requires an existing Claude setup.');
  if (mode.network !== task.condition.allowed_tools.includes('network')) errors.push('Network policy differs from the task.');
  if (p.models && (!preflight || model !== 'select-before-start') && !p.models.includes(model)) errors.push('Model is outside the published allowlist.');
  if (p.client_versions?.[client] && p.client_versions[client] !== version && !(preflight && mode.surface === 'desktop' && version === 'pending')) errors.push('Client version differs from the published pin.');
  return errors;
}
export function runProbe(run: RunState): ProbeOptions {
  const participation = run.execution_declaration.extensions?.participation as NativeParticipation | undefined;
  return { executable: run.capabilities.executable, includedPlanDeclared: run.capabilities.authentication.included_plan_declared,
    ...(participation ? { participation } : {}), ...(run.profile_directory ? { profileDirectory: run.profile_directory } : {}) };
}
