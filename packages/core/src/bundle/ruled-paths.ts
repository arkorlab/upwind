import { pagePathOf } from '../manifest/built-names.ts';
import { decodedPath } from '../manifest/pages-data-prefix.ts';
import {
  type LocaleRouting,
  type RulePathnames,
  rulePathnamesUnder,
} from '../request/locale-routing.ts';
import type { DeploymentBundle } from './schema.ts';
import { requestedPathname } from './spelling.ts';

/**
 * How the build's router puts a locale in front of the path a request is routed by, read off its
 * configuration (`rulePathnamesOf`): what a manifest carries for the edge to judge the rules of
 * `next.config` and the matchers of a middleware by. `undefined` for an application without `i18n`,
 * whose requests are routed by the path they ask for.
 */
export function localeRoutingOf(
  bundle: Pick<DeploymentBundle, 'config'>,
): LocaleRouting | undefined {
  const { assetPrefix, basePath, i18n, skipProxyUrlNormalize, trailingSlash } = bundle.config;
  if (i18n === null || i18n === undefined) {
    return undefined;
  }
  const domains = (i18n.domains ?? []).map(({ defaultLocale, domain, http, locales }) => {
    return {
      defaultLocale,
      domain,
      ...(locales !== undefined && { locales }),
      ...(http === true && { http }),
    };
  });
  return {
    basePath,
    ...(assetPrefix !== undefined && { assetPrefix }),
    locales: i18n.locales,
    defaultLocale: i18n.defaultLocale,
    ...(domains.length > 0 && { domains }),
    // `skipProxyUrlNormalize` leaves a path as the request wrote it, slash or none.
    ...(trailingSlash && skipProxyUrlNormalize !== true && { trailingSlash: true as const }),
    ...(i18n.localeDetection !== false && { detectsLocale: true as const }),
  };
}

/**
 * The paths the rules of `next.config` are matched on for a request of the page the build names
 * `pathname`: the one path a URL writes that name as (`pagePathOf`), behind the slash the
 * application keeps its pages behind, and with `i18n` behind the default locale where the name has
 * none.
 *
 * Next.js matches them on the request's path as it came, escapes and all, and compiles a source with
 * its own characters escaped. Matched on the name instead, a rule over `/:path*` filled a header of
 * `/blog/日本` with characters no header can carry, and one written for `/blog/%E6%97%A5` held of no
 * page.
 *
 * Under the application's own default locale: which host a request is made to is known only once it
 * is, and no page of an application with `domains` is the edge's to serve.
 */
export function ruledPathnames(
  bundle: Pick<DeploymentBundle, 'config'>,
  pathname: string,
): RulePathnames {
  const asked = pagePathOf(requestedPathname(bundle, pathname));
  const routing = localeRoutingOf(bundle);
  return routing === undefined
    ? { routed: asked, internal: asked }
    : rulePathnamesUnder(routing, routing.defaultLocale, asked);
}

/** The paths the matchers of a middleware are matched on for a request of a page. */
export interface MatcherPathnames {
  /** The routed path (`ruledPathnames`), and then decoded, as Next.js tries it (`middlewareApplies`). */
  readonly routed: readonly string[];
  /**
   * For a matcher that names no locale (`asksForNoLocale`), which is asked of the path as it came too:
   * those, and with `i18n` the path that leaves the default locale out, which asks for the same page.
   */
  readonly ofNoLocale: readonly string[];
}

/** Each of these paths, and what it decodes to. */
function withDecoded(paths: readonly string[]): readonly string[] {
  return [...new Set(paths.flatMap((path) => [path, decodedPath(path) ?? path]))];
}

export function matcherPathnames(
  bundle: Pick<DeploymentBundle, 'config'>,
  pathname: string,
): MatcherPathnames {
  const { internal, routed } = ruledPathnames(bundle, pathname);
  return { routed: withDecoded([routed]), ofNoLocale: withDecoded([routed, internal]) };
}
