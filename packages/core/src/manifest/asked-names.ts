import { builtNameOf, writtenNameOf } from './built-names.ts';

/**
 * How a request writes the path of a page the build named. Next.js's router matches a page's own
 * name, and what a dynamic route's pattern writes out itself, against the path as it is written, and
 * decodes the values of the route's parameters alone. So a page is asked for by the path a URL gives
 * it, in which each value may be written escaped, and any other spelling asks for no page: a rule of
 * `next.config` for `/dashboard`, and a middleware that compares the path with it, hold for no
 * request of `/%64ashboard`, so neither may the page answer one.
 */

/**
 * An escape of a character that stands for itself wherever it is in a URL: a letter, a digit, `-`,
 * `.`, `_` or `~`. No URL's parser writes one, and no encoder of values does (RFC 3986, section 2.3).
 */
const NEEDLESS_ESCAPE = /%(?:2[de]|3\d|4[1-9a-f]|5[\daf]|6[1-9a-f]|7[\dae])/iu;

/** A delimiter in a page's name that is part of a value: escaped, as `builtSegment` leaves it. */
const ESCAPED_DELIMITER = /%(?:2f|23|3f|5c)/iu;

/**
 * Whether a path escapes a segment that the application's routes write out themselves
 * (`ProjectManifest.spelledSegments`) otherwise than a URL does: `/r%40w/one`, for a page of
 * `/r@w/[slug]`.
 */
export function escapesSpelledSegment(
  spelledSegments: readonly string[] | undefined,
  pathname: string,
): boolean {
  return (
    spelledSegments !== undefined &&
    pathname.includes('%') &&
    pathname.split('/').some((segment) => {
      const built = builtNameOf(segment);
      return (
        built !== undefined && spelledSegments.includes(built) && writtenNameOf(segment) !== built
      );
    })
  );
}

/**
 * Whether a path asks for the page `name`, which a reading that decodes the path found: as the URL
 * of that name writes it (`writtenNameOf`), or with a value of a parameter escaped as whoever writes
 * one into a path escapes it (`/tags/c%2B%2B`, `/docs/a%2Fb`). Which segments hold a value the
 * manifest does not say, but it names those that hold none and that an encoder would escape
 * (`spelledSegments`). A value escaped in any other way (`/tags/%6Fne`) asks for its page too, which
 * the deployment's Function tells by the route: here it is no page's.
 *
 * Where `name` is not what a dynamic route would read the path as (`builtNameOf`), it is the page of
 * that very name the path decodes to (`/a%23b` for a folder `a#b`), or, where a delimiter in it is
 * escaped, a member of another value (`/docs/a%252Fb` holds `a%2Fb`, and `/docs/a%2Fb` is `a/b`'s).
 */
export function asksForName(
  pathname: string,
  name: string,
  spelledSegments: readonly string[] | undefined,
): boolean {
  const written = writtenNameOf(pathname) === name;
  if (builtNameOf(pathname) !== name) {
    return written && !ESCAPED_DELIMITER.test(name);
  }
  return (
    written ||
    (!NEEDLESS_ESCAPE.test(pathname) && !escapesSpelledSegment(spelledSegments, pathname))
  );
}
