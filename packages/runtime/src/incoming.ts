import {
  HEADER_RULES_JUDGED_HEADER,
  MIDDLEWARE_DONE_HEADER,
  MIDDLEWARE_REWRITE_STATUS_HEADER,
  ORIGINAL_URL_HEADER,
  PLATFORM_REQUEST_HEADERS,
  REDIRECTS_JUDGED_HEADER,
  SERVED_GENERATION_HEADER,
} from '@stayingupwind/core/paas';
import {
  BYPASS_QUERY_PREFIXES,
  compiledBoundedHtmlLimitedBots,
  defersMetadata,
  isBotUserAgent,
  isHtmlLimitedBotUserAgent,
  isNextOwnList,
  longestAffordable,
  NEXT_ROUTER_PREFETCH_HEADER,
  NEXT_ROUTER_STATE_TREE_HEADER,
  patternCost,
  unsafeSourcePatternReason,
} from '@stayingupwind/core/request';

import type { ServedObservation } from './cache/host.ts';

/**
 * What an incoming request says about itself.
 *
 * Every function here reads the client's request — its headers, its URL — and nothing of the
 * deployment: no store, no routing table, no entrypoint. They are the first thing request
 * handling does with a request and the last thing that has to change when routing does.
 */

const RSC_HEADER = 'rsc';
const USER_AGENT_HEADER = 'user-agent';

/** The headers the edge adds for the Function's own use; Next.js never sees them. */
export function stripPlatformHeaders(headers: Headers): Headers {
  const out = new Headers(headers);
  for (const name of PLATFORM_REQUEST_HEADERS) {
    out.delete(name);
  }
  return out;
}

/** A status a rewrite takes from its middleware: one a response can be made with, other than 200. */
const REWRITE_STATUS = /^(?:20[1-9]|2[1-9]\d|[345]\d{2})$/u;

/**
 * The status the middleware the edge ran gave its rewrite (`MIDDLEWARE_REWRITE_STATUS_HEADER`), for
 * the route it rewrote to to be answered under, where the edge ran the middleware
 * (`MIDDLEWARE_DONE_HEADER`) and the status is one a rewrite takes: none for anything else, which
 * leaves the route its own. The edge strips the platform's headers off what a client sends, so only
 * the edge names one.
 */
export function edgeRewriteStatusOf(headers: Headers): number | undefined {
  if (headers.get(MIDDLEWARE_DONE_HEADER) !== '1') {
    return undefined;
  }
  const value = headers.get(MIDDLEWARE_REWRITE_STATUS_HEADER);
  return value !== null && REWRITE_STATUS.test(value) ? Number(value) : undefined;
}

/**
 * Whether the edge lays the header rules of `next.config` on this request's answer itself: it ran the
 * middleware (`MIDDLEWARE_DONE_HEADER`), and judged the rules on the request as the client sent it,
 * before that (`HEADER_RULES_JUDGED_HEADER`). Routing leaves them out then (`routingTables`), and the
 * answer says so (`withHeaderRulesLeft`). Only the edge names either: it strips the platform's
 * headers off what a client sends.
 */
export function edgeJudgesHeaderRules(headers: Headers): boolean {
  return (
    headers.get(MIDDLEWARE_DONE_HEADER) === '1' && headers.get(HEADER_RULES_JUDGED_HEADER) === '1'
  );
}

/**
 * Whether the edge asked the redirects of `next.config` itself: it ran the middleware
 * (`MIDDLEWARE_DONE_HEADER`), and asked them of the request as the client sent it, before that
 * (`REDIRECTS_JUDGED_HEADER`). None claimed the request, and Next.js asks none of what a middleware
 * made of it (`resolve-routes.ts`): routing leaves them out then (`routingTables`), and so is the
 * redirect of a path that repeats a slash (`redirectedBeforeRouting`), which is the client's own path's.
 * Only the edge names either header, as above.
 */
export function edgeJudgedRedirects(headers: Headers): boolean {
  return (
    headers.get(MIDDLEWARE_DONE_HEADER) === '1' && headers.get(REDIRECTS_JUDGED_HEADER) === '1'
  );
}

/** The URL the client asked for: the edge names it when it rewrote the request, else it is this one. */
export function initUrlOf(request: Request): string {
  const original = request.headers.get(ORIGINAL_URL_HEADER);
  const url = new URL(request.url);
  return original === null ? request.url : new URL(original, url.origin).href;
}

/**
 * Where a key of a query may begin with one of `BYPASS_QUERY_PREFIXES`, read off a URL or its query
 * as text: after a `?` or a `&`, each letter spelled as it is or escaped, which the query's parser
 * reads back as the same letter (`%6ExtPid` is `nxtPid`). Wider than the prefixes — in either case of
 * each letter, after any `?` or `&` of the text, a path's own among them — and never narrower: what it
 * finds is judged key by key (`isRouteParameterKey`).
 */
const ROUTE_PARAMETER_KEY_START = /[&?](?:n|%6e)(?:x|%78)(?:t|%74)(?:[ip]|%49|%50)/iu;

/**
 * Whether Next.js reads `key` as its own rather than the application's: a route parameter
 * (`nxtPorgSlug`) or an interception marker (`nxtI…`), which a handler Next.js's own server does not
 * wrap takes its route parameters from, over what its path matches (`normalizeQueryParams`, in
 * `RouteModule.prepare`) — what routing writes into a dynamic route's destination for them. The
 * prefix alone is an ordinary key, as Next.js reads it (`normalizeNextQueryParam`).
 */
export function isRouteParameterKey(key: string): boolean {
  return BYPASS_QUERY_PREFIXES.some(
    (prefix) => key.length > prefix.length && key.startsWith(prefix),
  );
}

/**
 * The key of one pair of a query (`name=value`), as Next.js reads it: by the query's own parser,
 * handed the pair behind a `&`, which it skips, so that a `?` the pair begins with stays the key's
 * own, as it does within a query.
 */
function keyOf(pair: string): string {
  return new URLSearchParams(`&${pair}`).keys().next().value ?? '';
}

/**
 * Take the keys Next.js reads as its own (`isRouteParameterKey`) out of `url`'s query, and say
 * whether there were any. Every other pair stays where it was, spelled as it was.
 *
 * They are routing's to write: a dynamic route names its parameters in the query it hands the
 * route's handler (`?nxtPid=$nxtPid`), and the handler reads them from there. Next.js fixed the
 * same keys sent by a client (GHSA-492v-c6pp-mqqv) only for the requests its own server routes, so
 * a client's are not handed on here: a page's parameters are the ones routing matched from its
 * path. Only a query that may hold one (`ROUTE_PARAMETER_KEY_START`) is split into its pairs; any
 * other is left as it is, unparsed.
 *
 * What is kept is set behind a `?` of its own: the URL takes one leading `?` off whatever it is set
 * to, and handed the pairs alone, it took the one a first pair began with — a pair that is no route
 * parameter (`?nxtPid`, a key of its own, after the query's own `?`) came back as one (`nxtPid`).
 */
export function dropRouteParameterKeys(url: URL): boolean {
  const { search } = url;
  if (!ROUTE_PARAMETER_KEY_START.test(search)) {
    return false;
  }
  const pairs = search.slice(1).split('&');
  const kept = pairs.filter((pair) => !isRouteParameterKey(keyOf(pair)));
  if (kept.length === pairs.length) {
    return false;
  }
  url.search = kept.length === 0 ? '' : `?${kept.join('&')}`;
  return true;
}

/**
 * What a request is handled with (`input`), its request without the keys of its query Next.js reads
 * as its own (`dropRouteParameterKeys`): a copy of both where the query held one, and `input` itself
 * otherwise — as for every request an application's own links make, which is neither parsed nor
 * copied (`ROUTE_PARAMETER_KEY_START`, read off the request's URL).
 *
 * What a handler is told the client asked for (`initURL`) follows, where it is the request's own
 * URL: an image's source is told the URL it is asked by (`sourceInput`), and kept as it was, that
 * still held a key the request no longer did.
 */
export function withoutRouteParameterKeys<
  T extends { readonly request: Request; readonly initURL?: string },
>(input: T): T {
  const href = input.request.url;
  if (!ROUTE_PARAMETER_KEY_START.test(href)) {
    return input;
  }
  const url = new URL(href);
  if (!dropRouteParameterKeys(url)) {
    return input;
  }
  const request = new Request(url, input.request);
  return input.initURL === href
    ? { ...input, request, initURL: request.url }
    : { ...input, request };
}

/**
 * The path and query a resume renders for, without the keys Next.js reads its own route parameters
 * from (`dropRouteParameterKeys`). The edge sends a class shell's member by its own path, and the
 * parameters come from that path.
 */
export function resumeUrl(request: Request): string {
  const url = new URL(request.url);
  dropRouteParameterKeys(url);
  return `${url.pathname}${url.search}`;
}

export function isRscRequest(request: Request): boolean {
  return request.headers.get(RSC_HEADER) === '1';
}

/** A navigation whose segments are cached and whose router asks for only the page's head. */
export function isMetadataOnlyRscRequest(
  request: Request,
  prefetchHeader = NEXT_ROUTER_PREFETCH_HEADER,
): boolean {
  if (!isRscRequest(request) || request.headers.has(prefetchHeader)) {
    return false;
  }
  const tree = request.headers.get(NEXT_ROUTER_STATE_TREE_HEADER);
  // Ordinary navigations keep their existing path without decoding or parsing the router state.
  if (tree?.includes('metadata-only') !== true) {
    return false;
  }
  try {
    const state: unknown = JSON.parse(decodeURIComponent(tree));
    return Array.isArray(state) && state[3] === 'metadata-only';
  } catch {
    // Next.js still validates malformed router state when the usual path invokes its handler.
    return false;
  }
}

/** The pathname a shell's RSC twins hang off: the build names the root's `/index`. */
export function rscBase(pathname: string): string {
  return pathname === '/' ? '/index' : pathname;
}

export function hasBody(method: string): boolean {
  return method !== 'GET' && method !== 'HEAD';
}

/**
 * The longest user agent Next.js 16.5 judges at all: a longer one it takes for no bot, and streams
 * to (`isOversizedUserAgent`, `shared/lib/router/utils/is-bot.ts`). An earlier one runs the list on
 * an agent of any length. No list is run on a longer one here, whichever Next.js it is.
 */
const MAX_JUDGED_USER_AGENT_LENGTH = 1024;

interface CompiledBotsEntry {
  readonly invalid?: true;
  readonly regex: RegExp | undefined;
  /** The longest agent `regex` is run on: past it, what the list says of one is not known here. */
  readonly maxLength: number;
}

/** `htmlLimitedBots` compiled, with the longest agent it is run on, cached per pattern. */
const botsByPattern = new Map<string, CompiledBotsEntry>();

function compileBotsPattern(pattern: string): RegExp | undefined {
  try {
    // Compiled as Next.js compiles it, case-insensitive and without the unicode flag.
    // eslint-disable-next-line security/detect-non-literal-regexp, require-unicode-regexp
    return new RegExp(pattern, 'i');
  } catch {
    return undefined;
  }
}

function buildBotsEntry(pattern: string): CompiledBotsEntry {
  const rawRegex = compileBotsPattern(pattern);
  if (rawRegex === undefined) {
    return { invalid: true, regex: undefined, maxLength: 0 };
  }
  if (unsafeSourcePatternReason(pattern, ['i']) !== undefined) {
    return { regex: undefined, maxLength: 0 };
  }
  // Simplified to a shape whose cost the agent's length bounds, or run as it is written for as long
  // as that is affordable.
  const bounded = compiledBoundedHtmlLimitedBots(pattern);
  if (bounded !== undefined) {
    return { regex: bounded, maxLength: MAX_JUDGED_USER_AGENT_LENGTH };
  }
  const affordable = Math.max(0, longestAffordable(patternCost(pattern, 'i', false)));
  return { regex: rawRegex, maxLength: Math.min(MAX_JUDGED_USER_AGENT_LENGTH, affordable) };
}

function botsEntryOf(pattern: string): CompiledBotsEntry {
  let entry = botsByPattern.get(pattern);
  if (entry === undefined) {
    entry = buildBotsEntry(pattern);
    botsByPattern.set(pattern, entry);
  }
  return entry;
}

/**
 * Whether the application's `htmlLimitedBots` names this visitor, whom Next.js sends blocking
 * metadata rather than streams it: tested as Next.js tests it — case-insensitive, anywhere in the
 * user agent (`shouldServeStreamingMetadata`, `server/lib/streaming-metadata.ts`) — or Next.js's own
 * list when the build recorded no pattern, or an empty one, which Next.js reads as none
 * (`htmlLimitedBots || HTML_LIMITED_BOT_UA_RE_STRING`) rather than as naming everyone. That list,
 * recorded in either version's spelling (`isNextOwnList`), is read without being compiled.
 *
 * `undefined` where the list is not run on the agent: one longer than it is bounded for
 * (`CompiledBotsEntry.maxLength`: 1024 characters at the most, none under a pattern that backtracks
 * without bound), which may be one it names.
 */
export function namedByList(request: Request, pattern: string | undefined): boolean | undefined {
  const userAgent = request.headers.get(USER_AGENT_HEADER);
  if (userAgent === null || userAgent === '') {
    return false;
  }
  if (pattern === undefined || pattern === '' || isNextOwnList(pattern)) {
    return isHtmlLimitedBotUserAgent(userAgent);
  }
  const entry = botsEntryOf(pattern);
  if (entry.invalid === true) {
    return false;
  }
  return userAgent.length > entry.maxLength ? undefined : entry.regex?.test(userAgent);
}

/**
 * Whether Next.js may send this visitor blocking metadata rather than stream it: one the
 * application's list names (`namedByList`), or may name. `false` is certain, and `true` is not, as
 * the list is not run on every agent. So what such a visitor is sent must be whole whether Next.js
 * takes them for a bot or not (`renderWhole`).
 */
export function wantsBlockingMetadata(request: Request, pattern: string | undefined): boolean {
  return namedByList(request, pattern) ?? true;
}

/**
 * Whether Next.js 16.5 sends this visitor blocking metadata, as it judges that
 * (`shouldServeStreamingMetadata`, `server/lib/streaming-metadata.ts`): an agent the application's
 * `htmlLimitedBots` names, tested case-insensitively anywhere in it, or Next.js's own list where the
 * build recorded none — but never an agent that is empty or longer than
 * `MAX_JUDGED_USER_AGENT_LENGTH`, which it takes for no bot at all.
 *
 * What a deployment whose build serves such visitors the stored document asks
 * (`htmlLimitedBotPrerenders`): the page is rendered whole for one only where the document went out
 * without its metadata, and only for an agent Next.js itself would render it whole for. The edge
 * passes on more than that — an agent past its own bound is taken for one the list names — and is
 * answered here as Next.js would answer it. Its list is one the edge runs, which the build declared
 * the capability under alone, so `wantsBlockingMetadata` runs it on every agent Next.js judges.
 */
export function namesHtmlLimitedBot(request: Request, pattern: string | undefined): boolean {
  const { length } = request.headers.get(USER_AGENT_HEADER) ?? '';
  return length <= MAX_JUDGED_USER_AGENT_LENGTH && wantsBlockingMetadata(request, pattern);
}

/** Whether a stored document is withheld from the visitor, of the headers it was stored with. */
export type Withheld = (stored: Readonly<Record<string, unknown>> | undefined) => boolean;

/**
 * Who a stored document is withheld from, on a deployment that serves the stored document to the
 * visitors `htmlLimitedBots` names (`htmlLimitedBotPrerenders`): one that went out without its
 * metadata (`defersMetadata`), from a visitor Next.js sends blocking metadata to
 * (`namesHtmlLimitedBot`) — asked in that order, so that the list is run only of such a document.
 */
export function withheldFrom(request: Request, pattern: string | undefined): Withheld {
  return (stored) => defersMetadata(stored) && namesHtmlLimitedBot(request, pattern);
}

/**
 * Whether the visitor is a crawler, by the list Next.js keeps for the question (`isBot`,
 * `shared/lib/router/utils/is-bot.ts`): the one crawler that runs a browser, Googlebot, and every
 * agent limited to the HTML it is sent. Not the same question as `wantsBlockingMetadata`, which an
 * application may answer with a list of its own; this one Next.js decides alone.
 */
export function isCrawler(request: Request): boolean {
  const userAgent = request.headers.get(USER_AGENT_HEADER);
  return userAgent !== null && userAgent !== '' && isBotUserAgent(userAgent);
}

/** `<generationId>;colo=<colo>;at=<ms>`: what the edge observed when it asked. */
export function observationOf(request: Request): ServedObservation | undefined {
  const value = request.headers.get(SERVED_GENERATION_HEADER);
  if (value === null) {
    return undefined;
  }
  const [generationId = '', ...parts] = value.split(';');
  const fields = new Map(parts.map((part) => part.split('=', 2) as [string, string | undefined]));
  const atText = fields.get('at');
  const at = atText !== undefined && /^\d+$/u.test(atText) ? Number(atText) : NaN;
  if (generationId === '' || !Number.isSafeInteger(at) || at < 0) {
    return undefined;
  }
  const colo = fields.get('colo');
  return { generationId, at, ...(colo !== undefined && colo !== '' && { colo }) };
}
