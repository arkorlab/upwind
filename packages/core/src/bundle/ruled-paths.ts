import {
  type LocalizedApp,
  pathsAsAsked,
  type RoutedPaths,
  routedPaths,
} from '../manifest/routed-paths.ts';
import type { ManifestI18n } from '../manifest/schema.ts';
import type { BundleConfig, Route } from './schema.ts';

/**
 * The paths a build's rules are tried on for a request of one of its pages or files, as its router
 * tries them (`routedPaths`): behind the default locale of an application with `i18n`, and the path
 * itself for any other.
 */

/** What of a build's configuration says which path its router tries the rules on. */
type RoutedConfig = Pick<
  BundleConfig,
  'assetPrefix' | 'basePath' | 'i18n' | 'skipProxyUrlNormalize' | 'trailingSlash'
>;

/** What a manifest says of a build's `i18n` (`ProjectManifest.i18n`); `undefined` for one without. */
export function manifestI18nOf(
  config: Omit<RoutedConfig, 'assetPrefix'>,
): ManifestI18n | undefined {
  const { basePath, i18n, skipProxyUrlNormalize, trailingSlash } = config;
  if (i18n === null || i18n === undefined) {
    return undefined;
  }
  const domains = (i18n.domains ?? []).map(({ domain, defaultLocale }) => {
    return {
      domain,
      defaultLocale,
    };
  });
  return {
    basePath,
    locales: i18n.locales,
    defaultLocale: i18n.defaultLocale,
    ...(domains.length > 0 && { domains }),
    ...(trailingSlash && skipProxyUrlNormalize !== true && { trailingSlash: true as const }),
  };
}

/** What says how a build's router reads a request's path; `undefined` for a build without `i18n`. */
function localizedAppOf(config: RoutedConfig): LocalizedApp | undefined {
  const i18n = manifestI18nOf(config);
  return i18n === undefined ? undefined : { i18n, assetPrefix: config.assetPrefix };
}

/** For a request of `pathname` on a host whose default locale is `locale`. */
export function routedPathsUnder(
  config: RoutedConfig,
  locale: string,
  pathname: string,
): RoutedPaths {
  const app = localizedAppOf(config);
  return app === undefined ? pathsAsAsked(pathname) : routedPaths(app, locale, pathname);
}

/**
 * For a request of `pathname` wherever the application answers. With `domains` each host puts its own
 * locale in front of a path that names none, so nothing holds of such a path on every one of them:
 * it is tried as it is asked for, which only a rule written with `locale: false` can meet. No page
 * of such an application is the edge's (`localePickedPerRequest`), and its Function tries each rule
 * by the host a request comes to.
 */
export function routedPathsIn(config: RoutedConfig, pathname: string): RoutedPaths {
  const app = localizedAppOf(config);
  return app === undefined || app.i18n.domains !== undefined
    ? pathsAsAsked(pathname)
    : routedPaths(app, app.i18n.defaultLocale, pathname);
}

/** The path a rule is tried on: `next build` marks the ones it writes itself (`priority`). */
export function pathTriedOn(rule: Pick<Route, 'priority'>, paths: RoutedPaths): string {
  return rule.priority === true ? paths.internal : paths.routed;
}

/**
 * What a manifest says of which path a rule is tried on (`pathForRule`): nothing, but for a rule
 * `next build` wrote itself in an application with `i18n`, whose two paths differ.
 */
export function internalMark(
  config: Pick<BundleConfig, 'i18n'>,
  rule: Pick<Route, 'priority'>,
): { readonly internal?: true } {
  const localized = config.i18n !== null && config.i18n !== undefined;
  return localized && rule.priority === true ? { internal: true } : {};
}
