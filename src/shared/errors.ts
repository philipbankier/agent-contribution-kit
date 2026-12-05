export type ExitCode = 2 | 3 | 4 | 5 | 6 | 7 | 8 | 9;

export class ContributeError extends Error {
  constructor(
    public readonly code: string,
    message: string,
    public readonly exitCode: ExitCode,
    public readonly nextAction: string,
    public readonly details: unknown = null,
  ) { super(message); this.name = 'ContributeError'; }
}

export function errorResult(error: unknown) {
  if (error instanceof ContributeError) {
    return { ok: false, code: error.code, message: error.message, next_action: error.nextAction, data: error.details };
  }
  // Raw provider errors may contain credentials or private paths. They are not public diagnostics.
  return { ok: false, code: 'INTERNAL_ERROR', message: 'The operation could not complete.', next_action: 'Retry after checking the local diagnostic context.', data: null };
}

export function success<T>(data: T, message = 'Operation completed.') {
  return { ok: true, code: 'OK', message, next_action: null, data };
}
