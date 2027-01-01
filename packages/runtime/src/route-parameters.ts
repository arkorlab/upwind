import type { ResolveRoutesResult } from '@next/routing';
import {
  type Entrypoint,
  type EntrypointKind,
  pageOfDataPathname,
  type Prerender,
  standsForClass,
} from '@stayingupwind/core/bundle';
import { builtNameOf, keyedParameters, requestPathOf } from '@stayingupwind/core/manifest';

import { resumeUrl } from './incoming.ts';
import { handlerQuery, renderQuery } from './render-query.ts';
import type { RenderParameters } from './serve.ts';
import { prepareStaticQuery, type StaticQuery } from './static-query.ts';
import { entrypointKindOf, findShell, type Store, unlocalizedRouteOf } from './store.ts';

/** A parameter of a route, by the segment that declares it: `[id]`, `[...rest]` or `[[...rest]]`. */
interface RouteParameter {
  readonly name: string;
  /** A catch-all, which holds the rest of the path. */
  readonly rest: boolean;
  /** An optional catch-all, which may hold none of it. */
  readonly optional: boolean;
}

/** A name a parameter may have: anything but a bracket — `[user.id]` is a name, with its period. */
function isParameterName(name: string): boolean {
  return name !== '' && !name.includes('[') && !name.includes(']');
}

function parameterOf(segment: string): RouteParameter | undefined {
  if (segment.startsWith('[[...') && segment.endsWith(']]')) {
    const name = segment.slice('[[...'.length, -']]'.length);
    return isParameterName(name) ? { name, rest: true, optional: true } : undefined;
  }
  if (!segment.startsWith('[') || !segment.endsWith(']')) {
    return undefined;
  }
  const inner = segment.slice(1, -1);
  const rest = inner.startsWith('...');
  const name = rest ? inner.slice('...'.length) : inner;
  return isParameterName(name) ? { name, rest, optional: false } : undefined;
}

function decodedSegment(segment: string): string | undefined {
  try {
    return decodeURIComponent(segment);
  } catch {
    return undefined;
  }
}

/** What a template declares at one of its segments, and how the route compared with it holds it. */
interface Declared {
  readonly parameter: RouteParameter;
  readonly placeholder: string;
  /** The route is a class, which a segment spelled as the placeholder leaves open (`standsForClass`). */
  readonly ofClass: boolean;
}

/**
 * The value a route holds where its template declares a parameter, as the query names one (the
 * routed path's segments decoded, a catch-all's joined by `/`): `undefined` where a class holds the
 * template's own placeholder there — it leaves the parameter open — or where the routed path does
 * not hold the same value in the same place. A member spelled like its placeholder (`/blog/[post]`)
 * is a value all the same. The routed path is compared as the build names what it builds
 * (`builtNameOf`): the build keeps a value's `/` escaped (`a%2Fb`) and its `%` as it is (`100%`),
 * where a request escapes both (`a%2Fb`, `100%25`).
 *
 * A class leaves open every parameter it holds the placeholder of, as `keyedParameters` reads one:
 * the query its entries vary on (`allowQuery`) names some of them and not all, since Next.js 16.4
 * leaves out one it resumes for each request (`[id]` of `/[lang]/[region]/posts/[id]`, which varies
 * on `nxtPlang` and `nxtPregion`). A class that fixes a parameter to a value spelled as its
 * placeholder (`lang: '[lang]'`) is recorded just as one that leaves it open, and naming that value
 * would resolve nothing: Next.js reads a placeholder's spelling in the query as the parameter
 * unresolved (`isDefaultValueMatch`, in `normalizeDynamicRouteParams`).
 *
 * The routed path is spelled as the request spelled it — `@next/routing` hands it over undecoded —
 * so each segment is decoded once, as the values routing writes into the query are: `%2520` holds
 * `%20`. Next.js reads a catch-all's value as its segments joined by `/` and splits it there
 * (`normalizeDynamicRouteParams`), so one whose segment holds a `/` of its own (`a%2Fb`) is not
 * named: it would be read as two.
 */
function heldValue(
  declared: Declared,
  held: readonly string[],
  routed: readonly string[],
): string | undefined {
  const { parameter, placeholder, ofClass } = declared;
  if (
    (ofClass && held.length === 1 && held[0] === placeholder) ||
    (held.length === 0 && !parameter.optional) ||
    held.length !== routed.length
  ) {
    return undefined;
  }
  const values: string[] = [];
  for (const [index, segment] of routed.entries()) {
    const value = decodedSegment(segment);
    if (value === undefined || builtNameOf(segment) !== held[index]) {
      return undefined;
    }
    values.push(value);
  }
  return parameter.rest && values.some((value) => value.includes('/'))
    ? undefined
    : values.join('/');
}

/** The segments a parameter declared at `index` holds: one, or for a catch-all — the last — the rest. */
function segmentsAt(
  parameter: RouteParameter,
  segments: readonly string[],
  index: number,
): readonly string[] {
  return parameter.rest ? segments.slice(index) : segments.slice(index, index + 1);
}

/**
 * The parameters `route`, a prerender of `template`, holds values of, by the names the query gives
 * them (`nxtP…`), where `routed` — the path routing ended on — holds the same values; none where
 * `route` does not line up with the template segment for segment.
 *
 * Of `routed` only the values are compared. Routing matched it by the route's own pattern, so its
 * other segments are the route's, though not always as the route spells them: a pattern matches
 * them in any case unless the application asks otherwise, and `/en/DOCS` lands on
 * `/en/docs/[[...slug]]`. What tells which of a route's pages or classes a path is, is its values.
 */
function heldParameters(
  route: string,
  template: string,
  routed: string,
  ofClass: boolean,
): Record<string, string> {
  const routeSegments = route.split('/');
  const routedSegments = routed.split('/');
  const held: Record<string, string> = {};
  for (const [index, placeholder] of template.split('/').entries()) {
    const parameter = parameterOf(placeholder);
    if (parameter === undefined) {
      if (routeSegments[index] !== placeholder) {
        return {};
      }
      continue;
    }
    const value = heldValue(
      { parameter, placeholder, ofClass },
      segmentsAt(parameter, routeSegments, index),
      segmentsAt(parameter, routedSegments, index),
    );
    if (value !== undefined) {
      held[`nxtP${parameter.name}`] = value;
    }
  }
  return held;
}

/**
 * The query routing ended on, with each parameter named (`nxtP…`) that the route it landed on holds
 * a value of in its path and the query does not name.
 *
 * Next.js 16.4 routes a member of a dynamic route whose leading parameters `generateStaticParams`
 * lists — root parameters among them — to the class the build keeps for those values, by a pattern
 * that captures them without naming them: `/en/docs` lands on `/en/docs/[[...slug]]`, a class of
 * `/[locale]/docs/[[...slug]]`, through `/$1/docs/[[...slug]]$3?nxtPslug=$nxtPslug`. The query names
 * `slug` and not `locale`, which only the path routing ended on holds. Handed the path the client
 * asked for (`/docs`, which a middleware rewrote to `/en/docs`) with that query, the page found
 * `locale` in neither, and threw "Could not resolve param value for segment: locale"
 * (`interpolateParallelRouteParams`). Under 16.3 the same request's query named `locale` as well.
 * A member the build prerendered by name (`/docs/a/b` of `/docs/[...slug]`) lands by that name, with
 * no parameter in the query at all, and is named the same way.
 *
 * A parameter is named only where the route holds a value of it rather than its placeholder — a
 * value may itself be spelled in brackets, so a segment is a placeholder only when it is the
 * route's own (`placeholderSegments`) in a route that stands for a class (`standsForClass`) — and
 * `routed`, the path routing ended on without a trailing slash, holds that value in the same place.
 */
export function routeQuery(
  store: Store,
  route: string,
  target: NonNullable<ResolveRoutesResult['invocationTarget']>,
  routed: string,
): Record<string, string | string[]> {
  const prerender = store.prerendersByPathname.get(route);
  if (prerender === undefined) {
    return target.query;
  }
  const template = prerender.route;
  const ofClass = standsForClass(prerender);
  // A locale's prerender in an application with `i18n` leads with a segment its template does not
  // have (`/fr/blog/post` of `/blog/[slug]`), and so does the path routing ended on: both are read
  // without it, or the locale is read as the template's first value. `i18n` puts no locale in front
  // of an App Router route, whose first segment may be a `[locale]` of its own — an application
  // part way from one router to the other has both.
  const { config } = store.manifest;
  const kind = entrypointKindOf(store, template);
  const unlocalized =
    kind === 'app-page' || kind === 'app-route' ? undefined : unlocalizedRouteOf(config, route);
  const held =
    unlocalized === undefined
      ? heldParameters(route, template, routed, ofClass)
      : heldParameters(
          unlocalized,
          template,
          unlocalizedRouteOf(config, routed) ?? routed,
          ofClass,
        );
  const named = Object.entries(held).filter(([key]) => !Object.hasOwn(target.query, key));
  return named.length === 0 ? target.query : { ...target.query, ...Object.fromEntries(named) };
}

/** What `builtSegment` escapes in a value: a path delimiter, or one already escaped. */
const BUILT_ESCAPE = /%25(?:2f|23|3f|5c)|%(?:2f|23|3f|5c)/giu;

/** One escape `builtSegment` wrote, read back. */
function unescaped(found: string): string {
  return found.startsWith('%25') ? `%${found.slice('%25'.length)}` : decodeURIComponent(found);
}

/**
 * The values `segments` of a page's name hold. A page the build named is named as `builtSegment`
 * spells a value — its path delimiters escaped and nothing else, so a value's own `100%20` is
 * written as it is — and is read back so. A page a request names is spelled as the request spelled
 * it, and each segment is decoded once, as routing decodes what it captures. `undefined` where one
 * does not decode.
 */
function valuesOf(segments: readonly string[], built: boolean): string[] | undefined {
  const values: string[] = [];
  for (const segment of segments) {
    const value = built
      ? segment.replaceAll(BUILT_ESCAPE, (found) => unescaped(found))
      : decodedSegment(segment);
    if (value === undefined) {
      return undefined;
    }
    values.push(value);
  }
  return values;
}

/** A parameter's decoded values, with an absent required parameter left unresolved. */
function parameterValues(
  parameter: RouteParameter,
  segments: readonly string[],
  index: number,
  built: boolean,
): string[] | undefined {
  const values = valuesOf(segmentsAt(parameter, segments, index), built);
  return values?.length === 0 && !parameter.optional ? undefined : values;
}

/** `pathname` without the slash a `trailingSlash` application keeps at its end. */
function withoutEndSlash(pathname: string): string {
  return pathname.length > 1 && pathname.endsWith('/') ? pathname.slice(0, -1) : pathname;
}

/**
 * `pathname` without the locale it leads with, in an application with `i18n`: matched in any case,
 * as routing matches one (`normalizeLocalePath`) — `/FR/docs` is the `fr` page's — where the
 * store's own lookups take the build's spelling alone (`unlocalizedRouteOf`).
 */
function withoutLocale(store: Store, pathname: string): string {
  const { i18n, basePath } = store.manifest.config;
  if (i18n === null || i18n === undefined || !pathname.startsWith(`${basePath}/`)) {
    return pathname;
  }
  const bare = pathname.slice(basePath.length);
  const end = bare.indexOf('/', 1);
  const segment = (end === -1 ? bare.slice(1) : bare.slice(1, end)).toLowerCase();
  if (i18n.locales.every((locale) => locale.toLowerCase() !== segment)) {
    return pathname;
  }
  return end === -1 ? basePath || '/' : `${basePath}${bare.slice(end)}`;
}

/**
 * Whether `segment` of a page's path stands for the template's fixed one: as it is spelled, or as
 * its value reads (`valuesOf`) — a request's `%E8%A8%98%E4%BA%8B` is `記事`, where a folder the
 * build names `%2F` is spelled so — in any case, as routing's patterns match it. The page and the
 * route came paired from routing or from the build; this only keeps a path that does not line up
 * with its route from naming anything.
 */
function isFixed(segment: string | undefined, placeholder: string, built: boolean): boolean {
  if (segment === undefined) {
    return false;
  }
  const wanted = placeholder.toLowerCase();
  const [value] = valuesOf([segment], built) ?? [];
  return segment.toLowerCase() === wanted || value?.toLowerCase() === wanted;
}

/**
 * The parameters of a pathname whose catch-all contains a slash inside one of its values. Keep
 * those values separate until the caller chooses their representation: App Router metadata keeps
 * the array, whereas the Pages Router's existing query protocol joins it.
 *
 * Its values are read as `valuesOf` reads them, its
 * fixed segments matched as `isFixed` matches them, a trailing slash left off, and, for a Pages
 * Router route of an application with `i18n`, its locale left out in any case (`withoutLocale`);
 * an App Router route has none in front of it. Every parameter of the route is named once one is,
 * as routing names them all: Next.js takes the query's only where it holds every one.
 */
interface ParameterReading {
  readonly kind: EntrypointKind | undefined;
  readonly built: boolean;
  readonly all?: boolean | undefined;
  /** Name them too where a member is spelled as its own placeholder (`spelledParameters`). */
  readonly spelled?: boolean | undefined;
}

/** Whether a parameter's values call for metadata: what its query could not hand over as they are. */
function separates(
  { parameter, placeholder }: Pick<Declared, 'parameter' | 'placeholder'>,
  values: readonly string[],
  reading: ParameterReading,
): boolean {
  return (
    (parameter.rest && values.some((value) => value.includes('/'))) ||
    (reading.spelled === true && values.length === 1 && values[0] === placeholder)
  );
}

function segmentedParameters(
  store: Store,
  template: string,
  pathname: string,
  reading: ParameterReading,
): Record<string, string | string[]> | undefined {
  const bare = withoutEndSlash(pathname);
  const { kind, built } = reading;
  const member = (
    kind === 'app-page' || kind === 'app-route' ? bare : withoutLocale(store, bare)
  ).split('/');
  const named: Record<string, string | string[]> = {};
  let separated = false;
  for (const [index, placeholder] of template.split('/').entries()) {
    const parameter = parameterOf(placeholder);
    if (parameter === undefined) {
      if (!isFixed(member[index], placeholder, built)) {
        return undefined;
      }
      continue;
    }
    const values = parameterValues(parameter, member, index, built);
    if (values === undefined) {
      return undefined;
    }
    if (values.length === 0) {
      continue;
    }
    separated ||= separates({ parameter, placeholder }, values, reading);
    named[`nxtP${parameter.name}`] = parameter.rest ? values : (values[0] ?? '');
  }
  return separated || reading.all === true ? named : undefined;
}

/** The same parameter values named by the prefixed URL query or by request metadata. */
function metadataParameters(
  named: Record<string, string | string[]>,
): Record<string, string | string[]> {
  return Object.fromEntries(
    Object.entries(named).map(([key, value]) => [key.slice('nxtP'.length), value]),
  );
}

/** A client key also named by a prefixed route parameter, including an omitted catch-all. */
function hasCollision(query: Readonly<Record<string, unknown>>): boolean {
  for (const key in query) {
    if (
      key.startsWith('nxtP') &&
      key.length > 'nxtP'.length &&
      Object.hasOwn(query, key.slice('nxtP'.length))
    )
      return true;
  }
  return false;
}

/**
 * RouteModule.prepare consumes nxtP values before restoring the original query. It loses an
 * empty value on either side. As for an escaped catch-all, hand over the two inputs separately.
 * Pages also compares the original URL with the merged query to remove only matching route
 * params from req.url and resolvedUrl. A data URL names the same parameters as its page.
 */
export function conflictingParameters(
  store: Store,
  route: string,
  pathname: string,
  query: Readonly<Record<string, unknown>>,
): RenderParameters | undefined {
  if (!route.includes('[') || !hasCollision(query)) return undefined;
  const { buildId, config } = store.manifest;
  const template = store.prerendersByPathname.get(route)?.route ?? route;
  const entry = store.manifest.entrypoints.find((item) => item.pathname === template);
  if (entry === undefined || entry.runtime === 'edge') return undefined;
  const pages = entry.kind === 'pages' || entry.kind === 'pages-api';
  const page = (path: string): string =>
    pages ? (pageOfDataPathname(buildId, config.basePath, path) ?? path) : path;
  const named = segmentedParameters(store, page(template), page(pathname), {
    kind: entry.kind,
    built: false,
    all: true,
  });
  if (named === undefined) return undefined;
  const params = metadataParameters(named);
  const search = renderQuery(query);
  return { params, query: pages ? { ...search, ...params } : search };
}

function queryParameters(
  named: Record<string, string | string[]>,
  runtime: Entrypoint['runtime'],
): Record<string, string> {
  return Object.fromEntries(
    Object.entries(handlerQuery(named, runtime)).map(([key, value]) => {
      const joined = Array.isArray(value) ? value.join('/') : value;
      return [key, joined];
    }),
  );
}

/**
 * App Router parameters whose catch-all contains a slash inside a single segment. Hand them to
 * Next.js as requestMeta.params, which RouteModule.prepare reads before matching the path. The
 * prefixed query cannot represent a one-element array: Next.js reads it as a string and splits
 * at every slash. Passing the array preserves the same values as next start, including through a
 * middleware rewrite whose source does not match the page's template.
 */
export function appRouteParameters(
  store: Store,
  route: string,
  pathname: string,
): Record<string, string | string[]> | undefined {
  if (!pathname.includes('%') || !/%2f/iu.test(pathname)) {
    return undefined;
  }
  return metadataParametersOf(store, route, pathname, { built: false });
}

/** Whether `value` is spelled as the placeholder of the parameter `name`. */
function spelledAsPlaceholder(name: string, value: string | readonly string[]): boolean {
  if (typeof value === 'string') {
    return value === `[${name}]`;
  }
  const [only] = value;
  return value.length === 1 && (only === `[...${name}]` || only === `[[...${name}]]`);
}

/**
 * `params` with every value spelled as its own placeholder escaped past what Next.js compares it
 * with. In minimal mode it reads such a value as a parameter the platform left unresolved
 * (`getPlaceholderFallbackRouteParams`): it refuses to resume with one ("postponed state should not
 * be provided when fallback params are provided"), prerenders the class in place of the page, and
 * writes the stand-in of an unresolved parameter (`%%drp:id:…%%`) into a page it renders whole. No
 * spelling gives the page what `next start` does, since Next.js compares the value it encodes for
 * the page: `[id]` reaches the page as `%255Bid%255D` here, and `%5Bid%5D` there.
 *
 * `open` names the parameters the render is to leave unresolved, whose placeholders stay.
 */
export function resolvedParams(
  params: Readonly<Record<string, string | readonly string[]>>,
  open: ReadonlySet<string> = new Set(),
): Record<string, string | string[]> {
  return Object.fromEntries(
    Object.entries(params).map(([name, value]) => {
      if (open.has(name) || !spelledAsPlaceholder(name, value)) {
        return [name, typeof value === 'string' ? value : [...value]];
      }
      return [
        name,
        typeof value === 'string'
          ? encodeURIComponent(value)
          : value.map((member) => encodeURIComponent(member)),
      ];
    }),
  );
}

/** Whether any of `params`, but those `open` names, is spelled as its own placeholder. */
function holdsPlaceholder(
  params: Readonly<Record<string, string | readonly string[]>>,
  open: ReadonlySet<string> = new Set(),
): boolean {
  return Object.entries(params).some(
    ([name, value]) => !open.has(name) && spelledAsPlaceholder(name, value),
  );
}

/**
 * The prerender the page at `pathname` is answered from: its own, or its class's. `route` is the
 * page's template, or where routing landed on a class narrower than it (`/en/shop/[id]`), that class.
 */
function prerenderFor(store: Store, route: string, pathname: string): Prerender | undefined {
  const template = store.prerendersByPathname.get(route)?.route ?? route;
  return store.prerendersByPathname.get(pathname) ?? findShell(store, template, pathname);
}

/**
 * Whether Next.js would read one of `params`, the values of the page at `pathname`, as a parameter
 * left unresolved (`resolvedParams`): it does of a page it prerenders in part, whose class has
 * parameters to leave so. Any other page is given the value as `next start` gives it, read from the
 * path.
 */
export function readsAsUnresolved(
  store: Store,
  route: string,
  pathname: string,
  params: Readonly<Record<string, string | readonly string[]>> | undefined,
): boolean {
  return (
    params !== undefined &&
    holdsPlaceholder(params) &&
    prerenderFor(store, route, pathname)?.renderingMode === 'PARTIALLY_STATIC'
  );
}

/**
 * The parameters of a pathname with a member spelled as its own placeholder (`/shop/[id]`), for a
 * render of the visitor's own request, which leaves none unresolved (`resolvedParams`). In the
 * query a handler is handed, Next.js takes that spelling for a parameter the platform left
 * unresolved, and looks for the value in the path. So only metadata can hand it over, a catch-all's
 * as an array, where the value cannot be left as it is, or where the path is another — a rewrite's
 * source, whose page threw for want of the parameter, or was given none. A render handed the path
 * itself (`RenderParameters.resumeOnly`) reads the value there, as `next start` gives it. A render
 * an entry is kept from takes the entry's instead (`entryParameters`): a class's unresolved
 * parameters must not be given a visitor's values.
 */
export function spelledParameters(
  store: Store,
  route: string,
  pathname: string,
): Record<string, string | string[]> | undefined {
  return /%5b|\[/iu.test(pathname)
    ? metadataParametersOf(store, route, pathname, { built: false, spelled: true })
    : undefined;
}

/**
 * Whether a handler handed the path that holds `params`, a value of which is spelled as its own
 * placeholder, reads them all there. It does not where that is an optional catch-all's
 * (`/docs/[[...slug]]`): the parameter is valid without a value too, and with none in the query
 * Next.js takes the path for one that leaves it out.
 */
export function isReadOffPath(
  params: Readonly<Record<string, string | readonly string[]>>,
): boolean {
  return Object.entries(params).every(
    ([name, value]) => typeof value === 'string' || value[0] !== `[[...${name}]]`,
  );
}

function metadataParametersOf(
  store: Store,
  route: string,
  pathname: string,
  reading: Pick<ParameterReading, 'built' | 'spelled'>,
): Record<string, string | string[]> | undefined {
  const template = store.prerendersByPathname.get(route)?.route ?? route;
  const entrypoint = store.manifest.entrypoints.find((entry) => entry.pathname === template);
  const page = entrypoint?.kind === 'app-page';
  if (
    entrypoint === undefined ||
    (!page &&
      // EdgeRouteModuleWrapper reads route-handler parameters only from the query, even though
      // the web adapter attaches requestMeta. Preserve its existing prefixed query protocol.
      (entrypoint.runtime === 'edge' ||
        // The Pages Router's query holds every other value as it is (`routingParameters`).
        (reading.spelled !== true && entrypoint.kind !== 'app-route')))
  ) {
    return undefined;
  }
  const named = segmentedParameters(store, template, pathname, {
    kind: entrypoint.kind,
    ...reading,
  });
  return named === undefined ? undefined : metadataParameters(named);
}

/**
 * Pages Router regenerations keep the query representation used by its deployment routing.
 * App Router renders instead match their pathname, preserving each catch-all segment, and
 * requests rewritten from another pathname receive appRouteParameters in their metadata.
 */
export function routingParameters(
  store: Store,
  route: string,
  pathname: string,
): Record<string, string> | undefined {
  const template = store.prerendersByPathname.get(route)?.route ?? route;
  const entrypoint = store.manifest.entrypoints.find((entry) => entry.pathname === template);
  const kind = entrypoint?.kind;
  if (kind === 'app-page' || kind === 'app-route') {
    return undefined;
  }
  const named = segmentedParameters(store, template, pathname, {
    kind,
    built: store.prerendersByPathname.has(withoutEndSlash(pathname)),
  });
  return named === undefined ? undefined : queryParameters(named, entrypoint?.runtime);
}

/**
 * Whether the class's entries leave its parameter `name` unresolved, where they hold its
 * placeholder. Of a class with a shell, every one. Where the build left none, an entry is one
 * member's (`completedShell`), and a placeholder in it is that member's value — `/shop/[id]`, asked
 * for as it is — but for a parameter the class's entries are not keyed on (`keyedParameters`).
 */
function leavesOpen(shell: Prerender, name: string): boolean {
  if (!standsForClass(shell)) {
    return false;
  }
  if (shell.body !== undefined) {
    return true;
  }
  const keyed = keyedParameters(shell.route, shell.pathname, shell.allowQuery);
  return keyed !== undefined && !keyed.includes(name);
}

/**
 * How a pathname names a page: as the cache keeps its entry (`entry`), which is the build's name
 * where the build prerendered it, or as a request spells it (`request`).
 */
type PathnameSource = 'entry' | 'request';

/** Whether `pathname` is a name the build gave, whose escapes are read as it wrote them. */
function namedByBuild(store: Store, pathname: string, source: PathnameSource): boolean {
  return source === 'entry' && store.prerendersByPathname.has(withoutEndSlash(pathname));
}

/**
 * The parameters of the entry at `pathname`, where it holds a value spelled as its own placeholder:
 * the value escaped (`resolvedParams`), a parameter the entry leaves unresolved its placeholder.
 * `undefined` where there is no such value, and Next.js reads the path as it should.
 *
 * Rendered by its path alone, the entry of `/shop/[id]` under a class without a shell was taken for
 * the class, whose render has nothing to show before the parameter is known, and failed: the page
 * was answered 500. A placeholder a request spells escaped (`/shop/%5Bid%5D`) is always a value: a
 * class is named as the build names it. In a name the build gave, that text is the value itself,
 * and no placeholder.
 */
export function entryParameters(
  store: Store,
  route: string,
  pathname: string,
  source: PathnameSource = 'entry',
): Record<string, string | string[]> | undefined {
  if (!/%5b|\[/iu.test(pathname)) {
    return undefined;
  }
  const bare = withoutEndSlash(pathname);
  const shell = prerenderFor(store, route, bare);
  const params = metadataParametersOf(store, route, pathname, {
    built: namedByBuild(store, pathname, source),
    spelled: true,
  });
  if (params === undefined || shell?.renderingMode !== 'PARTIALLY_STATIC') {
    return undefined;
  }
  const segments = bare.split('/');
  const open = new Set(
    shell.route.split('/').flatMap((segment, index) => {
      const name = parameterOf(segment)?.name;
      return name !== undefined && segments[index] === segment && leavesOpen(shell, name)
        ? [name]
        : [];
    }),
  );
  return holdsPlaceholder(params, open) ? resolvedParams(params, open) : undefined;
}

export interface StaticRouteParameters {
  /** The Pages Router's existing prefixed query representation. */
  readonly parameters?: Readonly<Record<string, string>> | undefined;
  /** App Router values, preserving the segment boundaries of a catch-all. */
  readonly routeParams?: Readonly<Record<string, string | string[]>> | undefined;
  /** A request spelling of a build's name, or null when no request can address that name. */
  readonly renderPathname?: string | null | undefined;
  /** Resolve configured rewrite query values only for the special static-render path. */
  readonly prepareQuery?: StaticQuery | undefined;
}

/**
 * Parameters for a render made by its entry name, or for a capture explicitly made by a request
 * pathname. A known build name keeps literal percent escapes; matching it as a URL would decode
 * those values again. App renders receive both its request spelling and its original values.
 */
function escapedRenderParameters(
  store: Store,
  route: string,
  pathname: string,
  source: PathnameSource,
): StaticRouteParameters {
  if (!pathname.includes('%')) return {};
  const template = store.prerendersByPathname.get(route)?.route ?? route;
  const entrypoint = store.manifest.entrypoints.find((entry) => entry.pathname === template);
  const kind = entrypoint?.kind;
  const app = kind === 'app-page' || kind === 'app-route';
  const built = namedByBuild(store, pathname, source);
  const named = segmentedParameters(store, template, pathname, { kind, built, all: app && built });
  if (named === undefined) return {};
  if (!app) return { parameters: queryParameters(named, entrypoint?.runtime) };
  if (entrypoint?.runtime === 'edge') return {};
  const renderPathname = built ? (requestPathOf(pathname) ?? null) : undefined;
  const routeParams = metadataParameters(named);
  return {
    routeParams,
    ...(renderPathname !== undefined && { renderPathname }),
    prepareQuery: prepareStaticQuery(store, template),
  };
}

/**
 * What a static render is handed of its parameters: those its path cannot say
 * (`escapedRenderParameters`), and a value spelled as its own placeholder as one (`entryParameters`).
 */
export function staticRenderParameters(
  store: Store,
  route: string,
  pathname: string,
  source: PathnameSource = 'entry',
): StaticRouteParameters {
  const parameters = escapedRenderParameters(store, route, pathname, source);
  const routeParams = entryParameters(store, route, pathname, source);
  return routeParams === undefined ? parameters : { ...parameters, routeParams };
}

/** `url`, a path and its query, with `parameters` added to the query where there are any. */
export function withParameters(
  url: string,
  parameters: Readonly<Record<string, string>> | undefined,
): string {
  if (parameters === undefined) {
    return url;
  }
  const added = new URLSearchParams(parameters).toString();
  return url.includes('?') ? `${url}&${added}` : `${url}?${added}`;
}

/**
 * The URL a shell of `route` is resumed for: the path and query the visitor asked by, without the
 * route's parameters a client may have put in it (`resumeUrl`), and with them as routing reads the
 * path, where Next.js would read them otherwise (`routingParameters`).
 */
export function resumeUrlOf(store: Store, route: string, request: Request): string {
  return withParameters(
    resumeUrl(request),
    routingParameters(store, route, new URL(request.url).pathname),
  );
}

/** The parameters a resume the edge asked for needs as metadata, which no routing named for it. */
export function resumeParametersOf(
  store: Store,
  route: string,
  request: Request,
): Record<string, string | string[]> | undefined {
  return spelledParameters(store, route, new URL(request.url).pathname);
}
