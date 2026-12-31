import type { Route } from '@stayingupwind/core/bundle';

import { type BuildContext, middlewareMatchers, type MiddlewareOutput } from './collect.ts';
import { closedConditions } from './rule-conditions.ts';

/** Only these builds can send an edge-judged header rule on to a Pages handler. */
export function needsEdgePagesHeaders({ outputs, routing }: BuildContext): boolean {
  return (
    outputs.middleware !== undefined &&
    (outputs.pages.length > 0 || outputs.pagesApi.length > 0) &&
    routing.beforeMiddleware.some((route) => route.headers !== undefined)
  );
}

/** The routing tables a build carries, by the phase the router reads each in. */
type RoutingTable =
  | 'afterFiles'
  | 'beforeFiles'
  | 'beforeMiddleware'
  | 'dynamicRoutes'
  | 'fallback'
  | 'middlewareMatchers'
  | 'onMatch';

/**
 * The routing tables, each rule's conditions closed as Next.js's own server closes them
 * (`closedConditions`), and with the one phase 16.3 added filled in where a build did not carry it.
 *
 * `routing.middlewareMatchers` is what decides whether the middleware runs for a request. A 16.2
 * build has no such field — it describes the same thing one place along, on the middleware output —
 * so that is what fills it. The two are the same table: `middlewareMatchers` builds the phase
 * out of exactly it, and from 16.3 on Next.js builds the phase out of it too. A build with no
 * middleware has no matchers either way. Their conditions stay as they were written: which requests
 * a condition of theirs covers is the edge's and the runtime's to judge, by more than one reading of
 * it (`matcherConditionsHold`).
 */
export function bundleRouting(
  routing: BuildContext['routing'],
  middleware: MiddlewareOutput | undefined,
): Omit<BuildContext['routing'], RoutingTable> & Record<RoutingTable, Route[]> {
  return {
    ...routing,
    beforeMiddleware: closedConditions(routing.beforeMiddleware),
    middlewareMatchers: routing.middlewareMatchers ?? middlewareMatchers(middleware),
    beforeFiles: closedConditions(routing.beforeFiles),
    afterFiles: closedConditions(routing.afterFiles),
    dynamicRoutes: closedConditions(routing.dynamicRoutes),
    onMatch: closedConditions(routing.onMatch),
    fallback: closedConditions(routing.fallback),
  };
}
