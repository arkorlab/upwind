import type { BuildPatternMatcher } from '../bundle/pattern-matcher.ts';
import type { MiddlewareMatcher } from '../manifest/schema.ts';
import { matcherConditionsHold } from '../request/conditions.ts';
import { afterCharacterClass, afterGroup } from '../request/pattern-syntax.ts';
import {
  anyLocalePattern,
  type MatcherLocales,
  type MatcherPaths,
  matcherPaths,
} from './matcher-locales.ts';
import { matcherHolds } from './payload-matcher.ts';

/**
 * Whether the application's middleware covers a request, read off its matchers: the patterns
 * Next.js compiled for its own router, for the edge, a deploy and the application's Function to
 * read alike.
 */

type PatternFlags = '' | 'i';
type Pathed = Pick<MiddlewareMatcher, 'sourceRegex'>;

/** A matcher as it is tried. */
interface TriedMatcher<T extends Pathed> {
  readonly rule: T;
  /** Its pattern, without the group that asks for a locale where it has one (`anyLocalePattern`). */
  readonly sourceRegex: string;
  readonly anyLocale: boolean;
  readonly excludesLetters: boolean;
  /** Its pattern, compiled the first time it is tried under `flags`. */
  readonly pattern: (flags: PatternFlags) => RegExp;
}

/** A letter, of any script. */
const LETTER = /\p{L}/u;

/**
 * Whether a pattern names a letter it holds only without: in a negative look-around, or in a negated
 * set. Such a pattern may hold for a path with case minded and not with case ignored:
 * `/((?!api).*)` passes over `/API/keys` where `api` is any case, and covers it where it is not.
 */
function excludesLetters(source: string): boolean {
  let index = 0;
  while (index < source.length) {
    const start = index;
    let excluded = false;
    if (source[start] === '\\') {
      index += 2;
    } else if (source[start] === '[') {
      index = afterCharacterClass(source, start);
      excluded = source[start + 1] === '^';
    } else if (source.startsWith('(?!', start) || source.startsWith('(?<!', start)) {
      index = afterGroup(source, start);
      excluded = true;
    } else {
      index += 1;
    }
    if (excluded && LETTER.test(source.slice(start, index))) {
      return true;
    }
  }
  return false;
}

function triedAs<T extends Pathed>(rule: T, localized: boolean): TriedMatcher<T> {
  const withoutLocale = localized ? anyLocalePattern(rule.sourceRegex) : undefined;
  const sourceRegex = withoutLocale ?? rule.sourceRegex;
  const compiled = new Map<PatternFlags, RegExp>();
  return {
    rule,
    sourceRegex,
    anyLocale: withoutLocale !== undefined,
    excludesLetters: excludesLetters(sourceRegex),
    // One that does not compile throws for each request that reaches it, and for no other.
    pattern: (flags): RegExp => {
      const made = compiled.get(flags);
      if (made !== undefined) {
        return made;
      }
      // eslint-disable-next-line security/detect-non-literal-regexp -- as Next.js compiled it
      const pattern = new RegExp(sourceRegex, flags);
      compiled.set(flags, pattern);
      return pattern;
    },
  };
}

/** Each list's matchers as they are tried, kept for as long as the list is, which a manifest holds. */
const tried = {
  plain: new WeakMap<readonly Pathed[], readonly TriedMatcher<Pathed>[]>(),
  localized: new WeakMap<readonly Pathed[], readonly TriedMatcher<Pathed>[]>(),
};

function triedMatchers<T extends Pathed>(
  matchers: readonly T[],
  localized: boolean,
): readonly TriedMatcher<T>[] {
  const kept = localized ? tried.localized : tried.plain;
  // Keyed by the list alone, so what is read back is what `matchers` was made into.
  let made = kept.get(matchers) as readonly TriedMatcher<T>[] | undefined;
  if (made === undefined) {
    made = matchers.map((matcher) => triedAs(matcher, localized));
    kept.set(matchers, made);
  }
  return made;
}

/**
 * Whether a matcher's pattern holds for one of the paths it is tried on.
 *
 * With case ignored first, as `@next/routing` matches it, and then with it minded, as Next.js's own
 * server does (`getMiddlewareRouteMatcher`), where the two may answer differently
 * (`excludesLetters`): a route is found in either case, so the middleware runs wherever either has
 * it run. Any other pattern that holds with case minded holds with it ignored, and is tried once:
 * a second test would be charged to what the edge allows a request.
 */
function covers(
  matcher: TriedMatcher<Pathed>,
  paths: MatcherPaths,
  patterns: Pick<BuildPatternMatcher, 'test'> | undefined,
): boolean {
  const on = matcher.anyLocale ? paths.anyLocale : paths.asWritten;
  const holds = (flags: PatternFlags): boolean => {
    return on.some((path) => {
      return patterns === undefined
        ? matcherHolds(matcher.pattern(flags), path)
        : patterns.test(matcher.sourceRegex, flags, path);
    });
  };
  return holds('i') || (matcher.excludesLetters && holds(''));
}

/** The pathname with its escapes decoded; `undefined` when it has none, or one that does not decode. */
function decodedPathname(pathname: string): string | undefined {
  if (!pathname.includes('%')) {
    return undefined;
  }
  try {
    return decodeURIComponent(pathname);
  } catch {
    return undefined;
  }
}

/** What a request, or a route any request may be for, is asked for by. */
export interface CoveredAt {
  readonly pathname: string;
  /** Absent for a route, which any host the application has may be asked for. */
  readonly hostname?: string | undefined;
}

/** How the matchers' patterns are tried on a path. */
interface Tried {
  /** What the application says of its locales; `undefined` where it has none. */
  readonly locales: MatcherLocales | undefined;
  /** What tests each pattern; none where each is tested within what the edge allows a request. */
  readonly patterns?: Pick<BuildPatternMatcher, 'test'> | undefined;
}

/**
 * Whether one of the matchers whose pattern holds for a path is one `judged` takes.
 *
 * A matcher is written as a path reads (`/vercel copy.svg`), and a request carries it escaped
 * (`/vercel%20copy.svg`), so a pathname that matches none as it came is tried again decoded, as
 * `@next/routing` tries it (`shouldInvokeMiddlewareForRequest`). One that does not decode is not.
 */
function someCovering<T extends Pathed>(
  matchers: readonly T[],
  at: CoveredAt,
  { locales, patterns }: Tried,
  judged: (rule: T) => boolean,
): boolean {
  const list = triedMatchers(matchers, locales !== undefined);
  const takenAt = (pathname: string): boolean => {
    const paths = matcherPaths(locales, at.hostname, pathname);
    return list.some((matcher) => covers(matcher, paths, patterns) && judged(matcher.rule));
  };
  if (takenAt(at.pathname)) {
    return true;
  }
  const decoded = decodedPathname(at.pathname);
  return decoded !== undefined && takenAt(decoded);
}

/**
 * Whether a matcher's pattern holds for a path, whatever its conditions, in an application whose
 * locales are `locales` (`matcherLocalesOfConfig`): each pattern tested by `patterns`, or — where
 * there is none — within what the edge allows a request (`matcherHolds`).
 */
export function matchersCover(
  matchers: readonly Pathed[],
  at: CoveredAt,
  locales: MatcherLocales | undefined,
  patterns?: Pick<BuildPatternMatcher, 'test'>,
): boolean {
  return someCovering(matchers, at, { locales, patterns }, () => true);
}

/**
 * Whether the application's middleware would run for this request: any matcher whose pattern the
 * pathname matches, and whose `has` conditions all hold and `missing` conditions all fail, a query
 * key the request repeats read by every value of it (`matcherConditionsHold`). `locales` is what an
 * application with `i18n` says of its own, off its manifest (`matcherLocalesOf`) or its
 * configuration (`matcherLocalesOfConfig`).
 */
export function middlewareApplies(
  matchers: readonly MiddlewareMatcher[],
  url: URL,
  headers: Headers,
  locales?: MatcherLocales,
): boolean {
  return someCovering(matchers, url, { locales }, (rule) =>
    matcherConditionsHold(rule, url, headers),
  );
}
