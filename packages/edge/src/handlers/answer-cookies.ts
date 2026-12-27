import { type MiddlewareResult, unsentCookies } from '@stayingupwind/core/paas';
import {
  type PassthroughResponseContext,
  rewriteSetCookieForPreview,
} from '@stayingupwind/core/request';

/**
 * The order an answer's cookies go out in: what routing collected ahead of the route — a rule's of
 * `next.config`, the middleware's — and then the route's own, as Next.js's server sends them
 * (`patchSetHeaderWithCookieSupport`, `server/lib/patch-set-header.ts`). It matters for a cookie
 * both set: a browser keeps the last, so the route's stands, which ran after the middleware and
 * could read what it set. A cookie a Server Action deletes stays deleted.
 */

const SET_COOKIE_HEADER = 'set-cookie';

/** Lay `cookies`, which routing collected, ahead of the ones an answer carries. */
export function layCookiesAhead(headers: Headers, cookies: readonly string[]): void {
  if (cookies.length === 0) return;
  const own = headers.getSetCookie();
  headers.delete(SET_COOKIE_HEADER);
  for (const cookie of cookies) headers.append(SET_COOKIE_HEADER, cookie);
  for (const cookie of own) headers.append(SET_COOKIE_HEADER, cookie);
}

/** An answer's own cookies among the ones laid on it, and what tells the middleware's copies apart. */
interface OwnCookies {
  /** The answer as it came: its cookies as they were written, before the edge scopes them. */
  readonly answer: Response;
  /** How many of the cookies laid are its own: the first ones, every layer's going after them. */
  readonly count: number;
  /** What the middleware set, and of that what it had the render handed (`setCookie`). */
  readonly middleware: Pick<
    Extract<MiddlewareResult, { kind: 'continue' }>,
    'responseHeaders' | 'setCookie'
  >;
  /** Whether the answer is another origin's, which was handed none of the middleware's. */
  readonly proxied: boolean;
}

interface AnsweredRequest {
  readonly forwarding: PassthroughResponseContext;
  /** The client's request: a cookie that names no path is stored under its path. */
  readonly request: Request;
}

/**
 * Put an answer's own cookies behind the ones routing collected, which were laid after them.
 *
 * But for the copies among them of what the middleware set, which Next.js writes back on the
 * render's response, with less of it (`mergeMiddlewareCookies`): the copy of a deletion by
 * `Max-Age=0` has lost the `Max-Age`, and behind the original it would set the cookie again. Those
 * are left out (`unsentCookies`): the client is sent the original. Only where it is, though: a
 * middleware's own `Connection` keeps its cookies off the answer (`scopedMiddlewareHeaders`), and a
 * route's cookie written like one of those is the only one the client gets.
 */
export function layOwnCookiesLast(
  headers: Headers,
  own: OwnCookies,
  { forwarding, request }: AnsweredRequest,
): void {
  const routed = headers.getSetCookie().slice(own.count);
  if (own.count === 0 || routed.length === 0) return;
  const kept = unsentCookies(
    own.answer.headers.getSetCookie().slice(0, own.count),
    own.middleware.responseHeaders
      .getSetCookie()
      .filter((cookie) => routed.includes(rewriteSetCookieForPreview(cookie, forwarding))),
    own.proxied ? undefined : own.middleware.setCookie,
    new URL(request.url).pathname,
  );
  headers.delete(SET_COOKIE_HEADER);
  for (const cookie of routed) headers.append(SET_COOKIE_HEADER, cookie);
  for (const cookie of kept) {
    headers.append(SET_COOKIE_HEADER, rewriteSetCookieForPreview(cookie, forwarding));
  }
}
