import type { ResolveRoutesParams } from '@next/routing';
import { localeRoutingOf } from '@stayingupwind/core/bundle';
import {
  defaultLocaleOn,
  hasPathPrefix,
  localeOfPath,
  type LocaleRouting,
  routedPathnameUnder,
  type RulePathnames,
  rulePathnamesOf,
  urlAt,
  withoutPathPrefix,
} from '@stayingupwind/core/request';

import { localizedDataUrl } from './data-locale.ts';
import type { Store } from './store.ts';

/**
 * The paths of an application with `i18n`: the one its router routes a request by, with a locale in
 * front of it, and the one it matches its own rules against, without (`rulePathnamesOf`).
 */

export type RoutingI18n = NonNullable<ResolveRoutesParams['i18n']>;

export function routingI18n(i18n: NonNullable<Store['manifest']['config']['i18n']>): RoutingI18n {
  const out: RoutingI18n = { defaultLocale: i18n.defaultLocale, locales: i18n.locales };
  if (i18n.localeDetection === false) out.localeDetection = false;
  if (i18n.domains !== undefined) {
    out.domains = i18n.domains.map((domain) => {
      const entry: NonNullable<RoutingI18n['domains']>[number] = {
        defaultLocale: domain.defaultLocale,
        domain: domain.domain,
      };
      if (domain.http === true) entry.http = true;
      if (domain.locales !== undefined) entry.locales = domain.locales;
      return entry;
    });
  }
  return out;
}

type Config = Store['manifest']['config'];

/** Both paths of a request, as Next.js's own router has them. */
function pathnamesOf(config: Config, url: URL): RulePathnames {
  return rulePathnamesOf(localeRoutingOf({ config }), url);
}

/**
 * The path Next.js's router matches a rule it marks `internal` against, in an application with
 * `i18n` (`handleRoute`): the path it routes, with the default locale taken out again. `/about/`
 * and `/en-US/about/` are both `/about/`, and the root is the root.
 */
export function internalPathname(config: Config, url: URL): string {
  return pathnamesOf(config, url).internal;
}

/** Where the router of an application with `i18n` is handed a request. */
export interface RoutedAt {
  /** The URL it is handed (`routedAt`). */
  readonly url: URL;
  /** The path it begins at: that URL's, but for the root, which it puts a locale in front of itself. */
  readonly began: string;
  /** The URL Next.js's own router begins at, whose root has no slash after its locale. */
  readonly from: URL;
  /** The locale the path is behind; none for a path under `_next/`, a data request's among them. */
  readonly locale: string | undefined;
  /** Whether that is the default one of the request's host. */
  readonly isDefault: boolean;
  /** Whether the path it came by names no locale: the one it is behind was put in front of it here. */
  readonly inferred: boolean;
}

/** A path under `_next/`, which has no locale, or one of its own further in. */
function asItCame(url: URL): RoutedAt {
  return {
    url,
    began: url.pathname,
    from: url,
    locale: undefined,
    isDefault: false,
    inferred: false,
  };
}

/**
 * The path under `_next/` a file asked for under the asset prefix is at, which `next build` has a
 * rewrite of its own for, ahead of every other. `@next/routing` knows no asset prefix: it puts a
 * locale in front of such a path, as of any that names none, and the rewrite holds of it no longer.
 */
function behindAssetPrefix(routing: LocaleRouting, pathname: string): string | undefined {
  const { assetPrefix, basePath } = routing;
  return assetPrefix !== undefined &&
    pathname.startsWith(`${assetPrefix}/_next/`) &&
    (basePath === '' || !hasPathPrefix(pathname, basePath))
    ? `${basePath}${withoutPathPrefix(pathname, assetPrefix)}`
    : undefined;
}

/**
 * Where the router is handed a request of an application with `i18n`: behind the locale it names, as
 * the configuration spells that one, and behind the default locale of its host where it names none.
 *
 * Next.js's own router puts that locale in front of every such path before it reads the first rule
 * (`resolve-routes.ts`). `@next/routing` does it for all but one kind: it leaves a path under `/api/`
 * as it came, where the rules of `next.config` and the matchers of a middleware, which `next build`
 * writes to match behind a locale, hold of nothing. A middleware that guards `/api/:path*` was not
 * asked, and no redirect, rewrite or header rule of an API route's path held. The root alone is
 * handed over as it came: which locale it is answered in is the router's to pick (`detectLocale`).
 *
 * `kept` is the locale of the request, for the URL a middleware rewrote it to: one that names none
 * stays in it.
 */
export function routedAt(store: Store, i18n: RoutingI18n, url: URL, kept?: string): RoutedAt {
  const { manifest } = store;
  const data = localizedDataUrl(manifest, i18n, url);
  const routing = localeRoutingOf(manifest);
  if (data !== url || routing === undefined) {
    return asItCame(data);
  }
  const { basePath, locales } = routing;
  const { hostname, pathname } = url;
  const asset = behindAssetPrefix(routing, pathname);
  if (asset !== undefined) {
    return asItCame(urlAt(url, asset));
  }
  const base = hasPathPrefix(pathname, basePath) ? basePath : '';
  const bare = pathname.slice(base.length);
  const own = defaultLocaleOn(routing, hostname);
  const named = localeOfPath(bare, locales).locale;
  if (named !== undefined) {
    const at = urlAt(url, `${base}/${named}${bare.slice(named.length + 1)}`);
    return { ...asItCame(at), locale: named, isDefault: named === own };
  }
  if (bare.startsWith('/_next/')) {
    return asItCame(url);
  }
  const locale = kept ?? own;
  const from = urlAt(url, routedPathnameUnder(routing, locale, pathname));
  const inferred = { ...asItCame(from), locale, isDefault: locale === own, inferred: true };
  // Under the base path alone: outside of it, `@next/routing` would take the root for the application's.
  return base === basePath && (bare === '' || bare === '/')
    ? { ...inferred, url, began: `${basePath}/${locale}/` }
    : inferred;
}
