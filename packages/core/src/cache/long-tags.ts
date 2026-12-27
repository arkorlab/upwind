import { sha256HexOfText } from '../artifact/hash.ts';
import { IMPLICIT_TAG_PREFIX, MAX_TAG_LENGTH } from './keys.ts';

/**
 * What a host keeps a tag under that is longer than a tag may be there (`MAX_TAG_LENGTH`): a digest
 * of it, and every other tag under itself.
 *
 * Next.js hands a cache such tags. The one it derives from the path of a request is as long as the
 * path, percent-encoded: some 28 characters of Japanese in a slug are past the bound. A tag an
 * application gives is measured before it is encoded, and can be nine times as long after it. A host
 * refuses a call that names one, and what else the call names with it: the page was rendered for
 * every request, each value read under its path was computed again, and an invalidation of its path
 * was lost with the tags invalidated beside it.
 *
 * Whatever names a tag to a host, or compares one with what a host said, names it so: the Function's
 * reads, commits and invalidations, and the build's seeds. A tag within the bound is named as it
 * always was, so an entry keeps the identity it had.
 */
const LONG_TAG_PREFIX = 'upwind:long-tag:';

/** Whether a host keeps the tag under a digest of it. */
export function isLongTag(value: string): boolean {
  return value.length > MAX_TAG_LENGTH;
}

/**
 * The name a host keeps the long tag `value` under, `digest` being the SHA-256 of its UTF-8 in
 * lower-case hex: of the kind the tag itself is of (`tagKindOf`), and never a path's own tag, which
 * goes on with a slash.
 */
export function longTagName(value: string, digest: string): string {
  const prefix = value.startsWith(IMPLICIT_TAG_PREFIX) ? IMPLICIT_TAG_PREFIX : '';
  return `${prefix}${LONG_TAG_PREFIX}${digest}`;
}

/** Whether `name` is of the form a host keeps a long tag under (`longTagName`). */
export function isLongTagName(name: string): boolean {
  return (
    name.startsWith(LONG_TAG_PREFIX) || name.startsWith(`${IMPLICIT_TAG_PREFIX}${LONG_TAG_PREFIX}`)
  );
}

/**
 * The name a host keeps `value` under. Its digest is waited for, which a Function's reads and
 * invalidations do not do: the runtime takes it with `node:crypto`.
 */
export async function hostTagOf(value: string): Promise<string> {
  return isLongTag(value) ? longTagName(value, await sha256HexOfText(value)) : value;
}
