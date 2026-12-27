import { createHash } from 'node:crypto';

import { isLongTag, longTagName } from '@stayingupwind/core/cache';

/**
 * `tags` by the names the host keeps them under: each by itself, and one longer than the host takes
 * by its digest (`longTagName`). Next.js's tags become the host's where they come in — a read's soft
 * tags and an entry's own, a render's, an invalidation's — and past there the runtime knows no
 * others: what the host answers, what the view of the tags holds and what the edge is told are all
 * by these names.
 *
 * At once, without a wait: an invalidation is in force in this isolate as it is asked for
 * (`TagState.applyLocal`), and a read's first call goes out as the read begins. No digest is taken
 * where every tag is within the bound, which a comparison of lengths says.
 */
export function hostTagsOf(tags: readonly string[]): readonly string[] {
  return tags.some((tag) => isLongTag(tag))
    ? tags.map((tag) =>
        isLongTag(tag) ? longTagName(tag, createHash('sha256').update(tag).digest('hex')) : tag,
      )
    : tags;
}

/** Both lists as one, in order, without repeats. */
export function mergeTags(
  first: readonly string[] | undefined,
  second: readonly string[] | undefined,
): string[] {
  const tags = new Set(first);
  if (second !== undefined) {
    for (const tag of second) {
      tags.add(tag);
    }
  }
  return [...tags];
}
