import { Option, type Command } from 'commander';
import { resolve } from 'node:path';
import { runHandReadiness, observeHandSource, verifyHandSourceProvenance } from '../hand/index.js';
import { ContributeError } from './errors.js';

/** Explicit local controls. Never loads candidate code or changes a published seed. */
export function registerHandCommands(program: Command, output: (data: unknown, message: string, next?: string | null) => void): void {
  program.command('check-hand').description('Test local Blender save/render/GLB and MP4 delivery using an authored control')
    .requiredOption('--out <path>', 'New private control directory under an existing parent')
    .requiredOption('--blender <path>', 'Trusted Blender 5 executable')
    .requiredOption('--ffmpeg <path>', 'Trusted ffmpeg executable')
    .requiredOption('--ffprobe <path>', 'Trusted ffprobe executable')
    .option('--timeout-seconds <seconds>', 'Per-tool timeout, from 1 to 600 seconds', '180')
    .action(async options => {
      const timeoutSeconds = Number(options.timeoutSeconds);
      if (!Number.isSafeInteger(timeoutSeconds) || timeoutSeconds < 1 || timeoutSeconds > 600) throw new ContributeError('HAND_LIMIT', 'The timeout must be an integer from 1 to 600 seconds.', 2, 'Set --timeout-seconds before running the local control.');
      const controller = new AbortController(), stop = () => controller.abort();
      process.once('SIGINT', stop); process.once('SIGTERM', stop);
      try {
        const report = await runHandReadiness({ directory: resolve(options.out), blender: { executable: resolve(options.blender) }, ffmpeg: { executable: resolve(options.ffmpeg) }, ffprobe: { executable: resolve(options.ffprobe) }, timeoutSeconds, signal: controller.signal });
        output(report, report.status === 'pass' ? 'Local hand format controls passed.' : 'Local hand format controls need attention.', 'Verify reference-image generation separately in the selected native client. This control is not a scored hand result.');
        if (report.status !== 'pass') process.exitCode = 3;
      } finally { process.removeListener('SIGINT', stop); process.removeListener('SIGTERM', stop); }
    });

  program.command('observe-hand-source').description('Record the source checkout as observed now without altering it')
    .requiredOption('--repository <path>', 'Existing local source checkout')
    .requiredOption('--out <path>', 'New private observation JSON outside the checkout')
    .addOption(new Option('--phase <phase>', 'Observation phase; this label does not prove timing').choices(['initial', 'final']).makeOptionMandatory())
    .option('--initial <path>', 'Previously captured initial observation, for a final observation')
    .option('--git <path>', 'Trusted Git executable; defaults to Git on PATH')
    .action(async options => {
      const result = await observeHandSource({ repository: resolve(options.repository), outputFile: resolve(options.out), phase: options.phase, ...(options.initial ? { initialObservationFile: resolve(options.initial) } : {}), ...(options.git ? { git: { executable: resolve(options.git) } } : {}) });
      output({ path: result.path, sha256: result.sha256, observation_id: result.observation.observation_id, phase: result.observation.phase, commit: result.observation.commit, tree: result.observation.tree, changed_paths: result.observation.status.length, blockers: result.observation.blockers, proves_before_method_study: false }, 'Current source observation saved privately.', 'Link the original observation to native timing evidence; a final checkout cannot establish earlier inputs.');
      if (result.observation.blockers.length) process.exitCode = 3;
    });

  program.command('verify-hand-source').description('Compare captured source observations without claiming attestation')
    .requiredOption('--final <path>', 'Previously captured final observation')
    .option('--initial <path>', 'Previously captured initial observation')
    .action(async options => {
      const report = await verifyHandSourceProvenance({ finalObservationFile: resolve(options.final), ...(options.initial ? { initialObservationFile: resolve(options.initial) } : {}) });
      output(report, 'Source observations compared.', 'Review native timing, tools and references separately before grouping benchmark conditions.');
      if (report.status !== 'consistent-observations') process.exitCode = 3;
    });
}
