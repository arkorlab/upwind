import {
  detectDomainLocale,
  detectLocale,
  normalizeLocalePath,
  type ResolveRoutesResult,
  type Route as RoutingRoute,
} from '@next/routing';
import { type Route, routedPathsUnder } from '@stayingupwind/core/bundle';
import { isImageOptimizerName } from '@stayingupwind/core/images';
import { keepsSpelledLocales } from '@stayingupwind/core/next';

import { defaultLocaleAt, localizedDataUrl, routingI18n, type RoutingI18n } from './data-locale.ts';
import {
  type AppReading,
  documentsOf,
  kindsOf,
  LOCALE_GROUP,
  type LocaleReading,
  localizedRoutes,
} from './locale-tables.ts';
import type { RoutedAt } from './middleware-invoke.ts';
import {
  escapedNameOf,
  isPublicFile,
  namesClass,
  namesOf,
  namesWithSpellings,
} from './name-spellings.ts';
import { capturesOf } from './route-captures.ts';
import { EXTERNAL, redirects } from './routing-routes.ts';
import { landedRoute, pathnamesFor, type RoutingTables } from './routing.ts';
import type { Store } from './store.ts';

/**
 * The locale in front of a request's path in an application with `i18n`, followed through routing.
 *
 * Next.js's router puts the default locale in front of a path that names none, so that the rules of
 * `next.config` and the pages of the Pages Router, which are written behind one, meet it. The App
 * Router's pages, the API routes and the files of `public/` have no locale, and the router looks
 * each up with the locale taken off again — for the App Router, only one it put there itself, which
 * it keeps track of from rule to rule (`localePathWasInferred`,
 * `server/lib/router-utils/resolve-routes.ts`).
 *
 * `@next/routing` 16.5.3 puts the locale there as well — behind the base path whether the path is
 * under it or not, and in front of no `/api/` path — and then looks every name up as the path is by
 * then. So a page of the App Router beside `i18n` answered 404 wherever its Function was asked for it,
 * and a rewrite to an API route or to a file the same; no rule held for `/api/…`; and `/admin` was
 * answered with the page `/base/admin`.
 *
 * The router reads the names and the dynamic routes it is handed as it comes to them, and fills in a
 * rewrite's destination as it applies the rewrite. So it is handed the path with the locale in front
 * of it already, and names and dynamic routes that are read, each time, for the path the rewrites have
 * led to by then and for how that path came by its locale (`followed`).
 */

/** What a request is to be routed by. */
export interface RoutedAsk {
  readonly url: URL;
  readonly headers: Headers;
  readonly routes: RoutingTables;
  /** The URL the client asked for, where a middleware the edge ran rewrote the request to `url`. */
  readonly rewrittenFrom: URL | undefined;
}

/** What `@next/routing` is handed for a request, and what is made of what it comes to. */
export interface Handed extends RoutedAt {
  readonly pathnames: string[];
  readonly routes: RoutingTables;
  /** What routing came to, a route by the name the build gave it. */
  readonly settled: (routed: ResolveRoutesResult) => ResolveRoutesResult;
}

type Target = NonNullable<ResolveRoutesResult['invocationTarget']>;

/**
 * @next/routing looks up a pathname by scanning the array. An exact name from the store's index
 * is the only candidate it can visit where nothing can change the path before that lookup and
 * no dynamic route can name another output. A hit stops routing before afterFiles or fallback.
 */
function candidates(
  store: Store,
  { url, routes, i18n }: Pick<Handed, 'url' | 'routes' | 'i18n'>,
): string[] {
  const { pathname } = url;
  if (
    i18n === undefined &&
    routes.middlewareMatchers?.length === 0 &&
    routes.beforeFiles.length === 0 &&
    routes.dynamicRoutes.length === 0 &&
    !pathname.startsWith(`${store.manifest.config.basePath}/_next/data/`) &&
    routes.beforeMiddleware.every((rule) => rule.destination === undefined || redirects(rule)) &&
    namesOf(store).has(pathname)
  ) {
    return [pathname];
  }
  return pathnamesFor(store, url);
}

function landingOn(
  routed: ResolveRoutesResult,
  route: string,
  target: Target,
): ResolveRoutesResult {
  return { ...routed, resolvedPathname: route, invocationTarget: target };
}

/** Handed over as it is, but for a rewrite the router took to a dynamic route (`landedRoute`). */
function handedAsItIs(store: Store, handed: Pick<Handed, 'routes'> & RoutedAt): Handed {
  return {
    ...handed,
    pathnames: candidates(store, handed),
    settled: (routed) => {
      if (routed.resolvedPathname === undefined || routed.invocationTarget === undefined) {
        return routed;
      }
      const landed = landedRoute(store, routed.resolvedPathname, routed.invocationTarget);
      return landingOn(routed, landed.route, landed.target);
    },
  };
}

/** An application with `i18n`, on the host a request came to. */
interface Localized {
  readonly store: Store;
  readonly i18n: RoutingI18n;
  /** The locale in front of a path that names none: the domain's own, or the application's. */
  readonly defaultLocale: string;
  /** Whether the client named a locale itself. */
  readonly asksLocale: boolean;
  /**
   * The locale a page is answered in whose own path names none: the one the client asked in, or else
   * the default one (`handleRequestImpl`, `server/base-server.ts`).
   */
  readonly answersIn: string;
  /**
   * Whether the build's version of Next.js keeps a locale the client named in front of the path of
   * an App Router route (`keepsSpelledLocales`).
   */
  readonly keepsSpelled: boolean;
}

/**
 * How the App Router's dynamic routes are matched where the locale in front of the path is read as
 * `reading`. A version that keeps no locale takes off whichever is there, but matches none of them
 * for a request that named one itself.
 */
function dynamicReading(
  { asksLocale, keepsSpelled }: Localized,
  reading: LocaleReading,
): AppReading {
  if (keepsSpelled) {
    return reading;
  }
  return asksLocale ? 'none' : 'inferred';
}

/** A path as the router reads it: the base path it is under, the locale after it, and the rest. */
interface ReadPath {
  readonly base: string;
  /** As the configuration spells it. */
  readonly locale: string | undefined;
  readonly rest: string;
}

function readPath({ store, i18n }: Pick<Localized, 'store' | 'i18n'>, pathname: string): ReadPath {
  const { basePath } = store.manifest.config;
  const under = pathname === basePath || pathname.startsWith(`${basePath}/`);
  const base = under ? basePath : '';
  const read = normalizeLocalePath(pathname.slice(base.length) || '/', i18n.locales);
  return { base, locale: read.detectedLocale, rest: read.pathname };
}

/** `pathname` without the locale it names (`read`), the rest of it as it is spelled. */
function withoutLocale(pathname: string, { base, locale = '' }: ReadPath): string {
  return `${base}${pathname.slice(base.length + 1 + locale.length)}` || '/';
}

function withoutTrailingSlash(pathname: string): string {
  return pathname.length > 1 && pathname.endsWith('/') ? pathname.slice(0, -1) : pathname;
}

function isApiPath(path: string): boolean {
  return path === '/api' || path.startsWith('/api/');
}

/** What a name is of, as far as a locale in front of it goes. */
type Named =
  /** A file of `public/`, or the image optimizer. */
  | 'file'
  /** An API route of the Pages Router. */
  | 'api'
  /** A page or a handler of the App Router, by a name of its own. */
  | 'app'
  /** One of a dynamic route of the App Router's, which the build prerendered. */
  | 'member'
  /** A page of the Pages Router, which has a name for each locale. */
  | 'page';

function namedBy(store: Store, name: string): Named {
  const kinds = kindsOf(store);
  const own = kinds.get(name);
  const kind = own ?? kinds.get(store.prerendersByPathname.get(name)?.route ?? '');
  if (kind === 'app-page' || kind === 'app-route') {
    return own === undefined ? 'member' : 'app';
  }
  if (kind === 'pages-api') {
    return 'api';
  }
  const { config } = store.manifest;
  return kind === undefined && (isPublicFile(store, name) || isImageOptimizerName(config, name))
    ? 'file'
    : 'page';
}

/** The name the build gave what a path spells, taken as it is: with whatever locale it has. */
function nameOf(store: Store, pathname: string): string | undefined {
  const path = withoutTrailingSlash(pathname);
  return escapedNameOf(store, path) ?? (namesOf(store).has(path) ? path : undefined);
}

/**
 * Whether what `name` is of is found with `locale` taken off its path, as Next.js's filesystem check
 * finds it (`getItem`, `server/lib/router-utils/filesystem.ts`): an API route of the Pages Router
 * behind any locale, a file behind a default one, and a route of the App Router behind the one the
 * router put there.
 *
 * Next.js finds the last behind the application's own default locale alone. On a domain with another
 * it answers 404 to `/dash` and to `/api/orders`, though it finds `/blog/[slug]` there: it takes the
 * locale it put in front of them for one the request spelled. None of them has a locale, so here each
 * is found on every domain.
 */
function foundWithout(
  app: Localized,
  name: Named,
  locale: string,
  reading: LocaleReading,
): boolean {
  const { i18n, keepsSpelled } = app;
  switch (name) {
    case 'api': {
      return true;
    }
    case 'file': {
      return (
        locale === i18n.defaultLocale ||
        i18n.domains?.some(({ defaultLocale }) => defaultLocale === locale) === true
      );
    }
    case 'app': {
      return reading !== 'spelled' || (!keepsSpelled && locale === i18n.defaultLocale);
    }
    case 'member': {
      const read = dynamicReading(app, reading);
      return read === 'inferred' || read === 'either';
    }
    case 'page': {
      return false;
    }
  }
}

/**
 * Whether what `name` is of is found at its path as it is, whatever `locale` is in front of it: a
 * page of the Pages Router is one locale's own, and one of the App Router's (`app/[locale]/…`) is
 * where the locale is a segment of the path, and not one the router put there.
 */
function foundAsSpelled(
  app: Localized,
  name: Named,
  locale: string | undefined,
  reading: LocaleReading,
): boolean {
  if (name === 'app') {
    return locale === undefined || (app.keepsSpelled && reading !== 'inferred');
  }
  if (name === 'member') {
    const read = dynamicReading(app, reading);
    return read !== 'none' && (locale === undefined || read !== 'inferred');
  }
  return true;
}

/** Where routing has a request by now, and how the locale in front of that path is read. */
interface Position {
  readonly pathname: string;
  readonly reading: LocaleReading;
}

/** What a path names, and whether it is found with the locale in front of the path taken off. */
interface Found {
  readonly name: string;
  readonly unlocalized: boolean;
}

/** The document a path that names no locale is of (`documentsOf`), in the locale it is answered in. */
function documentAt({ store, answersIn }: Localized, read: ReadPath): string | undefined {
  const { base, rest } = read;
  const name = nameOf(store, `${base}/${answersIn}${rest}`);
  return name !== undefined &&
    documentsOf(store).has(withoutLocale(name, { ...read, locale: answersIn }))
    ? name
    : undefined;
}

/** What the build has at a path by its name; `undefined` where only a dynamic route may match it. */
function foundAt(app: Localized, { pathname, reading }: Position): Found | undefined {
  const { store } = app;
  const read = readPath(app, pathname);
  if (read.locale !== undefined) {
    const bare = nameOf(store, withoutLocale(pathname, read));
    if (bare !== undefined && foundWithout(app, namedBy(store, bare), read.locale, reading)) {
      return { name: bare, unlocalized: true };
    }
  }
  const name =
    nameOf(store, pathname) ?? (read.locale === undefined ? documentAt(app, read) : undefined);
  return name !== undefined && foundAsSpelled(app, namedBy(store, name), read.locale, reading)
    ? { name, unlocalized: false }
    : undefined;
}

/** What a request is looked up by where it is (`Position`). */
interface LookedUp {
  readonly found: Found | undefined;
  /** The names the router is to match the path among: the build's, and the path where it is one. */
  readonly names: string[];
}

/** Each store's names as the router is handed them (`namesFor`). */
const handedNames = new WeakMap<Store, string[]>();

/**
 * The names the router is handed: the build's, and of a page written as a document for each locale,
 * the one its dynamic route names (`unlocalized`, in `locale-tables.ts`), which the build has only
 * behind a locale. The router looks for what a route names among them, and answered every path of
 * such a page 404 (`i18n-beforefiles-rewrite`).
 */
function namesFor(store: Store): string[] {
  const known = handedNames.get(store);
  if (known !== undefined) {
    return known;
  }
  const classes = [...documentsOf(store)].filter((name) => namesClass(store, name));
  const all = [...namesWithSpellings(store), ...classes];
  handedNames.set(store, all);
  return all;
}

function lookedUp(app: Localized, at: Position): LookedUp {
  const { pathname } = at;
  const found = foundAt(app, at);
  const names = namesFor(app.store);
  const offered = names.includes(pathname);
  if (offered === (found !== undefined)) {
    return { found, names };
  }
  return {
    found,
    names: offered ? names.filter((name) => name !== pathname) : [pathname, ...names],
  };
}

/** A rewrite within the application, as it is followed (`followed`). */
interface Followable {
  readonly route: RoutingRoute;
  /** Whether it has a capture, which is what the router fills a destination in for. */
  readonly captures: boolean;
  /** Whether the locale in front of the path stays the one that was there. */
  readonly keepsLocale: boolean;
}

/** The segment `next build` has a rule ask for a locale by, first of its source. */
const RULE_LOCALE = '/:nextInternalLocale(';
/** That locale again, first of the destination. */
const SAME_LOCALE = /^\/\$(?:1(?!\d)|nextInternalLocale\b)/u;

/** Whether a rule written for every locale sends a request on in the one it came in. */
function staysInLocale(basePath: string, rule: Route | undefined): boolean {
  const { source = '', destination = '' } = rule ?? {};
  return (
    source.startsWith(`${basePath}${RULE_LOCALE}`) &&
    destination.startsWith(`${basePath}/`) &&
    SAME_LOCALE.test(destination.slice(basePath.length))
  );
}

/** Each table's rewrites within the application, at their places in it (`followablesOf`). */
const followables = new WeakMap<readonly RoutingRoute[], ReadonlyMap<number, Followable>>();

/** The rewrites of `table`, made of `rules`, that lead somewhere within the application. */
function followablesOf(
  table: readonly RoutingRoute[],
  rules: readonly Route[],
  basePath: string,
): ReadonlyMap<number, Followable> {
  const known = followables.get(table);
  if (known !== undefined) {
    return known;
  }
  const made = new Map<number, Followable>();
  for (const [index, route] of table.entries()) {
    const { destination } = route;
    if (destination === undefined || redirects(route) || EXTERNAL.test(destination)) {
      continue;
    }
    const captures = capturesOf(route).length > 0;
    made.set(index, {
      route: captures ? route : { ...route, sourceRegex: `(?:${route.sourceRegex})()` },
      captures,
      keepsLocale: staysInLocale(basePath, rules[index]),
    });
  }
  followables.set(table, made);
  return made;
}

/** A rewrite's destination that says where the rewrite leads, as the router fills it in to go there. */
class Followed extends String {
  readonly #rule: Followable;
  readonly #ledTo: (destination: string) => void;

  constructor(rule: Followable, ledTo: (destination: string) => void) {
    super(rule.route.destination);
    this.#rule = rule;
    this.#ledTo = ledTo;
  }

  override replace(references: unknown, replacer: unknown): string {
    const { captures, route } = this.#rule;
    const { destination = '' } = route;
    const to = captures
      ? // eslint-disable-next-line unicorn/no-unsafe-string-replacement -- The router's own filler, handed on: what it gives is taken as it is.
        destination.replace(references as RegExp, replacer as () => string)
      : destination;
    this.#ledTo(to);
    return to;
  }
}

/**
 * The rules of a table, each rewrite within the application saying where it leads as the router
 * applies it: the router fills a destination in once the rule and its conditions hold, and goes to
 * what it is given. One with no capture is given an empty one, as the router asks for nothing to be
 * filled in without.
 */
function followed(
  table: RoutingRoute[],
  rewrites: ReadonlyMap<number, Followable>,
  ledTo: (destination: string, rule: Followable) => void,
): RoutingRoute[] {
  if (rewrites.size === 0) {
    return table;
  }
  return table.map((route, index) => {
    const rule = rewrites.get(index);
    if (rule === undefined) {
      return route;
    }
    const destination = new Followed(rule, (to) => {
      ledTo(to, rule);
    });
    return { ...rule.route, destination: destination as unknown as string };
  });
}

/** A list the router goes over that is what `list` gives each time it does. */
function readAnew<T>(list: () => T[]): T[] {
  return { [Symbol.iterator]: () => list()[Symbol.iterator]() } as unknown as T[];
}

/**
 * How the router reads the locale in front of where a middleware rewrote a request to (`to`), which
 * is given the default one where it names none.
 *
 * Next.js's adapter puts that locale there itself (`server/web/adapter.ts`), and tells its router that
 * it did beside the rewrite, not in it. The rewrite is all there is to read here, whichever ran the
 * middleware: another locale is one the middleware wrote, and the default one may be. An `/api` path
 * is given none, and with `skipProxyUrlNormalize` no path is: one there is the middleware's.
 */
function rewriteReading(app: Localized, to: URL): LocaleReading {
  const { config } = app.store.manifest;
  const asWritten = config.skipProxyUrlNormalize === true;
  const { base, locale, rest } = readPath(app, to.pathname);
  if (locale !== undefined) {
    return !asWritten && locale === app.defaultLocale ? 'either' : 'spelled';
  }
  if (!asWritten && base === config.basePath && !isApiPath(rest)) {
    to.pathname = routedPathsUnder(config, app.defaultLocale, to.pathname).routed;
  }
  return 'inferred';
}

/** Any origin: a destination is read as a URL's path. */
const DESTINATION_BASE = 'https://destination.invalid';

/** A request followed through routing, handed over with the locale in front of its path. */
function handedFollowed(app: Localized, ask: RoutedAsk): Handed {
  const { store, defaultLocale } = app;
  const { config, routing } = store.manifest;
  const { basePath } = config;
  const url = new URL(ask.url);
  let reading: LocaleReading;
  if (ask.rewrittenFrom === undefined) {
    url.pathname = routedPathsUnder(config, defaultLocale, url.pathname).routed;
    reading = url.pathname === ask.url.pathname ? 'spelled' : 'inferred';
  } else {
    reading = rewriteReading(app, url);
  }

  let at: Position = { pathname: url.pathname, reading };
  let here: LookedUp | undefined;
  const goTo = (pathname: string, read: LocaleReading): void => {
    at = { pathname, reading: read };
    here = undefined;
  };

  // An API path asked for behind a locale is nothing's, until a rule sends it on (`checkLocaleApi`).
  const { pathname: asked } = ask.rewrittenFrom ?? ask.url;
  const refusable = app.asksLocale && isApiPath(readPath(app, asked).rest);
  const isRefused = (): boolean => refusable && at.pathname === asked;

  const table = (routes: RoutingRoute[], rules: readonly Route[]): RoutingRoute[] => {
    const rewrites = followablesOf(routes, rules, basePath);
    return followed(routes, rewrites, (destination, { keepsLocale }) => {
      const [pathname = ''] = destination.split('?', 1);
      const to = new URL(DESTINATION_BASE);
      to.pathname = pathname;
      goTo(to.pathname, keepsLocale ? at.reading : 'spelled');
    });
  };

  return {
    url,
    i18n: undefined,
    localized: url.pathname === ask.url.pathname ? undefined : { routed: url, asked: ask.url },
    pathnames: readAnew(() => {
      here ??= lookedUp(app, at);
      return isRefused() ? [] : here.names;
    }),
    routes: {
      ...ask.routes,
      beforeFiles: table(ask.routes.beforeFiles, routing.beforeFiles),
      afterFiles: table(ask.routes.afterFiles, routing.afterFiles),
      fallback: table(ask.routes.fallback, routing.fallback),
      dynamicRoutes: readAnew(() =>
        isRefused() ? [] : localizedRoutes(store, dynamicReading(app, at.reading)),
      ),
    },
    rewrittenTo: (to) => {
      const next = rewriteReading(app, to);
      goTo(to.pathname, next);
    },
    settled: (routed) => {
      here ??= lookedUp(app, at);
      return routed.resolvedPathname === at.pathname && here.found !== undefined
        ? landedOnName(app, here.found, routed)
        : landedOnRoute(app, routed);
    },
  };
}

/** What routing came to, answered at the path without the locale it names. */
function atBarePath(app: Localized, target: Target): Target {
  const { pathname } = target;
  return { ...target, pathname: withoutLocale(pathname, readPath(app, pathname)) };
}

/** What routing came to by a name: the name the build gave it. */
function landedOnName(
  app: Localized,
  { name, unlocalized }: Found,
  routed: ResolveRoutesResult,
): ResolveRoutesResult {
  const { invocationTarget: target } = routed;
  if (target === undefined) {
    return routed;
  }
  return landingOn(routed, name, unlocalized ? atBarePath(app, target) : target);
}

/**
 * What routing came to by a dynamic route, or by nothing. A route matched with the locale taken off
 * the path (`LOCALE_GROUP`) is the Pages Router's own for that locale, where it is one of its pages;
 * and one of anything else's has no locale, nor does the path it is answered at. A document is one
 * locale's whatever the path names (`documentAt`).
 */
function landedOnRoute(app: Localized, routed: ResolveRoutesResult): ResolveRoutesResult {
  const { resolvedPathname: route, invocationTarget: target, routeMatches } = routed;
  if (
    route === undefined ||
    target === undefined ||
    (routeMatches?.[LOCALE_GROUP] === undefined && !documentsOf(app.store).has(route))
  ) {
    return routed;
  }
  const { base, locale = app.answersIn } = readPath(app, target.pathname);
  const localized = `${base}/${locale}${route.slice(base.length)}`;
  return nameOf(app.store, localized) === localized
    ? landingOn(routed, localized, target)
    : landingOn(routed, route, atBarePath(app, target));
}

/**
 * A request of the root on its way to another locale, by the visitor's cookie or languages: handed
 * over as it came, with the locales, as the router sends it there itself once the middleware has run
 * (`detectLocale`). `undefined` for a request that stays.
 *
 * Next.js sends it to `/fr`, and to `/fr/` only where the application keeps its pages behind a slash
 * (`getLocaleRedirect`); `@next/routing` to `/fr/` either way, which was answered with a redirect
 * to `/fr`. And Next.js sends it to the locale's domain only from another of the domains the
 * application names: a visitor of any other host, a preview's, was sent off to production.
 */
function handedToItsLocale(app: Localized, ask: RoutedAsk): Handed | undefined {
  const { store, defaultLocale } = app;
  const { url, headers, routes } = ask;
  if (
    ask.rewrittenFrom !== undefined ||
    app.i18n.localeDetection === false ||
    app.asksLocale ||
    readPath(app, url.pathname).rest !== '/'
  ) {
    return undefined;
  }
  const { domains, ...elsewhere } = app.i18n;
  const i18n = detectDomainLocale(domains, url.hostname) === undefined ? elsewhere : app.i18n;
  const detected = detectLocale({
    pathname: '/',
    hostname: url.hostname,
    cookieHeader: headers.get('cookie') ?? undefined,
    acceptLanguageHeader: headers.get('accept-language') ?? undefined,
    i18n,
  });
  if (detected.locale === defaultLocale) {
    return undefined;
  }
  return {
    ...handedAsItIs(store, { url, i18n, routes }),
    settled: (routed) => {
      const { redirect } = routed;
      if (redirect === undefined || store.manifest.config.trailingSlash) {
        return routed;
      }
      const to = new URL(redirect.url);
      to.pathname = withoutTrailingSlash(to.pathname);
      return { ...routed, redirect: { ...redirect, url: to } };
    },
  };
}

/**
 * What `@next/routing` is handed for a request, by the tables it is to be routed by: the path with
 * its locale in front of it, in an application with `i18n`. A path under `/_next/` has none put
 * there, but for a data request, which names one behind the build's id (`localizedDataUrl`), and the
 * router reads that one itself.
 */
export function handedToRouter(store: Store, ask: RoutedAsk): Handed {
  const { url, routes } = ask;
  const { config, nextVersion } = store.manifest;
  const { basePath, i18n: configured } = config;
  if (configured === null || configured === undefined) {
    return handedAsItIs(store, { url, i18n: undefined, routes });
  }
  const i18n = routingI18n(configured);
  if (url.pathname.startsWith(`${basePath}/_next/`)) {
    const routed = localizedDataUrl(store.manifest, i18n, url);
    const localized = routed === url ? undefined : { routed, asked: url };
    return handedAsItIs(store, { url: routed, i18n, localized, routes });
  }
  const { pathname: asked } = ask.rewrittenFrom ?? url;
  const { locale } = readPath({ store, i18n }, asked);
  const defaultLocale = defaultLocaleAt(i18n, url);
  const app: Localized = {
    store,
    i18n,
    defaultLocale,
    asksLocale: locale !== undefined,
    answersIn: locale ?? defaultLocale,
    keepsSpelled: keepsSpelledLocales(nextVersion),
  };
  return handedToItsLocale(app, ask) ?? handedFollowed(app, ask);
}
