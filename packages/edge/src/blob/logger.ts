/** Structured JSON logging for the little this Worker reports: a read of the bucket that failed. */

import { boundLogField } from '../observability/logger.ts';

export type LogFields = Record<string, string | number | boolean | null | undefined>;

export function logError(message: string, fields: LogFields = {}): void {
  const bounded: LogFields = {};
  for (const [key, value] of Object.entries(fields)) {
    bounded[key] = typeof value === 'string' ? boundLogField(value) : value;
  }
  console.error(JSON.stringify({ level: 'error', msg: message, component: 'blob', ...bounded }));
}
