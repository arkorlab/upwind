import { describe, expect, it } from 'vitest';

import {
  hostTagOf,
  IMPLICIT_TAG_PREFIX,
  implicitTagsFor,
  isLongTag,
  isLongTagName,
  MAX_TAG_LENGTH,
  sharedShellTagOf,
  tagKindOf,
} from '../src/cache/index.ts';

/** As long as a host takes a tag, and a character longer. */
const LONGEST = 'a'.repeat(MAX_TAG_LENGTH);
const LONGER = `${LONGEST}a`;
const LONG_PATH = `${IMPLICIT_TAG_PREFIX}/posts/${LONGEST}`;

describe('what a host keeps a tag under', () => {
  it.each(['cms', LONGEST, `${IMPLICIT_TAG_PREFIX}/blog/layout`, '料'.repeat(MAX_TAG_LENGTH)])(
    'is the tag itself within the bound',
    async (tag) => {
      expect(isLongTag(tag)).toBe(false);
      await expect(hostTagOf(tag)).resolves.toBe(tag);
    },
  );

  // Each digest is of the tag's UTF-8, and written out: a store names its entries' tags by them.
  it.each([
    {
      tag: LONGER,
      name: 'upwind:long-tag:e8d95cc2b4bc198c54b40bd214df958afb65f5e73d2c2eafe0593cf5c635c1f0',
    },
    {
      tag: LONG_PATH,
      name: '_N_T_upwind:long-tag:2955456bfb433343b6c362b38daa4ae5883465b05855bd3b5841b4d2377ea631',
    },
    {
      tag: '料'.repeat(MAX_TAG_LENGTH + 1),
      name: 'upwind:long-tag:78a3d0a6b8183ec78ecd0250eed19917db9b0539093033b4918bbea9a9f62426',
    },
  ])('is a digest of a longer one, of the same kind: $name', async ({ tag, name }) => {
    await expect(hostTagOf(tag)).resolves.toBe(name);
    expect(isLongTag(tag)).toBe(true);
    expect(name.length).toBeLessThanOrEqual(MAX_TAG_LENGTH);
    expect(tagKindOf(name)).toBe(tagKindOf(tag));
    // Named once: what carries the name already is named no other way.
    await expect(hostTagOf(name)).resolves.toBe(name);
  });

  it('tells apart paths that begin with the same characters, however many', async () => {
    const first = await hostTagOf(`${LONG_PATH}/1`);

    await expect(hostTagOf(`${LONG_PATH}/2`)).resolves.not.toBe(first);
  });

  it('is no tag a route or the platform has', async () => {
    const others = [
      ...implicitTagsFor('/upwind:long-tag:/[slug]/page', '/upwind:long-tag:/a'),
      sharedShellTagOf('ent_a'),
    ];

    expect(others.filter((tag) => isLongTagName(tag))).toStrictEqual([]);
    expect(isLongTagName(await hostTagOf(LONG_PATH))).toBe(true);
    expect(isLongTagName(await hostTagOf(LONGER))).toBe(true);
  });
});
