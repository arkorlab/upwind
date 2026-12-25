import { createRequire } from 'node:module';
import path from 'node:path';

import { ROOT_GROUP, type Route, SLASHED_GROUP } from '@stayingupwind/core/bundle';

import type { BuildContext } from './collect.ts';

/**
 * The slash before a parameter of a rule that a request may leave out.
 *
 * `path-to-regexp` reads that slash as the parameter's own (`prefix`), and Next.js's server leaves it
 * out of a destination with the parameter: `/blog`, of a rewrite of `/blog/:path*` to `/news/:path*`,
 * goes to `/news`. The rules an adapter is handed keep the slash as text of the destination
 * (`/news/$1`), so that `/blog` went to `/news/`, which names no page, or to the client as a redirect
 * there and then another; and of two such parameters side by side, the first left out, to a path
 * that begins with two slashes.
 *
 * So the slash is captured with the parameter, in a group of its own around the parameter's
 * (`SLASHED_GROUP`), and the path takes that group where it had a slash and `$1`. Nothing is left to
 * do at a request. It is done in the path alone, as in Next.js.
 *
 * No path is left with nothing in it, which `@next/routing` reads as no destination: one that is a
 * parameter alone keeps its slash (`/$1`), and one of several of them takes a slash its rule's
 * pattern captures where the request leaves them all out (`ROOT_GROUP`).
 */

/** A parameter of a rule's `source`, as `path-to-regexp` parses it (`Key`). */
interface Parameter {
  readonly name: string | number;
  readonly prefix: string;
  readonly suffix: string;
  readonly pattern: string;
  readonly modifier: string;
}
type Token = string | Parameter;
type Parse = (source: string, options: { readonly delimiter: string }) => Token[];

const PATH_TO_REGEXP = 'next/dist/compiled/path-to-regexp';
const SYNTAX = /[!$()*+./:=?[\\\]^{|}]/gu;
const REFERENCE = /(?<slash>\/?)\$(?<place>\d+)/gu;
const FILLED_SEGMENT = /\/\$(\d+)/gu;
/** What a URL names ahead of its path: a scheme and a host. */
const AUTHORITY = /^https?:\/\/[^/?#]*/iu;
const ALPHABET = 'abcdefghijklmnopqrstuvwxyz';

function escaped(text: string): string {
  return text.replaceAll(SYNTAX, String.raw`\$&`);
}

/** How the groups of a parameter open: the one around it with what is beside it, and its own. */
interface Openings {
  readonly outer: string;
  readonly own: string;
}

/** A parameter as `path-to-regexp` writes it (`tokensToRegexp`). */
function writtenParameter(parameter: Parameter, { outer, own }: Openings): string {
  const { modifier, pattern } = parameter;
  const prefix = escaped(parameter.prefix);
  const suffix = escaped(parameter.suffix);
  if (pattern === '') {
    return `(?:${prefix}${suffix})${modifier}`;
  }
  if (prefix === '' && suffix === '') {
    return `${own}${pattern})${modifier}`;
  }
  if (modifier !== '*' && modifier !== '+') {
    return `${outer}${prefix}${own}${pattern})${suffix})${modifier}`;
  }
  const more = `(?:${suffix}${prefix}(?:${pattern}))*`;
  return `${outer}${prefix}${own}(?:${pattern})${more})${suffix})${modifier === '*' ? '?' : ''}`;
}

/** The parameters of a rule, and the group each its path takes with its slash is captured in. */
interface Slashed {
  readonly parameters: readonly Parameter[];
  readonly names: ReadonlyMap<Token, string>;
  /** Whether the path has nothing else in it. */
  readonly alone: boolean;
}

const AS_BUILT: Slashed = { parameters: [], names: new Map(), alone: false };

/**
 * What captures a slash where the request leaves out each parameter of `names` (`ROOT_GROUP`).
 *
 * A lookahead that always holds, whose group is optional: it is matched one way and no other, so the
 * rest of the pattern is tried once. As an alternative beside nothing it would be tried twice, and
 * the edge would pass a long path on for what the test may cost (`patternCost`).
 */
function rootOf(tokens: readonly Token[], names: ReadonlyMap<Token, string>): string {
  const left = tokens
    .filter((token) => !names.has(token))
    .map((token) => {
      return typeof token === 'string'
        ? escaped(token)
        : writtenParameter(token, { outer: '(?:', own: '(?:' });
    });
  return String.raw`(?=(?:(?=${left.join('')}(?:\/)?$)(?<${ROOT_GROUP}>\/))?)`;
}

/** The pattern of a rule of these tokens, as `next build` hands it to an adapter, and as `slashed`. */
function patternOf(tokens: readonly Token[], { names, alone }: Slashed): string {
  const body = tokens.map((token) => {
    if (typeof token === 'string') {
      return escaped(token);
    }
    const name = names.get(token);
    return writtenParameter(token, { outer: name === undefined ? '(?:' : `(?<${name}>`, own: '(' });
  });
  const root = alone ? rootOf(tokens, names) : '';
  // Made of the build's own configuration, at build time, as the build makes it.
  // eslint-disable-next-line security/detect-non-literal-regexp, require-unicode-regexp
  return new RegExp(String.raw`^${root}${body.join('')}(?:\/)?$`).source;
}

function isParameter(token: Token): token is Parameter {
  return typeof token !== 'string';
}

/** Whether a request may leave a parameter out, and the slash before it with it. */
function mayBeAbsent(parameter: Parameter): boolean {
  return (
    parameter.prefix === '/' &&
    parameter.suffix === '' &&
    parameter.pattern !== '' &&
    (parameter.modifier === '*' || parameter.modifier === '?')
  );
}

/** Where the path of a URL is: after its host, where it names one, and before its query. */
function pathOf(url: string): { readonly from: number; readonly end: number } {
  const from = AUTHORITY.exec(url)?.[0].length ?? 0;
  const length = url.slice(from).search(/[#?]/u);
  return { from, end: length === -1 ? url.length : from + length };
}

/** `url` with its references as `slashed` counts and names them: with the slash, in its path. */
function referring(url: string, { parameters, names, alone }: Slashed): string {
  const { from, end } = pathOf(url);
  const written = url.replaceAll(
    REFERENCE,
    (reference, slash: string, digits: string, at: number) => {
      const place = Number(digits);
      const parameter = parameters[place - 1];
      if (parameter === undefined) {
        return reference;
      }
      const name = names.get(parameter);
      if (name !== undefined && slash !== '' && at >= from && at < end) {
        return `$${name}`;
      }
      // A group with a slash in it opens ahead of the parameter's own, and is counted before it.
      const ahead = parameters.slice(0, place).filter((each) => names.has(each)).length;
      return `${slash}$${String(place + ahead + (alone ? 1 : 0))}`;
    },
  );
  return alone ? `${written.slice(0, from)}$${ROOT_GROUP}${written.slice(from)}` : written;
}

/** Where a rule sends a request, or its client; `undefined` for a rule of headers alone. */
function targetOf(route: Route): string | undefined {
  if (route.destination !== undefined || route.status === undefined) {
    return route.destination;
  }
  return Object.entries(route.headers ?? {}).find(
    ([name]) => name.toLowerCase() === 'location',
  )?.[1];
}

/** The parameters the path of `target` takes that a request may leave out, each named. */
function slashedIn(target: string, parameters: readonly Parameter[]): Slashed | undefined {
  const { from, end } = pathOf(target);
  const absent = new Set<Parameter>();
  const rest = target.slice(from, end).replaceAll(FILLED_SEGMENT, (segment, place: string) => {
    const parameter = parameters[Number(place) - 1];
    if (parameter === undefined || !mayBeAbsent(parameter)) {
      return segment;
    }
    absent.add(parameter);
    return '';
  });
  const alone = rest === '';
  if (
    absent.size === 0 ||
    absent.size > ALPHABET.length ||
    (alone && absent.size === 1) ||
    // Text the path would begin with, and a host before it go on with (`https://a.example/:path*.json`).
    !(alone || rest.startsWith('/'))
  ) {
    return undefined;
  }
  const names = new Map<Token, string>();
  for (const parameter of absent) {
    names.set(parameter, `${SLASHED_GROUP}${ALPHABET.charAt(names.size)}`);
  }
  return { parameters, names, alone };
}

/** The headers a rule sets, each value referring to the parameters as the rule's pattern now has them. */
function headersReferring(headers: NonNullable<Route['headers']>, slashed: Slashed) {
  const referred: Record<string, string> = {};
  for (const [name, value] of Object.entries(headers)) {
    referred[name] = referring(value, slashed);
  }
  return referred;
}

function withSlashes(route: Route, parse: () => Parse): Route {
  const { source } = route;
  const target = targetOf(route);
  if (
    source === undefined ||
    target?.includes('/$') !== true ||
    // The rules `next build` writes itself, whose patterns it leaves otherwise.
    route.priority === true
  ) {
    return route;
  }
  const tokens = parse()(source, { delimiter: '/' });
  const slashed = slashedIn(
    target,
    tokens.filter((token) => isParameter(token)),
  );
  // A pattern written otherwise than its source reads is left as it came.
  if (slashed === undefined || patternOf(tokens, AS_BUILT) !== route.sourceRegex) {
    return route;
  }
  return {
    ...route,
    sourceRegex: patternOf(tokens, slashed),
    ...(route.destination !== undefined && { destination: referring(route.destination, slashed) }),
    ...(route.headers !== undefined && { headers: headersReferring(route.headers, slashed) }),
  };
}

type Tables = Pick<
  BuildContext['routing'],
  'beforeMiddleware' | 'beforeFiles' | 'afterFiles' | 'fallback'
>;

/** The routing tables of a build, each parameter a request may leave out taking its slash with it. */
export function withOptionalSlashes<T extends Tables>(
  routing: T,
  ctx: Pick<BuildContext, 'projectDir'>,
): T {
  let loaded: { readonly parse: Parse } | undefined;
  const parse = (): Parse => {
    // The application's own copy, which is the one that wrote the patterns.
    loaded ??= createRequire(path.join(ctx.projectDir, 'package.json'))(PATH_TO_REGEXP) as {
      readonly parse: Parse;
    };
    return loaded.parse;
  };
  const read = (table: readonly Route[]): Route[] => table.map((rule) => withSlashes(rule, parse));
  return {
    ...routing,
    beforeMiddleware: read(routing.beforeMiddleware),
    beforeFiles: read(routing.beforeFiles),
    afterFiles: read(routing.afterFiles),
    fallback: read(routing.fallback),
  };
}
