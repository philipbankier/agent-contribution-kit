import { captureHook, captureHookFailure } from './hooks.js';
try { process.stdout.write(`${JSON.stringify(await captureHook(process.stdin))}\n`); }
catch { await captureHookFailure().catch(() => undefined); process.stderr.write('Contribution evidence hook could not record this event.\n'); process.exitCode = 1; }
