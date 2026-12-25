import {
  HEADER_RULES_AFTER_COOKIE_COUNT_HEADER,
  layLinkAhead,
  MIDDLEWARE_DONE_HEADER,
  MIDDLEWARE_SET_COOKIE_HEADER,
  unhandedCookies,
  unsentCookies,
} from '@stayingupwind/core/paas';

import { markProxied } from './proxied-mark.ts';
import { withHeadersChanged } from './reframe.ts';

const SET_COOKIE = 'set-cookie';
const LINK = 'link';
const CONNECTION = 'connection';
/** A count as the runtime writes it (`noteLaterHeaderRules`) and the edge reads it. */
const COUNT = /^[1-9]\d*$/u;

/**
 * The headers routing decided a response carries — `next.config` header rules, what the
 * middleware set — added to a response the deployment made. Anything routing said wins over what
 * the handler said, as it does on Next.js's own server; cookies accumulate (`layRoutingCookies`),
 * and routing's `Link` goes ahead of the handler's own preloads rather than in their place
 * (`layLinkAhead`). Another origin's answer is laid the other way round
 * (`withRoutingHeadersOverProxied`).
 *
 * `handled` is the request the handler answered, as the middleware handed it on: absent for an
 * answer no handler of the application's made.
 */
export function withRoutingHeaders(
  response: Response,
  added: Headers | undefined,
  handled?: Request,
): Response {
  if (added === undefined) {
    return response;
  }
  return withHeadersChanged(response, (headers) => {
    for (const [name, value] of added) {
      if (name === LINK) {
        layLinkAhead(headers, value);
      } else if (name !== SET_COOKIE) {
        headers.set(name, value);
      }
    }
    layCookiesOf(headers, added, handled);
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
    const laid = added === undefined ? [] : layUnder(headers, added);
    if (told) {
      markProxied(headers, laid);
    }
  });
}

/** Lay on `headers` what of `added` they do not name, cookies beside their own, and say which. */
function layUnder(headers: Headers, added: Headers): string[] {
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
    layCookiesOf(headers, added);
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

function layCookiesOf(headers: Headers, added: Headers, handled?: Request): void {
  const routed = added.getSetCookie();
  if (routed.length > 0) {
    layRoutingCookies(headers, routed, laterCookieCount(added, routed.length), handled);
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
 * render's own, of what `handled` handed it (`mergeMiddlewareCookies`), with less of it — the copy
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
  handled: Request | undefined,
): void {
  const ahead = lastWrites(routed.slice(0, routed.length - later));
  const last = routed.slice(routed.length - later);
  const own = unsentCookies(
    headers.getSetCookie(),
    ahead,
    handled?.headers.get(MIDDLEWARE_SET_COOKIE_HEADER) ?? undefined,
    handled === undefined ? undefined : new URL(handled.url).pathname,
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
