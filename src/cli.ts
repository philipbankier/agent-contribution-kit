#!/usr/bin/env node
import { Command } from 'commander';
import { readFileSync } from 'node:fs';
import { ContributeError, errorResult } from './shared/errors.js';

const pkg = JSON.parse(readFileSync(new URL('../../package.json', import.meta.url), 'utf8')) as { version: string };
export const program = new Command()
  .name('contribute')
  .description('Contribute recorded agent trials and reviewed improvements using your own subscription.')
  .version(pkg.version)
  .option('--json', 'Print structured results')
  .showHelpAfterError();

program.exitOverride();
try { await program.parseAsync(process.argv); }
catch (error) {
  const commanderCode = (error as { code?: string }).code;
  if (commanderCode === 'commander.helpDisplayed' || commanderCode === 'commander.version') process.exitCode = 0;
  else {
    const mapped = commanderCode?.startsWith('commander.')
      ? new ContributeError('INVALID_ARGUMENT', 'The command or its options are invalid.', 2, 'Run contribute --help.') : error;
    if (process.argv.includes('--json')) process.stdout.write(`${JSON.stringify(errorResult(mapped))}\n`);
    else if (mapped instanceof ContributeError) process.stderr.write(`${mapped.message}\n${mapped.nextAction}\n`);
    process.exitCode = mapped instanceof ContributeError ? mapped.exitCode : 9;
  }
}
