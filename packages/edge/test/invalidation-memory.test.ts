import { describe, expect, it } from 'vitest';

import { InvalidationMemory } from '../src/memory/invalidations.ts';

/**
 * What an isolate keeps of the invalidations its deployments' Functions said they made at once
 * (`memory/invalidations.ts`): for each tag the latest revision it was invalidated at, and a floor
 * for every tag, kept an hour; and, short of room, folded before anything is forgotten.
 */

const NOW = 1_800_000_000_000;
const MINUTE = 60_000;
/** Kept an hour from a scope's latest invalidation. */
const KEPT = 60 * MINUTE;
/** How long KV may still answer with what it held before an invalidation. */
const KV_SETTLES = 10 * MINUTE;
const SCOPE = 'dpl_invalidationMemory00001';
/** As `bytesOf` charges them: a scope, and one listing `posts`. */
const FOLDED_BYTES = 64;
const POSTS_BYTES = FOLDED_BYTES + 16 + 'posts'.length * 2;

function memoryAt(clock: { now: number }, maxBytes?: number): InvalidationMemory {
  return new InvalidationMemory(() => clock.now, maxBytes);
}

describe('invalidations taken in', () => {
  it('bind each tag to the latest revision it was invalidated at', () => {
    const memory = memoryAt({ now: NOW });

    memory.take(SCOPE, ['posts', 'comments'], 4);
    memory.take(SCOPE, ['posts'], 7);
    memory.take(SCOPE, ['comments'], 2);

    expect(memory.of(SCOPE)).toStrictEqual({
      tags: new Map([
        ['comments', 4],
        ['posts', 7],
      ]),
      every: undefined,
      stale: new Map(),
    });
  });

  it('bind every tag, apart from the tags they named, where they named every tag', () => {
    const memory = memoryAt({ now: NOW });

    memory.take(SCOPE, undefined, 5);
    memory.take(SCOPE, ['posts'], 3);
    memory.take(SCOPE, undefined, 4);

    expect(memory.of(SCOPE)).toStrictEqual({
      tags: new Map([['posts', 3]]),
      every: 5,
      stale: new Map(),
    });
  });

  it('are kept apart by scope', () => {
    const memory = memoryAt({ now: NOW });

    memory.take(SCOPE, ['posts'], 3);

    expect(memory.of('dpl_anotherDeployment000001')).toBeUndefined();
  });

  it('are kept an hour from the scope’s latest, and then forgotten', () => {
    const clock = { now: NOW };
    const memory = memoryAt(clock);
    memory.take(SCOPE, ['posts'], 3);
    clock.now += KEPT - MINUTE;
    memory.take(SCOPE, ['comments'], 4);

    clock.now += KEPT - MINUTE;
    const kept = memory.of(SCOPE);
    clock.now += MINUTE;
    const forgotten = memory.of(SCOPE);

    expect(kept?.tags).toStrictEqual(
      new Map([
        ['comments', 4],
        ['posts', 3],
      ]),
    );
    expect(forgotten).toBeUndefined();
    expect(memory.usedBytes).toBe(0);
  });

  it('hold the scope’s absences off until KV has settled past the latest, while they are kept', () => {
    const clock = { now: NOW };
    const memory = memoryAt(clock);
    memory.take(SCOPE, ['posts'], 3);
    clock.now += MINUTE;
    memory.take(SCOPE, ['comments'], 4);

    const heldFrom = memory.absencesHeldFrom(SCOPE);
    clock.now += KEPT;

    expect(heldFrom).toBe(NOW + MINUTE + KV_SETTLES);
    expect(memory.absencesHeldFrom(SCOPE)).toBeUndefined();
  });

  it('bind nothing where no revision was said, and hold absences off all the same', () => {
    const clock = { now: NOW };
    const memory = memoryAt(clock);
    memory.take(SCOPE, ['posts'], 3);
    clock.now += MINUTE;

    memory.take(SCOPE, ['comments'], undefined);

    expect(memory.of(SCOPE)).toStrictEqual({
      tags: new Map([['posts', 3]]),
      every: undefined,
      stale: new Map(),
    });
    expect(memory.absencesHeldFrom(SCOPE)).toBe(NOW + MINUTE + KV_SETTLES);
  });

  it('are folded into one floor once a scope names more tags than it lists', () => {
    const memory = memoryAt({ now: NOW });

    for (let revision = 1; revision <= 65; revision += 1) {
      memory.take(SCOPE, [`tag-${String(revision)}`], revision);
    }

    // A floor at the latest of them condemns at least what each did.
    expect(memory.of(SCOPE)).toStrictEqual({ tags: new Map(), every: 65, stale: new Map() });
    expect(memory.usedBytes).toBe(FOLDED_BYTES);
  });
});

/**
 * A window a Function's response told of (`takeWindowedResponse`): what it reached is stale, the
 * Function's to serve while it is regenerated, and nothing the response says may turn that into the
 * expiry an at-once invalidation is.
 */
describe('a window a response told of', () => {
  it('binds each tag as stale before its revision, and condemns nothing', () => {
    const memory = memoryAt({ now: NOW });

    memory.takeWindowedResponse(SCOPE, ['posts', 'comments'], 4);
    memory.takeWindowedResponse(SCOPE, ['posts'], 7);
    memory.takeWindowedResponse(SCOPE, ['comments'], 2);

    expect(memory.of(SCOPE)).toStrictEqual({
      tags: new Map(),
      every: undefined,
      stale: new Map([
        ['comments', 4],
        ['posts', 7],
      ]),
    });
  });

  it('stands beside what the scope was told at once, and beside a window the authority told of', () => {
    const memory = memoryAt({ now: NOW });
    memory.take(SCOPE, ['posts'], 3);
    memory.take(SCOPE, undefined, 2);
    memory.takeEach(SCOPE, { atOnce: [], windowed: [{ tag: 'feed', revision: 9 }] });

    memory.takeWindowedResponse(SCOPE, ['posts', 'feed'], 5);

    expect(memory.of(SCOPE)).toStrictEqual({
      tags: new Map([['posts', 3]]),
      every: 2,
      stale: new Map([
        ['feed', 9],
        ['posts', 5],
      ]),
    });
  });

  it('binds none where the response named every tag: a bound on every tag is the floor, which condemns', () => {
    const memory = memoryAt({ now: NOW });
    memory.takeWindowedResponse(SCOPE, ['posts'], 4);

    memory.takeWindowedResponse(SCOPE, undefined, 9);

    expect(memory.of(SCOPE)).toStrictEqual({
      tags: new Map(),
      every: undefined,
      stale: new Map([['posts', 4]]),
    });
  });

  it('binds none of more tags than a scope lists, rather than fold them into a floor', () => {
    const memory = memoryAt({ now: NOW });
    const many = Array.from({ length: 65 }, (_, index) => `tag-${String(index)}`);
    memory.take(SCOPE, ['posts'], 3);

    memory.takeWindowedResponse(SCOPE, many, 7);
    const refused = memory.of(SCOPE);
    memory.takeWindowedResponse(SCOPE, many.slice(0, 63), 8);

    expect(refused).toStrictEqual({
      tags: new Map([['posts', 3]]),
      every: undefined,
      stale: new Map(),
    });
    // With the one tag listed already, sixty-three more are as many as a scope lists.
    expect(memory.of(SCOPE)?.every).toBeUndefined();
    expect(memory.of(SCOPE)?.stale.size).toBe(63);
  });

  it('holds the scope’s absences off, as any invalidation taken in does', () => {
    const clock = { now: NOW };
    const memory = memoryAt(clock);

    memory.takeWindowedResponse(SCOPE, ['posts'], 4);

    expect(memory.absencesHeldFrom(SCOPE)).toBe(NOW + KV_SETTLES);
  });

  it('moves with a provisional scope to the one its manifest names, a window still', () => {
    const memory = memoryAt({ now: NOW });
    memory.takeWindowedResponse('deployment', ['posts'], 7);

    expect(memory.move('deployment', 'actual')).toBe('bounded');
    expect(memory.of('actual')).toStrictEqual({
      tags: new Map(),
      every: undefined,
      stale: new Map([['posts', 7]]),
    });
  });
});

describe('provisional invalidations moved to a manifest scope', () => {
  it('merges floors and per-tag bounds without renewing their age', () => {
    const clock = { now: NOW };
    const memory = memoryAt(clock);
    memory.take('deployment', ['posts'], 7);
    memory.take('deployment', undefined, 5);
    memory.takeEach('deployment', { atOnce: [], windowed: [{ tag: 'comments', revision: 8 }] });
    clock.now += MINUTE;
    memory.take('actual', ['posts'], 9);
    memory.take('actual', undefined, 4);
    memory.takeEach('actual', { atOnce: [], windowed: [{ tag: 'comments', revision: 6 }] });
    clock.now += 30 * MINUTE;

    const moved = memory.move('deployment', 'actual');
    const heldFrom = memory.absencesHeldFrom('actual');
    const merged = memory.of('actual');
    clock.now = NOW + MINUTE + KEPT;

    expect(moved).toBe('bounded');
    expect(merged).toStrictEqual({
      tags: new Map([['posts', 9]]),
      every: 5,
      stale: new Map([['comments', 8]]),
    });
    expect(heldFrom).toBe(NOW + MINUTE + KV_SETTLES);
    expect(memory.of('deployment')).toBeUndefined();
    expect(memory.of('actual')).toBeUndefined();
    expect(memory.usedBytes).toBe(0);
  });

  it('folds and charges the merged scope within the same memory limits', () => {
    const memory = memoryAt({ now: NOW });
    memory.take(
      'deployment',
      Array.from({ length: 40 }, (_, index) => `source-${String(index)}`),
      7,
    );
    memory.take(
      'actual',
      Array.from({ length: 40 }, (_, index) => `target-${String(index)}`),
      9,
    );

    memory.move('deployment', 'actual');

    expect(memory.of('actual')).toStrictEqual({ tags: new Map(), every: 9, stale: new Map() });
    expect(memory.usedBytes).toBe(FOLDED_BYTES);
    expect(memory.move('deployment', 'actual')).toBe('none');
  });

  it('keeps transferred older scopes first when memory must fold them', () => {
    const clock = { now: NOW };
    const memory = memoryAt(clock, 2 * POSTS_BYTES + FOLDED_BYTES);
    memory.take('deployment', ['posts'], 4);
    clock.now += MINUTE;
    memory.take('newer', ['posts'], 5);
    clock.now += MINUTE;

    memory.move('deployment', 'actual');
    memory.take('latest', ['posts'], 6);

    expect(memory.of('actual')).toStrictEqual({ tags: new Map(), every: 4, stale: new Map() });
    expect(memory.of('newer')?.tags.get('posts')).toBe(5);
    expect(memory.usedBytes).toBe(2 * POSTS_BYTES + FOLDED_BYTES);
  });

  it('does not revive expired bounds or replay a same-scope transfer', () => {
    const clock = { now: NOW };
    const memory = memoryAt(clock);
    memory.take('deployment', ['posts'], 4);

    expect(memory.move('deployment', 'deployment')).toBe('none');

    clock.now += KEPT;

    expect(memory.move('deployment', 'actual')).toBe('none');
    expect(memory.of('actual')).toBeUndefined();
    expect(memory.usedBytes).toBe(0);
  });

  it('preserves legacy revisionless notifications through later bounded ones', () => {
    const clock = { now: NOW };
    const memory = memoryAt(clock);
    memory.take('deployment', ['posts'], undefined);
    memory.take('deployment', ['comments'], 4);
    clock.now += MINUTE;

    expect(memory.move('deployment', 'actual')).toBe('unbounded');
    expect(memory.of('actual')?.tags.get('comments')).toBe(4);
    expect(memory.absencesHeldFrom('actual')).toBe(NOW + KV_SETTLES);
    expect(memory.move('deployment', 'actual')).toBe('none');
  });
});

describe('a window a response told of, moved to a scope that lists as many tags as it may', () => {
  const listed = Array.from({ length: 64 }, (_, index) => `tag-${String(index)}`);

  it('is left behind rather than folded into a floor, which would condemn', () => {
    const memory = memoryAt({ now: NOW });
    memory.takeEach('actual', {
      atOnce: [],
      windowed: listed.map((tag) => ({ tag, revision: 3 })),
    });
    memory.takeWindowedResponse('deployment', ['posts'], 9);

    // Nothing kept tells the records it reached, so the caller lets go of all the scope holds.
    expect(memory.move('deployment', 'actual')).toBe('unbounded');
    expect(memory.of('actual')).toStrictEqual({
      tags: new Map(),
      every: undefined,
      stale: new Map(listed.map((tag) => [tag, 3])),
    });
    // What the response confirmed is still what the next Function has to catch up to.
    expect(memory.windowRevisionOf('actual')?.revision).toBe(9);
  });

  it.each([
    ['every tag', undefined, 9],
    ['no revision', ['posts'], undefined],
    ['more tags than a scope lists', [...listed, 'posts'], 9],
  ])('is still told of where it named %s and bound nothing', (_name, tags, revision) => {
    const memory = memoryAt({ now: NOW });

    memory.takeWindowedResponse('deployment', tags, revision);

    expect(memory.move('deployment', 'actual')).toBe('unbounded');
    expect(memory.of('actual')).toStrictEqual({
      tags: new Map(),
      every: undefined,
      stale: new Map(),
    });
  });

  it('is bound where the scope lists its tag already, which takes no room', () => {
    const memory = memoryAt({ now: NOW });
    memory.takeEach('actual', {
      atOnce: [],
      windowed: listed.map((tag) => ({ tag, revision: 3 })),
    });
    memory.takeWindowedResponse('deployment', ['tag-0'], 9);

    expect(memory.move('deployment', 'actual')).toBe('bounded');

    expect(memory.of('actual')?.every).toBeUndefined();
    expect(memory.of('actual')?.stale.get('tag-0')).toBe(9);
  });

  it('is let go of rather than folded once at-once tags take the scope past what it lists', () => {
    const memory = memoryAt({ now: NOW });
    memory.takeWindowedResponse('actual', ['posts', 'feed'], 9);

    memory.takeEach('actual', {
      atOnce: listed.slice(0, 63).map((tag) => ({ tag, revision: 3 })),
      windowed: [],
    });

    expect(memory.of('actual')?.every).toBeUndefined();
    expect(memory.of('actual')?.tags.size).toBe(63);
    expect(memory.of('actual')?.stale).toStrictEqual(new Map());
  });

  it('does not keep an at-once invalidation moved with it from being folded', () => {
    const memory = memoryAt({ now: NOW });
    memory.takeEach('actual', {
      atOnce: [],
      windowed: listed.map((tag) => ({ tag, revision: 3 })),
    });
    memory.take('deployment', ['posts'], 5);
    memory.takeWindowedResponse('deployment', ['feed'], 9);

    memory.move('deployment', 'actual');

    // The at-once tag is what takes the scope past its list, and its revision is what condemns:
    // not the later one of the window that was left behind.
    expect(memory.of('actual')).toStrictEqual({ tags: new Map(), every: 5, stale: new Map() });
  });
});

describe('an isolate short of room for the invalidations it was told of', () => {
  it('forgets those past their keeping first', () => {
    const clock = { now: NOW };
    const memory = memoryAt(clock, 2 * POSTS_BYTES + FOLDED_BYTES);
    memory.take('dpl_a', ['posts'], 1);
    clock.now += KEPT;
    memory.take('dpl_b', ['posts'], 1);

    memory.take('dpl_c', ['posts'], 1);

    expect(memory.of('dpl_b')?.tags).toStrictEqual(new Map([['posts', 1]]));
    expect(memory.of('dpl_c')?.tags).toStrictEqual(new Map([['posts', 1]]));
    expect(memory.usedBytes).toBe(2 * POSTS_BYTES);
  });

  it('folds the scopes that list tags, oldest first, before it forgets any', () => {
    const memory = memoryAt({ now: NOW }, 3 * POSTS_BYTES + FOLDED_BYTES);
    memory.take('dpl_a', ['posts'], 4);
    memory.take('dpl_b', ['posts'], 5);
    memory.take('dpl_c', ['posts'], 6);

    memory.take('dpl_d', ['posts'], 7);

    expect(memory.of('dpl_a')).toStrictEqual({ tags: new Map(), every: 4, stale: new Map() });
    expect(memory.of('dpl_b')?.tags).toStrictEqual(new Map([['posts', 5]]));
    expect(memory.of('dpl_d')?.tags).toStrictEqual(new Map([['posts', 7]]));
    expect(memory.usedBytes).toBe(3 * POSTS_BYTES + FOLDED_BYTES);
  });

  it('forgets the oldest only once every scope is folded', () => {
    const memory = memoryAt({ now: NOW }, 2 * FOLDED_BYTES);
    memory.take('dpl_a', ['posts'], 4);
    memory.take('dpl_b', ['posts'], 5);

    memory.take('dpl_c', ['posts'], 6);

    expect(memory.of('dpl_a')).toBeUndefined();
    expect(memory.of('dpl_b')).toStrictEqual({ tags: new Map(), every: 5, stale: new Map() });
    expect(memory.of('dpl_c')).toStrictEqual({ tags: new Map(), every: 6, stale: new Map() });
    expect(memory.usedBytes).toBe(2 * FOLDED_BYTES);
  });

  it('takes a scope it took in before as its latest, not its oldest', () => {
    const memory = memoryAt({ now: NOW }, 2 * POSTS_BYTES + FOLDED_BYTES);
    memory.take('dpl_a', ['posts'], 4);
    memory.take('dpl_b', ['posts'], 5);
    memory.take('dpl_a', ['posts'], 6);

    memory.take('dpl_c', ['posts'], 7);

    expect(memory.of('dpl_b')).toStrictEqual({ tags: new Map(), every: 5, stale: new Map() });
    expect(memory.of('dpl_a')?.tags).toStrictEqual(new Map([['posts', 6]]));
  });

  it('lets go of the windows only a response told of before it folds any scope', () => {
    // Room for three scopes that list a tag, and one that lists none.
    const memory = memoryAt({ now: NOW }, 3 * POSTS_BYTES + FOLDED_BYTES);
    memory.take('dpl_a', ['posts'], 4);
    memory.takeWindowedResponse('dpl_b', ['posts'], 0);
    memory.take('dpl_c', ['posts'], 6);

    memory.take('dpl_d', ['posts'], 7);

    // The older scope still lists what was invalidated at once, and the window condemns nothing:
    // the scope kept for it alone is let go of whole.
    expect(memory.of('dpl_a')?.tags).toStrictEqual(new Map([['posts', 4]]));
    expect(memory.of('dpl_b')).toBeUndefined();
  });

  it('takes no room of what was invalidated at once for the windows of other scopes', () => {
    const forgotten: string[] = [];
    // As many scopes as there is room for, each folded already.
    const memory = new InvalidationMemory(
      () => NOW,
      3 * FOLDED_BYTES,
      (scopeId) => {
        forgotten.push(scopeId);
      },
    );
    for (const scopeId of ['dpl_a', 'dpl_b', 'dpl_c']) memory.take(scopeId, undefined, 5);

    memory.takeWindowedResponse('dpl_d', ['posts'], 9);
    memory.takeWindowedResponse('dpl_a', ['posts'], 9);

    // Let go of at once: the authority tells of both windows, as it did before a response told any.
    expect(memory.of('dpl_d')).toBeUndefined();
    expect(['dpl_a', 'dpl_b', 'dpl_c'].map((scopeId) => memory.of(scopeId))).toStrictEqual(
      Array.from({ length: 3 }, () => ({ tags: new Map(), every: 5, stale: new Map() })),
    );
    expect(memory.windowRevisionOf('dpl_a')).toBeUndefined();
    expect(memory.usedBytes).toBe(3 * FOLDED_BYTES);
    expect(forgotten).toStrictEqual([]);
  });

  it.each([
    [
      'told of the scope itself',
      (memory: InvalidationMemory) => {
        memory.takeWindowedResponse('dpl_a', ['posts'], 9);
      },
    ],
    [
      'moved to the scope',
      (memory: InvalidationMemory) => {
        memory.takeWindowedResponse('provisional', ['posts'], 9);
        memory.move('provisional', 'dpl_a');
      },
    ],
  ])('keeps no scope past one invalidated at once since for a window %s', (_, tellOfWindow) => {
    const clock = { now: NOW };
    const forgotten: string[] = [];
    const memory = new InvalidationMemory(
      () => clock.now,
      3 * FOLDED_BYTES,
      (scopeId) => {
        forgotten.push(scopeId);
      },
    );
    for (const scopeId of ['dpl_a', 'dpl_b']) {
      memory.take(scopeId, undefined, 5);
      clock.now += 1000;
    }

    tellOfWindow(memory);
    for (const scopeId of ['dpl_c', 'dpl_d']) {
      clock.now += 1000;
      memory.take(scopeId, undefined, 6);
    }

    // The oldest is the first to go, as it is where no window was told.
    expect(forgotten).toStrictEqual(['dpl_a']);
    expect(memory.of('dpl_b')?.every).toBe(5);
  });

  it('forgets no invalidation without a revision, for when it came, in place of a window', () => {
    const memory = memoryAt({ now: NOW }, FOLDED_BYTES);
    memory.take('dpl_a', ['posts'], undefined);

    memory.takeWindowedResponse('dpl_b', ['posts'], 9);

    expect(memory.absencesHeldFrom('dpl_a')).toBeGreaterThan(NOW);
    expect(memory.of('dpl_b')).toBeUndefined();
  });

  it('folds a window the authority told of, as it did before a response told any', () => {
    const memory = memoryAt({ now: NOW }, 2 * POSTS_BYTES + FOLDED_BYTES);
    // Told by a response first and by the authority since, which makes it the authority's.
    memory.takeWindowedResponse('dpl_a', ['posts'], 0);
    memory.takeEach('dpl_a', { atOnce: [], windowed: [{ tag: 'posts', revision: 4 }] });
    memory.take('dpl_b', ['posts'], 5);

    memory.take('dpl_c', ['posts'], 6);

    expect(memory.of('dpl_a')).toStrictEqual({ tags: new Map(), every: 4, stale: new Map() });
    expect(memory.of('dpl_b')?.tags).toStrictEqual(new Map([['posts', 5]]));
  });

  /** So that what told the isolate of it is taken in again: nothing past its keeping or folded. */
  it('tells of a scope it forgot while still kept, and of none it let go of otherwise', () => {
    const clock = { now: NOW };
    const forgotten: string[] = [];
    const memory = new InvalidationMemory(
      () => clock.now,
      2 * FOLDED_BYTES,
      (scopeId) => {
        forgotten.push(scopeId);
      },
    );
    memory.take('dpl_a', ['posts'], 4);
    clock.now += KEPT;
    memory.take('dpl_b', ['posts'], 5);
    memory.take('dpl_c', ['posts'], 6);

    memory.take('dpl_d', ['posts'], 7);

    expect(memory.of('dpl_a')).toBeUndefined();
    expect(memory.of('dpl_b')).toBeUndefined();
    expect(forgotten).toStrictEqual(['dpl_b']);
  });
});
