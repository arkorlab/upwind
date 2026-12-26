import type { Route as RoutingRoute } from '@next/routing';
import type { Route } from '@stayingupwind/core/bundle';
import { wholeValuePattern } from '@stayingupwind/core/request';

/** The bundle's routes carry optional fields as `undefined`; the router wants them absent. */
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
 * A condition's pattern as the router meets it with a whole value alone. The router tries a part of a
 * value as well, and then the pattern's own text against it (`matchesCondition`): closed at both ends
 * and no more, `public` would still be met by a request that carries `^(?:public)$` itself. So the text
 * ends in a lone surrogate, which no header, cookie or query value decodes to, inside a look-ahead
 * that holds at the end of any value.
 */
export function wholeValueOnly(pattern: string): string {
  return `${wholeValuePattern(pattern)}(?!\u{D800})`;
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

export function isPattern(source: string): boolean {
  try {
    // eslint-disable-next-line security/detect-non-literal-regexp, require-unicode-regexp -- the application's own, as the router compiles it
    return new RegExp(source) instanceof RegExp;
  } catch {
    return false;
  }
}

/**
 * A middleware's matchers as the router takes them, each `missing` condition met by a whole value
 * alone (`wholeValueOnly`): met by a part of one, it would pass the middleware over where Next.js's
 * own server runs it. An empty pattern stays as it is, which any value meets in both. The edge judges
 * them the same (`matcherConditionsHold`).
 */
export function matcherRoutes(matchers: readonly Route[]): RoutingRoute[] {
  return routingRoutes(
    matchers.map((matcher) => {
      return matcher.missing === undefined
        ? matcher
        : {
            ...matcher,
            missing: matcher.missing.map((condition) => {
              return condition.value === undefined || condition.value === ''
                ? condition
                : { ...condition, value: missingPattern(condition.value) };
            }),
          };
    }),
  );
}

function routingHas(
  has: NonNullable<Route['has']>[number],
): NonNullable<RoutingRoute['has']>[number] {
  if (has.type === 'host') {
    return { type: 'host', value: has.value ?? '' };
  }
  return {
    type: has.type,
    key: has.key ?? '',
    ...(has.value !== undefined && { value: has.value }),
  };
}
