import { describe, expect, it } from 'vitest';

import { splitJoinedCookies } from '../src/util/index.ts';

describe('splitJoinedCookies', () => {
  it.each([
    ['a=1', ['a=1']],
    ['a=1, b=2; Path=/', ['a=1', 'b=2; Path=/']],
    [
      'a=1; Expires=Wed, 21 Oct 2099 07:28:00 GMT, b=2; Expires=Thu, 22 Oct 2099 07:28:00 GMT; Path=/',
      [
        'a=1; Expires=Wed, 21 Oct 2099 07:28:00 GMT',
        'b=2; Expires=Thu, 22 Oct 2099 07:28:00 GMT; Path=/',
      ],
    ],
    ['', []],
  ])('parts %j', (joined, cookies) => {
    expect(splitJoinedCookies(joined)).toStrictEqual(cookies);
  });
});
