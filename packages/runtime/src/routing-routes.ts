import type { Route as RoutingRoute } from '@next/routing';
import type { Route } from '@stayingupwind/core/bundle';
import { ruleValuePattern, wholeValuePattern } from '@stayingupwind/core/request';

import { escapeRegex } from './escape-regex.ts';

/** Another origin, as the router tells one in a destination (`isExternalDestination`). */
export const EXTERNAL = /^https?:\/\//u;
/**
 * What a destination names ahead of its path: a scheme, perhaps, and then the authority after two
 * slashes, either of which a browser reads a backslash as. A group that begins with the slash of a
 * path ends it (`SLASHED_GROUP`).
 */
export const AUTHORITY =
  /^(?:[a-z][\d+.a-z-]*:)?[/\\]{2}(?<authority>(?:(?!\$withSlash(?:Root|[a-z]))[^/?#\\])*)/iu;

const REDIRECTION = 300;
const CLIENT_ERROR = 400;
/** What makes the router read a rule with a redirect's status as a redirect, not a rewrite. */
const REDIRECT_HEADERS: ReadonlySet<string> = new Set(['location', 'refresh']);

/** What of a rule tells a redirect from a rewrite. */
interface Redirecting {
  readonly status?: number | undefined;
  readonly headers?: Readonly<Record<string, string>> | undefined;
}

/** A rule the router follows as a redirect: a redirect's status, and where to send the client. */
export function redirects(route: Redirecting): boolean {
  return (
    route.status !== undefined &&
    route.status >= REDIRECTION &&
    route.status < CLIENT_ERROR &&
    Object.keys(route.headers ?? {}).some((name) => REDIRECT_HEADERS.has(name.toLowerCase()))
  );
}

/**
 * The bundle's rules as the router takes them. The bundle's routes carry optional fields as
 * `undefined`, which the router wants absent, and each condition is written for the router to hold
 * it where Next.js's own server does (`routingHas`).
 */
export function routingRoutes(routes: readonly Route[]): RoutingRoute[] {
  return routes.map((route) => {
    const out: RoutingRoute = { sourceRegex: route.sourceRegex };
    if (route.destination !== undefined) out.destination = route.destination;
    if (route.headers !== undefined) out.headers = route.headers;
    if (route.has !== undefined) out.has = route.has.map((has) => routingHas(has));
    if (route.missing !== undefined) out.missing = route.missing.map((has) => routingHas(has));
    if (route.status !== undefined) out.status = route.status;
    return out;
  });
}

/**
 * What no value ends in, behind a pattern handed to the router: the router compares a value with a
 * pattern's own text as well (`matchesCondition`), so that `^(?:public)$` would still be met by a
 * request that carries `^(?:public)$` itself. A lone surrogate is nothing a header, a cookie or a
 * query value decodes to, and the look-ahead for one holds at the end of any value.
 */
const NO_LITERAL = '(?!\u{D800})';

/**
 * Ahead of a pattern handed to the router: no match of an empty value, which only a cookie comes to
 * the router with, and which Next.js's own server takes for none.
 */
const NOT_EMPTY = '(?!^$)';

/**
 * A condition's pattern as the router meets it with a whole value alone. The router tries a part of a
 * value as well, which a pattern closed at both ends finds nowhere, and then the pattern's own text
 * (`NO_LITERAL`).
 */
export function wholeValueOnly(pattern: string): string {
  return `${NOT_EMPTY}${wholeValuePattern(pattern)}${NO_LITERAL}`;
}

/** Any value that is one at all. */
const ANY_VALUE = '[^]+';
/** What each pattern of the application's rules was made into, once for each. */
const rulePatterns = new Map<string, string>();

/**
 * A rule's pattern for the router, met where Next.js's own server has it met (`matchHas`, whose
 * reading the edge follows in `conditionsHold`): between `^` and `$`, by a value that is not empty.
 * Handed over as it is written, `example.com` was met by `www.example.com`, and the redirect from
 * the one to the other answered the other with itself. One that does not compile so is met by its
 * own text alone, as the edge has it.
 */
function rulePattern(pattern: string): string {
  let made = rulePatterns.get(pattern);
  if (made === undefined) {
    const closed = ruleValuePattern(pattern);
    const read = isPattern(closed) ? closed : ruleValuePattern(escapeRegex(pattern));
    made = `${NOT_EMPTY}(?:${read})${NO_LITERAL}`;
    rulePatterns.set(pattern, made);
  }
  return made;
}

/** What the pattern of each condition on a host was made into, once for each. */
const hostPatterns = new Map<string, string>();

/** Whether a pattern names a group of its own. */
function namesGroups(pattern: string): boolean {
  // With an empty alternative after it the pattern matches the empty string, whatever it asks for.
  // eslint-disable-next-line security/detect-non-literal-regexp, require-unicode-regexp -- the application's own, as the router compiles it
  return isPattern(pattern) && new RegExp(`(?:${pattern})|`).exec('')?.groups !== undefined;
}

/**
 * The pattern of a rule's condition on the host, which names the host it matched: a rule may name it
 * as `:host` where the condition names nothing of its own (`params.host`, in `matchHas`). The router
 * keeps the named groups of a host alone, so `/tenants/:host` was asked for as `/tenants/$host`.
 */
function hostPattern(pattern: string): string {
  let made = hostPatterns.get(pattern);
  if (made === undefined) {
    const held = rulePattern(pattern);
    made = namesGroups(pattern) ? held : `(?<host>${held})`;
    hostPatterns.set(pattern, made);
  }
  return made;
}

/** Matches nothing. */
const NO_VALUE = '(?!)';
/** What each `missing` pattern of the application's matchers was made into, once for each. */
const missingPatterns = new Map<string, string>();

/**
 * A `missing` condition's pattern for the router (`wholeValueOnly`). One that is no pattern by itself
 * is met by nothing, so that the middleware runs: closed in a group, `public)|(?:private` would
 * compile, and be met by any value that begins with `public`.
 */
function missingPattern(pattern: string): string {
  let made = missingPatterns.get(pattern);
  if (made === undefined) {
    made = wholeValueOnly(isPattern(pattern) ? pattern : NO_VALUE);
    missingPatterns.set(pattern, made);
  }
  return made;
}

function isPattern(source: string): boolean {
  try {
    // eslint-disable-next-line security/detect-non-literal-regexp, require-unicode-regexp -- the application's own, as the router compiles it
    return new RegExp(source) instanceof RegExp;
  } catch {
    return false;
  }
}

/**
 * A pattern matched with case, whatever flags the router compiles it under: it has one setting for
 * every table (`caseSensitive`), where Next.js's own server matches the rules of `next.config`
 * without regard to case, and a dynamic route and a middleware's matcher with it. Matched without, a
 * request for `/API/report` was left out of `/((?!api).*)`, the Proxy it is meant to run in
 * unasked, and then rendered by `/[...path]`.
 */
function withCase(sourceRegex: string): string {
  return `(?-i:${sourceRegex})`;
}

/** The dynamic routes as the router takes them, each matched with case (`withCase`). */
export function dynamicRoutes(routes: readonly Route[]): RoutingRoute[] {
  return routingRoutes(routes).map((route) => {
    return {
      ...route,
      sourceRegex: withCase(route.sourceRegex),
    };
  });
}

/**
 * A middleware's matchers as the router takes them, each matched with case (`withCase`): a rule's
 * conditions, but for the patterns of
 * what they ask to be missing, which are closed in a group (`wholeValueOnly`), for the middleware to
 * be passed over only by a value one of the alternatives covers. The edge judges them the same
 * (`matcherConditionsHold`).
 */
export function matcherRoutes(matchers: readonly Route[]): RoutingRoute[] {
  return routingRoutes(matchers).map((route, index) => {
    const missing = matchers[index]?.missing;
    return {
      ...route,
      sourceRegex: withCase(route.sourceRegex),
      ...(missing !== undefined && {
        missing: missing.map((condition) => routingHas(condition, missingPattern)),
      }),
    };
  });
}

type Condition = NonNullable<Route['has']>[number];

/**
 * A condition as the router takes it, its pattern written by `patterned`. One with no pattern — an
 * empty one is none — asks only that the value is there, which the router takes an empty cookie for
 * where Next.js's own server does not.
 */
function routingHas(
  condition: Condition,
  patterned: (pattern: string) => string = condition.type === 'host' ? hostPattern : rulePattern,
): NonNullable<RoutingRoute['has']>[number] {
  const { type, value } = condition;
  const pattern = value === undefined || value === '' ? undefined : patterned(value);
  if (type === 'host') {
    return { type, value: pattern ?? '' };
  }
  const asked = pattern ?? (type === 'cookie' ? ANY_VALUE : undefined);
  return { type, key: condition.key ?? '', ...(asked !== undefined && { value: asked }) };
}
