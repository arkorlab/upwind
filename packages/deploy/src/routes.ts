import { type EncodedShellRef, shellEncodingsOf } from '@stayingupwind/core/artifact';
import {
  BuildPatternBudget,
  type BuildPatternMatcher,
  type DeploymentBundle,
  functionOfPrerender,
  matcherPathnames,
  partialFallbackUpgradeOf,
  prefetchSegments,
  type Prerender,
  prerenderResponseHeaders,
  PRIMARY_FUNCTION,
  recordedShellHeaders,
  routePathnameOf,
  ruledPathnames,
  type ServableOptions,
  shellHeaders,
} from '@stayingupwind/core/bundle';
import type {
  HeaderRule,
  MiddlewareMatcher,
  RouteCache,
  RouteEntry,
  RouteSegment,
} from '@stayingupwind/core/manifest';
import {
  allowRecoveryScript,
  asksForNoLocale,
  permitsAnyInlineScript,
  routeFlagsOf,
  rulePathname,
  sandboxBlocksRecovery,
} from '@stayingupwind/core/request';
import { BuildTagBudget, bundleGeneratedAtMs, seedRouteFor } from '@stayingupwind/host/bundle';
import { withoutAdvertised, withoutForbidden } from '@stayingupwind/host/preloads';

import { cachePrerendersOf } from './cache-seed.ts';

/**
 * The routes a deployment's manifest names, one entry per prerender the edge serves a document
 * for: its shell, the renderings stored beside it, its prefetch segments, the hints its head named,
 * and the cache entry it is served from.
 */

export function middlewareMatchersOf(bundle: DeploymentBundle): MiddlewareMatcher[] | undefined {
  return bundle.middleware?.matchers.map((matcher) => {
    return {
      sourceRegex: matcher.sourceRegex,
      ...(matcher.has !== undefined && { has: matcher.has }),
      ...(matcher.missing !== undefined && { missing: matcher.missing }),
    };
  });
}

/** A class shell's pathname is the template it was built for, which no request ever asks for. */
function isTemplate(pathname: string): boolean {
  return pathname.includes('[');
}

/**
 * Whether a middleware matcher covers this pathname, however the request turns out.
 *
 * A matcher with a `has` or a `missing` runs the middleware for some requests of a URI and not
 * for others, and what it does when it runs — a rewrite, a redirect, an answer of its own — is
 * not this document. The edge leaves the hints off a response its middleware ran for, but a `103`
 * is replayed from the URI rather than composed per request: one visitor the matcher passed over
 * seeds the cache for the next one it does not. So a route a matcher names carries no hints at
 * all, which for a matcher without conditions is what the edge was doing for every request of it
 * anyway.
 *
 * A class shell is judged by the company it keeps rather than by its own name: `/items/[id]` is
 * not a pathname anybody requests, and whether `^/items/private$` reaches one of the requests it
 * answers is a question about two patterns that nothing here can settle. Any matcher at all takes
 * its hints, which is the same answer as for the every-path matcher a build usually has.
 */
function middlewareCovers(
  context: Pick<ManifestContext, 'bundle' | 'matchers'>,
  pathname: string,
  patterns: BuildPatternMatcher,
): boolean {
  const { bundle, matchers } = context;
  if (isTemplate(pathname)) {
    return matchers.length > 0;
  }
  // The paths and the flags `middlewareRuns` matches them on and under at the edge, without the
  // unicode flag, as Next.js compiled them. A route this read as uncovered and the edge reads as
  // covered is a route with hints nothing there will use.
  const flags = routeFlagsOf(bundle);
  const asked = matcherPathnames(bundle, pathname);
  return matchers.some((matcher) => {
    const paths = asksForNoLocale(matcher) ? asked.ofNoLocale : asked.routed;
    return paths.some((path) => patterns.test(matcher.sourceRegex, flags, path));
  });
}

/**
 * The rules judged on each request that may lay a policy over this route's own, for some of the
 * requests it answers (`ManifestContext.policyRules`): one whose pattern names its pathname, and
 * any at all for a class shell, judged by the company it keeps as for a middleware's matchers.
 */
function policyRulesCovering(
  context: Pick<ManifestContext, 'bundle' | 'policyRules'>,
  pathname: string,
  patterns: BuildPatternMatcher,
): readonly HeaderRule[] {
  const { bundle, policyRules } = context;
  if (isTemplate(pathname)) {
    return policyRules;
  }
  const pathnames = ruledPathnames(bundle, pathname);
  return policyRules.filter((rule) => {
    // A concrete page already folds unconditional rules in order, including later overrides.
    if (rule.has === undefined && rule.missing === undefined) return false;
    // As the edge judges them (`documentHeaderRulesFor`): case-insensitive, without the unicode flag.
    return patterns.test(rule.sourceRegex, 'i', rulePathname(rule, pathnames));
  });
}

/** A rule's headers, under the lowercase names a route's own are recorded by. */
function lowercased(headers: Readonly<Record<string, string>>): Record<string, string> {
  return Object.fromEntries(
    Object.entries(headers).map(([name, value]) => [name.toLowerCase(), value]),
  );
}

/** A compiled path reference, including the named form older bundles retain. */
function hasCapture(value: string): boolean {
  return value.includes('$') || /:[A-Za-z_]\w*/u.test(value);
}

/** The policies a hint answers to (`withoutForbidden`), by their lowercase names. */
const POLICY_HEADERS: ReadonlySet<string> = new Set(['content-security-policy', 'referrer-policy']);

/** A rule that names a policy, or can fill its name from a path capture. */
export function maySetPreloadPolicy(rule: HeaderRule): boolean {
  return Object.keys(rule.headers).some(
    (name) => POLICY_HEADERS.has(name.toLowerCase()) || hasCapture(name),
  );
}

/**
 * Permit recovery in a rule's document policies. A captured name or CSP value is judged after
 * interpolation instead: widening a template before it becomes a policy can miss its directives.
 * Other captured fields keep their original values, even when their name is not a policy.
 */
export function documentHeaderRule(rule: HeaderRule, recoverySource: string): HeaderRule {
  let widened = allowRecoveryScript(rule.headers, recoverySource);
  let recoverySources: Record<string, string> | undefined;
  let changed = false;
  for (const [name, value] of Object.entries(rule.headers)) {
    const captured =
      hasCapture(name) || (name.toLowerCase() === 'content-security-policy' && hasCapture(value));
    if (captured) {
      recoverySources ??= {};
      recoverySources[name] = recoverySource;
      if (widened[name] !== value) {
        widened = { ...widened, [name]: value };
      }
    } else {
      changed ||= widened[name] !== value;
    }
  }
  return changed || recoverySources !== undefined
    ? {
        ...rule,
        ...(changed && { documentHeaders: widened }),
        ...(recoverySources !== undefined && { documentRecoverySources: recoverySources }),
      }
    : rule;
}

/**
 * One rule's possible headers on this page. A concrete page has the same path captures the edge
 * fills in; reuse the bundle's folding for its keys, values and router reference version, with
 * only this rule made unconditional. A class shell's template names no request: where a policy
 * or its name still depends on a capture, its hints cannot be declared safe for every member.
 */
function policyHeadersOf(
  rule: HeaderRule,
  bundle: DeploymentBundle,
  prerender: Prerender,
  patterns: BuildPatternMatcher,
): Record<string, string> | undefined {
  if (isTemplate(prerender.pathname)) {
    const unresolved = Object.entries(rule.headers).some(
      ([name, value]) =>
        hasCapture(name) || (POLICY_HEADERS.has(name.toLowerCase()) && hasCapture(value)),
    );
    return unresolved ? undefined : lowercased(rule.headers);
  }
  return Object.fromEntries(
    prerenderResponseHeaders(
      {
        ...bundle,
        routing: {
          ...bundle.routing,
          beforeMiddleware: [
            {
              sourceRegex: rule.sourceRegex,
              headers: rule.headers,
              ...(rule.internal === true && { priority: true }),
            },
          ],
          afterFiles: [],
          onMatch: [],
        },
      },
      { ...prerender, initialHeaders: {} },
      patterns,
    ),
  );
}

/**
 * The hints the route's own policies leave standing, less what a rule judged on each request
 * forbids or quietens with the policies it lays over them: a `103` replays the same hints to the
 * requests the rule holds for as to any other, before either policy can reach the browser.
 */
function withoutRuledOut(
  hints: readonly string[],
  headers: Readonly<Record<string, string>>,
  prerender: Prerender,
  context: ManifestContext,
): string[] {
  let kept = [...hints];
  const rules = policyRulesCovering(
    context,
    prerender.pathname,
    context.patterns ?? new BuildPatternBudget(),
  );
  for (const rule of rules) {
    const possible = policyHeadersOf(
      rule,
      context.bundle,
      prerender,
      context.patterns ?? new BuildPatternBudget(),
    );
    if (possible === undefined) return [];
    kept = withoutForbidden(kept, { ...headers, ...possible });
  }
  return kept;
}

/** What every route entry of one deployment is built from, beside the prerender itself. */
export interface ManifestContext {
  readonly patterns?: BuildPatternMatcher;
  readonly bundle: DeploymentBundle;
  /**
   * The app Worker each route outside the first is in, for a bundle split across several; empty for
   * one that was not.
   */
  readonly placed: ReadonlyMap<string, string>;
  readonly encodings: ReadonlyMap<string, readonly EncodedShellRef[]>;
  /** What each shell's head names, by digest, as it was read when the shell was imported. */
  readonly preloads: Readonly<Record<string, readonly string[]>>;
  /** The cache entry each prerender's route is served from, by prerender id. */
  readonly caches: ReadonlyMap<string, RouteCache>;
  /** The middleware matchers of the build, for the routes whose answer they can change. */
  readonly matchers: readonly MiddlewareMatcher[];
  /**
   * The rules of `next.config` that set a policy a hint answers to (`withoutForbidden`): a
   * `Content-Security-Policy` or a `Referrer-Policy`. A class shell must account for pathname-only
   * rules naming individual members as well as request conditions no built shell can carry.
   */
  readonly policyRules: readonly HeaderRule[];
  /** The CSP source that authorises the recovery script, added to every policy recorded here. */
  readonly recoverySource: string;
  /**
   * The prerenders whose shell leaves the rest of the document to a continuation, by id: the ones
   * `@stayingupwind/core/bundle` serves as resumable. It asks Next.js's classification where the
   * build recorded it whole — `response` and `compute`, from 16.3 on — and the outputs where it did
   * not, so a 16.2 build and one with half a classification are read the way the edge serves them.
   */
  readonly resumable: ReadonlySet<string>;
  /**
   * The prefetch segments of each route the edge serves a document for, by the document's pathname
   * as the build named it — which a `trailingSlash` build's route entry is not keyed with — ready
   * to be named on the entry, renderings and all.
   */
  readonly segments: ReadonlyMap<string, Record<string, RouteSegment>>;
  /** The whole payload of each page the build finished, keyed as `segments` is (`routeArtifactsOf`). */
  readonly payloads: ReadonlyMap<string, RouteSegment>;
  /** A Pages Router page's props, keyed as `segments` is (`routeArtifactsOf`). */
  readonly pagesData: ReadonlyMap<string, RouteSegment>;
}

/**
 * The headers of a route's document, permitting the recovery script. A Content-Security-Policy goes
 * out with the shell, long before the edge can learn it has to append the script, and one that
 * restricts inline scripts would then block the one piece of code that gets a reader off a broken
 * document: so the hash is added here, where the policy is recorded. A policy a rule of
 * `next.config` sets is given it apart (`documentHeaderRule`). Not to a document the edge serves
 * whole — the one its entry says is complete — which has no continuation to fail, and keeps the
 * policy it was given.
 */
function withRecovery(
  headers: Readonly<Record<string, string>>,
  cache: RouteCache | undefined,
  recoverySource: string,
): Readonly<Record<string, string>> {
  return cache?.delivery === 'complete' ? headers : allowRecoveryScript(headers, recoverySource);
}

/** The same final construction gate for route entries and their optional cache metadata. */
function mayBeRoute(
  prerender: Prerender,
  context: Pick<ManifestContext, 'bundle' | 'resumable' | 'patterns'>,
): prerender is Prerender & { readonly body: NonNullable<Prerender['body']> } {
  if (prerender.body === undefined) return false;
  // A recovery hash cannot relax sandbox flags; complete documents need no continuation.
  const policy = shellHeaders(context.bundle, prerender, context.patterns)[
    'content-security-policy'
  ];
  return (
    policy === undefined ||
    !context.resumable.has(prerender.id) ||
    sandboxBlocksRecovery(policy) === undefined
  );
}

/** Resolve construction eligibility and the last winner for each pathname before tag allocation. */
export function routePrerendersOf(
  prerenders: readonly Prerender[],
  inputContext: Pick<ManifestContext, 'bundle' | 'resumable' | 'patterns'>,
): Prerender[] {
  const context = { ...inputContext, patterns: inputContext.patterns ?? new BuildPatternBudget() };
  const named = new Map<string, Prerender>();
  for (const prerender of prerenders) {
    if (mayBeRoute(prerender, context)) {
      named.set(routePathnameOf(context.bundle, prerender), prerender);
    }
  }
  return [...named.values()];
}

export function routeEntryOf(
  prerender: Prerender,
  inputContext: ManifestContext,
): RouteEntry | undefined {
  const context = { ...inputContext, patterns: inputContext.patterns ?? new BuildPatternBudget() };
  if (!mayBeRoute(prerender, context)) {
    return undefined;
  }
  const { bundle } = context;
  const shellEncodings = shellEncodingsOf(context.encodings.get(prerender.body.sha256) ?? []);
  const cache = context.caches.get(prerender.id);
  // What the page's render set is all that is recorded of it (`renderedHeaders`). What is decided of
  // it here is decided by what a request at its own path is answered with: those headers, under the
  // rules of `next.config` that name the path and hold for every request of it.
  const headers = withRecovery(recordedShellHeaders(prerender), cache, context.recoverySource);
  const ruled = withRecovery(
    shellHeaders(bundle, prerender, context.patterns),
    cache,
    context.recoverySource,
  );
  const csp = ruled['content-security-policy'];
  // The scan ran before this route's headers were known, so what the build already preloads on
  // its own `Link` — the font React puts there — is taken out here rather than promoted twice, and
  // so is what a rule's `Link` does, which goes out ahead of it. Taken out for good, including for a
  // request that arrives at another `Link`: a middleware's, which goes out in place of a rule's, or
  // that of a conditional rule the edge judges per request. Comparing against the header the
  // request finally gets would mean reading a `Link` on the serving path, which is the one thing
  // this design does not do: the hints are joined and sent, never parsed.
  // The spelling a request asks for the page by, behind the slash where the application keeps its
  // pages there; a class shell under its template.
  const pathname = routePathnameOf(bundle, prerender);
  const named = middlewareCovers(context, prerender.pathname, context.patterns)
    ? []
    : (context.preloads[prerender.body.sha256] ?? []);
  // And what the route's own policies forbid or quieten goes out with it: a hint replayed as a
  // `103` arrives before either can reach the browser, so both are read here instead.
  const advertised = [ruled['link'], headers['link']].filter((link) => link !== undefined);
  const promoted = withoutAdvertised(named, advertised.join(', '));
  const preloads = withoutRuledOut(withoutForbidden(promoted, ruled), ruled, prerender, context);
  const segments = context.segments.get(prerender.pathname);
  const payload = context.payloads.get(prerender.pathname);
  const pagesData = context.pagesData.get(prerender.pathname);
  // The Worker that resumes and regenerates the shell: its route's, named where it is not the first.
  const fn = functionOfPrerender(context.placed, prerender);
  const partialFallback = partialFallbackUpgradeOf(bundle, prerender);
  return {
    pathname,
    status: 200,
    shell: {
      sha256: prerender.body.sha256,
      byteLength: prerender.body.byteLength,
      contentType: prerender.body.contentType,
      encoding: 'identity',
    },
    ...(shellEncodings !== undefined && { shellEncodings }),
    ...(segments !== undefined && { segments }),
    ...(payload !== undefined && { payload }),
    ...(pagesData !== undefined && { pagesData }),
    ...(preloads.length > 0 && { preloads }),
    headers,
    prerenderId: prerender.id,
    ...(cache !== undefined && { cache }),
    ...(partialFallback !== undefined && { partialFallback }),
    ...(prerender.bypassFor !== undefined &&
      prerender.bypassFor.length > 0 && { bypassFor: prerender.bypassFor }),
    // Recorded rather than acted on: the nonce the edge mints is what stops an inline script this
    // policy still permits, and only the application can move one.
    ...(csp !== undefined && permitsAnyInlineScript(csp) && { cspUnsafeInline: true as const }),
    ...(fn !== PRIMARY_FUNCTION && { function: fn }),
  };
}

/**
 * The prefetch segments of each route the edge serves, as `servable` asks it of the documents, by
 * the document's pathname as the build named it, each named with the renderings compressed for
 * it. `routeEntryOf` looks them up by that same name, and names them on the route the request is
 * answered under, whatever its spelling (`routePathnameOf`).
 *
 * Keyed by the document's own pathname rather than by the segment's, because that is the page a
 * request asks for part of: a prefetch arrives at the page's URL, and the segment's own path is
 * only the file the build wrote it to.
 */
export function routeSegmentsOf(
  bundle: DeploymentBundle,
  encodings: ReadonlyMap<string, readonly EncodedShellRef[]>,
  servable: ServableOptions,
  patterns: BuildPatternMatcher = new BuildPatternBudget(),
): ReadonlyMap<string, Record<string, RouteSegment>> {
  const routes = new Map<string, Record<string, RouteSegment>>();
  const found = prefetchSegments(bundle, servable, patterns);
  for (const segment of found) {
    const { body } = segment.prerender;
    if (body === undefined) {
      continue;
    }
    const rendered = shellEncodingsOf(encodings.get(body.sha256) ?? []);
    const named = routes.get(segment.document.pathname) ?? {};
    named[segment.segmentPath] = {
      artifact: { ...body, encoding: 'identity' },
      ...(rendered !== undefined && { encodings: rendered }),
    };
    routes.set(segment.document.pathname, named);
  }
  return routes;
}

/**
 * What the build wrote beside each page the edge serves, by the document's pathname as
 * `routeSegmentsOf` keys segments, with the renderings compressed for it: a finished page's
 * whole payload (`routePayloads`), a Pages Router page's props (`routePagesData`).
 */
export function routeArtifactsOf(
  found: readonly { readonly document: Prerender; readonly prerender: Prerender }[],
  encodings: ReadonlyMap<string, readonly EncodedShellRef[]>,
): ReadonlyMap<string, RouteSegment> {
  const routes = new Map<string, RouteSegment>();
  for (const { document, prerender } of found) {
    const { body } = prerender;
    if (body === undefined) {
      continue;
    }
    const rendered = shellEncodingsOf(encodings.get(body.sha256) ?? []);
    routes.set(document.pathname, {
      artifact: { ...body, encoding: 'identity' },
      ...(rendered !== undefined && { encodings: rendered }),
    });
  }
  return routes;
}

/** The cache entry of every prerender the cache was seeded with, by prerender id. */
export async function routeCachesOf(
  bundle: DeploymentBundle,
  scopeId: string,
  manifested: readonly Prerender[],
  patterns: BuildPatternMatcher = new BuildPatternBudget(),
): Promise<ReadonlyMap<string, RouteCache>> {
  const caches = new Map<string, RouteCache>();
  const buildTags = new BuildTagBudget();
  const included = new Set(manifested.map((prerender) => prerender.id));
  const context = { scopeId, generatedAt: bundleGeneratedAtMs(bundle) };
  for (const prerender of cachePrerendersOf(bundle, patterns)) {
    if (!included.has(prerender.id)) continue;
    const seeded = await seedRouteFor(bundle, prerender, context, patterns);
    // A route handler's entry is the Worker's alone: no manifest route names it.
    if (seeded?.cache !== undefined) {
      caches.set(prerender.id, buildTags.fit(seeded.cache));
    }
  }
  return caches;
}
