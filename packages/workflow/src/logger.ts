/** Structured JSON logging. Never receives a payload, a hook token or what an application answered. */

export type LogFields = Readonly<Record<string, string | number | boolean | null | undefined>>;

export interface Logger {
  warn(message: string, fields?: LogFields): void;
  error(message: string, fields?: LogFields): void;
}

function lineOf(level: 'warn' | 'error', message: string, fields: LogFields): string {
  return JSON.stringify({ level, msg: message, component: 'workflow', ...fields });
}

/** A logger that says `base` with everything it logs. */
export function createLogger(base: LogFields = {}): Logger {
  return {
    warn: (message, fields) => {
      console.warn(lineOf('warn', message, { ...base, ...fields }));
    },
    error: (message, fields) => {
      console.error(lineOf('error', message, { ...base, ...fields }));
    },
  };
}

/** What failed, for a log: an error of workerd's or of this package's, never an application's. */
export function detailOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}
