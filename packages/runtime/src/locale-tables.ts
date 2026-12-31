import type { Route as RoutingRoute } from '@next/routing';
import type { EntrypointKind, Route } from '@stayingupwind/core/bundle';
import { isPageFile } from '@stayingupwind/core/manifest';

import { keepingParameters } from './destination-values.ts';
import { routingRoutes } from './routing-routes.ts';
import { escapeRegex, type Store, withDistinctGroups } from './store.ts';

/**
 * The dynamic routes of an application with `i18n`, as `@next/routing` is to match them on a path
 * its router has put a locale in front of.
 *
 * `next build` writes every one of them to match behind a locale and to name a page behind it
 * (`build/adapter/build-complete.ts`): `/blog/[slug]` as `^[/]?(?<nextLocale>[^/]{1,})/blog/…` for
 * `/$nextLocale/blog/[slug]`, whichever router the page is of. Only the Pages Router has a page for
 * each locale. Next.js's own router takes the locale off the path before it matches an API route,
 * and takes one off for the App Router only where it put it there itself (`checkTrue`,
 * `server/lib/router-utils/resolve-routes.ts`). Matched as the build wrote them, `/api/blog/first`
 * answered 404 (`i18n-api-support`), `/en/inner` was no page of `app/[locale]/inner`, and `/fr/blog/one`
 * was one of `app/blog/[slug]`, which has none in French.
 */

/** How the router reads the locale in front of a path, where it looks up a route that has none. */
export type LocaleReading =
  /** As one it put there itself, and takes off: `/en/dash`, for a request of `/dash`. */
  | 'inferred'
  /** As a segment of the path, which a request or a rule spelled. */
  | 'spelled'
  /** As one or the other: a middleware rewrote the request there, and which it wrote is not told. */
  | 'either';

/** How a dynamic route of the App Router is matched on a path with a locale in front, or that none is. */
export type AppReading = LocaleReading | 'none';

/**
 * The group a route's pattern has for the locale it takes off the path: what a match says of the
 * path it was matched on (`settled`).
 */
export const LOCALE_GROUP = 'upwindLocale';
/** What `next build` puts in front of a dynamic route's pattern, once the base path. */
const LOCALE_PATTERN = '[/]?(?<nextLocale>[^/]{1,})';
/** And in front of the page the route's destination names. */
const LOCALE_REFERENCE = '/$nextLocale';
/** A destination's reference to a group by its place, as 16.4 writes the one to a page's suffix. */
const POSITIONAL_REFERENCE = /\$(\d+)/gu;
/** The reference to that suffix, at the end of the page a destination names. */
const SUFFIX_REFERENCE = /\$\d+$/u;
/** What Next.js escapes in a base path it writes into a pattern (`escapeStringRegexp`). */
const ESCAPED_IN_BASE = /[$()*+.?[\\\]^{|}-]/gu;

/** Each store's kinds of code, by the route that runs it (`kindsOf`). */
const kinds = new WeakMap<Store, ReadonlyMap<string, EntrypointKind>>();

/** The kind of code each of a store's entrypoints runs, by its name. */
export function kindsOf(store: Store): ReadonlyMap<string, EntrypointKind> {
  const known = kinds.get(store);
  if (known !== undefined) {
    return known;
  }
  const byRoute = new Map(
    store.manifest.entrypoints.map(({ pathname, kind }) => [pathname, kind] as const),
  );
  kinds.set(store, byRoute);
  return byRoute;
}

/** Each store's documents, by their paths without a locale (`documentsOf`). */
const documents = new WeakMap<Store, ReadonlySet<string>>();

/**
 * The pages of the Pages Router the build wrote as a document for each locale (`/en/blog/[slug]`),
 * each by its path without one. No code answers such a page, and so nothing of the build has that
 * path for its name, where a page that is rendered has an entrypoint of it beside each locale's.
 */
export function documentsOf(store: Store): ReadonlySet<string> {
  const known = documents.get(store);
  if (known !== undefined) {
    return known;
  }
  const { config } = store.manifest;
  const named = `${config.basePath}/${config.i18n?.defaultLocale ?? ''}`;
  const bare = new Set(
    [...store.staticFiles.values()]
      .filter(({ pathname, blob }) => isPageFile(pathname, blob.contentType))
      .filter(({ pathname }) => pathname === named || pathname.startsWith(`${named}/`))
      .map(({ pathname }) => `${config.basePath}${pathname.slice(named.length)}` || '/')
      .filter((name) => !kindsOf(store).has(name)),
  );
  documents.set(store, bare);
  return bare;
}

/** A dynamic route `next build` wrote to match behind a locale, taken apart at the locale. */
interface BehindLocale {
  readonly route: Route;
  /** The base path, as the route's pattern spells it. */
  readonly base: string;
  /** The rest of the pattern, after the locale. */
  readonly rest: string;
  /** The rest of the destination, after the locale: the page, and the query that names its parameters. */
  readonly page: string;
}

/**
 * `route` taken apart at the locale; `undefined` for one written without: a data route, whose locale
 * is behind the build's id, and the route of a page's segments, which has none. From 16.4.6 the
 * base path is escaped in a pattern, and before then it is there as it is.
 */
function behindLocale(basePath: string, route: Route): BehindLocale | undefined {
  const { destination, sourceRegex } = route;
  const named = `${basePath}${LOCALE_REFERENCE}`;
  if (destination?.startsWith(`${named}/`) !== true) {
    return undefined;
  }
  const escaped = basePath.replaceAll(ESCAPED_IN_BASE, String.raw`\$&`);
  const base = [escaped, basePath].find((one) =>
    sourceRegex.startsWith(`^${one}${LOCALE_PATTERN}`),
  );
  return base === undefined
    ? undefined
    : {
        route,
        base,
        rest: sourceRegex.slice(`^${base}${LOCALE_PATTERN}`.length),
        page: destination.slice(named.length),
      };
}

/**
 * The route matched with a locale taken off the path, or on a path that has none, and named without:
 * the locale keeps the place of the group the build wrote for it, so a reference by place still names
 * what it named.
 */
function unlocalized(store: Store, { route, base, rest, page }: BehindLocale): Route {
  const { basePath, i18n } = store.manifest.config;
  const locales = (i18n?.locales ?? []).map((locale) => escapeRegex(locale)).join('|');
  const taken = `/(?<${LOCALE_GROUP}>${locales})(?=/|$)`;
  const none = `(?!/(?:${locales})(?:/|$))`;
  return {
    ...route,
    sourceRegex: `^${base}(?:${taken}|${none})${rest}`,
    destination: `${basePath}${page}`,
  };
}

/**
 * The route matched on the path as it is spelled. With the locale's group gone, its first, every
 * reference to a group by its place is moved down one: left as it was, 16.4's to a page's suffix
 * (`/api/[id]$3`) named a group past the last, which the router leaves in the destination, and no
 * build has a page of that name.
 */
function literal(store: Store, { route, base, rest, page }: BehindLocale): Route {
  return {
    ...route,
    sourceRegex: `^${base}${rest}`,
    destination: `${store.manifest.config.basePath}${page}`.replaceAll(
      POSITIONAL_REFERENCE,
      (reference: string, place: string) =>
        Number(place) > 1 ? `$${String(Number(place) - 1)}` : reference,
    ),
  };
}

/** Whether a route is the App Router's: by its entrypoint, or else as no page of any locale's. */
function isAppRoute(store: Store, { page }: BehindLocale): boolean {
  const { basePath, i18n } = store.manifest.config;
  const [path = ''] = page.split('?', 1);
  const name = path.replace(SUFFIX_REFERENCE, '');
  const kind = kindsOf(store).get(`${basePath}${name}`);
  return kind === undefined
    ? !store.pathnames.includes(`${basePath}/${i18n?.defaultLocale ?? ''}${name}`)
    : kind === 'app-page' || kind === 'app-route';
}

/** What a route begins with, which Next.js orders the routes by: a fixed segment, `[x]`, `[...x]`. */
type First = 'fixed' | 'dynamic' | 'catch-all';

function firstSegmentOf(page: string): First {
  if (!page.startsWith('/[')) {
    return 'fixed';
  }
  return page.startsWith('/[...') || page.startsWith('/[[...') ? 'catch-all' : 'dynamic';
}

/** What a route is matched on: a path without its locale, one as it is spelled, or a page's either way. */
type Matched = 'bare' | 'spelled' | 'page';

/**
 * The order the routes are tried in for a path whose locale is read either way: matched with the
 * locale off, as most middleware writes a path, unless that takes a parameter for what is left,
 * where a route of the locale's own (`app/[locale]/…`) goes first; and a route that takes the whole
 * path as it is spelled, after everything. The routes of the Pages Router are matched either way,
 * and are where they would be.
 *
 * It is a guess, and a wrong one for a route that begins with two parameters where the middleware
 * named neither as a locale (`/[owner]/[repo]`), and where one page is under `[locale]` and out of it.
 */
const EITHER_ORDER: readonly (readonly `${Matched} ${First}`[])[] = [
  ['bare fixed', 'page fixed'],
  ['spelled fixed', 'spelled dynamic', 'page dynamic'],
  ['bare dynamic'],
  ['bare catch-all', 'page catch-all'],
  ['spelled catch-all'],
];

interface Ranked {
  readonly route: Route;
  readonly rank: number;
}

/** What a route is matched as, one of the App Router's where the locale is read as `reading`. */
function readAs(store: Store, reading: AppReading, route: Route): readonly Ranked[] {
  const behind = behindLocale(store.manifest.config.basePath, route);
  if (behind === undefined) {
    return [{ route, rank: 0 }];
  }
  const first = firstSegmentOf(behind.page);
  const rankOf = (matched: Matched): number =>
    EITHER_ORDER.findIndex((tried) => tried.includes(`${matched} ${first}`));
  const bare = unlocalized(store, behind);
  if (!isAppRoute(store, behind)) {
    return [{ route: bare, rank: rankOf('page') }];
  }
  const inferred = { route: bare, rank: rankOf('bare') };
  const spelled = { route: literal(store, behind), rank: rankOf('spelled') };
  return {
    inferred: [inferred],
    spelled: [spelled],
    either: [inferred, spelled],
    none: [],
  }[reading];
}

/** Each store's dynamic routes, by how the App Router's are matched (`localizedRoutes`). */
const tables = new WeakMap<Store, Map<AppReading, RoutingRoute[]>>();

/**
 * The dynamic routes as the router is handed them, the App Router's matched as `reading` says: made
 * once, as they are the deployment's, the same for every request.
 */
export function localizedRoutes(store: Store, reading: AppReading): RoutingRoute[] {
  const known = tables.get(store) ?? new Map<AppReading, RoutingRoute[]>();
  tables.set(store, known);
  let routes = known.get(reading);
  if (routes === undefined) {
    const read = store.manifest.routing.dynamicRoutes.flatMap((route) =>
      readAs(store, reading, route),
    );
    const ordered = reading === 'either' ? read.toSorted((a, b) => a.rank - b.rank) : read;
    routes = routingRoutes(ordered.map(({ route }) => withDistinctGroups(route))).map((route) =>
      keepingParameters(route),
    );
    known.set(reading, routes);
  }
  return routes;
}
