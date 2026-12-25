import { describe, expect, it } from 'vitest';

import { requestedRange } from '../src/request/preconditions.ts';

const TAG = '"tag"';
const LENGTH = 4;

function asked(headers: Readonly<Record<string, string>>, method = 'GET') {
  return requestedRange({ method, headers: new Headers(headers) }, TAG, LENGTH);
}

describe('the byte range a request asks for', () => {
  it.each([
    ['bytes=0-1', { start: 0, end: 1 }],
    /** The unit is a token, and a token has no case. */
    ['Bytes=0-1', { start: 0, end: 1 }],
    ['bytes=1-', { start: 1, end: 3 }],
    ['bytes=2-9', { start: 2, end: 3 }],
    /** The last two bytes, and all of a file shorter than the suffix asked for. */
    ['bytes=-2', { start: 2, end: 3 }],
    ['bytes=-9', { start: 0, end: 3 }],
  ] as const)('reads %s of a file of four bytes', (range, read) => {
    expect(asked({ range })).toStrictEqual(read);
  });

  it.each(['bytes=4-', 'bytes=-0', 'bytes=3-1'])('finds no byte of it for %s', (range) => {
    expect(asked({ range })).toBeNull();
  });

  it.each(['bytes=0-1,3-3', 'bytes=-', 'lines=0-1', 'bytes=a-b'])(
    'takes %s for no range it can answer',
    (range) => {
      expect(asked({ range })).toBeUndefined();
    },
  );

  it('satisfies no range of an empty file', () => {
    const headers = new Headers({ range: 'bytes=0-' });

    expect(requestedRange({ method: 'GET', headers }, TAG, 0)).toBeNull();
  });

  it('reads a range of the entity it is asked of alone, and of a GET alone', () => {
    const range = 'bytes=0-1';

    expect(asked({ range, 'if-range': TAG })).toStrictEqual({ start: 0, end: 1 });
    expect(asked({ range, 'if-range': '"other"' })).toBeUndefined();
    // A date, and a weak tag: neither says which bytes a client holds.
    expect(asked({ range, 'if-range': 'Sun, 06 Nov 1994 08:49:37 GMT' })).toBeUndefined();
    expect(asked({ range, 'if-range': 'W/"tag"' })).toBeUndefined();
    expect(asked({ range }, 'HEAD')).toBeUndefined();
  });
});
