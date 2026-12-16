import { mkdir, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { assertRecord, parseRecord, sha256Bytes, type JsonObject } from '../contracts/index.js';
import { participationPolicy } from '../core/participation.js';
import { ContributeError } from '../shared/errors.js';
import { readBounded, resolveWithin } from '../shared/io.js';

type Restrictions = {
  dedicated?: boolean; cli_only?: boolean; listed_platforms?: boolean; network_off?: boolean;
  complete_evidence?: boolean; explicit_access?: boolean; require_commands?: boolean; require_human_steps?: boolean;
  reserve_bytes?: number; models?: string[]; client_versions?: Record<string,string>;
};
const switches = ['dedicated','cli_only','listed_platforms','network_off','explicit_access','require_commands','require_human_steps','complete_evidence'];
function invalid(message: string): never {
  throw new ContributeError('TASK_CONFIGURATION', message, 2, 'Review the creator options in docs/participation.md. Publish only a new revision.');
}

/** Create new task bytes. Never reinterpret an existing immutable condition. */
export async function configureTask(path: string, revision: string, destination: string, strict: unknown = {}) {
  if (!/^[a-z0-9]+(?:[-_][a-z0-9]+)*$/.test(revision)) invalid('Use a short lowercase revision slug.');
  if (!strict || typeof strict !== 'object' || Array.isArray(strict)) invalid('Expected a creator options object.');
  for (const [key,value] of Object.entries(strict)) {
    if (switches.includes(key) ? value !== true : !['reserve_bytes','models','client_versions'].includes(key)) invalid('Unknown or disabled restriction: ' + key);
  }
  const options = strict as Restrictions;
  if (options.reserve_bytes !== undefined && (!Number.isSafeInteger(options.reserve_bytes) || options.reserve_bytes < 0)) invalid('Reserve must be a nonnegative integer.');
  const task = parseRecord('task', await readBounded(path, 16 * 1024 * 1024));
  if (task.revision === revision) invalid('Choose a new immutable revision.');
  const files = [task.seed, ...task.instructions.skills, ...task.instructions.scoped_files];
  const material = await Promise.all(files.map(async f => {
    const bytes = await readBounded(await resolveWithin(dirname(path), f.path), 16 * 1024 * 1024);
    if (sha256Bytes(bytes) !== f.sha256) invalid('Source material differs from its digest.');
    return { path: f.path, bytes };
  }));
  const upstream = participationPolicy(task)?.upstream;
  const previous = task.revision;
  task.revision = revision;
  task.condition.id = task.id + '-' + revision;
  task.condition.settings = 'contributor_selected';
  delete task.condition.fixed_configuration;
  const desktop = !options.cli_only && !options.dedicated && !options.explicit_access;
  task.condition.allowed_surfaces = desktop ? ['cli','desktop'] : ['cli'];
  task.condition.allowed_access = desktop || (!options.dedicated && !options.explicit_access) ? ['native','auto','acceptEdits','workspace-write','danger-full-access'] : ['acceptEdits','workspace-write'];
  if (!options.complete_evidence) task.condition.required_capabilities = task.condition.required_capabilities.filter(id => !['native-evidence','native-transcripts','hook-events','descendant-evidence'].includes(id));
  if (!options.network_off && !task.condition.allowed_tools.includes('network')) task.condition.allowed_tools.push('network');
  if (options.network_off) task.condition.allowed_tools = task.condition.allowed_tools.filter(t => t !== 'network');
  const requirements = task.prerequisites;
  requirements.disk_reserve_bytes = options.reserve_bytes ?? 0;
  requirements.disk_measurement = 'engineering_allowance';
  if (!options.require_human_steps) requirements.human_steps = [];
  const participation: JsonObject = {
    ...(upstream && !options.network_off ? { upstream } : {}),
    setups: options.dedicated ? ['dedicated'] : ['existing','dedicated'],
    platforms: options.listed_platforms ? 'listed' : 'any',
    optional_commands: options.require_commands ? [] : requirements.commands.map(c => c.id),
    ...(options.models !== undefined ? { models: options.models } : {}),
    ...(options.client_versions !== undefined ? { client_versions: options.client_versions } : {}),
    ...(desktop ? { desktop_background: 'This is a recorded benchmark trial. The prompt is the complete, unmodified task.',
      desktop_reply: 'Please continue using your own judgment.' } : {})
  };
  task.extensions = { ...task.extensions, evidence_policy: (strict as Record<string,unknown>).complete_evidence === true ? 'strict' : 'reviewed', previous_revision: previous, participation };
  delete task.extensions.readiness;
  for (const role of task.deliverables) if (!role.allowed_absence_reasons.includes('unavailable')) role.allowed_absence_reasons.push('unavailable');
  assertRecord('task', task);
  participationPolicy(task);
  await mkdir(destination, { mode: 0o755 });
  for (const entry of material) {
    const target = await resolveWithin(destination, entry.path, true);
    await mkdir(dirname(target), { recursive: true });
    await writeFile(target, entry.bytes, { flag: 'wx' });
  }
  await writeFile(join(destination, 'task.json'), JSON.stringify(task, null, 2) + '\n', { flag: 'wx' });
  return { task: task.id + '@' + revision, destination, participation, restrictions: strict,
    retained_requirements: { inputs: task.inputs.filter(i => i.required).map(i => i.id),
      hardware: requirements.hardware_checks.map(c => c.id), capabilities: task.condition.required_capabilities,
      tools: task.condition.allowed_tools, surfaces: task.condition.allowed_surfaces, access: task.condition.allowed_access } };
}
