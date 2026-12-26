/** Structured JSON logs; never include headers, cookies or bodies. */
export type LogFields = Record<string, string | number | boolean | undefined>;

/**
 * The most of a field's text a line keeps, counted in UTF-16 code units. A request steers what
 * lands in a field — a path, an image URL, an error message built from the request — so without a
 * cap one crafted request could make a single line arbitrarily large: costly to ship, and liable
 * to be dropped or cut where the line is collected. A value past the cap keeps its start and says
 * how much was left off, so the line stays valid JSON and bounded whatever the request carried. A
 * kibibyte of code units is far more than any field this package logs on purpose.
 *
 * Counted in code units rather than bytes on purpose: `length` and `slice` are bounded whatever a
 * crafted request sends, where encoding the whole value to weigh its bytes would do work that grows
 * with it — the very cost the cap is here to deny. A thousand code units is at most a few KiB of
 * UTF-8, still small enough to ship.
 */
export const MAX_LOG_FIELD_LENGTH = 1024;

/** UTF-16 lead surrogates: the high half of a pair, meaningless on its own. */
const LEAD_SURROGATE_MIN = 0xd8_00;
const LEAD_SURROGATE_MAX = 0xdb_ff;

/**
 * Cap one field's text so no single line grows without bound; shared with the blob Worker's log.
 * The result stays within `MAX_LOG_FIELD_LENGTH` code units — the "+N left off" marker counts
 * against the cap — and the cut falls between whole code points, so it never leaves a lone
 * surrogate that a reader would ship as a replacement character.
 */
export function boundLogField(value: string): string {
  if (value.length <= MAX_LOG_FIELD_LENGTH) {
    return value;
  }
  // Reserve room for the marker from the cap. Its only variable-width part is the omitted count,
  // which has no more digits than the whole length, so the marker written for the whole length is
  // as wide as the real one ever gets.
  const reserve = `…(+${value.length})`.length;
  let head = value.slice(0, MAX_LOG_FIELD_LENGTH - reserve);
  // Don't halve a surrogate pair: a lead kept without its trail would ship as U+FFFD. The last code
  // unit on its own reads back as a lead surrogate exactly when the cut fell inside a pair.
  const lastCodePoint = head.slice(-1).codePointAt(0);
  if (
    lastCodePoint !== undefined &&
    lastCodePoint >= LEAD_SURROGATE_MIN &&
    lastCodePoint <= LEAD_SURROGATE_MAX
  ) {
    head = head.slice(0, -1);
  }
  return `${head}…(+${value.length - head.length})`;
}

export function logWarn(message: string, fields: LogFields = {}): void {
  // A null-prototype target, so a field named `__proto__` is kept as a field and not folded into
  // the object's prototype — a plain `{}` assignment would silently drop it.
  const bounded: LogFields = Object.create(null) as LogFields;
  for (const [key, value] of Object.entries(fields)) {
    bounded[key] = typeof value === 'string' ? boundLogField(value) : value;
  }
  const line = { level: 'warn', message, ...bounded };
  // The line's own level and message stand, first as ever, whatever the fields name.
  console.warn(JSON.stringify({ ...line, level: 'warn', message }));
}
