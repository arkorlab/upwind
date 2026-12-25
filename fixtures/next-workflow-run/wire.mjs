/**
 * How a call of the World, and what it answers, is written between a Function and the runner: JSON,
 * with the two values it has no form for tagged as `@workflow/world-local` tags them in the messages
 * of its own queue, so that one reading does for both.
 */
export function encode(value) {
  return JSON.stringify(value, function tag(key, item) {
    // `JSON.stringify` has called a date's `toJSON` before it asks about it.
    const raw = this[key];
    if (raw instanceof Date) return { __type: 'Date', value: raw.toISOString() };
    if (raw instanceof AbortSignal) return undefined;
    return item instanceof Uint8Array
      ? { __type: 'Uint8Array', data: Buffer.from(item).toString('base64') }
      : item;
  });
}

export function decode(text) {
  return JSON.parse(text, (_key, item) => {
    if (item?.__type === 'Date') return new Date(item.value);
    return item?.__type === 'Uint8Array' ? new Uint8Array(Buffer.from(item.data, 'base64')) : item;
  });
}
