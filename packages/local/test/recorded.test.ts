import { describe, expect, it } from 'vitest';

import { servedWhole } from '../src/recorded.ts';

describe('a document the edge says it composed', () => {
  /**
   * Read from the account's fields ahead of the route alone: a route's pathname may hold `;`, and
   * with it what reads like the marker.
   */
  it('went out whole only where a field ahead of the route says so, whatever the route is named', () => {
    const resumed =
      'shell;strategy=edge;cont=resume;mw=miss;route=/docs/a;cont=none;cache=fresh;seq=2';
    const whole = 'shell;strategy=edge;cont=none;mw=miss;route=/docs/a;cont=none;cache=fresh;seq=2';

    expect(servedWhole(resumed)).toBe(false);
    expect(servedWhole(whole)).toBe(true);
  });
});
