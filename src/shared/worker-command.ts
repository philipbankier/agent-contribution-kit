import type { Command } from 'commander';
import { resolve } from 'node:path';
import { parseJsonStrict } from '../contracts/index.js';
import { createLinuxWorker, type LinuxWorkerOptions, type WorkerCommand, type WorkspaceInput } from '../worker/index.js';
import { ContributeError } from './errors.js';
import { readBounded } from './io.js';

/** Creator-owned execution configuration; never loaded from a submitted artifact. */
export function workerConfiguration(value: unknown): { worker: LinuxWorkerOptions; command: WorkerCommand; inputs: WorkspaceInput[] } {
  const object = (v: unknown): v is Record<string, unknown> => v !== null && typeof v === 'object' && !Array.isArray(v);
  const keys = (v: Record<string, unknown>, allowed: string[]) => Object.keys(v).every(k => allowed.includes(k));
  const fail = (): never => { throw new ContributeError('WORKER_CONFIG_INVALID', 'The local worker configuration is malformed or has unsupported fields.', 2, 'Use a reviewed creator-owned worker, command and inputs configuration.'); };
  if (!object(value) || !keys(value, ['worker', 'command', 'inputs']) || !object(value.worker) || !object(value.command) || !Array.isArray(value.inputs)) return fail();
  const w = value.worker, c = value.command;
  if (!keys(w, ['jobRoot', 'readOnlyMounts', 'limits']) || typeof w.jobRoot !== 'string' || !Array.isArray(w.readOnlyMounts) || !w.readOnlyMounts.every(m => object(m) && keys(m, ['source', 'target']) && typeof m.source === 'string' && typeof m.target === 'string')) return fail();
  if (w.limits !== undefined && (!object(w.limits) || !keys(w.limits, ['memory_bytes', 'processes', 'cpu_percent', 'capture_bytes', 'writable_bytes', 'writable_entries', 'file_bytes', 'timeout_seconds']) || !Object.values(w.limits).every(n => typeof n === 'number' && Number.isFinite(n)))) return fail();
  if (!keys(c, ['implementation_id', 'executable', 'argv', 'cwd', 'timeout_seconds', 'env', 'requires_disposable_worker']) || typeof c.implementation_id !== 'string' || typeof c.executable !== 'string' || typeof c.cwd !== 'string' || typeof c.timeout_seconds !== 'number' || !Array.isArray(c.argv) || !c.argv.every(a => typeof a === 'string') || !object(c.env) || !Object.values(c.env).every(v => typeof v === 'string') || c.requires_disposable_worker !== true) return fail();
  if (!value.inputs.every(i => object(i) && keys(i, ['source', 'target']) && typeof i.source === 'string' && typeof i.target === 'string')) return fail();
  return structuredClone(value) as unknown as { worker: LinuxWorkerOptions; command: WorkerCommand; inputs: WorkspaceInput[] };
}

export function registerWorkerCommand(program: Command, output: (data: unknown, message: string, next?: string | null) => void): void {
  program.command('run-check').description('Run a reviewed creator check inside the disposable Linux worker')
    .requiredOption('--config <path>', 'Creator-owned worker, command and input configuration JSON')
    .requiredOption('--reviewed-config', 'Confirm the runtime mounts and command were reviewed independently of donor files')
    .action(async options => {
      const configuration = workerConfiguration(parseJsonStrict(await readBounded(resolve(options.config), 1024 * 1024)));
      const worker = await createLinuxWorker(configuration.worker), controller = new AbortController();
      const stop = () => controller.abort(); process.once('SIGINT', stop); process.once('SIGTERM', stop);
      try {
        const result = await worker.run(configuration.command, { inputs: configuration.inputs, signal: controller.signal });
        output(result, 'Isolated command finished; outputs and logs remain private.', 'Inspect the profile report before recording a technical finding. Exit zero alone is not a passing artifact check.');
        if (result.termination !== 'exited' || result.exit_code !== 0) process.exitCode = 6;
      } finally { process.removeListener('SIGINT', stop); process.removeListener('SIGTERM', stop); }
    });
}
