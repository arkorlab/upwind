import {
  isRouteParameter,
  pageOfDataPathname,
  readsAsWritten,
  spelledPrefixOf,
  standsForClass,
} from '@stayingupwind/core/bundle';
import { isImageOptimizerName } from '@stayingupwind/core/images';
import {
  builtNameOf,
  encodedNameOf,
  isPageFile,
  readingsOfPath,
  type SpelledPrefix,
  spellsPrefixOf,
  urlSegmentOf,
  writtenNameOf,
} from '@stayingupwind/core/manifest';
import { RSC_CONTENT_TYPE } from '@stayingupwind/core/request';

import { kindsOf } from './locale-tables.ts';
import { redirects } from './routing-routes.ts';
import { type Store, unlocalizedRouteOf } from './store.ts';

/**
 * The names the build gave what it built, and the escaped spellings of a path that stand for them:
 * what the router is handed to resolve by name (`pathnamesFor`, in `routing.ts`), and how a
 * spelling it resolved to is taken back to its name (`resolvedOf`, `landedRoute`).
 *
 * Next.js's router matches a page's own name, and what a dynamic route's pattern writes out itself,
 * against the path as it is written, and decodes the values of the route's parameters alone. So the
 * path of a page is the one a URL gives it, with a value in it escaped in whatever way whoever wrote
 * it escaped it, and any other spelling is no page's: a rule of `next.config` for `/dashboard`, and a
 * middleware that compares the path with it, hold for no request of `/%64ashboard`, so neither may
 * the page answer one. A file is found by its path decoded whole, as Next.js's filesystem check finds
 * it (`getItem`, `server/lib/router-utils/filesystem.ts`).
 */

/** Any origin: a name is read as a URL's path, which is all a spelling is taken from. */
const SPELLING_BASE = 'https://names.invalid';
/** What `encodeURIComponent` leaves as it is and RFC 3986 escapes in a value. */
const SUB_DELIMITERS = /[!'()*]/gu;
const HEX = 16;
/** Escapes as the encoders write them, their hex in uppercase, from the first that holds a letter. */
const UPPERCASE_ESCAPES = /%(?:[A-F][\dA-F]|\d[A-F])(?:%[\dA-F]{2})*/gu;
/** A name every encoder leaves as it is, which no path spells in another way that names it. */
const PLAIN_NAME = /^[\w./~-]*$/u;
/** What `next build` escaped in a value to keep it one segment of a name (`escapePathDelimiters`). */
const BUILT_ESCAPE = /(%(?:25)?(?:2f|23|3f|5c))/iu;
/** What a page's payloads are named by behind the page's own name. */
const OUTPUT_SUFFIX = /\.(?:rsc|json)$/u;
/** What delimits a path or starts an escape, which a name may hold either as it is or escaped. */
const PATH_SYNTAX = /[#%?\\]/u;
/** What marks a segment an interception route takes over (`/feed/(..)photo/[id]`). */
const INTERCEPTION_MARKERS = /\/(?:\(\.{1,3}\))+/gu;

/** Each store's names, to look one up in (`namesOf`). */
const nameSets = new WeakMap<Store, ReadonlySet<string>>();

/** The names a store's router resolves exactly (`Store.pathnames`). */
export function namesOf(store: Store): ReadonlySet<string> {
  const names = nameSets.get(store) ?? new Set(store.pathnames);
  nameSets.set(store, names);
  return names;
}

/** Each store's router's prefix (`routerPrefix`). */
const routerPrefixes = new WeakMap<Store, SpelledPrefix | undefined>();

/**
 * What the store's router reads of a path as it is written (`spellsPrefixOf`), as a deploy writes
 * it into the manifest (`spelledPrefixOf`): the base path, and in an application with `i18n`, every
 * locale it routes, its domains' as well. A spelling that writes either escaped is no spelling of a
 * name behind it: Next.js finds no base path in front of `/b%61se/about`.
 */
function routerPrefix(store: Store): SpelledPrefix | undefined {
  if (!routerPrefixes.has(store)) {
    routerPrefixes.set(store, spelledPrefixOf(store.manifest));
  }
  return routerPrefixes.get(store);
}

/**
 * A name without the locale it leads with, as Next.js's filesystem check takes the locale off a path
 * before it asks for a page: an application with `i18n` names a Pages Router page's entrypoint
 * without one (`/docs/a/b`) and its prerenders with one (`/en/docs/a/b`).
 */
function unlocalized(store: Store, name: string): string {
  return unlocalizedRouteOf(store.manifest.config, name) ?? name;
}

/** Whether a name is a file of the build that is no prerender, by either spelling of the slash. */
function isFile(store: Store, name: string): boolean {
  const unslashed = store.slashSpellings.get(name) ?? name;
  return store.staticFiles.has(unslashed) && !store.prerendersByPathname.has(unslashed);
}

/** Whether a name is a file of the build that is no page: no prerender, and none written as a file. */
export function isPublicFile(store: Store, name: string): boolean {
  const file = store.staticFiles.get(store.slashSpellings.get(name) ?? name);
  return (
    file !== undefined && isFile(store, name) && !isPageFile(file.pathname, file.blob.contentType)
  );
}

/** A route, or a name of one, with nothing in front of a segment an interception route takes over. */
function unmarked(name: string): string {
  return name.replaceAll(INTERCEPTION_MARKERS, '/');
}

/**
 * Whether a name is a dynamic route's own — its template, `[slug]` and all, or a class of its pages
 * the build named (`/shop/t1/[item]` of `/shop/[team]/[item]`) — or that of a payload of one. It
 * names no page: a request whose path spells it asks for the page of that very value, which the
 * route's pattern takes, where it takes any. A page whose value holds a bracket (`/blog/[post3]`,
 * which `getStaticPaths` and `generateStaticParams` may name) is a name like any other, and so is one
 * whose value is spelled as its own placeholder, which shares the template's name (`/blog/[post]` of
 * `/blog/[post]`): the build says it is a page and not the class (`standsForClass`). So is a folder
 * whose name only holds one (`/foo[bar]`), and a file. A static export has no route to take a path,
 * and every name of it is a file's.
 */
export function namesClass(store: Store, name: string): boolean {
  const named = store.slashSpellings.get(name) ?? name;
  if (!named.includes('[') || !readsAsWritten(store.manifest) || isPublicFile(store, named)) {
    return false;
  }
  // The build says of no payload what it stands for: it is what its page is.
  const page = unmarked(named.replace(OUTPUT_SUFFIX, ''));
  const prerender = store.prerendersByPathname.get(named);
  return prerender === undefined
    ? page.split('/').some((segment) => isRouteParameter(segment))
    : standsForClass({ ...prerender, pathname: page, route: unmarked(prerender.route) });
}

/**
 * Which segments of a name, by their place, are values of its route's parameters. A page of its own
 * has none, nor has a page written as a file. A member's are where its route has a parameter, and
 * every segment from a catch-all on: behind the locale, which the route does not name, and which the
 * App Router puts in front of none of its own; and for a page's props, behind the build's id.
 */
function valuesOf(store: Store, name: string): (index: number) => boolean {
  const named = store.slashSpellings.get(name) ?? name;
  const prerender = store.prerendersByPathname.get(named);
  if (prerender === undefined) {
    return () => false;
  }
  const { config, buildId } = store.manifest;
  const page = pageOfDataPathname(buildId, config.basePath, named) ?? named;
  const kind = kindsOf(store).get(prerender.route);
  const bare = kind === 'app-page' || kind === 'app-route' ? page : unlocalized(store, page);
  const lead = named.split('/').length - bare.split('/').length;
  const route = unmarked(prerender.route).split('/');
  return (index) => isRouteParameter(route[Math.min(index - lead, route.length - 1)] ?? '');
}

/**
 * Whether a path writes what a payload's name ends in as it is, where `name` is a payload's: a page's
 * props (`.json`), or a prerender's Flight payload (`.rsc`). The router tells either by the path as it
 * is written, and `/blog/one%2Ersc` asks for the page of the value `one.rsc`.
 */
function writesSuffixOf(store: Store, pathname: string, name: string): boolean {
  const { config, buildId } = store.manifest;
  if (pageOfDataPathname(buildId, config.basePath, name) !== undefined) {
    return pathname.endsWith('.json');
  }
  const type = store.prerendersByPathname.get(name)?.body?.contentType ?? '';
  const isPayload = name.endsWith('.rsc') && type.startsWith(RSC_CONTENT_TYPE);
  return !isPayload || pathname.endsWith('.rsc');
}

/**
 * Whether a path asks for the page the build named `name`, each taken apart at its slashes: what the
 * page's route writes out itself, as a URL writes it (`writtenNameOf`) — `/caf%C3%A9` for `/café` — and
 * a parameter's value in whatever way it is escaped, an escaped slash inside its segment
 * (`builtNameOf`): `/docs/a%2fb` for `/docs/a%2Fb`, the member `a/b`.
 */
function asksFor(store: Store, pathname: string, name: string): boolean {
  const asked = pathname.split('/');
  const named = name.split('/');
  const isValue = valuesOf(store, name);
  return (
    asked.length === named.length &&
    writesSuffixOf(store, pathname, name) &&
    asked.every((segment, index) => {
      const read = isValue(index) ? builtNameOf(segment) : writtenNameOf(segment);
      return read === named[index];
    })
  );
}

/**
 * The file a path asks for as it is written, without the one slash it may end in, or decoded whole:
 * Next.js's filesystem check takes the slash off first, so a file is found behind one
 * (`/docs%2Frobots.txt/` is `/docs/robots.txt`), and behind an escaped one it is not.
 */
function fileAt(store: Store, pathname: string): string | undefined {
  const bare = withoutTrailingSlash(pathname);
  return [pathname, bare, decodedOnce(bare)].find(
    (name) => name !== undefined && store.staticFiles.has(name) && isPublicFile(store, name),
  );
}

/**
 * The name the build gave the prerender a page is answered from, by the name routing came to
 * (`page`) and the path it is answered at. Next.js names a prerendered member by its parameters' own
 * characters, escaping only a delimiter (`/sticks & stones`, `/記事`, `/a%2Fb` for the value `a/b`;
 * `build/static-paths/app.ts`), and a request carries them escaped (`/sticks%20%26%20stones`). What
 * routing found by name is that name. What a dynamic route took is a member of that route alone, by
 * its built name (`builtNameOf`), or else is left as it came: `/docs/%66ixed`, which `/docs/[slug]`
 * takes, is not the page `/docs/fixed` of its own.
 */
export function prerenderedName(store: Store, page: string, pathname: string): string {
  const prerenders = store.prerendersByPathname;
  if (!pathname.includes('%') || prerenders.has(pathname)) {
    return pathname;
  }
  if (!namesClass(store, page)) {
    return prerenders.has(page) ? page : pathname;
  }
  const built = builtNameOf(pathname);
  return built !== undefined &&
    prerenders.has(built) &&
    routeNamed(store, built) === routeNamed(store, page) &&
    writesSuffixOf(store, pathname, built)
    ? built
    : pathname;
}

/** The route a name is of, as the build names it: without a locale. */
function routeNamed(store: Store, name: string): string {
  const { route = name.replace(OUTPUT_SUFFIX, '') } = store.prerendersByPathname.get(name) ?? {};
  return unlocalized(store, route);
}

/**
 * The name the build gave a pathname a request spells escaped, where the router is handed names
 * alone (`routerPathnames`) and matches them as they are: `/sticks%20%26%20stones` is the build's
 * `/sticks & stones`. A file is found first (`fileAt`), then what the path names as it is, and then
 * the page it asks for (`asksFor`): `/docs/a%2fb` is `/docs/a%2Fb`, the member `a/b`; and it is no
 * page `/docs/a/b` of its own, nor is `/docs/%61/b`. A name found so is the spelling's only where it
 * writes the base path and the locale in front of the name as the router reads them, as written
 * (`routerPrefix`): Next.js finds no base path in front of `/b%61se/about`, and answers it 404.
 * `undefined` where the spelling names itself, or nothing. A path that writes a file's name
 * unescaped spells the file as well, once nothing is found by decoding it (`unescapedFileOf`).
 */
export function escapedNameOf(store: Store, pathname: string): string | undefined {
  const name = pathname.includes('%') ? decodedNameOf(store, pathname) : undefined;
  if (name === undefined) {
    return unescapedFileOf(store, pathname);
  }
  return spellsPrefixOf(routerPrefix(store), pathname, name) ? name : undefined;
}

/** The name `escapedNameOf` finds a pathname with an escape in it under, its prefix unasked. */
function decodedNameOf(store: Store, pathname: string): string | undefined {
  const names = namesOf(store);
  const { manifest } = store;
  if (!readsAsWritten(manifest)) {
    // A static export has no router: each page of it is a file, found decoded as a file server does.
    const file = readingsOfPath(pathname).find((name) => names.has(name));
    return file === pathname ? undefined : file;
  }
  const file = fileAt(store, pathname);
  if (file !== undefined) {
    return file === pathname ? undefined : file;
  }
  if (names.has(pathname)) {
    return undefined;
  }
  // A page of its own ahead of a member, where the path may ask for either.
  return [writtenNameOf(pathname), builtNameOf(pathname)].find((name) => {
    return (
      name !== undefined &&
      names.has(name) &&
      !namesClass(store, name) &&
      !isImageOptimizerName(manifest.config, name) &&
      asksFor(store, pathname, name)
    );
  });
}

/**
 * The file of `public/` whose name a pathname writes unescaped (`encodedNameOf`), as Next.js's
 * filesystem check finds one last: `/icon@2x.png` for the file `/icon%402x.png`. `undefined` where
 * the pathname is a name itself.
 */
function unescapedFileOf(store: Store, pathname: string): string | undefined {
  const names = namesOf(store);
  const prefix = routerPrefix(store);
  const name = encodedNameOf(pathname, prefix?.basePath);
  return name !== undefined &&
    names.has(name) &&
    !names.has(pathname) &&
    isPublicFile(store, name) &&
    spellsPrefixOf(prefix, pathname, name)
    ? name
    : undefined;
}

/**
 * The names of `public/`'s files written unescaped, those a path can write so — where a URL keeps
 * every character of one (`/icon@2x.png` for `/icon%402x.png`) — and `unescapedFileOf` takes back.
 */
function unescapedFileNames(store: Store): string[] {
  const basePath = routerPrefix(store)?.basePath ?? '';
  return store.pathnames.flatMap((name) => {
    if (!name.includes('%') || !isPublicFile(store, name)) {
      return [];
    }
    const base = name.startsWith(`${basePath}/`) ? basePath : '';
    const decoded = decodedOnce(name.slice(base.length));
    if (decoded === undefined) {
      return [];
    }
    const unescaped = `${base}${decoded}`;
    // Set as a path and not parsed as an address, which may name a host (`/\[1].png`).
    const url = new URL(SPELLING_BASE);
    url.pathname = unescaped;
    return url.pathname === unescaped && encodedNameOf(unescaped, basePath) === name
      ? [unescaped]
      : [];
  });
}

/** The router's names for each store, with their escaped spellings (`namesWithSpellings`). */
const spelledNames = new WeakMap<Store, string[]>();

/**
 * The store's names, and the spellings of each that a path is written in escaped (`spellingsOf`),
 * which is how a rewrite's destination names one (`/en/closed/hello%20world`, `/en/closed/100%25`) —
 * and each rewrite's path written out in full that spells one, as it is written
 * (`writtenDestinations`). A request that spells a name escaped brings its own spelling
 * (`pathnamesFor`); a rewrite rewrites to one, and the router took it for no name: the member a
 * rewrite named answered 404 where the same path asked for directly was served
 * (`param-matching-routing`). The store's own array where no name has another spelling.
 */
export function namesWithSpellings(store: Store): string[] {
  const known = spelledNames.get(store);
  if (known !== undefined) {
    return known;
  }
  const names = namesOf(store);
  const offered = new Set(names);
  const spellings = [
    ...store.pathnames.flatMap((name) => spellingsOf(store, name)),
    ...unescapedFileNames(store),
    // A rewrite's path written out in full is a spelling as it is written, whatever case its escapes
    // are in and whatever they escape of a value (`/docs/%e8%A8%98%E4%BA%8B`, `/docs/caf%65`), and no
    // encoder's spelling need be it.
    ...writtenDestinations(store).filter((path) => escapedNameOf(store, path) !== undefined),
  ];
  for (const spelling of spellings) {
    offered.add(spelling);
  }
  const all = offered.size === names.size ? store.pathnames : [...offered];
  spelledNames.set(store, all);
  return all;
}

/** `text` escaped as RFC 3986 escapes data: what `encodeURIComponent` leaves be as well. */
function strictlyEncoded(text: string): string {
  return encodeURIComponent(text).replaceAll(SUB_DELIMITERS, (character) => percentOf(character));
}

/** The ways a value is written into a path: as a URL writes it, and as each encoder escapes data. */
const VALUE_WRITERS = [urlSegmentOf, encodeURIComponent, strictlyEncoded];

/** A segment of a name that is a value, written by `write`, with what `next build` escaped as it is. */
function writtenValue(segment: string, write: (text: string) => string): string {
  return segment.includes('%')
    ? segment
        .split(BUILT_ESCAPE)
        .map((part, index) => (index % 2 === 1 ? part : write(part)))
        .join('')
    : write(segment);
}

/**
 * How `name` is written into a path, segment by segment, by each of the encoders (`VALUE_WRITERS`)
 * where it may be a value's: a file's, found by its path decoded whole, in any segment behind the
 * base path; and a page's, where a value of its route's parameters is (`valuesOf`), with anything its
 * route writes out itself as a URL writes it. Throws for a name no URL can spell, with a lone
 * surrogate in it.
 */
function writingsOf(store: Store, name: string): Set<string> {
  const isFileName = !readsAsWritten(store.manifest) || isPublicFile(store, name);
  const lead = store.manifest.config.basePath.split('/').length;
  const isValue = isFileName ? (index: number) => index >= lead : valuesOf(store, name);
  const segments = name.split('/');
  // What is no value is written alike by each of them, and written once.
  const fixed = segments.map((segment, index) =>
    isValue(index) ? undefined : urlSegmentOf(segment),
  );
  const written = (segment: string, write: (text: string) => string): string =>
    isFileName ? write(segment) : writtenValue(segment, write);
  return new Set(
    VALUE_WRITERS.map((write) =>
      segments.map((segment, index) => fixed[index] ?? written(segment, write)).join('/'),
    ),
  );
}

/**
 * Whether `spelling`, a writing of `name` (`writingsOf`), is read back as it (`escapedNameOf`). What
 * is written segment by segment reads back so, and a file's decoded whole: all that is asked of most
 * names, at the start of an isolate and of every one of them, is whether the spelling, or what a page
 * of its own would be read off it as, is a name itself, and whether it writes the base path and the
 * locale as the router reads them.
 */
function readsBackAs(store: Store, spelling: string, name: string): boolean {
  const names = namesOf(store);
  if (names.has(spelling)) {
    return false;
  }
  const written = writtenNameOf(spelling);
  return written === undefined ||
    PATH_SYNTAX.test(name) ||
    name.endsWith('/') ||
    (written !== name && names.has(written))
    ? escapedNameOf(store, spelling) === name
    : spellsPrefixOf(routerPrefix(store), spelling, name);
}

/**
 * The other spellings of `name` that the encoders write (`writingsOf`), each in uppercase hex, as
 * they write it, and in lowercase, which a destination may be written in as readily
 * (`/docs/%e8%a8%98%e4%ba%8b` for `/docs/記事`): the router compares the path it ended on with each
 * name as it is. Only one that is read back as the name (`readsBackAs`): an escape of a character
 * no encoder escapes (`%65` for `e`), or hex of mixed case, is none of these, and a destination
 * written so is offered as it is written.
 *
 * None for a class, which no path names (`namesClass`); for the image endpoints, which are the paths
 * the configuration spells, a URL's spelling already, and are classified by those alone
 * (`imageOptimizerNames`); or for a file of `public/` named with an escape: the adapter named it as a
 * URL spells it (`/foo%20bar.txt`), and nothing asks for that name escaped once more.
 */
function spellingsOf(store: Store, name: string): string[] {
  if (
    PLAIN_NAME.test(name) ||
    namesClass(store, name) ||
    isImageOptimizerName(store.manifest.config, name) ||
    (name.includes('%') && isPublicFile(store, name))
  ) {
    return [];
  }
  try {
    const written = writingsOf(store, name);
    const spellings = new Set(written);
    for (const spelling of written) {
      spellings.add(spelling.replaceAll(UPPERCASE_ESCAPES, (escapes) => escapes.toLowerCase()));
    }
    return [...spellings].filter((spelling) => readsBackAs(store, spelling, name));
  } catch {
    // A name no URL can spell — a lone surrogate in it — is offered as it is and nothing more.
    return [];
  }
}

/**
 * The path of each rewrite whose path is written out in full — on this origin, nothing of the request
 * put in it (`$1`, `$slug`) — where it holds an escape: as the router sets it on the URL it rewrites
 * (`applyDestination`), and so as it compares it with each name — a fragment included, which the
 * router sets in the path escaped (`%23`). A path a request's values are put in is spelled by the
 * request, and is offered the encoders' spellings alone (`spellingsOf`).
 */
function writtenDestinations(store: Store): string[] {
  const { routing } = store.manifest;
  const written: string[] = [];
  for (const table of [
    routing.beforeMiddleware,
    routing.beforeFiles,
    routing.afterFiles,
    routing.fallback,
  ]) {
    for (const route of table) {
      const { destination } = route;
      if (destination === undefined || !destination.startsWith('/') || redirects(route)) {
        continue;
      }
      // The path alone, as the router takes it: a request's values put in the query alone
      // (`?from=$slug`) leave the path as it is written.
      const [path = ''] = destination.split('?', 1);
      if (path.includes('%') && !path.includes('$')) {
        const url = new URL(SPELLING_BASE);
        url.pathname = path;
        written.push(url.pathname);
      }
    }
  }
  return written;
}

/** `path` decoded once, or `undefined` where an escape in it is no escape. */
function decodedOnce(path: string): string | undefined {
  try {
    return decodeURIComponent(path);
  } catch {
    return undefined;
  }
}

function percentOf(character: string): string {
  return `%${(character.codePointAt(0) ?? 0).toString(HEX).toUpperCase()}`;
}

function withoutTrailingSlash(pathname: string): string {
  return pathname.length > 1 && pathname.endsWith('/') ? pathname.slice(0, -1) : pathname;
}
