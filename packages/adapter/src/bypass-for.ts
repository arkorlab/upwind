import type { RouteHas } from '@stayingupwind/core/bundle';
import type { AdapterOutput } from 'next';

/** A condition Next.js bypasses a prerender on: one `RouteHas`, or from 16.5 the request's method. */
type BypassCondition = NonNullable<AdapterOutput['PRERENDER']['config']['bypassFor']>[number];

/**
 * The conditions a prerender is bypassed on, as the bundle carries them: each a `RouteHas`, which
 * the edge and the runtime judge as they judge a route's.
 *
 * Next.js 16.5 can write one on the request's method instead (`{ type: 'method', value: 'POST' }`,
 * `getPrerenderBypassFor` in `build/adapter/build-complete.ts`), in place of the two that say a
 * request is a server action's: only for an adapter that declares `supportsPrerenderMethodBypass`,
 * which this one does not. A build that wrote one all the same is refused here. Dropped, it would
 * leave a form action's POST answered with the prerendered document.
 */
export function carriedBypassFor(conditions: readonly BypassCondition[]): RouteHas[] {
  return conditions.map((condition) => {
    if (condition.type === 'method') {
      throw new Error(
        `@stayingupwind/adapter: Next.js bypasses a prerender for the ${condition.value} method, which this adapter does not declare it supports (supportsPrerenderMethodBypass)`,
      );
    }
    return condition;
  });
}
