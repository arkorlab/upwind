import type { Validity } from '@stayingupwind/core/cache';
import { describe, expect, it } from 'vitest';

import { HeldTags, judgedStaleAt, judgedValidity } from '../src/cache/held-tags.ts';
import type { TagDelta, TagInvalidation } from '../src/cache/host.ts';
import { type TagHost, TagState } from '../src/cache/tags.ts';

/**
 * What a regeneration's commit says its render held of each of its tags (`HeldTags`), against the
 * view of the tags an isolate keeps (`TagState`). The view keeps so many tags and lets the oldest
 * go, its revision staying where it was; a read under a tag it let go of is judged by what the host
 * says of the tag then, which may say nothing yet of the invalidation the view was told of.
 */

/** How many tags a view keeps (`MAX_TAGS_HELD`): one pull bringing more lets the first go. */
const TAGS_HELD = 4096;
/** How many tags a commit says anything of (`MAX_TAGS_PER_ENTRY`). */
const TAGS_NOTED = 1024;
const HOLD_MS = 5000;
const TAG = 'product-1';
/** A tag of the generation no read was judged under. */
const UNREAD = 'listing';
/** A tag a host that has let go of `TAG` still lists the invalidation of. */
const LISTED = 'news';
/** The revision `TAG` was invalidated at, at once, and when that took effect. */
const INVALIDATED = 5;
const INVALIDATED_AT = 1000;
/** The revision the delta is read at, past every invalidation it brings. */
const REVISION = 10;
/** When the entry read under `TAG` was made: before its invalidation, which reaches it. */
const MADE = 500;
const NOW = 2000;

/** `count` tags no read of these tests is under. */
function othersOf(count: number): string[] {
  return Array.from({ length: count }, (_, index) => `other-${String(index)}`);
}

/**
 * A host whose delta brings `TAG`'s invalidation and, after it, one of each of `later` other tags,
 * in one pull; and whose copy of the tags says only `copies` — nothing of any of them, unless a test
 * says, as one read through its cache or before the records are written.
 */
function hostOf(later: number, copies: readonly TagInvalidation[] = []): TagHost {
  const delta: TagDelta = {
    revision: REVISION,
    truncated: false,
    tags: [
      { value: TAG, staleAt: INVALIDATED_AT, hardExpireAt: INVALIDATED_AT, revision: INVALIDATED },
      ...othersOf(later).map((value) => ({ value, staleAt: 900, hardExpireAt: null, revision: 6 })),
    ],
  };
  const past: TagDelta = { revision: REVISION, truncated: false, tags: [] };
  return {
    tagsDelta: (since) => Promise.resolve(since < REVISION ? delta : past),
    getTags: (values) =>
      Promise.resolve({ tags: copies.filter((copy) => values.includes(copy.value)) }),
  };
}

/**
 * A host that has let go of `TAG`, invalidated at `floor`: its deltas name it no more, and say so.
 * They bring an invalidation of `LISTED` alone.
 */
function hostLettingGo(floor: number, copies: readonly TagInvalidation[] = []): TagHost {
  const { getTags } = hostOf(0, copies);
  return {
    getTags,
    tagsDelta: (since) => {
      const listed = { value: LISTED, staleAt: 900, hardExpireAt: null, revision: 8 };
      return Promise.resolve({
        revision: REVISION,
        floor,
        truncated: false,
        tags: since < listed.revision ? [listed] : [],
      });
    },
  };
}

/** What the host's copy says of `TAG`: an invalidation at `revision`, at once from `at`. */
function copyOf(revision: number, at: number): TagInvalidation {
  return { value: TAG, staleAt: at, hardExpireAt: at, revision };
}

/** The view a regeneration brings up before its render, through `host`'s delta. */
async function viewOf(host: TagHost): Promise<TagState> {
  const state = new TagState({ holdMs: HOLD_MS });
  await state.sync(host, NOW, { force: true });
  return state;
}

/** A read of the entry made under `TAG`, as a data cache makes one: its tags synced, then judged. */
async function readUnder(state: TagState, host: TagHost): Promise<Validity> {
  await state.syncLocal(host, [TAG], NOW);
  return judgedValidity(state, { tags: [TAG], timestamp: MADE, now: NOW });
}

describe('what a regeneration says its render held of its tags', () => {
  /**
   * The view stands past the invalidation, but its mark went with the tags the same pull brought
   * after it, and the host's copy says nothing of it yet: the read passes the entry the invalidation
   * reached as fresh, and the commit says the read knew nothing of the tag — where the revision the
   * view stands at would have vouched for the invalidation.
   */
  it('vouches for no invalidation of a tag the view let go of, whatever revision the view is at', async () => {
    const host = hostOf(TAGS_HELD);
    const state = await viewOf(host);
    const held = new HeldTags();

    const validity = await held.run(() => readUnder(state, host));

    expect(validity).toBe('fresh');
    expect(state.revision).toBe(REVISION);
    expect(state.knownRevisionOf(TAG)).toBe(0);
    expect(state.heldRevisionOf(TAG)).toBe(0);
    expect(held.of([TAG, UNREAD], state.revision)).toStrictEqual({ [TAG]: 0, [UNREAD]: REVISION });
  });

  /**
   * What the host's copy says of the tag once the view let go of its mark is all the view knows of
   * it: an invalidation from before the one let go of, which the read is judged by, and which is
   * what the commit holds the tag at — until the copy says the one let go of, or a later one.
   */
  it('holds a tag whose mark the view let go of at what the host’s copy says of it', async () => {
    const behind = hostOf(TAGS_HELD, [copyOf(3, 100)]);
    const caughtUp = hostOf(TAGS_HELD, [copyOf(INVALIDATED, INVALIDATED_AT)]);
    const behindState = await viewOf(behind);
    const caughtUpState = await viewOf(caughtUp);
    const behindHeld = new HeldTags();
    const caughtUpHeld = new HeldTags();

    await behindHeld.run(() => readUnder(behindState, behind));
    await caughtUpHeld.run(() => readUnder(caughtUpState, caughtUp));

    expect(behindHeld.of([TAG], REVISION)).toStrictEqual({ [TAG]: 3 });
    expect(caughtUpHeld.of([TAG], REVISION)).toStrictEqual({ [TAG]: REVISION });
  });

  /** A view that let go of nothing of a tag knows the whole of it up to its revision. */
  it('holds a tag whose mark the view kept through the view’s revision', async () => {
    const host = hostOf(TAGS_HELD - 1);
    const state = await viewOf(host);
    const held = new HeldTags();

    const validity = await held.run(() => readUnder(state, host));

    expect(validity).toBe('expired');
    expect(state.heldRevisionOf(TAG)).toBe(REVISION);
    expect(held.of([TAG, UNREAD], state.revision)).toStrictEqual({
      [TAG]: REVISION,
      [UNREAD]: REVISION,
    });
  });

  /** Other reads of the isolate let the mark go between two reads of the render under the tag. */
  it('says the least of what the reads under a tag knew', async () => {
    const host = hostOf(TAGS_HELD - 1);
    const state = await viewOf(host);
    const held = new HeldTags();

    const [first, second] = await held.run(async () => {
      const before = await readUnder(state, host);
      await state.syncLocal(
        host,
        othersOf(TAGS_HELD).map((value) => `elsewhere-${value}`),
        NOW,
      );
      return [before, await readUnder(state, host)];
    });

    expect([first, second]).toStrictEqual(['expired', 'fresh']);
    expect(held.of([TAG], state.revision)).toStrictEqual({ [TAG]: 0 });
  });

  it('notes what asking when the tags were last invalidated knew', async () => {
    const kept = hostOf(TAGS_HELD - 1);
    const keptState = await viewOf(kept);
    const lost = hostOf(TAGS_HELD);
    const lostState = await viewOf(lost);
    const keptHeld = new HeldTags();
    const lostHeld = new HeldTags();

    const staleAts = [
      await keptHeld.run(() => Promise.resolve(judgedStaleAt(keptState, [TAG]))),
      await lostHeld.run(() => Promise.resolve(judgedStaleAt(lostState, [TAG]))),
    ];

    expect(staleAts).toStrictEqual([INVALIDATED_AT, 0]);
    expect(keptHeld.of([TAG], REVISION)).toStrictEqual({ [TAG]: REVISION });
    expect(lostHeld.of([TAG], REVISION)).toStrictEqual({ [TAG]: 0 });
  });

  /** A read of another request of the isolate, or of another regeneration, is not this render's. */
  it('notes only the reads of its own render', async () => {
    const host = hostOf(TAGS_HELD);
    const state = await viewOf(host);
    const held = new HeldTags();
    const other = new HeldTags();

    await other.run(() => readUnder(state, host));
    await readUnder(state, host);

    expect(held.of([TAG], REVISION)).toStrictEqual({ [TAG]: REVISION });
    expect(other.of([TAG], REVISION)).toStrictEqual({ [TAG]: 0 });
  });

  /**
   * Past as many tags as a generation may carry, a tag not noted may be one a read was judged
   * under: nothing is said of it, and a tag noted keeps what it was.
   */
  it('vouches for no tag it did not note once more were judged under than it keeps', async () => {
    const host = hostOf(TAGS_HELD - 1);
    const state = await viewOf(host);
    const full = new HeldTags();
    const room = new HeldTags();

    full.note(state, [TAG, ...othersOf(TAGS_NOTED)]);
    room.note(state, [TAG, ...othersOf(TAGS_NOTED - 1)]);

    expect(full.of([TAG, UNREAD], REVISION)).toStrictEqual({ [TAG]: REVISION });
    expect(room.of([TAG, UNREAD], REVISION)).toStrictEqual({
      [TAG]: REVISION,
      [UNREAD]: REVISION,
    });
  });
});

/**
 * A host keeps so many tags too, and its deltas name none it has let go of. They say how far such
 * tags reach (`TagDelta.floor`): a view asked for from before that may have missed an invalidation
 * of any tag it knows nothing later of.
 */
describe('a view of the tags of a host that has let go of some', () => {
  it('vouches for no tag it may never have been told the invalidation of', async () => {
    const host = hostLettingGo(INVALIDATED);
    const state = await viewOf(host);
    const held = new HeldTags();

    const validity = await held.run(() => readUnder(state, host));

    expect(validity).toBe('fresh');
    expect(state.revision).toBe(REVISION);
    expect([TAG, LISTED].map((tag) => state.holdsWhole(tag))).toStrictEqual([false, true]);
    expect(held.of([TAG, UNREAD], state.revision)).toStrictEqual({ [TAG]: 0, [UNREAD]: REVISION });
  });

  it('holds one its own copy says the invalidation of', async () => {
    const host = hostLettingGo(INVALIDATED, [copyOf(INVALIDATED, INVALIDATED_AT)]);
    const state = await viewOf(host);
    const held = new HeldTags();

    const validity = await held.run(() => readUnder(state, host));

    expect(validity).toBe('expired');
    expect(held.of([TAG], state.revision)).toStrictEqual({ [TAG]: REVISION });
  });

  it('missed nothing of one let go of from before where it stood', async () => {
    const state = await viewOf(hostOf(0));

    await state.sync(hostLettingGo(REVISION), NOW, { force: true });

    expect(state.holdsWhole(UNREAD)).toBe(true);
  });
});

describe('whether a view holds the whole of what it was told of a tag', () => {
  it('holds the whole of a tag it let go of nothing of, and of one it was told nothing of', async () => {
    const state = await viewOf(hostOf(TAGS_HELD - 1));

    expect(state.holdsWhole(TAG)).toBe(true);
    expect(state.holdsWhole(UNREAD)).toBe(true);
  });

  it('does not hold the whole of a tag whose mark it let go of', async () => {
    const state = await viewOf(hostOf(TAGS_HELD));

    expect(state.holdsWhole(TAG)).toBe(false);
    expect(state.holdsWhole(UNREAD)).toBe(true);
  });

  /**
   * A read is told of the tag at the host's revision of it, past the view's: the view, brought up
   * to no revision, lets that mark go with the tags read after it. What it knows of the tag now
   * reaches the revision it stands at, and says nothing of the mark it let go of.
   */
  it('does not hold the whole of a tag whose mark it was told past its revision and let go of', async () => {
    const host = hostOf(0, [copyOf(INVALIDATED, INVALIDATED_AT)]);
    const state = new TagState({ holdMs: HOLD_MS });

    await state.syncLocal(host, [TAG], NOW);
    await state.syncLocal(host, othersOf(TAGS_HELD), NOW);

    expect(state.revision).toBe(0);
    expect(state.heldRevisionOf(TAG)).toBeGreaterThanOrEqual(state.revision);
    expect(state.holdsWhole(TAG)).toBe(false);
  });
});

describe('what marks of tags a view has let go of since a moment', () => {
  /** How many of its own invalidations' tags a view keeps (`MAX_APPLIED_MARKS`). */
  const APPLIED_HELD = 4096;

  it('counts nothing where it let go of nothing', async () => {
    const state = await viewOf(hostOf(TAGS_HELD - 1));

    expect(state.losses.count).toBe(0);
    expect(state.losses.lostSince(TAG, 0)).toBe(false);
  });

  it('counts a mark it was told at a revision and let go of, of that tag alone', async () => {
    const state = new TagState({ holdMs: HOLD_MS });
    const before = state.losses.count;

    await state.sync(hostOf(TAGS_HELD), NOW, { force: true });

    expect(state.losses.lostSince(TAG, before)).toBe(true);
    expect(state.losses.lostSince(UNREAD, before)).toBe(false);
    expect(state.losses.lostSince(TAG, state.losses.count)).toBe(false);
  });

  /**
   * A mark told at no revision is known at none: letting it go leaves nothing the revisions the view
   * knows would say, and the view still holds the tag whole by them.
   */
  it('counts a mark it was told at no revision and let go of, though it holds the tag whole', async () => {
    const host = hostOf(0, [{ value: TAG, staleAt: INVALIDATED_AT, hardExpireAt: INVALIDATED_AT }]);
    const state = new TagState({ holdMs: HOLD_MS });
    await state.syncLocal(host, [TAG], NOW);
    const before = state.losses.count;

    await state.syncLocal(host, othersOf(TAGS_HELD), NOW);

    expect(state.holdsWhole(TAG)).toBe(true);
    expect(state.losses.lostSince(TAG, before)).toBe(true);
  });

  it('counts a mark of its own it let go of, though it holds the tag whole', () => {
    const state = new TagState({ holdMs: HOLD_MS });
    state.applyLocal([TAG], { staleAt: INVALIDATED_AT, hardExpireAt: INVALIDATED_AT });
    const before = state.losses.count;

    state.applyLocal(othersOf(APPLIED_HELD), { staleAt: NOW, hardExpireAt: NOW });

    expect(state.holdsWhole(TAG)).toBe(true);
    expect(state.losses.lostSince(TAG, before)).toBe(true);
    expect(state.losses.lostSince(UNREAD, before)).toBe(false);
  });

  it('counts no tag it let go of that held no mark', async () => {
    const state = new TagState({ holdMs: HOLD_MS });
    const host = hostOf(0);
    await state.syncLocal(host, [TAG], NOW);

    await state.syncLocal(host, othersOf(TAGS_HELD), NOW);

    expect(state.losses.count).toBe(0);
    expect(state.losses.lostSince(TAG, 0)).toBe(false);
  });

  /** Past as many tags let go of as it remembers, every tag is held to have been let go of since. */
  it('holds every tag let go of since a count once it remembers no more of them', () => {
    const state = new TagState({ holdMs: HOLD_MS });
    const before = state.losses.count;

    state.applyLocal(othersOf(APPLIED_HELD + TAGS_HELD + 1), { staleAt: NOW, hardExpireAt: NOW });

    expect(state.losses.count).toBe(TAGS_HELD + 1);
    expect(state.losses.lostSince(UNREAD, before)).toBe(true);
  });
});
