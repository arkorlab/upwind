import type { RouteHas } from '@stayingupwind/core/bundle';
import type { AdapterOutput } from 'next';

/** A condition Next.js bypasses a prerender on: one `RouteHas`, or from 16.5 the request's method. */
type BypassCondition = NonNullable<AdapterOutput['PRERENDER']['config']['bypassFor']>[number];

/** The methods a prerender is ever served for: reads, and nothing else. */
const READS: ReadonlySet<string> = new Set(['GET', 'HEAD']);

/**
 * The conditions a prerender is bypassed on, as the bundle carries them: each a `RouteHas`, which
 * the edge and the runtime judge as they judge a route's. Nothing where the build wrote none, or
 * none is left, so the field is left out.
 *
 * Next.js 16.5 writes one on the request's method (`{ type: 'method', value: 'POST' }`,
 * `getPrerenderBypassFor` in `build/adapter/build-complete.ts`) in place of the two that say a
 * request is a Server Action's — a `next-action` header, a multipart body — on an App Router
 * page's prerender, for an adapter that declares `supportsPrerenderMethodBypass`, as this one does
 * (`getCapabilities`). A route handler's keeps the two.
 *
 * Such a condition is dropped here rather than carried, because nothing this SDK deploys serves a
 * prerender to a request of any method but `GET` and `HEAD`. The edge hands every other one to the
 * deployment's Function before it looks a route up (`routeOtherMethod`, in the edge's `route.ts`;
 * `classifyByMethod`, in core's `request/classify.ts`), and the runtime — the Function on either
 * target — hands it on to the route's handler, which renders it (`serveResolved`, in its
 * `handle.ts`, to `serveWithBody`). A prerender's conditions are asked of reads alone, then, and a
 * condition on `POST` holds for none of them: carried or dropped, it decides no answer. Carried, it
 * would also need a condition type the bundle has never had (`routeHasSchema`), which a host or
 * an edge from before it refuses.
 *
 * What it stands in place of is gone with it: a read that carries a `next-action` header or a
 * multipart body is served the prerender, as Next.js serves it one once it writes the method.
 *
 * One on `GET` or `HEAD` would say the opposite — bypass the prerender for the very requests it is
 * served to — and dropping that would serve them what Next.js meant them not to have. Nothing here
 * can judge a method, so a build that writes one is refused. Next.js 16.5 writes `POST` alone.
 */
export function carriedBypassFor(
  conditions: readonly BypassCondition[] | undefined,
): RouteHas[] | undefined {
  if (conditions === undefined) {
    return undefined;
  }
  const carried: RouteHas[] = [];
  for (const condition of conditions) {
    if (condition.type !== 'method') {
      carried.push(condition);
    } else if (READS.has(condition.value.toUpperCase())) {
      throw new Error(
        `@stayingupwind/adapter: Next.js bypasses a prerender for the ${condition.value} method, which every prerender is served for; only a method that is never served one can be left out (supportsPrerenderMethodBypass)`,
      );
    }
  }
  return carried.length > 0 ? carried : undefined;
}
