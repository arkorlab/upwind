import { describe, expect, it } from 'vitest';

import { servedWhole } from '../src/recorded.ts';

describe('what the edge says of a document it served', () => {
  /**
   * Whether it went out whole is read from the account's fields ahead of the route alone: a route's
   * pathname may hold `;`, and with it what reads like the marker.
   */
  it('went out whole only where a field ahead of the route says so, whatever the route is named', () => {
    const route = 'mw=miss;route=/docs/a;cont=none;cache=fresh;seq=2';

    expect(servedWhole(`shell;strategy=edge;cont=resume;${route}`)).toBe(false);
    expect(servedWhole(`shell;strategy=edge;cont=none;${route}`)).toBe(true);
  });
});
