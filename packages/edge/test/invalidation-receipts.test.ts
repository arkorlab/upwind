import { describe, expect, it } from 'vitest';

import {
  takeInvalidation,
  takePublishedRoutes,
  takeWindowedInvalidation,
  transferInvalidations,
} from '../src/cache/condemned.ts';
import { createEdgeMemory } from '../src/memory/caches.ts';
import { InvalidationMemory } from '../src/memory/invalidations.ts';

const T0 = 1_800_000_000_000;
const MINUTE = 60_000;
const HOUR = 60 * MINUTE;

describe('response invalidation revisions', () => {
  const feed = 'ent_111111111111111111111';
  const news = 'ent_111111111111111111112';
  it('retires each route at its own revision without a scope-wide tag pull', () => {
    const memory = createEdgeMemory(() => T0);
    takePublishedRoutes(memory, 'scope', `7:${feed},9:${news}`);
    const { publishedRoutes, invalidations } = memory;
    expect(invalidations.of('scope')).toBeUndefined();
    expect(invalidations.absencesHeldFrom('scope')).toBeUndefined();
    expect(invalidations.responseRevisionOf('scope')).toBeUndefined();
    takeInvalidation(memory, 'scope', { value: 'posts', bound: '5' });
    takePublishedRoutes(memory, 'scope', `12:${news},6:${feed}`);
    expect(invalidations.of('scope')?.tags).toStrictEqual(new Map([['posts', 5]]));
    expect(publishedRoutes.revisionOf('scope', news)).toBe(12);
    expect(publishedRoutes.revisionOf('scope', feed)).toBe(7);
    expect(invalidations.responseRevisionOf('scope')?.revision).toBe(5);
  });

  it('moves a provisional publication without renewing it or replacing a later one', () => {
    let now = T0;
    const memory = createEdgeMemory(() => now);
    takePublishedRoutes(memory, 'scope', `12:${news}`);
    takePublishedRoutes(memory, 'deployment', `7:${feed},9:${news}`);
    now += MINUTE;
    transferInvalidations(memory, 'deployment', 'scope');
    expect(memory.publishedRoutes.revisionOf('scope', news)).toBe(12);
    expect(memory.publishedRoutes.revisionOf('scope', feed)).toBe(7);
    expect(memory.publishedRoutes.revisionOf('deployment', feed)).toBeUndefined();
    expect(memory.publishedRoutes.revisionOf('other', feed)).toBeUndefined();
    now = T0 + HOUR;
    expect(memory.publishedRoutes.revisionOf('scope', feed)).toBeUndefined();
  });

  it('forgets old publications under pressure without folding actual invalidations', () => {
    const memory = createEdgeMemory(() => T0);
    takeInvalidation(memory, 'scope', { value: 'products', bound: '4' });
    takeWindowedInvalidation(memory, 'scope', { value: 'articles', bound: '6' });
    memory.publishedRoutes.take(
      'scope',
      new Map(Array.from({ length: 1025 }, (_, i) => [String(i), i + 7] as const)),
    );
    expect(memory.publishedRoutes.revisionOf('scope', '0')).toBeUndefined();
    expect(memory.publishedRoutes.revisionOf('scope', '1024')).toBe(1031);
    expect(memory.invalidations.of('scope')).toStrictEqual({
      tags: new Map([['products', 4]]),
      stale: new Map([['articles', 6]]),
      every: undefined,
    });
  });

  it('retains the first observation of a revision through duplicate, older and legacy responses', () => {
    let now = T0;
    const memory = new InvalidationMemory(() => now);
    memory.takeResponse('scope', ['products'], 9);

    now += MINUTE;
    memory.takeResponse('scope', ['products'], 9);
    memory.takeResponse('scope', ['other'], 7);
    memory.takeResponse('scope', ['legacy'], undefined);

    expect(memory.responseRevisionOf('scope')).toStrictEqual({ revision: 9, observedAt: T0 });

    memory.takeResponse('scope', ['products'], 10);

    expect(memory.responseRevisionOf('scope')).toStrictEqual({
      revision: 10,
      observedAt: now,
    });
  });

  it('does not create or renew a response revision from authority samples', () => {
    let now = T0;
    const memory = new InvalidationMemory(() => now);
    memory.takeEach('scope', { atOnce: [{ tag: 'products', revision: 7 }], windowed: [] });
    memory.take('scope', undefined, 7);

    expect(memory.responseRevisionOf('scope')).toBeUndefined();

    memory.takeResponse('scope', ['products'], 8);
    now += MINUTE;
    memory.takeEach('scope', { atOnce: [{ tag: 'products', revision: 9 }], windowed: [] });
    memory.take('scope', undefined, 10);

    expect(memory.responseRevisionOf('scope')).toStrictEqual({ revision: 8, observedAt: T0 });
  });

  it('stops forwarding an old response revision without dropping its condemnation bounds', () => {
    let now = T0;
    const memory = new InvalidationMemory(() => now);
    memory.takeResponse('scope', ['products'], 7);
    now += 10 * MINUTE;

    expect(memory.responseRevisionOf('scope')).toStrictEqual({ revision: 7, observedAt: T0 });

    now += 1;
    memory.takeResponse('scope', ['products'], 7);
    memory.takeResponse('scope', ['legacy'], undefined);
    memory.takeEach('scope', { atOnce: [], windowed: [] });

    expect(memory.responseRevisionOf('scope')).toBeUndefined();
    expect(memory.of('scope')?.tags.get('products')).toBe(7);
  });

  it('expires the response and bounds together, without reads renewing them', () => {
    let now = T0;
    const memory = new InvalidationMemory(() => now);
    memory.takeResponse('scope', ['products'], 7);
    now += MINUTE;

    expect(memory.responseRevisionOf('scope')?.revision).toBe(7);

    now = T0 + HOUR;

    expect(memory.responseRevisionOf('scope')).toBeUndefined();
    expect(memory.of('scope')).toBeUndefined();
    expect(memory.usedBytes).toBe(0);
  });

  it('preserves a response through folding and charges it within the existing memory budget', () => {
    let now = T0;
    const memory = new InvalidationMemory(() => now);
    memory.takeResponse('scope', ['products'], 7);
    now += MINUTE;
    memory.takeEach('scope', {
      atOnce: Array.from({ length: 65 }, (_, index) => ({ tag: `product-${index}`, revision: 9 })),
      windowed: [],
    });
    const withoutResponse = new InvalidationMemory(() => T0);
    withoutResponse.take('scope', undefined, 9);

    expect(memory.of('scope')?.every).toBe(9);
    expect(memory.responseRevisionOf('scope')).toStrictEqual({ revision: 7, observedAt: T0 });
    expect(memory.usedBytes).toBeGreaterThan(withoutResponse.usedBytes);

    const bounded = new InvalidationMemory(() => T0, 256);
    for (const scope of ['first', 'second', 'third']) {
      bounded.takeResponse(scope, undefined, 7);
    }

    expect(bounded.usedBytes).toBeLessThanOrEqual(256);
    expect(bounded.responseRevisionOf('first')).toBeUndefined();
    expect(bounded.of('first')).toBeUndefined();
    expect(bounded.responseRevisionOf('third')?.revision).toBe(7);
  });

  it.each([
    { destination: 9, source: 7, expected: 9, observedAt: T0 },
    { destination: 7, source: 9, expected: 9, observedAt: T0 + MINUTE },
    { destination: 9, source: 9, expected: 9, observedAt: T0 },
  ])('moves revision $source into $destination with its own observation time', (example) => {
    let now = T0;
    const memory = new InvalidationMemory(() => now);
    memory.takeResponse('actual', ['products'], example.destination);
    now += MINUTE;
    memory.takeResponse('deployment', ['products'], example.source);

    expect(memory.move('deployment', 'actual')).toBe('bounded');
    expect(memory.responseRevisionOf('deployment')).toBeUndefined();
    expect(memory.responseRevisionOf('actual')).toStrictEqual({
      revision: example.expected,
      observedAt: example.observedAt,
    });
    expect(memory.responseRevisionOf('other-deployment')).toBeUndefined();
  });

  it('does not renew an expired response when its provisional scope is transferred', () => {
    let now = T0;
    const memory = new InvalidationMemory(() => now);
    memory.takeResponse('deployment', ['products'], 7);
    now += 10 * MINUTE + 1;

    memory.move('deployment', 'actual');

    expect(memory.responseRevisionOf('actual')).toBeUndefined();
    expect(memory.of('actual')?.tags.get('products')).toBe(7);
  });

  /**
   * A window recorded at a revision is one the next Function must have caught up with as much as
   * an at-once invalidation: handed a request by an isolate that says nothing of it, a Function
   * whose view of the tags is from before serves what the window reached as fresh.
   */
  it('acknowledges the revision of a windowed response apart from an at-once one’s', () => {
    let now = T0;
    const memory = new InvalidationMemory(() => now);
    memory.takeWindowedResponse('scope', ['products'], 9);

    now += MINUTE;
    memory.takeWindowedResponse('scope', ['products'], 9);
    memory.takeResponse('scope', ['other'], 7);
    // More tags than its header carries: none is bound, and the revision is acknowledged all the same.
    memory.takeWindowedResponse('scope', undefined, 8);

    expect(memory.windowRevisionOf('scope')).toStrictEqual({ revision: 9, observedAt: T0 });
    expect(memory.responseRevisionOf('scope')).toStrictEqual({ revision: 7, observedAt: now });

    memory.takeWindowedResponse('scope', undefined, 10);

    expect(memory.windowRevisionOf('scope')).toStrictEqual({ revision: 10, observedAt: now });
    expect(memory.responseRevisionOf('scope')?.revision).toBe(7);

    now += 10 * MINUTE + 1;

    expect(memory.windowRevisionOf('scope')).toBeUndefined();
    expect(memory.of('scope')?.stale).toStrictEqual(new Map([['products', 9]]));
  });

  it.each([null, '-1', '1.5', '1e3', ' 7', '9007199254740992', '0'])(
    'creates no response hint from an absent or invalid bound %s',
    (bound) => {
      const memory = createEdgeMemory(() => T0);

      takeInvalidation(memory, 'scope', { value: 'products', bound });

      expect(memory.invalidations.responseRevisionOf('scope')).toBeUndefined();
    },
  );

  it.each([null, '', '-1', '1.5', '1e3', ' 7', '9007199254740992'])(
    'binds no window, and creates no response hint, from an absent or invalid bound %s',
    (bound) => {
      const memory = createEdgeMemory(() => T0);

      takeWindowedInvalidation(memory, 'scope', { value: 'products', bound });

      expect(memory.invalidations.of('scope')).toStrictEqual({
        tags: new Map(),
        every: undefined,
        stale: new Map(),
      });
      expect(memory.invalidations.windowRevisionOf('scope')).toBeUndefined();
    },
  );

  it('creates no response hint from a window recorded at revision zero', () => {
    const memory = createEdgeMemory(() => T0);

    takeWindowedInvalidation(memory, 'scope', { value: 'products', bound: '0' });

    expect(memory.invalidations.windowRevisionOf('scope')).toBeUndefined();
    expect(memory.invalidations.of('scope')?.tags.size).toBe(0);
  });
});
