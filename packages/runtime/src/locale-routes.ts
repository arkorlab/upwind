import type { ResolveRoutesResult, Route as RoutingRoute } from '@next/routing';
import type { Route } from '@stayingupwind/core/bundle';
import { isImageOptimizerName } from '@stayingupwind/core/images';
import { keepsSpelledLocales } from '@stayingupwind/core/next';
import { hasPathPrefix, localeOfPath, urlAt } from '@stayingupwind/core/request';

import { routedAt, type RoutingI18n, routingI18n } from './locale-paths.ts';
import {
  type AppReading,
  documentsOf,
  kindsOf,
  type LocaleReading,
  localizedRoutes,
} from './locale-tables.ts';
import {
  escapedNameOf,
  isPublicFile,
  namesClass,
  namesOf,
  namesWithSpellings,
  withoutTrailingSlash,
} from './name-spellings.ts';
import { capturesOf } from './route-captures.ts';
import { EXTERNAL, redirects } from './routing-routes.ts';
import { type RoutingTables, rulesOf } from './routing-tables.ts';
import { landedOnPage, pathnamesFor } from './routing.ts';
import { LOCALE_GROUP, type Store } from './store.ts';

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
 * of it already (`routedAt`), and names and dynamic routes that are read, each time, for the path the
 * rewrites have led to by then and for how that path came by its locale (`followed`).
 */

/** What a request is to be routed by. */
export interface RoutedBy {
  readonly url: URL;
  /** The URL the client asked by, where a middleware the edge ran rewrote the request to `url`. */
  readonly askedBy: URL | undefined;
  /** The build's tables, for the URL the router is handed. */
  readonly tables: (at: URL) => RoutingTables;
}

/** What `@next/routing` is handed for a request's path, and what is made of what it comes to. */
export interface Handed {
  readonly url: URL;
  readonly i18n: RoutingI18n | undefined;
  readonly pathnames: string[];
  readonly routes: RoutingTables;
  /** Told where a middleware rewrote the request to: the URL the router is to go on at. */
  readonly rewrittenTo: (to: URL) => URL;
  /** What routing came to, a route by the name the build gave it. */
  readonly settled: (routed: ResolveRoutesResult) => ResolveRoutesResult;
}

type Target = NonNullable<ResolveRoutesResult['invocationTarget']>;

/** An application with `i18n`, and the client's request of it. */
interface Localized {
  readonly store: Store;
  readonly i18n: RoutingI18n;
  /** The locale the client's request is routed in: the one it names, or its host's default. */
  readonly locale: string | undefined;
  /** The path the client asked for. */
  readonly asked: string;
  /** Whether the client named a locale itself. */
  readonly asksLocale: boolean;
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
  const base = hasPathPrefix(pathname, basePath) ? basePath : '';
  const read = localeOfPath(pathname.slice(base.length) || '/', i18n.locales);
  return { base, locale: read.locale, rest: read.pathname };
}

/** `pathname` without the locale it names (`read`), the rest of it as it is spelled. */
function withoutLocale(pathname: string, { base, locale = '' }: ReadPath): string {
  return `${base}${pathname.slice(base.length + 1 + locale.length)}` || '/';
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
 * router put there. Where the locale is none of the path's (`left-out`), each is there as it is.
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
        reading === 'left-out' ||
        locale === i18n.defaultLocale ||
        i18n.domains?.some(({ defaultLocale }) => defaultLocale === locale) === true
      );
    }
    case 'app': {
      return reading !== 'spelled' || (!keepsSpelled && locale === i18n.defaultLocale);
    }
    case 'member': {
      const read = dynamicReading(app, reading);
      return read !== 'spelled' && read !== 'none';
    }
    case 'page': {
      return false;
    }
  }
}

/** Whether the locale in front of a path is one that is taken off it, and never a segment of it. */
function isPutThere(reading: AppReading): boolean {
  return reading === 'inferred' || reading === 'left-out';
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
    return locale === undefined || (app.keepsSpelled && !isPutThere(reading));
  }
  if (name === 'member') {
    const read = dynamicReading(app, reading);
    return read !== 'none' && (locale === undefined || !isPutThere(read));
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

/**
 * The locale a page is answered in whose own path names none: the one the client asked in, or else
 * the default one (`handleRequestImpl`, `server/base-server.ts`).
 */
function answersIn({ i18n, locale }: Localized): string {
  return locale ?? i18n.defaultLocale;
}

/** The document a path that names no locale is of (`documentsOf`), in the locale it is answered in. */
function documentAt(app: Localized, read: ReadPath): string | undefined {
  const { store } = app;
  const locale = answersIn(app);
  const name = nameOf(store, `${read.base}/${locale}${read.rest}`);
  return name !== undefined && documentsOf(store).has(withoutLocale(name, { ...read, locale }))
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

/** The rewrites of `table` that lead somewhere within the application. */
function followablesOf(
  table: readonly RoutingRoute[],
  basePath: string,
): ReadonlyMap<number, Followable> {
  const known = followables.get(table);
  if (known !== undefined) {
    return known;
  }
  const rules = rulesOf(table);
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
 * Where a middleware's rewrite to `to` has the router go on, and how the locale in front of that path
 * is read.
 *
 * Next.js's adapter puts the default locale in front of a rewrite that names none
 * (`server/web/adapter.ts`), and tells its router that it did beside the rewrite, not in it. The
 * rewrite is all there is to read here, whichever ran the middleware: another locale is one the
 * middleware wrote, and the default one may be. With `skipProxyUrlNormalize` it puts none there, nor
 * does a proxy written in Go: Next.js's own router then looks everything up as it is, and renders a
 * page that has a locale in the one the request came in. An `/api` path is given none either way.
 */
function rewrittenPosition(app: Localized, to: URL): Position {
  const { config } = app.store.manifest;
  const at = routedAt(app.store, app.i18n, to, app.locale);
  if (at.inferred) {
    const { rest } = readPath(app, to.pathname);
    return isApiPath(rest)
      ? { pathname: to.pathname, reading: 'inferred' }
      : { pathname: at.url.pathname, reading: 'left-out' };
  }
  const mayBePutThere = at.isDefault && config.skipProxyUrlNormalize !== true;
  return { pathname: at.url.pathname, reading: mayBePutThere ? 'either' : 'spelled' };
}

/** Any origin: a destination is read as a URL's path. */
const DESTINATION_BASE = 'https://destination.invalid';

/** A request followed through routing, from where the router is handed it on. */
function handedFollowed(app: Localized, from: Position, asked: RoutedBy): Handed {
  const { store } = app;
  const { basePath } = store.manifest.config;
  const url = urlAt(asked.url, from.pathname);
  const routes = asked.tables(url);

  let at = from;
  let here: LookedUp | undefined;
  const goTo = (position: Position): void => {
    at = position;
    here = undefined;
  };

  // An API path asked for behind a locale is nothing's, until a rule sends it on (`checkLocaleApi`).
  const refusable = app.asksLocale && isApiPath(readPath(app, app.asked).rest);
  const isRefused = (): boolean => refusable && at.pathname === app.asked;

  const table = (rules: RoutingRoute[]): RoutingRoute[] => {
    return followed(rules, followablesOf(rules, basePath), (destination, { keepsLocale }) => {
      const [pathname = ''] = destination.split('?', 1);
      const to = urlAt(new URL(DESTINATION_BASE), pathname);
      goTo({ pathname: to.pathname, reading: keepsLocale ? at.reading : 'spelled' });
    });
  };

  return {
    url,
    i18n: undefined,
    pathnames: readAnew(() => {
      here ??= lookedUp(app, at);
      return isRefused() ? [] : here.names;
    }),
    routes: {
      ...routes,
      beforeFiles: table(routes.beforeFiles),
      afterFiles: table(routes.afterFiles),
      fallback: table(routes.fallback),
      dynamicRoutes: readAnew(() =>
        isRefused() ? [] : localizedRoutes(store, dynamicReading(app, at.reading)),
      ),
    },
    rewrittenTo: (to) => {
      goTo(rewrittenPosition(app, to));
      // The locale as well, which the router puts there only as it begins.
      return urlAt(to, at.pathname);
    },
    settled: (routed) => {
      here ??= lookedUp(app, at);
      return routed.resolvedPathname === at.pathname && here.found !== undefined
        ? landedOnName(app, here.found, routed)
        : landedOnRoute(app, routed);
    },
  };
}

function landingOn(
  routed: ResolveRoutesResult,
  route: string,
  target: Target,
): ResolveRoutesResult {
  return { ...routed, resolvedPathname: route, invocationTarget: target };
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
  const { base, locale = answersIn(app) } = readPath(app, target.pathname);
  const localized = `${base}/${locale}${route.slice(base.length)}`;
  return nameOf(app.store, localized) === localized
    ? landingOn(routed, localized, target)
    : landingOn(routed, route, atBarePath(app, target));
}

/**
 * A path with no locale in front of it, handed over as it is: one under `_next/`, a data request's
 * among them, which names its locale behind the build's id, where the router reads it itself.
 */
function handedAsItIs(app: Localized, url: URL, asked: RoutedBy): Handed {
  const { store, i18n } = app;
  let at = url;
  return {
    url,
    i18n,
    pathnames: readAnew(() => pathnamesFor(store, at)),
    routes: asked.tables(url),
    rewrittenTo: (to) => {
      at = routedAt(store, i18n, to).url;
      return at;
    },
    settled: (routed) => landedOnPage(store, routed),
  };
}

/** What `@next/routing` is handed for a request of an application with `i18n`. */
export function handedToRouter(
  store: Store,
  configured: NonNullable<Store['manifest']['config']['i18n']>,
  asked: RoutedBy,
): Handed {
  const i18n = routingI18n(configured);
  const { askedBy, url } = asked;
  const client = askedBy ?? url;
  const begun = routedAt(store, i18n, client);
  const app: Localized = {
    store,
    i18n,
    locale: begun.locale,
    asked: client.pathname,
    asksLocale: begun.locale !== undefined && !begun.inferred,
    keepsSpelled: keepsSpelledLocales(store.manifest.nextVersion),
  };
  const at = askedBy === undefined ? begun : routedAt(store, i18n, url);
  if (at.locale === undefined) {
    return handedAsItIs(app, at.url, asked);
  }
  const from: Position =
    askedBy === undefined
      ? { pathname: at.url.pathname, reading: at.inferred ? 'inferred' : 'spelled' }
      : rewrittenPosition(app, url);
  return handedFollowed(app, from, asked);
}
