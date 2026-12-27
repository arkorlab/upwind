import { PRIMARY_FUNCTION } from '@stayingupwind/core/bundle';

import type { FunctionsContext } from './app-functions.ts';
import { MAX_FUNCTION_BYTES } from './dependencies.ts';
import type { SplitBudget } from './function-options.ts';
import type { BuiltFunction } from './function.ts';
import { fitsWithoutBodies, pastLimit } from './page-body-layout.ts';
import { auditPlan, holdsOf } from './plan-refusal.ts';
import { planWithRoom } from './plan-room.ts';
import type { PlannedFunction } from './plan.ts';
import { overBudget, planSplit, type SplitInput } from './split.ts';

/**
 * Which app Functions the routes of a build go into, once the one that holds every route is built and
 * weighed: they stay in that one, or are planned into several.
 *
 * Nothing is built twice to decide it. The one Function is the build of an application that stays
 * whole, and what every route of one that does not is weighed by. Only to refuse a plan is one more
 * built, of the routes it was refused for (`Refusal`).
 */

/** What there is to decide from: the one Function, what every Function holds, and the budgets. */
interface Weighed {
  /** The application built as one Function. */
  readonly single: BuiltFunction;
  /** The entrypoints every Function holds (`everyFunction`). */
  readonly every: ReadonlySet<string>;
  readonly budget: SplitBudget | undefined;
  readonly reservedFunctions?: number | undefined;
  /**
   * The least a Function of those routes can weigh, built before any of the plan's: how one that
   * looks past the limit is refused for certain (`Refusal`). Absent where that is the caller's, who
   * has another layout to upload.
   */
  readonly weigh?:
    | ((planned: Pick<PlannedFunction, 'name' | 'ids'>) => Promise<number>)
    | undefined;
  /** Whether the build log has this plan already, of a layout made a second time. */
  readonly said?: boolean | undefined;
}

export interface AppPlan {
  /** The Functions to build instead of the one: fewer than two where the routes stay in that. */
  readonly functions: readonly PlannedFunction[];
  /**
   * What there is to say of the Function by that name, should it be past the limit: which routes it
   * holds and why no plan gives it fewer (`holdsOf`), or the setting that keeps them all in one.
   */
  readonly holds?: ((name: string) => string | undefined) | undefined;
}

/**
 * What the one Function is past, as the build log says it, where nothing else would let it be
 * deployed: it is over the limit, and the page bodies `withinTheLimit` may still leave out of it do
 * not bring it within. Those come first: a body left out costs a read to a request for that page,
 * where a split costs every request that finds its Function not yet started.
 *
 * The files its packages read go last, out of a Function of the split that is still past the limit
 * (`withRoom`): a route that reads one fails without it.
 */
async function pastEveryLayout(
  context: FunctionsContext,
  single: BuiltFunction,
): Promise<string | undefined> {
  const over = pastLimit(single.dependencies.size, context.limitBytes ?? MAX_FUNCTION_BYTES);
  if (over === undefined) return undefined;
  const fits = await fitsWithoutBodies(context, { name: PRIMARY_FUNCTION, built: single });
  return fits ? undefined : over;
}

/** What the Functions of a build are planned from. */
function splitInputOf(
  context: FunctionsContext,
  { single, every }: Weighed,
): Omit<SplitInput, 'budget'> {
  const { middleware, hook, ctx, limitBytes = MAX_FUNCTION_BYTES } = context;
  return {
    routes: context.routes,
    shipped: context.shipped,
    staticDigests: new Set(context.staticBlobs.map((blob) => blob.sha256)),
    manifests: context.manifests,
    single,
    every,
    // The hook first: the trace of anything after it names the hook's files as well (`needsOf`).
    base: [
      { name: 'the instrumentation hook', assets: hook.assets, wasm: hook.wasm },
      ...(middleware.output === undefined
        ? []
        : [
            {
              name: 'the middleware',
              assets: middleware.output.assets,
              wasm: middleware.wasm,
              edge: middleware.edge[0],
            },
          ]),
    ],
    projectDir: ctx.projectDir,
    config: ctx.config,
    repoRoot: ctx.repoRoot,
    distDir: ctx.distDir,
    limitBytes,
  };
}

/**
 * Says in the build log what becomes of a build that is `over` what one Function takes: its author
 * expects one Worker, and should not be left to find several in the account. And of one that asked
 * to be split, for which there is no `over`, only that it could not be.
 */
function announce(functions: readonly PlannedFunction[], over: string | undefined): void {
  if (over === undefined) {
    if (functions.length < 2) {
      console.warn(
        '@stayingupwind/adapter: this application is past the budgets for one Function, and its routes cannot be split any further: they stay in one',
      );
    }
  } else if (functions.length > 1) {
    console.log(
      `@stayingupwind/adapter: with every route in it, the app server bundle would be ${over}. Building ${String(functions.length)} app Functions instead, each with some of the routes (functions.split).`,
    );
  }
}

/**
 * The plan of a build: split where the one Function is past the budgets, for a project that asked to
 * be, and for one that did not (`SplitBudget.onlyOverLimit`) only where it is `pastEveryLayout`.
 */
export async function appPlan(context: FunctionsContext, weighed: Weighed): Promise<AppPlan> {
  const { single, budget, reservedFunctions } = weighed;
  if (budget === undefined) {
    return { functions: [], holds: () => context.unsplit };
  }
  const asked = budget.onlyOverLimit !== true;
  const over = asked ? undefined : await pastEveryLayout(context, single);
  if (asked ? !overBudget(single, budget) : over === undefined) {
    return { functions: [] };
  }
  const { functions: planned, account } = await planSplit({
    ...splitInputOf(context, weighed),
    budget,
    reservedFunctions,
  });
  const pagesMayGo = context.shippedOverLimit !== undefined;
  const functions = planWithRoom(planned, account, pagesMayGo);
  if (weighed.weigh !== undefined) {
    const refusal = auditPlan(functions, account, pagesMayGo);
    if (refusal !== undefined && (await weighed.weigh(refusal.settledBy)) > MAX_FUNCTION_BYTES) {
      throw refusal.error;
    }
  }
  if (weighed.said !== true) announce(functions, over);
  return {
    functions,
    holds: (name) => {
      const found = functions.find((each) => each.name === name);
      return found === undefined ? undefined : holdsOf(found, account);
    },
  };
}
