import { readFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import path from 'node:path';

import type { DeploymentBundle, Route } from '@stayingupwind/core/bundle';

import { isOwnQuery, withAddedNamed, withoutPairs } from './added-parameters.ts';
import type { BuildContext } from './collect.ts';
import { escapeRegExp } from './escape-regexp.ts';
import { exists } from './fs.ts';
import { withOptionalSlashes } from './optional-parameters.ts';
import { sourceParser } from './rule-source.ts';

/**
 * The rules of `next.config` as Next.js's own router reads them.
 *
 * `next build` hands an adapter each rule as it converts it for a platform's proxy
 * (`convertRewrites`, `convertRedirects` and `convertHeaders`, in `build/adapter/build-complete.ts`),
 * and the conversion leaves out some of what `next start` does with the same rule. It is put back
 * here, once, as the bundle is written: neither the edge nor the Function does anything for it at a
 * request.
 */

type Routing = Pick<
  BuildContext['routing'],
  'beforeMiddleware' | 'beforeFiles' | 'afterFiles' | 'fallback'
>;
type Condition = NonNullable<Route['has']>[number];

/** A rule as `routes-manifest.json` keeps it: as `next.config` spelled it, behind its base path. */
interface WrittenRule {
  readonly source: string;
  readonly destination?: string;
  readonly headers?: readonly { readonly key: string; readonly value: string }[];
  readonly has?: readonly Condition[];
  readonly statusCode?: number;
}

/** The rules of a build as written, table by table, in the order an adapter is handed them. */
interface WrittenRules {
  readonly beforeMiddleware: readonly WrittenRule[];
  readonly beforeFiles: readonly WrittenRule[];
  readonly afterFiles: readonly WrittenRule[];
  readonly fallback: readonly WrittenRule[];
}

/** What the build converts its rules with, as much of it as is used here. */
interface Converters {
  convertRewrites: (rules: WrittenRule[], internal: string[]) => { readonly dest?: string }[];
  convertRedirects: (rules: WrittenRule[]) => { readonly headers?: Record<string, string> }[];
  convertHeaders: (rules: WrittenRule[]) => { readonly headers?: Record<string, string> }[];
}

const CONVERTERS = 'next/dist/compiled/@vercel/routing-utils';
const ROUTES_MANIFEST = 'routes-manifest.json';
/** The parameter Next.js puts a locale under in the `source` of each rule of an app with `i18n`. */
const LOCALE_PARAMETER = 'nextInternalLocale';
const NOT_A_LETTER = /[^A-Za-z]/gu;
const NAMED_GROUP = /\(\?<[A-Za-z]\w*>/u;
/** A run of what a header's value cannot say as it is, or a URL in it: a space, or past ASCII. */
const NOT_IN_A_LOCATION = /[^\u{21}-\u{7E}]+/gu;

function isRedirect(route: Route): boolean {
  return route.status !== undefined;
}

/** What begins anything but text in the `source` of a rule (`path-to-regexp`). */
const SOURCE_SYNTAX = /[()*+:?\\{}]/u;

/** Whether a rule of this `source` may hold for a path under `reserved`: not one whose text differs. */
function mayReach(source: string | undefined, reserved: string): boolean {
  if (source === undefined) {
    return true;
  }
  const syntaxAt = source.search(SOURCE_SYNTAX);
  const text = syntaxAt === -1 ? source : source.slice(0, syntaxAt);
  const compared = Math.min(text.length, reserved.length);
  return (
    // A rule of text alone holds for one path, which is reserved only as long as what is.
    (syntaxAt !== -1 || text.length >= reserved.length) &&
    // The router reads a rule without regard to case.
    text.slice(0, compared).toLowerCase() === reserved.slice(0, compared).toLowerCase()
  );
}

/**
 * A redirect of `next.config`, which claims nothing under `/_next`.
 *
 * Next.js holds every one to that (`restrictedRedirectPaths`, in `build/index.ts`), and the regex an
 * adapter is handed leaves it out: a rule that sends every page to a maintenance page sent that
 * page's own style sheets, scripts and images there with them. The rules `next build` writes itself
 * are not held to it in Next.js either (`internal`).
 */
function outsideNextPaths(route: Route, basePath: string): Route {
  const reserved = `${basePath}/_next`;
  if (!isRedirect(route) || route.priority === true || !mayReach(route.source, reserved)) {
    return route;
  }
  const ahead = `^(?!${escapeRegExp(reserved)})`;
  return { ...route, sourceRegex: route.sourceRegex.replace('^', () => ahead) };
}

/** The locale as the conversion adds it to a query, by the place it was captured at. */
const ADDED_LOCALE = /^nextInternalLocale=\$\d+$/u;

/**
 * A rewrite without what the conversion adds to its destination's query and `next start` does not
 * (`prepareDestination`), of all the parameters no part of the destination uses: the locale, in an
 * application with `i18n`, which another origin was sent, and so was a page; and what a condition on
 * the query found there, which the request's own query has (`isOwnQuery`).
 */
function withoutAddedAnyway(route: Route): Route {
  return withoutPairs(route, (pair) => ADDED_LOCALE.test(pair) || isOwnQuery(pair, route.has));
}

/** What ends the path of a destination: its query, or its fragment. */
const PATH_END = /[#?]/u;

/** Whether an application's pages are under their names alone, and a redirect takes a slash off. */
function keepsNoSlash(config: BuildContext['config']): boolean {
  return !config.trailingSlash && !config.skipTrailingSlashRedirect;
}

/**
 * A rewrite with no slash at the end of a path of this origin it goes to. Next.js takes it off before
 * it looks for what is there (`getItem`, `server/lib/router-utils/filesystem.ts`); the router here
 * looks the path up as it is, and answered `/news/`, or `/news/:path*` written with one after it, 404.
 * An application that keeps its pages behind the slash, or has no redirect take it off, has its
 * pages' names with one as well.
 */
function withoutTrailingSlash(route: Route, config: BuildContext['config']): Route {
  const { destination = '' } = route;
  const end = destination.search(PATH_END);
  const target = end === -1 ? destination : destination.slice(0, end);
  const own = target.startsWith('/') && !target.startsWith('//');
  if (
    !own ||
    target === '/' ||
    !target.endsWith('/') ||
    isRedirect(route) ||
    !keepsNoSlash(config)
  ) {
    return route;
  }
  const settled = `${target.slice(0, -1)}${destination.slice(target.length)}`;
  return { ...route, destination: settled };
}

function hasGroups(condition: Condition): boolean {
  return condition.value !== undefined && NAMED_GROUP.test(condition.value);
}

/**
 * The key a condition's value is read by. Next.js reads a header's in lower case, and names the
 * value by it (`matchHas`).
 */
function keyOf(condition: Condition): string {
  const { key = '', type } = condition;
  return type === 'header' ? key.toLowerCase() : key;
}

/** The name Next.js gives the value of a condition with none written (`getSafeParamName`). */
function parameterName(condition: Condition): string {
  return keyOf(condition).replaceAll(NOT_A_LETTER, '');
}

/**
 * Whether the conversion names a condition's value otherwise than Next.js does: under its key as
 * written, where that holds anything but letters (`session-id`); or under `host` for one whose
 * groups name what it matched.
 */
function namedOtherwise(condition: Condition): boolean {
  if (condition.type === 'host') {
    return hasGroups(condition);
  }
  const name = parameterName(condition);
  return condition.value === undefined && name !== '' && name !== condition.key;
}

/** `condition` for the conversion to read, naming its value as Next.js does. */
function namedAsRead(condition: Condition): Condition {
  if (!namedOtherwise(condition)) {
    return condition;
  }
  // Of a condition of any other type the conversion takes the groups of its value alone.
  return condition.type === 'host'
    ? { type: 'query', key: 'host', value: condition.value }
    : { type: condition.type, key: parameterName(condition) };
}

/** A rule with the destination, or the headers, the conversion makes of it. */
function convertedAs(route: Route, rule: WrittenRule, converters: Converters): Route {
  if (rule.headers !== undefined) {
    return { ...route, headers: converters.convertHeaders([rule])[0]?.headers ?? {} };
  }
  if (isRedirect(route)) {
    const converted = converters.convertRedirects([rule])[0]?.headers;
    return { ...route, headers: { ...route.headers, ...converted } };
  }
  const destination = converters.convertRewrites([rule], [LOCALE_PARAMETER])[0]?.dest;
  return destination === undefined ? route : { ...route, destination };
}

/**
 * A rule converted again, with the names Next.js gives what its conditions matched
 * (`namedOtherwise`). `next start` passes the value of a cookie `session-id` on as `sessionid`, and
 * fills `:sessionid` in with it, as `@next/routing` does (`normalizeCaptureKey`); the conversion
 * wrote `session-id=$session-id`, which nothing fills in, and left `:sessionid` as it was. The
 * conditions say where the values are, and stay as written but for the case of a header's name,
 * which the router would name its value with.
 */
function convertedAgain(route: Route, rule: WrittenRule, converters: Converters): Route {
  const has = rule.has ?? [];
  const converted = convertedAs(
    route,
    { ...rule, has: has.map((each) => namedAsRead(each)) },
    converters,
  );
  return {
    ...converted,
    has: has.map((each) => (each.type === 'header' ? { ...each, key: keyOf(each) } : each)),
  };
}

/**
 * A redirect whose `Location` a header can carry. The conversion escapes the query of a destination
 * and leaves its path as `next.config` spells it: `/blog/日本` failed the build, as a header no
 * response could have, where a browser is to be sent to `/blog/%E6%97%A5%E6%9C%AC`.
 */
function withLocationEscaped(route: Route): Route {
  if (!isRedirect(route) || route.headers === undefined) {
    return route;
  }
  const headers = Object.fromEntries(
    Object.entries(route.headers).map(([name, value]) => {
      const escaped =
        name.toLowerCase() === 'location'
          ? value.replaceAll(NOT_IN_A_LOCATION, (run) => encodeURIComponent(run.toWellFormed()))
          : value;
      return [name, escaped];
    }),
  );
  return { ...route, headers };
}

/** The rules of the build as `next.config` wrote them, or `undefined` for a build with no such file. */
async function writtenRules(distDir: string): Promise<WrittenRules | undefined> {
  const file = path.join(distDir, ROUTES_MANIFEST);
  if (!(await exists(file))) {
    return undefined;
  }
  const { headers, redirects, rewrites } = JSON.parse(await readFile(file, 'utf8')) as {
    readonly headers?: readonly WrittenRule[];
    readonly redirects?: readonly WrittenRule[];
    readonly rewrites?: Partial<Omit<WrittenRules, 'beforeMiddleware'>>;
  };
  return {
    beforeMiddleware: [...(headers ?? []), ...(redirects ?? [])],
    beforeFiles: rewrites?.beforeFiles ?? [],
    afterFiles: rewrites?.afterFiles ?? [],
    fallback: rewrites?.fallback ?? [],
  };
}

/** Whether a rule names what one of its conditions matched otherwise than Next.js does. */
function hasOtherNames(rule: Pick<WrittenRule, 'has'>): boolean {
  return rule.has?.some((condition) => namedOtherwise(condition)) === true;
}

/** `table` with each of its patterns in a group matched with case, whatever flags it is run under. */
function matchedWithCase(table: readonly Route[]): Route[] {
  return table.map((route) => ({ ...route, sourceRegex: `(?-i:${route.sourceRegex})` }));
}

/**
 * The rules of an application that has them matched with case (`experimental.caseSensitiveRoutes`),
 * each in a group matched so whatever flags its reader compiles it under: the adapter is handed the
 * patterns and not the flags `next start` runs them with, and `/Docs` was redirected by a rule for
 * `/docs`. All but the rewrites ahead of the filesystem, which Next.js compiles without the setting
 * (`buildCustomRoute`, `server/lib/router-utils/filesystem.ts`).
 */
export function rulesWithCase<T extends Pick<BuildContext['routing'], 'onMatch'> & Routing>(
  routing: T,
  config: { readonly experimental?: { readonly caseSensitiveRoutes?: boolean | undefined } },
): T {
  if (config.experimental?.caseSensitiveRoutes !== true) {
    return routing;
  }
  return {
    ...routing,
    beforeMiddleware: matchedWithCase(routing.beforeMiddleware),
    afterFiles: matchedWithCase(routing.afterFiles),
    onMatch: matchedWithCase(routing.onMatch),
    fallback: matchedWithCase(routing.fallback),
  };
}

/** The routing tables of a build, each rule of `next.config` in them as `next start` reads it. */
export async function rulesAsRead<T extends Routing>(
  routing: T,
  ctx: Pick<BuildContext, 'config' | 'distDir' | 'projectDir'>,
): Promise<T> {
  const written = await writtenRules(ctx.distDir);
  let loaded: Converters | undefined;
  const converters = (): Converters => {
    // The application's own copy, which is the one that converted the tables.
    loaded ??= createRequire(path.join(ctx.projectDir, 'package.json'))(CONVERTERS) as Converters;
    return loaded;
  };
  const parse = sourceParser(ctx);
  const read = (table: keyof WrittenRules): Route[] => {
    return routing[table].map((route, index) => {
      // The tables are the manifest's, in its order; a rule that is not is left as it came.
      const listed = written?.[table][index];
      const rule = listed?.source === route.source ? listed : undefined;
      const named =
        rule !== undefined && hasOtherNames(rule)
          ? convertedAgain(route, rule, converters())
          : route;
      const settled = withoutTrailingSlash(withoutAddedAnyway(named), ctx.config);
      const said = rule === undefined ? settled : withAddedNamed(settled, rule, parse);
      return withLocationEscaped(said);
    });
  };
  return {
    ...routing,
    beforeMiddleware: read('beforeMiddleware'),
    beforeFiles: read('beforeFiles'),
    afterFiles: read('afterFiles'),
    fallback: read('fallback'),
  };
}

/**
 * The rules, as read, in the patterns a request is matched by.
 *
 * Which paths a rule claims is settled last. The slash of a parameter a request leaves out is found by
 * the pattern the build wrote for the rule's source (`withOptionalSlashes`): a redirect of `/:path*`
 * held off `/_next` before that was no longer known by it, and sent its client to `/posts/`.
 */
export function rulesAsMatched<T extends Pick<BuildContext['routing'], 'onMatch'> & Routing>(
  rules: T,
  ctx: Pick<BuildContext, 'config' | 'projectDir'>,
): T {
  const { config } = ctx;
  const slashed = withOptionalSlashes(rules, ctx);
  const beforeMiddleware = slashed.beforeMiddleware.map((route) =>
    outsideNextPaths(route, config.basePath),
  );
  return rulesWithCase({ ...slashed, beforeMiddleware }, config);
}

/**
 * How the Functions of a build read a path: as Next.js's own router does
 * (`DeploymentBundle.routesAsWritten`), which every Function this adapter writes carries. An export
 * has none, and its files are found decoded, as any static host finds them.
 */
export function routesAsWritten(exported: boolean): Pick<DeploymentBundle, 'routesAsWritten'> {
  return exported ? {} : { routesAsWritten: 1 };
}
