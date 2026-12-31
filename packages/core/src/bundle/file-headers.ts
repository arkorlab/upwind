import { canonicalJson } from '../artifact/hash.ts';
import type { RoutedPaths } from '../manifest/routed-paths.ts';
import { SHIPPED_FILE_ENTITY_HEADERS } from '../request/constants.ts';
import type { BuildPatternMatcher } from './pattern-matcher.ts';
import { headerPhases, headersSetAt, isConditional, type RuleMatching } from './rule-headers.ts';
import { pathTriedOn, routedPathsUnder } from './ruled-paths.ts';
import type { BundleConfig, Route } from './schema.ts';
import type { ServingBundle } from './serving.ts';

/**
 * What the rules of `next.config` with no condition set on a file the build shipped, for a build with
 * `i18n`: judged here once, when the manifest is written, and stored on the file's entry
 * (`StaticFileEntry.headers`) for an edge that does not read the manifest's `i18n`. One that does
 * judges every rule on each request (`judgesEveryHeaderRule`), and leaves these alone. One that does
 * not tries the rules on the path as it was asked for, which a rule of such a build matches only
 * where the request names a locale — so its `public/` files would go out without the headers the
 * application set on them, a `Content-Security-Policy`, an `X-Content-Type-Options` or a
 * `Cross-Origin-Resource-Policy` among them, where `next start` sets every one: its router judges
 * the rules before it looks at the filesystem ("Headers are checked before the filesystem which
 * includes pages and `/public` files", in Next.js's `headers` documentation).
 *
 * Judged against the path Next.js's router matches them against (`routedPathsUnder`): with `i18n`
 * it puts the default locale in front of a path that names none, unless the path is under
 * `_next/` — so a `public/` file is matched behind the locale, where a rule `next build` put the
 * locale in front of matches it, and a script under `_next/` as it is, where only a rule written
 * with `locale: false` does. A rule `next build` writes itself is matched with that default locale
 * taken out again.
 *
 * What is stored is what the edge would lay for the same rules judged on the request, header for
 * header: the later of two rules naming one header wins, `Set-Cookie` among them, as the edge's own
 * judgement of the rules keeps one value a name (`headerRulesFor`) — where `next start` sends every
 * matched rule's cookie (`resolve-routes.js`). Nothing that describes the bytes is stored
 * (`SHIPPED_FILE_ENTITY_HEADERS`), since the edge lays none of it from a rule either.
 */

type I18n = NonNullable<BundleConfig['i18n']>;

/** What stored headers are, by the pathname a file is requested at; `undefined` where they set none. */
export type ShippedFileHeaders = (pathname: string) => Readonly<Record<string, string>> | undefined;

/**
 * The default locales a request may be routed under: the application's, and each domain's, which
 * Next.js puts in front of the path for a request on that domain (`detectDomainLocale`).
 */
function defaultLocalesOf(i18n: I18n): string[] {
  return [
    ...new Set([i18n.defaultLocale, ...(i18n.domains ?? []).map((domain) => domain.defaultLocale)]),
  ];
}

/**
 * A rule that sets headers whatever the request: one with no condition, and no redirect or rewrite,
 * each of which claims the path from the file before the edge would serve it (`isReserved`) — a
 * redirect's `Location` is listed among the header rules, and is no file's.
 */
function setsHeadersAlone(rule: Route): boolean {
  return (
    rule.headers !== undefined &&
    !isConditional(rule) &&
    rule.status === undefined &&
    rule.destination === undefined
  );
}

/** The headers `rules` set, in their order — the later of two naming one header wins. */
function headersAt(
  rules: readonly Route[],
  at: RoutedPaths,
  matching: RuleMatching,
): Map<string, string> {
  const headers = new Map<string, string>();
  for (const rule of rules) {
    const set = headersSetAt(rule, pathTriedOn(rule, at), matching);
    if (set === undefined) {
      continue;
    }
    for (const [name, value] of set) {
      headers.set(name, value);
    }
  }
  return headers;
}

/**
 * Of the headers each default locale's request is answered with, the ones every such request is
 * answered with alike, less what describes the bytes. A header a domain would be answered with
 * otherwise — another value, or none — is stored for none of them: a file is named by its path
 * alone, and a value one host would not have been given is worse than the header left to none.
 */
function agreedHeaders(answers: readonly Map<string, string>[]): Map<string, string> {
  const [first, ...rest] = answers;
  const agreed = new Map<string, string>();
  if (first === undefined) {
    return agreed;
  }
  for (const [name, value] of first) {
    if (
      !SHIPPED_FILE_ENTITY_HEADERS.has(name) &&
      rest.every((other) => other.get(name) === value)
    ) {
      agreed.set(name, value);
    }
  }
  return agreed;
}

/**
 * What each file of a build is stored with, by the pathname it is requested at, one object for
 * equal headers; `undefined` for a build without `i18n`, whose rules every edge judges itself on
 * each request and which stores nothing. Every rule is matched against every file through `patterns`,
 * whose allowance a caller may let this exhaust without refusing anything else
 * (`BuildPatternBudgetExceededError`).
 */
export function shippedFileHeadersOf(
  bundle: ServingBundle,
  patterns: BuildPatternMatcher,
): ShippedFileHeaders | undefined {
  const { config } = bundle;
  const { i18n } = config;
  if (i18n === null || i18n === undefined) {
    return undefined;
  }
  const rules = headerPhases(bundle).filter((rule) => setsHeadersAlone(rule));
  const locales = defaultLocalesOf(i18n);
  const matching: RuleMatching = { references: bundle.routerReferences, patterns };
  const interned = new Map<string, Readonly<Record<string, string>>>();
  return (pathname): Readonly<Record<string, string>> | undefined => {
    // Judged once for each path the router would match, which a file under `_next/` has one of
    // however many domains there are.
    const judged = new Map<string, Map<string, string>>();
    const answers = locales.map((locale) => {
      const at = routedPathsUnder(config, locale, pathname);
      const key = `${at.routed}\u{0}${at.internal}`;
      let answer = judged.get(key);
      if (answer === undefined) {
        answer = headersAt(rules, at, matching);
        judged.set(key, answer);
      }
      return answer;
    });
    const agreed = agreedHeaders(answers);
    if (agreed.size === 0) {
      return undefined;
    }
    const headers = Object.fromEntries(agreed);
    const key = canonicalJson(headers);
    const held = interned.get(key);
    if (held !== undefined) {
      return held;
    }
    interned.set(key, headers);
    return headers;
  };
}
