import { MAX_TAGS_PER_ENTRY } from '@stayingupwind/core/cache';

/** Why a generation may not carry a render's tags, in the words its attempt is recorded with. */
export interface TagsRefusal {
  readonly code: string;
  /** What the render left, said after its pathname. */
  readonly message: string;
}

/**
 * Why a generation may not carry these tags, as the contract bounds them, or nothing where it may:
 * more of them than an entry carries (`MAX_TAGS_PER_ENTRY`). The host's schema turns such a commit
 * away with a message that says nothing of tags, so it is said here instead, before anything is
 * sent — and before a render the commit would refuse is kept to answer for its entry
 * (`answeringUntilSettled`). None is refused for a tag's length: a long one is named by its digest
 * (`hostTagsOf`).
 */
export function refusedTags(values: readonly string[]): TagsRefusal | undefined {
  return values.length > MAX_TAGS_PER_ENTRY
    ? {
        code: 'too_many_tags',
        message: `left ${values.length} cache tags on the entry; a generation may carry ${MAX_TAGS_PER_ENTRY}`,
      }
    : undefined;
}
