import type { RouteHas } from '@stayingupwind/core/bundle';
import type { MiddlewareMatcher } from '@stayingupwind/core/manifest';
import {
  middlewareAppliesAt,
  type MiddlewareMatching,
  middlewareRuns,
} from '@stayingupwind/core/paas';
import {
  conditionsHold,
  NEXT_ROUTER_STATE_TREE_HEADER,
  PatternBudgetExceededError,
  type PatternFlags,
  RSC_CACHE_BUSTING_QUERY,
  rulePathname,
  rulePathnamesOf,
} from '@stayingupwind/core/request';
import { readsForwarding } from '@stayingupwind/edge/internal/handlers/routing-headers.ts';

import { type CheckedStack, edgeReads } from './answers.ts';

/**
 * The router state a payload is asked from (`next-router-state-tree`), as the check builds it, and
 * where no tree it builds stands for a browser's (`stateTreeUnproved`).
 */

/**
 * The router state a navigation is asked from (`next-router-state-tree`), as the client router
 * sends it (`prepareFlightRouterStateForRequest`): a visitor on the page at `path`, each segment of
 * it under the root layout, and then the page — but for a route group, a parallel route or a
 * dynamic segment's parameter, which no path says, and which nothing the check judges reads where
 * nothing sees the tree (`stateTreeUnproved`).
 */
export function stateTreeOf(path: string): string {
  const segments = path.split('/').filter((named) => named !== '');
  let tree: unknown = ['__PAGE__', {}];
  for (const segment of segments.toReversed()) {
    tree = [segment, { children: tree }];
  }
  return encodeURIComponent(JSON.stringify(['', { children: tree }]));
}

/**
 * Whether a condition asks of the router state a request says, by a pattern of its value: of its
 * header, or of `_rsc`, the digest the client router names the request by, of that header among
 * others (`computeRscCacheBustingParam`) — not of mere presence, which the actual request's
 * headers and URL settle, including a redirect before the router replays its missing digest.
 */
function asksOfRouterState(condition: RouteHas): boolean {
  if (condition.value === undefined) {
    return false;
  }
  return (
    (condition.type === 'header' &&
      condition.key?.toLowerCase() === NEXT_ROUTER_STATE_TREE_HEADER) ||
    (condition.type === 'query' && condition.key === RSC_CACHE_BUSTING_QUERY)
  );
}

/** The fields this check reads; no running Worker or broad stack fixture is needed. */
interface StateStack {
  readonly manifest: MiddlewareMatching &
    Pick<CheckedStack['manifest'], 'reservedRoutes' | 'headerRules' | 'dynamicRoutes'>;
  readonly bundle: Pick<CheckedStack['bundle'], 'middleware'> & {
    readonly config: Pick<CheckedStack['bundle']['config'], 'skipProxyUrlNormalize'>;
  };
  readonly app: Pick<CheckedStack['app'], 'middlewareScriptName'>;
}

/** The flags Next.js's router matches its patterns under, one rule or another. */
const FLAGS: readonly PatternFlags[] = ['', 'i'];

interface StateRule {
  readonly sourceRegex: string;
  readonly internal?: true | undefined;
  readonly has?: readonly RouteHas[] | undefined;
  readonly missing?: readonly RouteHas[] | undefined;
}

/**
 * Leave the unknown tree/digest and forwarding-controlled values open in either polarity, but
 * require the source and every known condition, by `judge`. The standalone host has no host
 * credentials; forwarding can still replace or remove a field before the edge judges the
 * application's rules. A rule of either case is asked, as some are matched with regard to it and some
 * without.
 */
function couldApply(
  rule: StateRule,
  judge: (known: MiddlewareMatcher, flags: PatternFlags) => boolean,
): boolean {
  const has = rule.has ?? [];
  const missing = rule.missing ?? [];
  const known = {
    sourceRegex: rule.sourceRegex,
    has: has.filter((condition) => !asksOfRouterState(condition) && !readsForwarding(condition)),
    missing: missing.filter(
      (condition) => !asksOfRouterState(condition) && !readsForwarding(condition),
    ),
  };
  try {
    return FLAGS.some((flags) => judge(known, flags));
  } catch (error) {
    // A rule whose matching cannot be judged is no proof that the unknown state is unseen.
    if (error instanceof SyntaxError || error instanceof PatternBudgetExceededError) {
      return true;
    }
    throw error;
  }
}

/**
 * For a rule of `next.config`, or a dynamic route: on the path the application's router matches it
 * on, behind a locale where it has them (`rulePathnamesOf`), and that decoded, as the shared matcher
 * falls back to. A cookie the request repeats is read by the one value the router reads.
 */
function ruleCouldApply(
  { manifest }: Pick<StateStack, 'manifest'>,
  rule: StateRule,
  asked: URL,
  headers: Headers,
): boolean {
  const pathname = rulePathname(rule, rulePathnamesOf(manifest.localeRouting, asked));
  return couldApply(rule, ({ sourceRegex, ...conditions }, flags) => {
    return (
      middlewareAppliesAt(pathname, [{ sourceRegex }], flags, { url: asked, headers }) &&
      conditionsHold(conditions, asked, headers, flags === '' ? 'next' : 'router')
    );
  });
}

/** For a middleware's matcher, as the edge judges one (`middlewareRuns`). */
function matcherCouldApply(
  { manifest }: Pick<StateStack, 'manifest'>,
  matcher: StateRule,
  url: URL,
  headers: Headers,
): boolean {
  return couldApply(matcher, (known, flags) => {
    const routesAsWritten = flags === '' ? true : undefined;
    const middleware = { matchers: [known] };
    return middlewareRuns({ ...manifest, middleware, routesAsWritten }, url, headers);
  });
}

/** Whether middleware may run, before it can replace routing headers or rewrite the URL. */
function middlewareCouldRun(stack: StateStack, url: URL, headers: Headers): boolean {
  const { app, bundle, manifest } = stack;
  const matchers = [
    ...(manifest.middleware?.matchers ?? []),
    ...(bundle.middleware?.matchers ?? []),
  ];
  return (
    app.middlewareScriptName !== undefined &&
    matchers.some((matcher) => matcherCouldApply(stack, matcher, url, headers))
  );
}

function readsState(rule: StateRule): boolean {
  return (
    (rule.has ?? []).some((condition) => asksOfRouterState(condition)) ||
    (rule.missing ?? []).some((condition) => asksOfRouterState(condition))
  );
}

/** Why no request proves a payload asked from the router state the check builds, in a verdict's words. */
const UNPROVED_STATE =
  'which a browser sends as its router has cached the pages it holds, and the check builds from the path of the page it is on alone: no request proves it';

/**
 * Why no request proves a payload asked with `headers` at `url` from the router state the check
 * builds (`stateTreeOf`), in a verdict's words, for the actual flow headers and URL, after cookies
 * and redirect headers are applied — where anything that tells requests apart sees it: a
 * browser sends the tree of the page it goes to, marked where its router holds no data for a segment
 * (`createDynamicRequestTree`), which turns on what it has cached and no build records; so no tree
 * the check builds stands for a browser's where a rule of `next.config`, or a matcher of the
 * middleware's, asks of it or of `_rsc`; or where the middleware sees it itself, the build keeping
 * the router's headers on the request it runs on (`skipProxyUrlNormalize`). None where nothing does:
 * Next.js takes them off the request before the middleware runs, and the edge answers a payload
 * whatever state it is asked from, varying caches by it alone.
 */
export function stateTreeUnproved(
  stack: StateStack,
  url: URL,
  headers: Readonly<Record<string, string>>,
): string | undefined {
  const handed = edgeReads(headers);
  if (!handed.has(NEXT_ROUTER_STATE_TREE_HEADER)) {
    return undefined;
  }
  const { manifest } = stack;
  const reserved = manifest.reservedRoutes ?? [];
  const before = [
    ...(manifest.headerRules ?? []),
    ...reserved.filter((rule) => rule.beforeMiddleware === true),
  ];
  const matchers = manifest.middleware?.matchers ?? [];
  const after = [
    ...reserved.filter((rule) => rule.beforeMiddleware !== true),
    ...(manifest.dynamicRoutes ?? []),
  ];
  const middleware = middlewareCouldRun(stack, url, handed);
  // Headers are selected before middleware, and redirects answered. Routing is judged again after
  // it, against a URL and request fields it can replace: browser-side path and companion conditions
  // cannot exclude it.
  const ruled =
    before.some((rule) => readsState(rule) && ruleCouldApply(stack, rule, url, handed)) ||
    matchers.some((rule) => readsState(rule) && matcherCouldApply(stack, rule, url, handed)) ||
    after.some((rule) => {
      if (!readsState(rule)) return false;
      return middleware || ruleCouldApply(stack, rule, url, handed);
    });
  if (ruled) {
    return `a rule of next.config asks of the router state it is asked from, ${UNPROVED_STATE}`;
  }
  if (middleware && stack.bundle.config.skipProxyUrlNormalize === true) {
    return `the application's middleware sees the router state it is asked from (skipProxyUrlNormalize), ${UNPROVED_STATE}`;
  }
  return undefined;
}
