import { dateOf } from './time.ts';

/**
 * How a value of the Workflow SDK's is kept in a SQLite row: as JSON text, with its binary payloads
 * and its dates set aside.
 *
 * The SDK's objects carry both — a step's input is a `Uint8Array` of its own serialization, a wait's
 * `resumeAt` a `Date` — and JSON keeps neither: an array of bytes would come back as an object of
 * numbered keys, a date as a string. So each byte array is moved into one blob beside the text and
 * replaced by where it sits there, and each date by its milliseconds, under keys nothing of the SDK's
 * writes. Compact for the payloads, exact both ways, and the text of a row can be read as it is.
 *
 * Nothing an application writes reaches this as an object: the SDK serializes every value of the
 * application's into bytes of its own first (an input, an output, a hook's metadata). An object that
 * carried one of the keys all the same would come back as something else, so it is refused.
 */

const BYTES = '__wf$b';
const DATE = '__wf$d';

const encoder = new TextEncoder();

/** An object carrying a key the codec's markers are made of, which would not come back as itself. */
function isReserved(value: unknown): boolean {
  return (
    typeof value === 'object' &&
    value !== null &&
    !Array.isArray(value) &&
    (Object.hasOwn(value, BYTES) || Object.hasOwn(value, DATE))
  );
}

export interface Encoded {
  readonly json: string;
  /** Every byte array the value held, one after another; `null` when it held none. */
  readonly blob: Uint8Array | null;
}

export function encode(value: unknown): Encoded {
  const parts: Uint8Array[] = [];
  let offset = 0;
  const json = JSON.stringify(
    value,
    function replacer(this: Record<string, unknown>, key, current) {
      // `this[key]` is the value before `toJSON`: a `Date` has turned into a string by `current`.
      // The root's holder is an object whose one key is `''`, so this reads the root as well.
      const raw = this[key];
      if (raw instanceof Uint8Array || raw instanceof ArrayBuffer) {
        const bytes = raw instanceof Uint8Array ? raw : new Uint8Array(raw);
        parts.push(bytes);
        const at = offset;
        offset += bytes.byteLength;
        return { [BYTES]: [at, bytes.byteLength] };
      }
      if (raw instanceof Date) {
        return { [DATE]: raw.getTime() };
      }
      if (isReserved(current)) {
        throw new TypeError(`a value carries a key the World's codec reserves (${BYTES}, ${DATE})`);
      }
      return current as unknown;
    },
  );
  if (parts.length === 0) {
    return { json, blob: null };
  }
  const blob = new Uint8Array(offset);
  let at = 0;
  for (const part of parts) {
    blob.set(part, at);
    at += part.byteLength;
  }
  return { json, blob };
}

/** The value under `key`, where an object holds that key and no other. */
function only(value: unknown, key: string): unknown {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    return undefined;
  }
  return Object.keys(value).length === 1 ? (value as Record<string, unknown>)[key] : undefined;
}

/**
 * A row's value back as the SDK's object, typed as the caller reads it. One whose bytes were deleted
 * from beside it (`RunTables.erase`) comes back without them, as if it had never held any.
 */
export function decode(json: string, blob: ArrayBuffer | Uint8Array | null): unknown {
  const bytes = blob instanceof ArrayBuffer ? new Uint8Array(blob) : blob;
  return JSON.parse(json, (_key, current: unknown) => {
    const slice = only(current, BYTES);
    if (Array.isArray(slice)) {
      const [at, length] = slice as [number, number];
      // A copy, so the value does not keep the whole row's blob alive, and is its own to change.
      return bytes?.slice(at, at + length);
    }
    const ms = only(current, DATE);
    return typeof ms === 'number' ? dateOf(ms) : current;
  });
}

/**
 * A lower bound on the bytes a write will take, without serializing the SDK's object twice. One
 * UTF-16 code unit takes at least one byte in JSON. Even a string on its own can exceed the RPC
 * limit before the World gets a chance to check the exact encoded size.
 */
export function bytesIn(value: unknown): number {
  if (typeof value === 'string') return value.length;
  if (value instanceof Uint8Array || value instanceof ArrayBuffer) {
    return value.byteLength;
  }
  return typeof value === 'object' && value !== null
    ? Object.values(value).reduce<number>((total, each) => total + bytesIn(each), 0)
    : 0;
}

/** The bytes a value would take in a row, for the size limits: its text as UTF-8, and its blob. */
export function encodedSize(encoded: Encoded): number {
  return encoder.encode(encoded.json).byteLength + (encoded.blob?.byteLength ?? 0);
}
