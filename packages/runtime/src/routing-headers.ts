import type { ServerResponse } from 'node:http';

import { judgedHeaderRulesOf } from '@stayingupwind/core/bundle';
import { type HeaderRule, headerRulesFor } from '@stayingupwind/core/manifest';
import {
  HEADER_RULES_AFTER_COOKIE_COUNT_HEADER,
  HEADER_RULES_AFTER_HEADER,
  layLinkAhead,
  MIDDLEWARE_DONE_HEADER,
  MIDDLEWARE_SET_COOKIE_HEADER,
  unhandedCookies,
  unsentCookies,
} from '@stayingupwind/core/paas';
import { HOP_BY_HOP_HEADERS, PLATFORM_HEADER_PREFIX } from '@stayingupwind/core/request';

import type { NodeHandler } from './app-module.ts';
import { initUrlOf } from './incoming.ts';
import { markProxied } from './proxied-mark.ts';
import { withHeadersChanged } from './reframe.ts';
import type { RoutedInput } from './serve.ts';
import type { Store } from './store.ts';

const SET_COOKIE = 'set-cookie';
const LINK = 'link';
const CONNECTION = 'connection';
/** A count as the runtime writes it (`noteLaterHeaderRules`) and the edge reads it. */
const COUNT = /^[1-9]\d*$/u;

type Rules = Parameters<typeof headerRulesFor>[0];
const beforeMiddleware = new WeakMap<Store, Rules>();
const NO_HEADERS = /* @__PURE__ */ new Headers();

/** The edge keeps the original request. A middleware may have replaced a header or cookie,
 * so only the rules determined by the original URL can be read again inside a Function. */
function byUrl(rule: HeaderRule): boolean {
  return (
    rule.phase === 'beforeMiddleware' &&
    rule.has?.some(({ type }) => type === 'header' || type === 'cookie') !== true &&
    rule.missing?.some(({ type }) => type === 'header' || type === 'cookie') !== true
  );
}

/** A Pages handler needs to see the initial response before Next.js supplies any defaults. */
function seedInitial(
  response: ServerResponse,
  store: Store,
  initURL: string,
): Record<string, string> | undefined {
  let rules = beforeMiddleware.get(store);
  if (rules === undefined) {
    const original = judgedHeaderRulesOf(store.manifest);
    rules = { ...original, headerRules: original.headerRules?.filter((rule) => byUrl(rule)) };
    beforeMiddleware.set(store, rules);
  }
  if ((rules.headerRules?.length ?? 0) === 0) return undefined;
  const { headers } = headerRulesFor(rules, new URL(initURL), NO_HEADERS);
  for (const [name, value] of Object.entries(headers)) {
    if (!pagesField(name)) continue;
    try {
      response.setHeader(name, value);
      // Node exposes the original value to the handler. The bridge compares Fetch fields,
      // which lose only HTTP whitespace at each end, even if the handler did nothing.
      if (/^[\t ]|[\t ]$/u.test(value)) {
        headers[name] = new Headers([[name, value]]).get(name) ?? value;
      }
    } catch {
      // A path capture can put a slash in a field name. Omit just that field, as the
      // edge does in setConfigured. It was never set, so it is not a removal either.
      Reflect.deleteProperty(headers, name);
    }
  }
  return headers;
}

/**
 * Pages handlers write to the response the router started. The bridge and edge still own
 * framing and protocol fields, and cookies and links have their own merge rules.
 */
function pagesField(name: string): boolean {
  return (
    name !== SET_COOKIE &&
    name !== LINK &&
    name !== 'content-length' &&
    !name.startsWith(PLATFORM_HEADER_PREFIX) &&
    !HOP_BY_HOP_HEADERS.includes(name)
  );
}

/**
 * Next.js runs Pages handlers on the response that already carries the router's headers. Laying
 * them after the render discarded res.setHeader and res.removeHeader, and let Next.js supply
 * defaults for Cache-Control and Content-Type even when the router had set them.
 *
 * A prerender can answer without calling the handler. Leave the headers for routing in that case.
 */
export class PagesHeaders {
  readonly #headers: Headers;
  readonly #store: Store;
  readonly #initURL: string;
  readonly #defaults: Readonly<Record<string, string>> | undefined;
  initial: Record<string, string> | undefined;
  applied: 'none' | 'some' | 'all' = 'none';

  constructor(
    headers: Headers,
    store: Store,
    initURL: string,
    defaults?: Readonly<Record<string, string>>,
  ) {
    this.#headers = headers;
    this.#store = store;
    this.#initURL = initURL;
    this.#defaults = defaults;
  }

  /** A conditional rule or middleware may have set a value only the edge knows. In its absence
   * Next.js fills these two defaults (send-payload.ts). A Pages API sends its own values. */
  overrides(name: string, value: string): boolean {
    return (this.initial?.[name] ?? this.#defaults?.[name]) !== value;
  }

  wrap(handler: NodeHandler): NodeHandler {
    return (request, response, context) => {
      let all = true;
      if (
        (typeof __UPWIND_EDGE_PAGES_HEADERS__ === 'undefined' || __UPWIND_EDGE_PAGES_HEADERS__) &&
        this.#headers.has(HEADER_RULES_AFTER_HEADER)
      ) {
        this.initial = seedInitial(response, this.#store, this.#initURL);
      }
      for (const [name, value] of this.#headers) {
        if (pagesField(name)) response.setHeader(name, value);
        else all = false;
      }
      this.applied = all ? 'all' : 'some';
      return handler(request, response, context);
    };
  }
}

/**
 * When the edge ran middleware it lays the rules it judged after the Function answers. Tell it
 * which fields the Pages handler wrote after those rules, beside the later routing phases. Take
 * the marker only from routing, never from the application response.
 */
function notePagesFields(
  headers: Headers,
  added: Headers,
  own: Headers,
  pages: PagesHeaders,
): void {
  const later = added.get(HEADER_RULES_AFTER_HEADER);
  if (later === null) return;
  const names = later === '' ? [] : [later];
  for (const [name, value] of own) {
    if (pagesField(name) && !added.has(name) && pages.overrides(name, value)) names.push(name);
  }
  const { initial } = pages;
  if (initial !== undefined) {
    // A removal is a final decision too. An unchanged field still takes the edge's middleware.
    for (const name of Object.keys(initial)) {
      if (pagesField(name) && !added.has(name) && !own.has(name)) names.push(name);
    }
  }
  headers.set(HEADER_RULES_AFTER_HEADER, names.join(','));
}

/**
 * The headers routing decided a response carries — `next.config` header rules, what the
 * middleware set — added to a response the deployment made. App Router responses take routing's
 * headers, while a Pages Router handler can replace them with res.setHeader.
 * Cookies accumulate (`layRoutingCookies`),
 * and routing's `Link` goes ahead of the handler's own preloads rather than in their place
 * (`layLinkAhead`). Another origin's answer is laid the other way round
 * (`withRoutingHeadersOverProxied`).
 *
 * `handled` is what the handler answered: its request, as the middleware handed it on, and the URL
 * the client asked for. Absent for an answer no handler of the application's made.
 */
export function withRoutingHeaders(
  response: Response,
  added: Headers | undefined,
  handled?: Pick<RoutedInput, 'initURL' | 'request' | 'pagesHeaders'>,
): Response {
  if (added === undefined) {
    return response;
  }
  // With ordinary fields alone the Node response is already final. Keep its stream and headers.
  const state = handled?.pagesHeaders;
  if (state?.applied === 'all') return response;
  const pages = state?.applied === 'some' ? state : undefined;
  return withHeadersChanged(response, (headers) => {
    for (const [name, value] of added) {
      if (name === LINK) {
        layLinkAhead(headers, value);
      } else if (name !== SET_COOKIE && (pages === undefined || !pagesField(name))) {
        headers.set(name, value);
      }
    }
    if (pages !== undefined) notePagesFields(headers, added, response.headers, pages);
    layCookiesOf(
      headers,
      added,
      handled && {
        url: handled.initURL,
        handed: handled.request.headers.get(MIDDLEWARE_SET_COOKIE_HEADER) ?? undefined,
      },
    );
  });
}

/**
 * Another origin's answer to an external rewrite, with routing's headers under its own: a header the
 * origin names is the origin's, and routing's goes out only where it names none, as the edge answers
 * a rewrite it proxies itself. Next.js sends the origin's too, whatever its router collected. For a
 * rewrite the middleware makes, the router sets what it collected on the response and the proxy
 * writes the origin's over it (`router-server.ts`, `proxy-request.ts`). For one of `next.config` it
 * hands the proxy nothing (`resHeaders: null`, `resolve-routes.ts`), so there a header the origin
 * leaves unnamed is missing, where routing's goes out here. Cookies accumulate, as on any answer.
 * None of the origin's is the platform's: those were taken off as it answered (`externalRewrite`),
 * so what routing says to the edge stands.
 *
 * Where the edge ran the middleware and lays what it collected on the answer as well
 * (`MIDDLEWARE_DONE_HEADER`), the answer says it is proxied and what was laid on it here
 * (`markProxied`): the edge could not tell a rule's from the origin's own, and the middleware's goes
 * out in place of the one and not the other.
 */
export function withRoutingHeadersOverProxied(
  request: Request,
  response: Response,
  added: Headers | undefined,
): Response {
  const told = request.headers.get(MIDDLEWARE_DONE_HEADER) === '1';
  if (added === undefined && !told) {
    return response;
  }
  return withHeadersChanged(response, (headers) => {
    const laid = added === undefined ? [] : layUnder(headers, added, initUrlOf(request));
    if (told) {
      markProxied(headers, laid);
    }
  });
}

/**
 * Lay on `headers`, another origin's answer to a client that asked for `url`, what of `added` they
 * do not name, cookies beside their own, and say which.
 */
function layUnder(headers: Headers, added: Headers, url: string): string[] {
  // Security headers are no exception, on purpose: an origin's `Content-Security-Policy` or
  // `X-Frame-Options` stands over the application's, as under `next start`. Under the application's
  // policy, a page with one of its own would break here that works there; and a rewrite to an origin
  // already serves that origin's HTML as the application's own. An application that needs its policy
  // on such a page answers it from a route handler, over whose headers routing's win
  // (`withRoutingHeaders`).
  const oneHop = keptToOneHop(added);
  const laid = [...added.keys()].filter(
    (name) => name !== SET_COOKIE && !oneHop.has(name) && !headers.has(name),
  );
  for (const name of laid) {
    headers.set(name, added.get(name) ?? '');
  }
  if (!oneHop.has(SET_COOKIE)) {
    layCookiesOf(headers, added, { url });
  }
  return laid;
}

/**
 * The fields of routing's that its own `Connection` keeps to one hop, that field among them, and
 * with its cookies their count. They are left out here, as the edge leaves them out of an answer it
 * proxies itself: the answer goes on with the origin's `Connection`, which says nothing of
 * routing's fields, as routing's says nothing of the origin's.
 */
function keptToOneHop(added: Headers): ReadonlySet<string> {
  const names = new Set<string>();
  const connection = added.get(CONNECTION);
  if (connection === null) {
    return names;
  }
  names.add(CONNECTION);
  for (const option of connection.split(',')) {
    names.add(option.trim().toLowerCase());
  }
  if (names.has(SET_COOKIE)) {
    names.add(HEADER_RULES_AFTER_COOKIE_COUNT_HEADER);
  }
  return names;
}

/** What the cookies of an answer are weighed against routing's by (`unsentCookies`). */
interface Weighed {
  /** What the client asked for: a cookie that names no path is kept under its directory. */
  readonly url: string;
  /** The cookies of the middleware's that its handler was handed, and Next.js wrote back on it. */
  readonly handed?: string | undefined;
}

function layCookiesOf(headers: Headers, added: Headers, by?: Weighed): void {
  const routed = added.getSetCookie();
  if (routed.length > 0) {
    layRoutingCookies(headers, routed, laterCookieCount(added, routed.length), by);
  }
}

/**
 * Routing's cookies beside the handler's: ahead of them, as Next.js puts a middleware's ahead of
 * those the handler sets (`patchSetHeaderWithCookieSupport`, `server/lib/patch-set-header.ts`). A
 * browser keeps the last of a cookie set twice, so what the handler says of a cookie stands over
 * what the middleware said of it on the way in. Each of routing's is sent once, where routing
 * writes it last (`lastWrites`). The handler's own keep their order and their repeats: a cookie it
 * writes again after deleting it is still its last write.
 *
 * Its copies of routing's are left out: one written alike, and one Next.js wrote back as the
 * render's own, of what it was `handed` (`mergeMiddlewareCookies`), with less of it — the copy
 * of a deletion by `Max-Age=0` has lost the `Max-Age`, and would set the cookie again
 * (`unsentCookies`). The edge lays a middleware it ran by the same rules (`layOwnCookiesLast`).
 *
 * The `later` block, which the edge takes off the end as the routing phases' after the rules it
 * judged (`noteLaterHeaderRules`, `takeLaterRuleCookies`), stays last and whole.
 */
function layRoutingCookies(
  headers: Headers,
  routed: readonly string[],
  later: number,
  by: Weighed | undefined,
): void {
  const ahead = lastWrites(routed.slice(0, routed.length - later));
  const last = routed.slice(routed.length - later);
  const own = unsentCookies(
    headers.getSetCookie(),
    ahead,
    by?.handed,
    by && new URL(by.url).pathname,
  );
  headers.delete(SET_COOKIE);
  for (const cookie of ahead) headers.append(SET_COOKIE, cookie);
  for (const cookie of own) headers.append(SET_COOKIE, cookie);
  // Not one less for a cookie the handler set as well: the edge counts this block from the end.
  for (const cookie of last) headers.append(SET_COOKIE, cookie);
}

/**
 * Take off what routing collected the cookies of the rules that give way to the middleware's, where
 * the edge ran it: the ones under a name it set (`handed`, its `x-middleware-set-cookie`). The edge
 * sends the middleware's ahead of all this Function answers with, a rule's and the handler's own,
 * which it cannot tell apart (`layOwnCookiesLast`): a rule's left here would outlast them.
 */
export function giveWayToMiddleware(added: Headers | undefined, handed: string | null): void {
  const ruled = added?.getSetCookie() ?? [];
  if (added === undefined || handed === null || ruled.length === 0) {
    return;
  }
  added.delete(SET_COOKIE);
  for (const cookie of unhandedCookies(ruled, handed)) added.append(SET_COOKIE, cookie);
}

/**
 * Each of `cookies` once, where it is written last. An earlier copy of a cookie written again later
 * changes nothing a browser keeps; keeping the first of them instead would let a write between the
 * two outlast the second.
 */
function lastWrites(cookies: readonly string[]): string[] {
  return cookies.filter((cookie, index) => !cookies.includes(cookie, index + 1));
}

/** How many of routing's cookies end the answer for the edge: none unless the runtime said so. */
function laterCookieCount(added: Headers, routed: number): number {
  const value = added.get(HEADER_RULES_AFTER_COOKIE_COUNT_HEADER);
  return value !== null && COUNT.test(value) ? Math.min(Number(value), routed) : 0;
}
