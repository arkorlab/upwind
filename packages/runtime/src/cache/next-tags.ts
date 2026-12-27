import { isLongTag, isLongTagName } from '@stayingupwind/core/cache';

import type { HeldValue } from './held-writes.ts';
import { hostTagsOf } from './host-tags.ts';

/**
 * The tags of a `use cache` value as Next.js names them, kept behind its bytes where the host keeps
 * the value under other names (`hostTagsOf`).
 *
 * Next.js asks a value's tags a question of its own: a Server Action or a route handler that has
 * just invalidated a tag is not answered with a value of it, which Next.js sees to by the names on
 * the value (`isRevalidatedAfter`, in `use-cache-wrapper.ts`), as the cache handlers are told only
 * once the action has ended. Handed a digest, it would find the tag on nothing, and the action would
 * read back what it had just invalidated. Nothing says what a digest is of, and the host keeps no
 * more of an entry than its contract names, so the tags go with the value. A `fetch` value holds
 * its own already, in the JSON Next.js hands over.
 *
 * Only a value under a tag past the host's bound has them: any other is stored as it was made, and
 * read back without a look at its bytes.
 */

/** The length of what is behind the value, as its last four bytes say it. */
const LENGTH_BYTES = 4;

/** What goes behind the bytes of a value kept under `tags`; nothing where the host keeps them all. */
export function tagsTail(tags: readonly string[]): Uint8Array | undefined {
  if (tags.every((tag) => !isLongTag(tag))) {
    return undefined;
  }
  const said = new TextEncoder().encode(JSON.stringify(tags));
  const tail = new Uint8Array(said.byteLength + LENGTH_BYTES);
  tail.set(said);
  new DataView(tail.buffer).setUint32(said.byteLength, said.byteLength);
  return tail;
}

/** A `use cache` value as Next.js handed it over. */
interface NextValue {
  readonly tags: string[];
  readonly bytes: Uint8Array;
}

/** The value `bytes` holds with its tags behind it, or nothing where they end in no list. */
function untailed(bytes: Uint8Array): NextValue | undefined {
  const end = bytes.byteLength - LENGTH_BYTES;
  if (end < 0) {
    return undefined;
  }
  const said = new DataView(bytes.buffer, bytes.byteOffset + end, LENGTH_BYTES).getUint32(0);
  if (said > end) {
    return undefined;
  }
  try {
    const tags: unknown = JSON.parse(new TextDecoder().decode(bytes.subarray(end - said, end)));
    return Array.isArray(tags) && tags.every((tag) => typeof tag === 'string')
      ? { tags, bytes: bytes.subarray(0, end - said) }
      : undefined;
  } catch {
    return undefined;
  }
}

/**
 * The held value as Next.js handed it over. What is behind the bytes is taken for its tags only
 * where they are what the host's names stand for: an application may give a tag a name of the form.
 */
export function nextValueOf({ entry, bytes }: Pick<HeldValue, 'bytes' | 'entry'>): NextValue {
  if (entry.tags.some((tag) => isLongTagName(tag))) {
    const value = untailed(bytes);
    const names = new Set(value && hostTagsOf(value.tags));
    if (value !== undefined && entry.tags.every((tag) => names.has(tag))) {
      return value;
    }
  }
  return { tags: [...entry.tags], bytes };
}
