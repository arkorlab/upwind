import { writtenFromList } from '../request/blocking-metadata.ts';
import { MAX_SOURCE_LENGTH, unsafeRoutePatternReason } from '../request/pattern-shape.ts';
import type { RouteHas } from './carried.ts';
import type { DeploymentBundle, Prerender } from './schema.ts';

/** What of a bundle says which of its prerenders' conditions the edge runs. */
type ConditionedBundle = Pick<DeploymentBundle, 'config' | 'entrypoints' | 'prerenders'>;

/** A condition the bundle is refused for, and where in the bundle it is. */
interface ConditionIssue {
  readonly message: string;
  readonly path: (number | string)[];
}

/**
 * Whether a condition of a prerender's `bypassFor` is the application's `htmlLimitedBots`, which
 * `next build` writes into every partially prerendered App Router page — and so whether the edge
 * judges it as the list (`bypassForHolds`), by the bounded judge the list has, and never runs it.
 *
 * Only of a bundle that records the list: without one, any condition on the agent is read as it
 * (`writtenFromList`), and nothing has held its pattern to anything. And only of such a page: the
 * conditions of a static page, a route handler's body or a Pages Router fallback the edge runs as
 * they are written (`anyConditionHolds`, in `classify.ts` and `pages-fallback.ts`).
 */
function judgedAsList(
  { config }: ConditionedBundle,
  prerender: Prerender,
  appPages: ReadonlySet<string>,
  condition: RouteHas,
): boolean {
  return (
    config.htmlLimitedBots !== undefined &&
    prerender.renderingMode === 'PARTIALLY_STATIC' &&
    appPages.has(prerender.route) &&
    writtenFromList(condition, config.htmlLimitedBots)
  );
}

/**
 * Each condition of the prerenders' `bypassFor` that is not one the edge may run on a shared
 * Function (`unsafeRoutePatternReason`), as a rule's conditions are held to (`uploadedRouteHasSchema`).
 *
 * The application's `htmlLimitedBots` may be longer than a condition: the edge does not run it as
 * one (`judgedAsList`), and the list itself is held to a length and a cost of its own where the
 * bundle records it (`htmlLimitedBotsSchema`). Held to a condition's length as well, an application
 * whose list passed a thousand characters could not be deployed at all, for a pattern the edge never
 * tests. Its shape is held to the same as any other's: the application's own Function does run it.
 *
 * A pattern is judged once, however many pages carry it: the list is written into every one of them,
 * and reading a long one takes milliseconds.
 */
export function bypassConditionIssues(bundle: ConditionedBundle): ConditionIssue[] {
  const appPages = new Set(
    bundle.entrypoints.filter((entry) => entry.kind === 'app-page').map((entry) => entry.pathname),
  );
  const reasons = { asWritten: new Map<string, string>(), asList: new Map<string, string>() };
  const reasonOf = (pattern: string, list: boolean): string | undefined => {
    const known = list ? reasons.asList : reasons.asWritten;
    let reason = known.get(pattern);
    if (reason === undefined) {
      reason = unsafeRoutePatternReason(pattern, list ? MAX_SOURCE_LENGTH : undefined) ?? '';
      known.set(pattern, reason);
    }
    return reason === '' ? undefined : reason;
  };
  return bundle.prerenders.flatMap((prerender, at) => {
    return (prerender.bypassFor ?? []).flatMap((condition, index) => {
      if (condition.value === undefined) return [];
      const reason = reasonOf(
        condition.value,
        judgedAsList(bundle, prerender, appPages, condition),
      );
      return reason === undefined
        ? []
        : [
            {
              message: `unusable condition pattern: ${reason}`,
              path: ['prerenders', at, 'bypassFor', index, 'value'],
            },
          ];
    });
  });
}
