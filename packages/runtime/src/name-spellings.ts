import {
  isRouteParameter,
  pageOfDataPathname,
  spelledPrefixOf,
  standsForClass,
} from '@stayingupwind/core/bundle';
import { isImageOptimizerName } from '@stayingupwind/core/images';
import {
  builtNameOf,
  encodedNameOf,
  isPageFile,
  isPagePath,
  namesNoFile,
  pagePathOf,
  type SpelledPrefix,
  spellsPrefixOf,
} from '@stayingupwind/core/manifest';
import { RSC_CONTENT_TYPE } from '@stayingupwind/core/request';

import { redirects } from './routing-routes.ts';
import type { Store } from './store.ts';

/**
 * The names the build gave what it built, and the escaped spellings of a path that stand for them:
 * what the router is handed to resolve by name (`pathnamesFor`, in `routing.ts`), and how a
 * spelling it resolved to is taken back to its name (`resolvedOf`, `landedRoute`).
 */

/** Any origin: a name is read as a URL's path, which is all a spelling is taken from. */
const SPELLING_BASE = 'https://names.invalid';
/** What `encodeURIComponent` leaves as it is and RFC 3986 escapes in a value. */
const SUB_DELIMITERS = /[!'()*]/gu;
const HEX = 16;
/** An escape as the encoders write one: its hex in uppercase. */
const UPPERCASE_ESCAPE = /%[0-9A-F]{2}/gu;
/** What a page's payloads are named by behind the page's own name. */
const OUTPUT_SUFFIX = /\.(?:rsc|json)$/u;
/** What marks a segment an interception route takes over (`/feed/(..)photo/[id]`). */
const INTERCEPTION_MARKERS = /\/(?:\(\.{1,3}\))+/gu;

/** Each store's names, to look one up in (`namesOf`). */
const nameSets = new WeakMap<Store, ReadonlySet<string>>();

/** The names a store's router resolves exactly (`Store.pathnames`). */
export function namesOf(store: Store): ReadonlySet<string> {
  let names = nameSets.get(store);
  if (names === undefined) {
    names = new Set(store.pathnames);
    nameSets.set(store, names);
  }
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
 * Whether a page's name leads with a locale, one of a domain's among them (`spelledPrefixOf`): an
 * application with `i18n` names a Pages Router page's route without one (`/docs/[slug]`) and its
 * prerenders with one (`/en/docs/a`).
 */
function isLocalized(store: Store, page: string): boolean {
  const prefix = routerPrefix(store);
  const lead = page.slice(prefix?.basePath.length ?? 0).split('/', 2)[1];
  return lead !== undefined && prefix?.locales?.includes(lead) === true;
}

/** Whether a name is a file of the build that is no prerender, by either spelling of the slash. */
function isFile(store: Store, name: string): boolean {
  const unslashed = store.slashSpellings.get(name) ?? name;
  return store.staticFiles.has(unslashed) && !store.prerendersByPathname.has(unslashed);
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
  if (
    !named.includes('[') ||
    store.manifest.entrypoints.length === 0 ||
    isPublicFile(store, named)
  ) {
    return false;
  }
  // The build says of no payload what it stands for: it is what its page is.
  const page = unmarked(named.replace(OUTPUT_SUFFIX, ''));
  const prerender = store.prerendersByPathname.get(named);
  return prerender === undefined
    ? page.split('/').some((segment) => isRouteParameter(segment))
    : standsForClass({ ...prerender, pathname: page, route: unmarked(prerender.route) });
}

/** A segment of a route that takes the rest of a path. */
const CATCH_ALL = /^\[{1,2}\.{3}/u;

/** How many segments a path has, with the empty one ahead of its first slash; the root's is that. */
function depthOf(pathname: string): number {
  return pathname === '/' ? 1 : pathname.split('/').length;
}

/**
 * Which segments of a member's name hold a value of its route's parameters, by their place in the
 * name. A name leads with what its route does not say — a locale, and ahead of a page's data the
 * path data is asked for under (`/_next/data/<build>/en/blog/a.json` of `/blog/[slug]`) — and past
 * a catch-all every segment is the catch-all's. None for a name of no dynamic route's: a page of its
 * own, whose prerenders are of that page (`Prerender.route`).
 */
function valuedSegments(store: Store, name: string): (at: number) => boolean {
  const { buildId, config } = store.manifest;
  const bare = store.slashSpellings.get(name) ?? name;
  const route = store.prerendersByPathname.get(bare)?.route;
  if (route === undefined || !isTemplate(route)) {
    return () => false;
  }
  const template = route.split('/');
  const rest = template.findIndex((segment) => CATCH_ALL.test(segment));
  const page = pageOfDataPathname(buildId, config.basePath, bare) ?? bare;
  const ahead = depthOf(bare) - depthOf(page) + (isLocalized(store, page) ? 1 : 0);
  return (at) => {
    const own = at - ahead;
    return own > 0 && ((rest !== -1 && own >= rest) || template[own]?.includes('[') === true);
  };
}

/**
 * Whether a path writes what a payload's name ends in as it is, where `name` is a payload's: a page's
 * props (`.json`), or a prerender's Flight payload (`.rsc`). Next.js tells either by the path as it is
 * written, and `/blog/one%2Ersc` asks for the page of the value `one.rsc`.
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
 * Whether a path writes a member's name as the route the member is of takes it: a segment that
 * holds a value of the route's in any spelling, and every other one, which the route's pattern spells
 * out, as a URL writes it. `/docs/h%65llo` is the member `/docs/hello` of `/docs/[slug]`, and
 * `/d%6Fcs/hello` is not.
 */
function spellsMember(store: Store, pathname: string, name: string): boolean {
  if (builtNameOf(pathname) !== name || !writesSuffixOf(store, pathname, name)) {
    return false;
  }
  const valued = valuedSegments(store, name);
  const written = pathname.split('/');
  return name.split('/').every((segment, at) => {
    const asked = written[at] ?? '';
    return valued(at) || asked === segment || isPagePath(`/${asked}`, `/${segment}`);
  });
}

/**
 * What a path may name a file as: itself and itself decoded, each also without the one slash it may
 * end in. Next.js takes the slash off before it decodes the path: an escaped one is the name's own.
 */
function fileReadings(pathname: string): string[] {
  return [pathname, withoutTrailingSlash(pathname)].flatMap((name) => {
    const decoded = decodedOnce(name);
    return decoded === undefined ? [name] : [name, decoded];
  });
}

/**
 * Whether a path asks for what the build named `name`, as Next.js's router finds it. A file, by any
 * spelling that decodes to its name, with or without a slash after it: the filesystem check looks
 * one up decoded as well (`getItem`, `server/lib/router-utils/filesystem.ts`). A page of its own, by
 * the one path a URL writes its name as (`isPagePath`): the same check knows a page by the path as it
 * came, and answers another spelling of it 404. And a member of a dynamic route, whose parameters
 * the route decodes, by its built name (`builtNameOf`), an escaped slash kept inside its segment
 * (`spellsMember`). Each only where the path writes the base path and the locale in front of the
 * name as the router reads them, as written (`routerPrefix`): Next.js finds no base path in front of
 * `/b%61se/about`. The edge finds a page the same (`pageKeyOf`).
 */
function asksFor(store: Store, pathname: string, name: string): boolean {
  if (pathname === name) {
    return true;
  }
  if (!spellsPrefixOf(routerPrefix(store), pathname, name)) {
    return false;
  }
  // Every page of a static export is a file, which a file server finds decoded.
  if (store.manifest.entrypoints.length === 0 || isPublicFile(store, name)) {
    return fileReadings(pathname).includes(name);
  }
  return isPagePath(pathname, name) || spellsMember(store, pathname, name);
}

/**
 * The name the build gave the prerender a pathname asks for. Next.js names a prerendered member by
 * its parameters' own characters, escaping only a delimiter (`/sticks & stones`, `/記事`,
 * `/a%2Fb` for the value `a/b`; `build/static-paths/app.ts`), and a request carries them escaped
 * (`/sticks%20%26%20stones`). A pathname that names a prerender as it came, or has nothing to
 * decode, is its own name; and otherwise the name of the prerender it asks for (`asksFor`), or its
 * own where it asks for none: `/docs/%68ello`, a member of `/docs/[slug]` beside a page at
 * `/docs/hello`, is not that page's.
 */
export function prerenderedName(store: Store, pathname: string): string {
  const prerenders = store.prerendersByPathname;
  if (!pathname.includes('%') || prerenders.has(pathname)) {
    return pathname;
  }
  return namedBy(store, pathname, (name) => prerenders.has(name)) ?? pathname;
}

/** The name among the build's (`has`) a path that is none asks for, decoded whole or as a member. */
function namedBy(
  store: Store,
  pathname: string,
  has: (name: string) => boolean,
): string | undefined {
  return [decodedOnce(pathname), builtNameOf(pathname)].find(
    (name) => name !== undefined && has(name) && asksFor(store, pathname, name),
  );
}

/**
 * The name the build gave a pathname a request spells escaped, where the router is handed names
 * alone (`routerPathnames`) and matches them as they are: `/sticks%20%26%20stones` is the build's
 * `/sticks & stones`. A file first, by the path as it came and then decoded, as Next.js's filesystem
 * check looks for one ahead of any page (`getItem`); then the path itself where it is a name; and
 * then what it asks for (`asksFor`), a page of its own ahead of a member: `/docs/a%2fb` is
 * `/docs/a%2Fb`, the member `a/b`, and never the page `/docs/a/b`. `undefined` where the spelling
 * names itself, or nothing. A path that writes a file's name unescaped spells the file as well, once
 * nothing is found by decoding it (`unescapedFileOf`), and so does one with a slash after the name
 * (`slashedNameOf`).
 */
export function escapedNameOf(store: Store, pathname: string): string | undefined {
  const decoded = pathname.includes('%') ? decodedNameOf(store, pathname) : undefined;
  return decoded ?? unescapedFileOf(store, pathname) ?? slashedNameOf(store, pathname);
}

/** Whether a path is a name with an extension, and a slash after it. */
function isSlashedFileName(pathname: string): boolean {
  const bare = withoutTrailingSlash(pathname);
  return bare !== pathname && !bare.endsWith('/') && !namesNoFile(bare);
}

/**
 * What a pathname names by a name with an extension and a slash after it, `/hello.txt/` for the file
 * `/hello.txt`: Next.js's filesystem check takes one slash off whatever it looks for (`getItem`), and
 * the router is handed that spelling of the other names alone (`slashSpellings`). Only where a request
 * reaches routing with one: in an application that keeps its pages behind a slash, or has no redirect
 * take one off. The edge finds each the same (`slashedFileKey`, `pageKeyOf`), and with it the gate a
 * page is behind.
 */
function slashedNameOf(store: Store, pathname: string): string | undefined {
  const { skipTrailingSlashRedirect, trailingSlash } = store.manifest.config;
  if (!(trailingSlash || skipTrailingSlashRedirect) || !isSlashedFileName(pathname)) {
    return undefined;
  }
  const name = withoutTrailingSlash(pathname);
  return namesOf(store).has(name) && !namesClass(store, name) ? name : escapedNameOf(store, name);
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
    spellsPrefixOf(prefix, pathname, name) &&
    names.has(name) &&
    !names.has(pathname) &&
    isPublicFile(store, name)
    ? name
    : undefined;
}

/** Whether a name is a file of the build that is no page: no prerender, and none written as a file. */
export function isPublicFile(store: Store, name: string): boolean {
  const file = store.staticFiles.get(store.slashSpellings.get(name) ?? name);
  return (
    file !== undefined && isFile(store, name) && !isPageFile(file.pathname, file.blob.contentType)
  );
}

/**
 * The name `escapedNameOf` finds a pathname with an escape in it under. None of a class, which no path
 * names (`namesClass`): `/blog/%5Bslug%5D` asks for the page of the value `[slug]`, which the route's
 * pattern takes. Handed that spelling as a name, the router found the class by it and took no value
 * off the path, and the page was answered 404 (`butForOwnName`).
 */
function decodedNameOf(store: Store, pathname: string): string | undefined {
  const names = namesOf(store);
  const file = fileReadings(pathname).find(
    (name) => isPublicFile(store, name) && names.has(name) && asksFor(store, pathname, name),
  );
  if (file !== undefined) {
    return file === pathname ? undefined : file;
  }
  return names.has(pathname)
    ? undefined
    : namedBy(store, pathname, (name) => names.has(name) && !namesClass(store, name));
}

/** What the build named, by kind: the names a file of `public/` is told apart from (`isEscapedFile`). */
interface Named {
  readonly entrypoints: ReadonlySet<string>;
  readonly prerenders: ReadonlyMap<string, unknown>;
  readonly files: ReadonlyMap<string, unknown>;
}

/**
 * The names of `public/`'s files written unescaped, those a path can write so — where a URL keeps
 * every character of one (`/icon@2x.png` for `/icon%402x.png`) — and `unescapedFileOf` takes back:
 * each to the name it spells.
 */
function unescapedFileNames(
  store: Store,
  entrypoints: ReadonlySet<string>,
): (readonly [spelling: string, name: string])[] {
  const basePath = routerPrefix(store)?.basePath ?? '';
  const names: (readonly [string, string])[] = [];
  for (const name of store.pathnames) {
    const base = name.startsWith(`${basePath}/`) ? basePath : '';
    const decoded = name.includes('%') ? decodedOnce(name.slice(base.length)) : undefined;
    if (decoded === undefined) {
      continue;
    }
    const unescaped = `${base}${decoded}`;
    // Set as a path and not parsed as an address, which may name a host (`/\[1].png`).
    const url = new URL(SPELLING_BASE);
    url.pathname = unescaped;
    if (
      url.pathname === unescaped &&
      encodedNameOf(unescaped, basePath) === name &&
      !entrypoints.has(withoutTrailingSlash(name)) &&
      isPublicFile(store, name)
    ) {
      names.push([unescaped, name]);
    }
  }
  return names;
}

/** The router's names for each store, with their escaped spellings (`namesWithSpellings`). */
const spelledNames = new WeakMap<Store, string[]>();

/**
 * The store's names, each with the spellings of it that a path is written in escaped: what
 * a URL makes of a name with a character a path cannot carry as it is, and the name with each
 * segment escaped, which is how a rewrite's destination names one (`/en/closed/hello%20world`,
 * `/en/closed/100%25`) — and each rewrite's path written out in full that spells one, as it is
 * written (`writtenDestinations`). A request that spells a name escaped brings its own spelling
 * (`pathnamesFor`); a rewrite rewrites to one, and the router took it for no name: the member a
 * rewrite named answered 404 where the same path asked for directly was served
 * (`param-matching-routing`). The store's own array where no name has another spelling.
 */
export function namesWithSpellings(store: Store): string[] {
  const known = spelledNames.get(store);
  if (known !== undefined) {
    return known;
  }
  const spelled = [...nameOfEach(store)];
  const names = spelled.every(([spelling, name]) => spelling === name)
    ? store.pathnames
    : spelled.map(([spelling]) => spelling);
  spelledNames.set(store, names);
  return names;
}

/** Each of the router's names and their escaped spellings (`namesWithSpellings`), to the name it spells. */
export function nameOfEach(store: Store): ReadonlyMap<string, string> {
  const offered = new Map(store.pathnames.map((name) => [name, name] as const));
  const entrypoints = new Set(store.manifest.entrypoints.map((entry) => entry.pathname));
  const named = { entrypoints, prerenders: store.prerendersByPathname, files: store.staticFiles };
  // The image endpoints are the paths the configuration spells, a URL's spelling already; they are
  // classified by those spellings alone (`imageOptimizerNames`), and an escape of one names nothing.
  const { config } = store.manifest;
  const spelled = new Set<string>();
  const offer = (spelling: string, name: string): void => {
    if (!offered.has(spelling)) offered.set(spelling, name);
  };
  for (const name of store.pathnames) {
    // No path names a class. A file of `public/` is named as a URL spells it already
    // (`/foo%20bar.txt`), and an escape of that spelling (`/foo%2520bar.txt`) is the file's name
    // escaped twice, which names no file.
    if (
      isImageOptimizerName(config, name) ||
      namesClass(store, name) ||
      isEscapedFile(named, name)
    ) {
      continue;
    }
    spelled.add(name);
    for (const spelling of spellingsOf(store, name)) {
      offer(spelling, name);
    }
  }
  for (const [spelling, name] of unescapedFileNames(store, entrypoints)) {
    offer(spelling, name);
  }
  // A rewrite's path written out in full is a spelling as it is written, whatever case its escapes
  // are in and whatever they escape (`/docs/%e8%A8%98%E4%BA%8B`, `/docs/caf%65`), and no encoder's
  // spelling need be it: one that names a name spelled above, as Next.js finds it
  // (`escapedNameOf`), is offered as it stands — `/docs/a%2fb` for the member `/docs/a%2Fb`,
  // never for the member `/docs/a/b` of another route.
  for (const path of writtenDestinations(store)) {
    const name = escapedNameOf(store, path);
    if (name !== undefined && spelled.has(name)) {
      offer(path, name);
    }
  }
  return offered;
}

/** What a URL writes as it is, and no encoder escapes: a name of these alone is spelled one way. */
const UNRESERVED = /^[\w./~-]*$/u;

/** The ways a value is written into a path: as a URL writes it, and as each encoder escapes data. */
function encodingsOf(segment: string, asUrl: string): string[] {
  const escaped = encodeURIComponent(segment);
  return [asUrl, escaped, escaped.replaceAll(SUB_DELIMITERS, (character) => percentOf(character))];
}

/** Each way of writing a segment with its hex in uppercase, as the encoders write it, and in lowercase. */
function inEitherCase(ways: readonly string[]): string[] {
  const lowered = ways.map((way) =>
    way.replaceAll(UPPERCASE_ESCAPE, (escape) => escape.toLowerCase()),
  );
  return [...ways, ...lowered];
}

/**
 * The other spellings a name is resolved by (`asksFor`): of a page of its own, the path a URL writes
 * its name as. Of a member or a file, each segment a request may spell otherwise as a URL writes it,
 * as `encodeURIComponent` does, and as RFC 3986 escapes data — `!`, `'`, `(`, `)` and `*` as well,
 * which that leaves be (`/docs/rock%27n` for `/docs/rock'n`). Each in uppercase hex, as the encoders
 * write it, and in lowercase, which a request that a rewrite takes a value from may write as readily
 * (`/docs/%e8%a8%98%e4%ba%8b` for `/docs/記事`): the router compares the path it ended on with each
 * name as it is. An escape of a character no encoder escapes (`%65` for `e`), or hex of mixed case,
 * is none of these; a destination written so is offered as it is written. Nor is one that writes the
 * base path otherwise than the router reads it (`routerPrefix`): a base path past ASCII in small
 * letters (`/%e6%96%87…` for `/文書`) is no spelling of a name under it, and the router, handed none,
 * answers it 404, as Next.js does.
 */
function spellingsOf(store: Store, name: string): string[] {
  if (UNRESERVED.test(name)) {
    return [];
  }
  const asUrl = pagePathOf(name);
  const segments = name.split('/');
  const written = asUrl.split('/');
  if (written.length !== segments.length) {
    // A URL resolves a segment of it away (`..`): no path a request asks by names it.
    return [];
  }
  const file = isPublicFile(store, name);
  const valued = file ? (at: number) => at > 0 : valuedSegments(store, name);
  const lead = store.manifest.config.basePath.split('/').length;
  let encodings: string[][];
  try {
    encodings = segments.map((segment, at) => {
      const own = written[at] ?? '';
      if (at < lead) {
        return [own];
      }
      return inEitherCase(valued(at) ? encodingsOf(segment, own) : [own, own, own]);
    });
  } catch {
    // A name no URL can spell — a lone surrogate in it — is offered as it is and nothing more.
    return [];
  }
  const ways = Math.max(...encodings.map((each) => each.length));
  const spellings = Array.from({ length: ways }, (_, way) =>
    encodings.map((each) => each[way] ?? each[0]).join('/'),
  );
  return [...new Set(spellings)].filter(
    (spelling) => spelling !== name && asksFor(store, spelling, name),
  );
}

/**
 * The path of each rewrite whose path is written out in full — on this origin, nothing of the request
 * put in it (`$1`, `$slug`) — where it holds an escape, or a slash after a name with an extension: as
 * the router sets it on the URL it rewrites (`applyDestination`), and so as it compares it with each
 * name — a fragment included, which the router sets in the path escaped (`%23`). A path a request's
 * values are put in is spelled by the request, and is offered the encoders' spellings alone
 * (`spellingsOf`).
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
      if ((path.includes('%') || isSlashedFileName(path)) && !path.includes('$')) {
        const url = new URL(SPELLING_BASE);
        url.pathname = path;
        written.push(url.pathname);
      }
    }
  }
  return written;
}

/** `path` decoded once, or `undefined` where an escape in it is no escape. */
export function decodedOnce(path: string): string | undefined {
  try {
    return decodeURIComponent(path);
  } catch {
    return undefined;
  }
}

function percentOf(character: string): string {
  return `%${(character.codePointAt(0) ?? 0).toString(HEX).toUpperCase()}`;
}

/**
 * A file of `public/`, named as a URL spells it, whose name is a spelling of another: a static file
 * no page or prerender is named after, and whose name is exactly what the adapter names such a file
 * — each segment of the file's own name escaped (`encodeURIComponent`), which turns no unreserved
 * character into an escape. A page the build wrote as a file is named by its own characters, a
 * literal escape among them (`/docs/%41`, which no file of `public/` is named), and keeps its
 * spellings, in an export with no entrypoint to say so too.
 */
function isEscapedFile(named: Named, name: string): boolean {
  const file = withoutTrailingSlash(name);
  if (
    !name.includes('%') ||
    !named.files.has(file) ||
    named.entrypoints.has(file) ||
    named.prerenders.has(file)
  ) {
    return false;
  }
  try {
    const decoded = decodeURIComponent(file);
    return decoded !== file && escapedSegments(decoded) === file;
  } catch {
    return false;
  }
}

function escapedSegments(pathname: string): string {
  return pathname
    .split('/')
    .map((segment) => encodeURIComponent(segment))
    .join('/');
}

/** A route's own name in brackets (`/[id]`): a dynamic route's entrypoint is named so. */
function isTemplate(pathname: string): boolean {
  return pathname.includes('[');
}

export function withoutTrailingSlash(pathname: string): string {
  return pathname.length > 1 && pathname.endsWith('/') ? pathname.slice(0, -1) : pathname;
}
