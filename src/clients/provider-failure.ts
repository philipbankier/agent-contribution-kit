import type { JsonValue } from '../contracts/types.js';
import { object } from './probe.js';
import { readNdjson } from '../evidence/ndjson.js';

/** Publish only fixed diagnoses derived from a final native failed-turn record. */
export function codexProviderFailure(record: JsonValue) {
  const event = object(record), error = object(event.error);
  if (event.type !== 'turn.failed') return null;
  const message = typeof error.message === 'string' ? error.message : '';
  if (error.code === 'model_not_in_accessible_catalog' || /\bmodel_not_in_accessible_catalog\b/.test(message)) {
    return { code: 'model_not_in_accessible_catalog', next_action: 'Keep this attempt. Choose a model listed by the selected signed-in client for a new trial.' };
  }
  if (error.code === 'usage_limit_reached' || /\b(?:hit|reached|exceeded) your usage limit\b/i.test(message)) {
    return { code: 'usage_limit_reached', next_action: 'Keep the partial output. Check your subscription allowance in the native client before another authorized attempt.' };
  }
  return { code: 'native_turn_failed', next_action: 'Review the final provider error in the private native stream. An unrecognized provider message is retained locally.' };
}

export async function lastCodexProviderFailure(stdoutPath: string, maxTotalBytes: number) {
  let failure: ReturnType<typeof codexProviderFailure> = null;
  for await (const line of readNdjson(stdoutPath, { maxTotalBytes })) {
    if (line.kind === 'gap') return null;
    const event = object(line.value);
    if (event.type === 'turn.failed') failure = codexProviderFailure(line.value);
    if (event.type === 'turn.started' || event.type === 'turn.completed' || event.type === 'thread.started') failure = null;
  }
  return failure;
}
