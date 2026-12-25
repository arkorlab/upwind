import type { ResolveRoutesParams } from '@next/routing';
import { localeRoutingOf } from '@stayingupwind/core/bundle';
import { type RulePathnames, rulePathnamesOf } from '@stayingupwind/core/request';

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

/**
 * Both paths of a request, as `@next/routing` has them: it takes no asset prefix off a path to look
 * for a locale, where Next.js's own router does, so a file asked for under one is routed behind the
 * default locale here.
 */
function pathnamesOf(config: Config, url: URL): RulePathnames {
  const routing = localeRoutingOf({ config });
  return rulePathnamesOf(routing && { ...routing, assetPrefix: undefined }, url);
}

/** The path a request is routed by: its own, behind the default locale of its host where `i18n` has it. */
export function routedPathname(config: Config, url: URL): string {
  return pathnamesOf(config, url).routed;
}

/**
 * The path Next.js's router matches a rule it marks `internal` against, in an application with
 * `i18n` (`handleRoute`): the path it routes, with the default locale taken out again. `/about/`
 * and `/en-US/about/` are both `/about/`, and the root is the root.
 */
export function internalPathname(config: Config, url: URL): string {
  return pathnamesOf(config, url).internal;
}
