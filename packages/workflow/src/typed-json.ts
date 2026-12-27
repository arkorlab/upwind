/**
 * JSON that keeps a byte array a byte array and a date a date: how a queued message of the Workflow
 * SDK's is carried from the World to the workflow Function. The SDK's messages hold both — the first
 * delivery of a run carries the run's input as bytes (`runInput`), a message its `requestedAt` as a
 * date — and plain JSON keeps neither.
 *
 * Bytes travel as base64 under a key the SDK never writes, dates as their milliseconds. A message is
 * the SDK's own object, and an application's values are in it as bytes the SDK serialized; one that
 * carried either key all the same would come back as something else, so it is refused.
 */

const BYTES = '$wf:b64';
const DATE = '$wf:date';

/** Code units handed to `String.fromCodePoint` at once: more would run past its argument limit. */
const CHUNK = 0x80_00;

function toBase64(bytes: Uint8Array): string {
  let binary = '';
  for (let at = 0; at < bytes.length; at += CHUNK) {
    binary += String.fromCodePoint(...bytes.subarray(at, at + CHUNK));
  }
  return btoa(binary);
}

function fromBase64(text: string): Uint8Array {
  const binary = atob(text);
  const bytes = new Uint8Array(binary.length);
  for (let at = 0; at < binary.length; at += 1) {
    bytes[at] = binary.codePointAt(at) ?? 0;
  }
  return bytes;
}

function isReserved(value: unknown): boolean {
  return (
    typeof value === 'object' &&
    value !== null &&
    !Array.isArray(value) &&
    (Object.hasOwn(value, BYTES) || Object.hasOwn(value, DATE))
  );
}

export function stringifyTyped(value: unknown): string {
  return JSON.stringify(value, function replacer(this: Record<string, unknown>, key, current) {
    // The value before `toJSON`; the root's holder is an object whose one key is `''`.
    const raw = this[key];
    if (raw instanceof Uint8Array) {
      return { [BYTES]: toBase64(raw) };
    }
    if (raw instanceof ArrayBuffer) {
      return { [BYTES]: toBase64(new Uint8Array(raw)) };
    }
    if (raw instanceof Date) {
      return { [DATE]: raw.getTime() };
    }
    if (isReserved(current)) {
      throw new TypeError(`a message carries a key typed JSON reserves (${BYTES}, ${DATE})`);
    }
    return current as unknown;
  });
}

/** The value under `key`, where an object holds that key and no other. */
function only(value: unknown, key: string): unknown {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    return undefined;
  }
  return Object.keys(value).length === 1 ? (value as Record<string, unknown>)[key] : undefined;
}

export function parseTyped(text: string): unknown {
  return JSON.parse(text, (_key, current: unknown) => {
    const bytes = only(current, BYTES);
    if (typeof bytes === 'string') {
      return fromBase64(bytes);
    }
    const ms = only(current, DATE);
    if (typeof ms === 'number') {
      // eslint-disable-next-line unicorn/prefer-temporal -- Temporal is not available in the Workers runtime, and the SDK's messages hold `Date`s.
      return new Date(ms);
    }
    return current;
  });
}
