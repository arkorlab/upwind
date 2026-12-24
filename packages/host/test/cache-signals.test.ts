import { MAX_TAG_LENGTH } from '@stayingupwind/core/cache';
import { describe, expect, it } from 'vitest';

import {
  MAX_RECENT_INVALIDATIONS,
  MAX_SIGNALS_BYTES,
  type ScopeSignals,
  signalledTags,
  type TagDeltaEntry,
} from '../src/cache/index.ts';

/** The widest a number in an answer is written. */
const WIDEST = -Number.MAX_SAFE_INTEGER;

/** An invalidation of `value`, its id as long as one is, and each moment as wide as a number is written. */
function invalidated(value: string): TagDeltaEntry {
  return {
    tagId: `tag_${'x'.repeat(21)}`,
    kind: 'platform-delivery',
    value,
    revision: WIDEST,
    staleAt: WIDEST,
    hardExpireAt: WIDEST,
    meaning: 'immediate',
  };
}

/** The bytes an answer that tells of `tags` comes to as JSON. */
function bytesOf(tags: readonly TagDeltaEntry[]): number {
  const signals: ScopeSignals = {
    revision: WIDEST,
    invalidatedAt: WIDEST,
    ...signalledTags(tags, false),
    announced: false,
  };
  return new TextEncoder().encode(JSON.stringify(signals)).byteLength;
}

describe('a scope signals answer', () => {
  it('tells of every record it may hold, of tags of 256 characters JSON writes longest', () => {
    const tags = Array.from({ length: MAX_RECENT_INVALIDATIONS }, () =>
      invalidated('\0'.repeat(256)),
    );

    expect(signalledTags(tags, false)).toStrictEqual({ tags, truncated: false });
    expect(bytesOf(tags)).toBeLessThanOrEqual(MAX_SIGNALS_BYTES);
  });

  it('tells of the latest it has room for where its tags are longer, and that it left some out', () => {
    const tags = Array.from({ length: MAX_RECENT_INVALIDATIONS }, (_, index) =>
      invalidated(`${String(index).padStart(2, '0')}${'\0'.repeat(MAX_TAG_LENGTH - 2)}`),
    );
    const told = signalledTags(tags, false);

    expect(told.truncated).toBe(true);
    expect(told.tags.length).toBeGreaterThan(0);
    expect(told.tags).toStrictEqual(tags.slice(-told.tags.length));
    expect(bytesOf(tags)).toBeLessThanOrEqual(MAX_SIGNALS_BYTES);
  });

  it('says more were made where the authority counted more, however short its tags', () => {
    const tags = [invalidated('posts')];

    expect(signalledTags(tags, true)).toStrictEqual({ tags, truncated: true });
  });
});
