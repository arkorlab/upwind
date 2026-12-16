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
 * A middleware's matchers as the router takes them, each `missing` condition's pattern closed at
 * both ends: the router falls back to matching a part of a value, and would pass the middleware over
 * where Next.js's own server runs it. The edge judges them the same (`matcherConditionsHold`).
 */
export function matcherRoutes(matchers: readonly Route[]): RoutingRoute[] {
  return routingRoutes(
    matchers.map((matcher) => {
      return matcher.missing === undefined
        ? matcher
        : {
            ...matcher,
            missing: matcher.missing.map((condition) => {
              return condition.value === undefined
                ? condition
                : { ...condition, value: wholeValuePattern(condition.value) };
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
