/** Structured JSON logging for the little this Worker reports: a read of the bucket that failed. */

import { boundLogField } from '../observability/logger.ts';

export type LogFields = Record<string, string | number | boolean | null | undefined>;

export function logError(message: string, fields: LogFields = {}): void {
  // A null-prototype target, so a field named `__proto__` is kept as a field and not folded into
  // the object's prototype — a plain `{}` assignment would silently drop it.
  const bounded: LogFields = Object.create(null) as LogFields;
  for (const [key, value] of Object.entries(fields)) {
    bounded[key] = typeof value === 'string' ? boundLogField(value) : value;
  }
  console.error(JSON.stringify({ level: 'error', msg: message, component: 'blob', ...bounded }));
}
