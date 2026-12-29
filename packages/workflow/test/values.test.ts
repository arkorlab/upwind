import { describe, expect, it } from 'vitest';

import { decode, encode, encodedSize } from '../src/codec.ts';
import { dateOf } from '../src/time.ts';
import { parseTyped, stringifyTyped } from '../src/typed-json.ts';

/**
 * The SDK's values as a run's rows keep them (`src/codec.ts`), and as a message carries them to the
 * workflow Function (`src/typed-json.ts`): each JSON that keeps bytes bytes and dates dates.
 */

/** What Node.js's `Buffer` is to a `Uint8Array`: a class of its own over the same bytes. */
class Chunk extends Uint8Array<ArrayBuffer> {}

const WAYS = [
  {
    way: 'kept in a row',
    there: (value: unknown): unknown => {
      const { blob, json } = encode(value);
      return decode(json, blob);
    },
  },
  {
    way: 'carried to a Function',
    there: (value: unknown): unknown => parseTyped(stringifyTyped(value)),
  },
];

describe.each(WAYS)('a value $way', ({ there }) => {
  it('comes back with its bytes and its dates, however deep', () => {
    const value = {
      runId: 'wrun_1',
      runInput: { input: new Uint8Array([0, 1, 254, 255]) },
      requestedAt: dateOf(1_790_000_000_000),
      nested: [{ at: dateOf(0), bytes: new Uint8Array([]) }, null, 'text', 1.5, true],
    };

    expect(there(value)).toStrictEqual(value);
  });

  it('comes back as the one thing it is, where it is bytes or a date itself', () => {
    expect(there(new Uint8Array([1, 2]))).toStrictEqual(new Uint8Array([1, 2]));
    expect(there(dateOf(5))).toStrictEqual(dateOf(5));
    expect(there('text')).toBe('text');
  });

  it('has its other forms of bytes come back as bytes', () => {
    const { buffer } = new Uint8Array([7, 8, 9]);
    const part = new Uint8Array([0, 7, 8, 9, 0]).subarray(1, 4);
    const bytes = new Uint8Array([7, 8, 9]);

    expect(there({ buffer, node: new Chunk(bytes.buffer), part })).toStrictEqual({
      buffer: bytes,
      node: bytes,
      part: bytes,
    });
  });

  it('comes back however large its bytes', () => {
    const large = Uint8Array.from({ length: 200_000 }, (_, index) => index % 251);

    expect(there({ large })).toStrictEqual({ large });
  });

  it('is refused where it holds what would come back as something else', () => {
    expect(() => there({ deep: [{ __wf$b: [0, 1], '$wf:b64': 'AA==' }] })).toThrow('reserve');
    expect(() => there({ __wf$d: 1, '$wf:date': 1 })).toThrow('reserve');
  });
});

describe('the size of a value in a row', () => {
  it('is its text’s and its bytes’, not the bytes’ as text', () => {
    const text = encode('é');
    const bytes = encode(new Uint8Array(1000));

    expect(encodedSize(text)).toBe(4);
    expect(encodedSize(bytes)).toBeLessThan(1050);
  });
});
