import type { ResolveRoutesResult } from '@next/routing';
import type { EntrypointKind, Route } from '@stayingupwind/core/bundle';
import { isImageOptimizerName } from '@stayingupwind/core/images';
import { hasPathPrefix } from '@stayingupwind/core/request';

import { escapeRegex } from './escape-regex.ts';
import type { RoutedAt } from './locale-paths.ts';
import { escapedNameOf, isPublicFile, nameOfEach } from './name-spellings.ts';
import { redirects } from './rewritten-path.ts';
import { LOCALE_GROUP, type Store } from './store.ts';

/**
 * What the router of an application with `i18n` is handed of the build, and how what it resolves is
 * read back.
 *
 * Next.js's own router routes every request behind a locale and takes the locale off again for what
 * has none: a file of `public/`, a page or a route handler of the App Router, an API route of the
 * Pages Router (`getItem` in `filesystem.ts`, `checkTrue` in `resolve-routes.ts`). `@next/routing`
 * compares the path, locale and all, with the names it is handed, and the build names those without
 * one: every App Router page of such an application answered 404, and so did every file and every API
 * route a rewrite led to. So each such name is handed over behind the locales Next.js finds it behind
 * as well, and what the router resolved is read back as the build named it, with the path as it is
 * without `i18n`. The rest of the runtime sees no difference.
 */

/**
 * How a path came by the locale in front of it, which says where Next.js looks for an App Router page
 * (`localePathWasInferred`, in `resolve-routes.ts`; since 16.5, which this follows for every version).
 */
type Standing =
  /** The router put it there: the page is looked for without it. */
  | 'inferred'
  /** The request, or a rewrite, names it: it is a segment of the page's own path (`/[lang]/about`). */
  | 'named'
  /**
   * Either, for all that can be told here. Next.js's middleware adapter puts the default locale in
   * front of a rewrite that names none, and says so to its own router alone
   * (`rewriteLocaleWasInferred`); and a rule may take the locale off the path, or not hold.
   */
  | 'either'
  /**
   * A middleware's rewrite left it out, and so does Next.js's own router, which looks everything but
   * a page of the Pages Router up as it is and renders that in the locale the request came in.
   */
  | 'none';

/** What of the build a name is, as far as a locale in front of it goes. */
type Owner =
  /** An App Router page or route handler, behind the default locale and only where it is inferred. */
  | 'app'
  /** An API route of the Pages Router, behind any locale. */
  | 'api'
  /** A file, behind a default locale whether named or not, and no other. */
  | 'file'
  /** A page of the Pages Router, which the build names behind each locale; or a path under `_next/`. */
  | 'pages';

/** What the router is handed of the build for one path. */
export interface NamesBehind {
  /** The names it resolves exactly. */
  readonly pathnames: string[];
  readonly dynamicRoutes: readonly Route[];
  /** The name one of them stands for, where it is a name with a locale in front of it. */
  readonly nameOf: (pathname: string) => string | undefined;
}

/** What of a store is read once, and what is handed over for each standing, made as it is needed. */
interface Known {
  readonly kinds: ReadonlyMap<string, EntrypointKind>;
  readonly ownerOf: (name: string) => Owner;
  /** Every spelling of a name (`nameOfEach`), and what the name is. */
  readonly spellings: readonly (readonly [spelling: string, owner: Owner])[];
  /** The patterns of the rewrites that hand on a path without the locale in front of it. */
  readonly unlocalizing: readonly RegExp[];
  readonly names: Map<Standing, NamesBehind>;
}

const knownOf = new WeakMap<Store, Known>();

/** What `next build` puts in front of a dynamic route's pattern, and of the page it leads to. */
const LOCALE_PATTERN = `[/]?(?<${LOCALE_GROUP}>[^/]{1,})`;
const LOCALE_DESTINATION = `/$${LOCALE_GROUP}`;
/** What the pattern of the route a page's props are asked for by has in it, and no page's own. */
const DATA_PATTERN = '/_next/data/';
/** And of a rule's source and destination, which says that it carries the locale on. */
const LOCALE_SOURCE = '/:nextInternalLocale(';
const LOCALE_CARRIED = '/$1';
/** A destination's reference to a group by its place. */
const POSITIONAL_REFERENCE = /\$(\d+)/gu;
const RSC_SUFFIX = '.rsc';
const NEXT_PREFIX = '/_next/';
const API_PREFIX = '/api';

type I18n = NonNullable<Store['manifest']['config']['i18n']>;

/** The locales a file is found behind: the application's default, and each domain's. */
function defaultLocales(i18n: I18n): ReadonlySet<string> {
  return new Set([
    i18n.defaultLocale,
    ...(i18n.domains ?? []).map((domain) => domain.defaultLocale),
  ]);
}

function ownersOf(
  store: Store,
  kinds: ReadonlyMap<string, EntrypointKind>,
): (name: string) => Owner {
  const { config } = store.manifest;
  return (name) => {
    const bare = store.slashSpellings.get(name) ?? name;
    if (bare.startsWith(`${config.basePath}${NEXT_PREFIX}`)) {
      return 'pages';
    }
    const kind = kinds.get(store.prerendersByPathname.get(bare)?.route ?? bare);
    if (kind === 'app-page' || kind === 'app-route') {
      return 'app';
    }
    if (kind === 'pages-api') {
      return 'api';
    }
    const isFile = isPublicFile(store, name) || isImageOptimizerName(config, name);
    return kind === undefined && isFile ? 'file' : 'pages';
  };
}

/** Whether a rewrite hands on the locale in front of the path it matched, as `next build` writes it. */
function carriesLocale(route: Route, basePath: string): boolean {
  return (
    route.source?.startsWith(`${basePath}${LOCALE_SOURCE}`) === true &&
    route.destination?.startsWith(`${basePath}${LOCALE_CARRIED}`) === true
  );
}

/**
 * The patterns of the rewrites whose destination is a path of its own, locale and all: a rule written
 * with `locale: false` may lead from `/page-of-old`, routed behind the default locale, to `/page`.
 */
function unlocalizingPatterns(store: Store): RegExp[] {
  const { config, routing } = store.manifest;
  return [...routing.beforeFiles, ...routing.afterFiles, ...routing.fallback].flatMap((route) => {
    const { destination, sourceRegex } = route;
    if (
      destination?.startsWith('/') !== true ||
      redirects(route) ||
      carriesLocale(route, config.basePath)
    ) {
      return [];
    }
    try {
      // eslint-disable-next-line security/detect-non-literal-regexp, require-unicode-regexp -- as the router compiles it
      return [new RegExp(sourceRegex, 'i')];
    } catch {
      return [];
    }
  });
}

function known(store: Store): Known {
  let made = knownOf.get(store);
  if (made === undefined) {
    const kinds = new Map(store.manifest.entrypoints.map((entry) => [entry.pathname, entry.kind]));
    const ownerOf = ownersOf(store, kinds);
    made = {
      kinds,
      ownerOf,
      spellings: [...nameOfEach(store)].map(([spelling, name]) => [spelling, ownerOf(name)]),
      unlocalizing: unlocalizingPatterns(store),
      names: new Map(),
    };
    knownOf.set(store, made);
  }
  return made;
}

/** A name behind a locale, and for the root, which an application may keep behind a slash, both. */
function pathsBehind(basePath: string, locale: string, name: string): readonly string[] {
  if (!hasPathPrefix(name, basePath)) {
    return [];
  }
  const front = `${basePath}/${locale}`;
  const rest = name.slice(basePath.length);
  return rest === '' || rest === '/' ? [front, `${front}/`] : [`${front}${rest}`];
}

/**
 * The dynamic route of an App Router page or handler as it matches a path that names its locale: the
 * locale is the first segment of the page's own path, and no group of the router's captures it.
 *
 * `next build` writes every dynamic route of an application with `i18n` to match behind a locale
 * (`build-complete.ts`). A destination's references to groups by their place, as 16.4 writes the one
 * to a page's `.rsc` or segment suffix (`/dyn/[id]$3`), are each moved down one: past the last group,
 * the router leaves the reference where it is, and `/dyn/[id]$3` is no page of the build's.
 */
function withoutLocaleGroup(route: Route): Route {
  const { destination, sourceRegex } = route;
  const at = sourceRegex.indexOf(LOCALE_PATTERN);
  if (at === -1 || destination === undefined) {
    return route;
  }
  return {
    ...route,
    sourceRegex: `${sourceRegex.slice(0, at)}${sourceRegex.slice(at + LOCALE_PATTERN.length)}`,
    destination: destination
      .replace(LOCALE_DESTINATION, '')
      .replaceAll(POSITIONAL_REFERENCE, (reference: string, place: string) =>
        Number(place) > 1 ? `$${String(Number(place) - 1)}` : reference,
      ),
  };
}

/**
 * Whether a dynamic route leads to a page or a handler of the App Router: to an entrypoint of one,
 * or to a class of its members the build keeps a shell for (`/en/docs/[[...slug]]`), which is no
 * entrypoint. Nor is a page the Pages Router wrote out at build, whose file is named behind each
 * locale, or the props of one, whose route no page is asked for by: taken for one of these, neither
 * is found behind a locale.
 */
function isAppRoute(store: Store, i18n: I18n, route: Route): boolean {
  if (route.sourceRegex.includes(DATA_PATTERN)) {
    return false;
  }
  const { kinds } = known(store);
  const { basePath } = store.manifest.config;
  const { source = '' } = route;
  const page = source.endsWith(RSC_SUFFIX) ? source.slice(0, -RSC_SUFFIX.length) : source;
  const behind = `${basePath}/${i18n.defaultLocale}${page}`;
  const kind = kinds.get(`${basePath}${page}`) ?? kinds.get(behind);
  return kind !== 'pages' && kind !== 'pages-api' && !store.staticFiles.has(behind);
}

/** The dynamic routes for a path of one standing. */
function dynamicRoutesFor(store: Store, i18n: I18n, standing: Standing): readonly Route[] {
  const { dynamicRoutes } = store;
  if (standing === 'inferred' || standing === 'none') {
    return dynamicRoutes;
  }
  const own = new Map(
    dynamicRoutes
      .filter((route) => isAppRoute(store, i18n, route))
      .map((route) => [route, withoutLocaleGroup(route)]),
  );
  return standing === 'named'
    ? dynamicRoutes.map((route) => own.get(route) ?? route)
    : [...dynamicRoutes, ...own.values()];
}

/** The locales Next.js finds each kind of what the build names behind, for a path of one standing. */
function localesOf(i18n: I18n, standing: Standing): Readonly<Record<Owner, readonly string[]>> {
  const { defaultLocale, locales } = i18n;
  if (standing === 'none') {
    return { api: locales, app: locales, file: locales, pages: [] };
  }
  return {
    api: locales,
    app: standing === 'named' ? [] : [defaultLocale],
    file: [...defaultLocales(i18n)],
    pages: [],
  };
}

/** The names for a path of one standing, each behind every locale Next.js finds it behind there. */
function madeFor(store: Store, i18n: I18n, standing: Standing): NamesBehind {
  const { basePath } = store.manifest.config;
  const locales = localesOf(i18n, standing);
  // The locale in front of a path that names none is the router's, and a name that begins with one of
  // its own is another path's: `/about` is no request for `/en/about`, a member of `/[lang]/about`.
  const isInferred = standing === 'inferred' || standing === 'none';
  const isAnothers = (name: string, owner: Owner): boolean => {
    const [, lead = ''] = name.slice(basePath.length).split('/', 2);
    return isInferred && (owner === 'app' || owner === 'file') && locales[owner].includes(lead);
  };
  const { spellings } = known(store);
  const pathnames = new Set<string>();
  const behind = new Map<string, string>();
  for (const [name, owner] of spellings) {
    if (!isAnothers(name, owner)) pathnames.add(name);
    const paths = locales[owner].flatMap((locale) => pathsBehind(basePath, locale, name));
    for (const path of paths) behind.set(path, name);
  }
  for (const path of behind.keys()) pathnames.add(path);
  return {
    pathnames: [...pathnames],
    dynamicRoutes: dynamicRoutesFor(store, i18n, standing),
    nameOf: (pathname) => behind.get(pathname),
  };
}

/** Where a request is, for what the router is handed of the build (`namesFor`). */
export interface Named {
  /** The path the client asked for (`checkLocaleApi`). */
  readonly asked: string;
  /** The path routing is asked for, or goes on at past a middleware's rewrite. */
  readonly pathname: string;
  /** Whether a middleware rewrote the request to it. */
  readonly rewritten: boolean;
}

function standingOf(store: Store, at: RoutedAt, rewritten: boolean): Standing {
  if (!at.inferred) {
    return rewritten && at.isDefault ? 'either' : 'named';
  }
  if (rewritten) {
    return 'none';
  }
  return known(store).unlocalizing.some((pattern) => pattern.test(at.url.pathname))
    ? 'either'
    : 'inferred';
}

/**
 * The names with none for the path itself, for a request that asks for an API route behind a locale:
 * Next.js finds nothing there, whatever the build has (`checkLocaleApi`). A rewrite from there to
 * another path is found as any other is.
 */
function withoutItself(names: NamesBehind, pathname: string): NamesBehind {
  const itself = escapeRegex(pathname);
  return {
    ...names,
    pathnames: names.pathnames.filter((name) => name !== pathname),
    dynamicRoutes: names.dynamicRoutes.map((route) => {
      return {
        ...route,
        sourceRegex: route.sourceRegex.replace(/^\^/u, () => `^(?!${itself}$)`),
      };
    }),
  };
}

/** The names, and the path itself where it spells one of them otherwise (`pathnamesFor`). */
function withItself(store: Store, names: NamesBehind, at: RoutedAt): NamesBehind {
  const { basePath } = store.manifest.config;
  const { locale, url } = at;
  const { pathname } = url;
  if (names.nameOf(pathname) !== undefined) {
    return names;
  }
  const spelled = escapedNameOf(store, pathname);
  if (spelled !== undefined && names.pathnames.includes(spelled)) {
    return names.pathnames.includes(pathname)
      ? names
      : { ...names, pathnames: [...names.pathnames, pathname] };
  }
  if (locale === undefined) {
    return names;
  }
  const front = `${basePath}/${locale}`;
  const bare = `${basePath}${pathname.slice(front.length)}`;
  const name = hasPathPrefix(pathname, front) ? escapedNameOf(store, bare) : undefined;
  return name === undefined || names.nameOf(`${front}${name.slice(basePath.length)}`) === undefined
    ? names
    : {
        ...names,
        pathnames: [...names.pathnames, pathname],
        nameOf: (path) => (path === pathname ? bare : names.nameOf(path)),
      };
}

/** What the router is handed of the build for a request routed at `at`. */
export function namesFor(store: Store, i18n: I18n, at: RoutedAt, named: Named): NamesBehind {
  const { basePath } = store.manifest.config;
  const { names: made } = known(store);
  const standing = standingOf(store, at, named.rewritten);
  let names = made.get(standing);
  if (names === undefined) {
    names = madeFor(store, i18n, standing);
    made.set(standing, names);
  }
  const { inferred, locale, url } = at;
  const isLocaleApi =
    !inferred &&
    locale !== undefined &&
    named.asked === named.pathname &&
    hasPathPrefix(url.pathname, `${basePath}/${locale}${API_PREFIX}`);
  return isLocaleApi ? withoutItself(names, url.pathname) : withItself(store, names, at);
}

/** `pathname` without the locale it begins with, under the base path; the root is the root. */
function withoutLocale(basePath: string, pathname: string): string {
  const rest = pathname.slice(basePath.length);
  const end = rest.indexOf('/', 1);
  const bare = end === -1 ? '' : rest.slice(end);
  return bare === '' || bare === '/' ? basePath || '/' : `${basePath}${bare}`;
}

/**
 * What the router resolved, as the build names it, with the path it ended on as it is without
 * `i18n`: the one the client asked for (`pathname`) where nothing rewrote it, and otherwise the one
 * it was rewritten to without the locale the router put in front of it. A page of the Pages Router,
 * and an App Router page whose own path the locale is a segment of, are as the router has them.
 */
export function readBack(
  store: Store,
  names: NamesBehind,
  at: RoutedAt & { readonly pathname: string },
  routed: ResolveRoutesResult,
): ResolveRoutesResult {
  const { invocationTarget, resolvedPathname, routeMatches } = routed;
  if (invocationTarget === undefined || resolvedPathname === undefined) {
    return routed;
  }
  const name = names.nameOf(resolvedPathname);
  const isBehind =
    name !== undefined ||
    (routeMatches?.[LOCALE_GROUP] !== undefined &&
      known(store).ownerOf(resolvedPathname) !== 'pages');
  if (!isBehind) {
    return routed;
  }
  const pathname =
    at.inferred && invocationTarget.pathname === at.url.pathname
      ? at.pathname
      : withoutLocale(store.manifest.config.basePath, invocationTarget.pathname);
  return {
    ...routed,
    resolvedPathname: name ?? resolvedPathname,
    invocationTarget: { ...invocationTarget, pathname },
  };
}
