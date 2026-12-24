/** Structured JSON logs; never include headers, cookies or bodies. */
export type LogFields = Record<string, string | number | boolean | undefined>;

/**
 * The most of a field's text a line keeps. A request steers what lands in a field — a path, an
 * image URL, an error message built from the request — so without a cap one crafted request could
 * make a single line arbitrarily large: costly to ship, and liable to be dropped or cut where the
 * line is collected. A value past the cap keeps its start and says how much was left off, so the
 * line stays valid JSON and bounded whatever the request carried. A kibibyte is far more than any
 * field this package logs on purpose.
 */
export const MAX_LOG_FIELD_LENGTH = 1024;

/** Cap one field's text so no single line grows without bound; shared with the blob Worker's log. */
export function boundLogField<T extends string | number | boolean | null | undefined>(
  value: T,
): T | string {
  if (typeof value !== 'string' || value.length <= MAX_LOG_FIELD_LENGTH) {
    return value;
  }
  return `${value.slice(0, MAX_LOG_FIELD_LENGTH)}…(+${value.length - MAX_LOG_FIELD_LENGTH})`;
}

export function logWarn(message: string, fields: LogFields = {}): void {
  const bounded: LogFields = {};
  for (const [key, value] of Object.entries(fields)) {
    bounded[key] = boundLogField(value);
  }
  const line = { level: 'warn', message, ...bounded };
  // The line's own level and message stand, first as ever, whatever the fields name.
  console.warn(JSON.stringify({ ...line, level: 'warn', message }));
}
