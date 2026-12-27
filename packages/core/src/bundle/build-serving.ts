import * as fallbackPages from './fallback-pages.ts';
import { BuildPatternBudget } from './pattern-budget.ts';
import type { BuildPatternMatcher } from './pattern-matcher.ts';
import * as serving from './serving.ts';
import * as staticPages from './static-pages.ts';

/**
 * Public build APIs always allocate an operation budget unless their caller supplies one: a host
 * reads bundles it did not build, whose patterns may cost far more than a build's own do. One that
 * asks several of these of a build passes one budget to all of them, which keeps what a pattern
 * was found to match, and what the fallback routes admit, from one to the next.
 */
export function cacheablePrerenders(
  bundle: Parameters<typeof serving.cacheablePrerenders>[0],
  patterns: BuildPatternMatcher = new BuildPatternBudget(),
): ReturnType<typeof serving.cacheablePrerenders> {
  return serving.cacheablePrerenders(bundle, patterns);
}

export function completePrerenders(
  bundle: Parameters<typeof serving.completePrerenders>[0],
  patterns: BuildPatternMatcher = new BuildPatternBudget(),
): ReturnType<typeof serving.completePrerenders> {
  return serving.completePrerenders(bundle, patterns);
}

export function dynamicRouting(
  bundle: Parameters<typeof serving.dynamicRouting>[0],
  routeKeys: Parameters<typeof serving.dynamicRouting>[1],
  patterns: BuildPatternMatcher = new BuildPatternBudget(),
): ReturnType<typeof serving.dynamicRouting> {
  return serving.dynamicRouting(bundle, routeKeys, patterns);
}

export function edgeServablePrerenders(
  bundle: Parameters<typeof serving.edgeServablePrerenders>[0],
  options: serving.ServableOptions = {},
  patterns: BuildPatternMatcher = new BuildPatternBudget(),
): ReturnType<typeof serving.edgeServablePrerenders> {
  return serving.edgeServablePrerenders(bundle, options, patterns);
}

export function edgeServedRewrites(
  bundle: Parameters<typeof serving.edgeServedRewrites>[0],
  patterns: BuildPatternMatcher = new BuildPatternBudget(),
): ReturnType<typeof serving.edgeServedRewrites> {
  return serving.edgeServedRewrites(bundle, patterns);
}

export function prerenderResponseHeaders(
  bundle: Parameters<typeof serving.prerenderResponseHeaders>[0],
  prerender: Parameters<typeof serving.prerenderResponseHeaders>[1],
  patterns: BuildPatternMatcher = new BuildPatternBudget(),
): ReturnType<typeof serving.prerenderResponseHeaders> {
  return serving.prerenderResponseHeaders(bundle, prerender, patterns);
}

export function resumablePrerenders(
  bundle: Parameters<typeof serving.resumablePrerenders>[0],
  patterns: BuildPatternMatcher = new BuildPatternBudget(),
): ReturnType<typeof serving.resumablePrerenders> {
  return serving.resumablePrerenders(bundle, patterns);
}

export function edgeServableStaticPages(
  bundle: Parameters<typeof staticPages.edgeServableStaticPages>[0],
  patterns: BuildPatternMatcher = new BuildPatternBudget(),
): ReturnType<typeof staticPages.edgeServableStaticPages> {
  return staticPages.edgeServableStaticPages(bundle, patterns);
}

export function staticPagePrivacyFor(
  bundle: Parameters<typeof staticPages.staticPagePrivacyFor>[0],
  page: Parameters<typeof staticPages.staticPagePrivacyFor>[1],
  patterns: BuildPatternMatcher = new BuildPatternBudget(),
): ReturnType<typeof staticPages.staticPagePrivacyFor> {
  return staticPages.staticPagePrivacyFor(bundle, page, patterns);
}

export function staticPagesPrivacyOf(
  bundle: Parameters<typeof staticPages.staticPagesPrivacyOf>[0],
  patterns: BuildPatternMatcher = new BuildPatternBudget(),
): ReturnType<typeof staticPages.staticPagesPrivacyOf> {
  return staticPages.staticPagesPrivacyOf(bundle, patterns);
}

type FallbackBundle = Parameters<typeof fallbackPages.staticPagesMembersOf>[0];

const admissionBudgets = new WeakMap<FallbackBundle, BuildPatternBudget>();

/**
 * What a bundle's fallback routes are admitted within where a caller gives no budget: one kept with
 * the bundle, and with it what was admitted, since these are asked of one page after another.
 */
function admissionBudgetOf(bundle: FallbackBundle): BuildPatternBudget {
  let patterns = admissionBudgets.get(bundle);
  if (patterns === undefined) {
    patterns = new BuildPatternBudget();
    admissionBudgets.set(bundle, patterns);
  }
  return patterns;
}

export function staticPagesMembersOf(
  bundle: FallbackBundle,
  patterns: BuildPatternMatcher = admissionBudgetOf(bundle),
): ReturnType<typeof fallbackPages.staticPagesMembersOf> {
  return fallbackPages.staticPagesMembersOf(bundle, patterns);
}

export function staticFallbackPagesOf(
  bundle: FallbackBundle,
  patterns: BuildPatternMatcher = admissionBudgetOf(bundle),
): ReturnType<typeof fallbackPages.staticFallbackPagesOf> {
  return fallbackPages.staticFallbackPagesOf(bundle, patterns);
}

/**
 * The path may be a visitor's, asked about for each request: without a budget it is held to what a
 * request's patterns may cost, by a host that bounds those (`budgetPatterns`, in `../request`).
 */
export function staticFallbackPageFor(
  bundle: FallbackBundle,
  route: string,
  pathname: string,
  patterns?: BuildPatternMatcher,
): ReturnType<typeof fallbackPages.staticFallbackPageFor> {
  return fallbackPages.staticFallbackPageFor(bundle, route, pathname, {
    admission: patterns ?? admissionBudgetOf(bundle),
    path: patterns,
  });
}

export function shellHeaders(
  bundle: Parameters<typeof serving.shellHeaders>[0],
  prerender: Parameters<typeof serving.shellHeaders>[1],
  patterns: BuildPatternMatcher = new BuildPatternBudget(),
): ReturnType<typeof serving.shellHeaders> {
  return serving.shellHeaders(bundle, prerender, patterns);
}
