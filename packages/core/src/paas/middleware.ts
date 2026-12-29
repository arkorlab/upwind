import type { MiddlewareMatcher } from '../manifest/schema.ts';
import {
  namesNoFile,
  withoutTrailingSlash,
  withTrailingSlash,
} from '../manifest/trailing-slash.ts';
import {
  type CompiledRule,
  compiledRules,
  type PatternFlags,
  patternOf,
} from '../request/compiled-patterns.ts';
import { matcherConditionsHold } from '../request/conditions.ts';
import { matcherHolds } from './payload-matcher.ts';

/**
 * The middleware protocol as Next.js speaks it over HTTP, for the edge to read a middleware Function's
 * answer without a Node runtime. The same reading `@next/routing` makes inside the application's
 * Function; kept apart so the edge carries none of that package.
 */

const NEXT_HEADER = 'x-middleware-next';
const REWRITE_HEADER = 'x-middleware-rewrite';
const OVERRIDE_HEADERS_HEADER = 'x-middleware-override-headers';
const REQUEST_HEADER_PREFIX = 'x-middleware-request-';
const SET_COOKIE_HEADER = 'set-cookie';
const LINK_HEADER = 'link';
/**
 * The cookies a middleware set, as Next.js hands them to the render that follows it: the router puts
 * the header on the request it renders rather than on the response (`server/lib/router-utils/
 * resolve-routes.ts`), and `cookies()` reads them there as if the client had sent them
 * (`server/async-storage/request-store.ts`, `mergeMiddlewareCookies`).
 */
export const MIDDLEWARE_SET_COOKIE_HEADER = 'x-middleware-set-cookie';
/**
 * The hostnames Next.js's `NextURL` spells `localhost` (`REGEX_LOCALHOST_HOSTNAME`,
 * `server/web/next-url.ts`): an IPv4 loopback address, IPv6's, and the name itself.
 */
const LOOPBACK_HOSTNAME = /^(?:127(?:\.(?:25[0-5]|2[0-4]\d|[01]?\d{1,2})){3}|\[::1\]|localhost)$/u;
/** Middleware-protocol headers that never reach a client. */
const PROTOCOL_HEADERS: ReadonlySet<string> = new Set([
  'content-length',
  MIDDLEWARE_SET_COOKIE_HEADER,
  NEXT_HEADER,
  OVERRIDE_HEADERS_HEADER,
  REWRITE_HEADER,
  'x-middleware-redirect',
  'x-middleware-refresh',
]);
/**
 * What a middleware may not add to a response the edge composed: the body is the edge's, and so is
 * how it is encoded, framed and cached.
 */
const UNMERGEABLE_RESPONSE_HEADERS: ReadonlySet<string> = new Set([
  'cache-control',
  'connection',
  'content-encoding',
  'content-length',
  'content-type',
  'transfer-encoding',
]);

export type MiddlewareResult =
  /** The middleware answered the request itself: a redirect, or a whole response. */
  | { readonly kind: 'responded'; readonly response: Response }
  /**
   * The request goes on, as the middleware left it: to `url` (the request's own, or a rewrite of
   * it on the same origin), with `requestHeaders` for whoever handles it and `responseHeaders`
   * added to whatever answer comes back. `setCookie` is what the middleware set for the render to
   * read (`MIDDLEWARE_SET_COOKIE_HEADER`), kept apart from the request headers: a client's own
   * `x-middleware-*` is dropped on the way to the runtime, and this one must not be.
   */
  | {
      readonly kind: 'continue';
      readonly url: URL;
      readonly rewritten: boolean;
      /**
       * The rewrite as a Function the request is handed on to is asked for it, where that is not
       * `url`: `url` spells the slash after its path as the deployment names its pages
       * (`spelledRewrite`).
       */
      readonly written?: URL | undefined;
      readonly requestHeaders: Headers;
      readonly responseHeaders: Headers;
      readonly setCookie: string | undefined;
    }
  /** A rewrite to another origin: fetched from there, as the request the middleware left. */
  | {
      readonly kind: 'external-rewrite';
      readonly url: URL;
      readonly requestHeaders: Headers;
      readonly responseHeaders: Headers;
    };

/**
 * Replace the request headers the middleware chose to. `x-middleware-override-headers` lists every
 * header the request is to carry afterwards; each is taken from `x-middleware-request-<name>`, and
 * a header on the request that the list does not name is dropped.
 */
function applyRequestOverrides(response: Response, requestHeaders: Headers): Headers {
  const listed = response.headers.get(OVERRIDE_HEADERS_HEADER);
  if (listed === null) {
    return new Headers(requestHeaders);
  }
  const names = new Set(
    listed
      .split(',')
      .map((name) => name.trim().toLowerCase())
      .filter((name) => name !== ''),
  );
  const out = new Headers();
  for (const name of names) {
    const value = response.headers.get(`${REQUEST_HEADER_PREFIX}${name}`);
    if (value !== null) {
      out.set(name, value);
    }
  }
  return out;
}

/**
 * What Next.js's router leaves off the request when it puts a middleware's response headers on it
 * (`ipcForbiddenHeaders`, `server/lib/server-ipc/utils.ts`): how the body travels, not what it says.
 */
const NOT_ON_REQUEST: ReadonlySet<string> = new Set([
  'accept-encoding',
  'connection',
  'content-encoding',
  'expect',
  'keep-alive',
  'keepalive',
  'transfer-encoding',
]);

/**
 * The request as the middleware left it, with what it answered with on it as well. Next.js's router
 * puts every header a middleware answers with on the request it renders, as well as on the
 * response (`server/lib/router-utils/resolve-routes.ts`; `@next/routing` does the same), after the
 * overrides: a `Content-Security-Policy` set with `NextResponse.next({ headers })` is how a page
 * reads the nonce it renders its scripts with.
 */
function withAnswered(forwarded: Headers, answered: Headers): Headers {
  const out = new Headers(forwarded);
  const replaced = new Set<string>();
  for (const [name, value] of answered) {
    if (NOT_ON_REQUEST.has(name)) {
      continue;
    }
    if (!replaced.has(name)) {
      out.delete(name);
      replaced.add(name);
    }
    out.append(name, value);
  }
  return out;
}

function responseHeadersOf(response: Response): Headers {
  const out = new Headers();
  for (const [name, value] of response.headers) {
    if (PROTOCOL_HEADERS.has(name) || name.startsWith(REQUEST_HEADER_PREFIX)) {
      continue;
    }
    out.append(name, value);
  }
  return out;
}

/**
 * `target` moved onto `request`'s origin, where the two name the same loopback server spelled two
 * ways; `undefined` where they are origins apart.
 *
 * A middleware reads the URL it was handed as `NextURL` has it, every loopback host spelled
 * `localhost`, so one on a site reached at `127.0.0.1` that rewrites to `new URL('/b', request.url)`
 * names `http://localhost:<port>/b`. Next.js's router compares that with the URL it handed the
 * middleware in the same spelling, and renders it as a rewrite on the same server; read as another
 * origin, it was proxied back to the same server by name. The scheme and the port are the same or it
 * is another server; anything else of `target` is kept, its path as it is.
 *
 * Asked only of a target whose origin already differs, so a rewrite on the request's own origin, and
 * every request on a public host, costs nothing more.
 */
export function onLoopbackOrigin(target: URL, request: URL): URL | undefined {
  if (
    target.protocol !== request.protocol ||
    target.port !== request.port ||
    !LOOPBACK_HOSTNAME.test(target.hostname) ||
    !LOOPBACK_HOSTNAME.test(request.hostname)
  ) {
    return undefined;
  }
  const moved = new URL(target);
  moved.hostname = request.hostname;
  return moved;
}

/** How a deployment's router finds a page by the slash after its path. */
export interface PageSlash {
  /** The application keeps its pages behind the slash (`trailingSlash`), and names them with it. */
  readonly kept: boolean;
  /**
   * Its router finds a page with the slash and without it: where it keeps them behind one, and
   * where no redirect takes one off (`skipTrailingSlashRedirect`).
   */
  readonly either: boolean;
}

/** `target` at another path. */
function movedTo(target: URL, pathname: string): URL {
  if (target.pathname === pathname) {
    return target;
  }
  const moved = new URL(target);
  moved.pathname = pathname;
  return moved;
}

/**
 * Where a middleware rewrote a request to on its own origin, as the deployment's router is asked for
 * it. Next.js takes one slash off before it looks for what is there (`getItem`, `server/lib/
 * router-utils/filesystem.ts`), whatever the path's last segment reads like: a rewrite to `/news/` is
 * the page `/news`, and one to `/hello.txt/` the file `/hello.txt`. So is it taken off here, where
 * the deployment's router does not. One that finds a page by either spelling (`PageSlash.either`) is
 * asked as the middleware wrote it, which a handler may tell apart — but for a path whose last
 * segment names a file, which it knows without the slash alone. One that ends in two slashes is no
 * page's name with either of them gone.
 */
export function routedTarget(target: URL, either: boolean): URL {
  const bare = withoutTrailingSlash(target.pathname);
  return either && (bare.endsWith('/') || namesNoFile(bare)) ? target : movedTo(target, bare);
}

/** `target` at the name the deployment gives a page there, by its slash; the root has one name. */
function namedTarget(target: URL, kept: boolean): URL {
  const bare = withoutTrailingSlash(target.pathname);
  if (bare.endsWith('/')) {
    return target;
  }
  return movedTo(target, kept ? withTrailingSlash(bare) : bare);
}

/**
 * `result` with a rewrite on the request's own origin spelled as the deployment names what is there,
 * which is how the edge looks for it: with no slash after the path, or, in an application that keeps
 * its pages behind one, with it — `NextResponse.rewrite(new URL('/en/about', request.url))` is the
 * page `/en/about/` there. A Function the request is handed on to is asked for it as it was written
 * where it finds either (`written`, `routedTarget`).
 */
export function spelledRewrite(
  result: MiddlewareResult,
  requested: URL,
  slash: PageSlash,
): MiddlewareResult {
  if (result.kind !== 'continue' || !result.rewritten) {
    return result;
  }
  const routed = routedTarget(result.url, slash.either);
  const url = slash.either ? namedTarget(routed, slash.kept) : routed;
  if (url === result.url) {
    return result;
  }
  const rewritten = url.pathname !== requested.pathname || url.search !== requested.search;
  return { ...result, url, rewritten, ...(rewritten && url !== routed && { written: routed }) };
}

/**
 * Read what a middleware Function's response asks for.
 *
 * `requestUrl` is the request the middleware was given; a rewrite is resolved against it, and a
 * rewrite that lands on another origin is reported as such rather than followed.
 */
export function readMiddlewareResponse(
  response: Response,
  requestUrl: URL,
  requestHeaders: Headers,
): MiddlewareResult {
  const rewrite = response.headers.get(REWRITE_HEADER);
  const next = response.headers.get(NEXT_HEADER);
  // Neither `x-middleware-next` nor a rewrite: the middleware answered the request itself, and
  // what it answered with is the response — `Location` or not. Next.js marks this one
  // `x-middleware-refresh` and finishes the request with the middleware's own body and status
  // (`server/lib/router-utils/resolve-routes.js`).
  if (rewrite === null && next === null) {
    return { kind: 'responded', response };
  }
  const responseHeaders = responseHeadersOf(response);
  const forwarded = withAnswered(applyRequestOverrides(response, requestHeaders), responseHeaders);
  const setCookie = response.headers.get(MIDDLEWARE_SET_COOKIE_HEADER) ?? undefined;
  // A rewrite to another origin finishes the request before the `Location` below is read, which is
  // the order Next.js reads them in and therefore the order the edge reads them in.
  const named = rewrite === null ? undefined : new URL(rewrite, requestUrl);
  // The same loopback server spelled another way is the request's own origin (`onLoopbackOrigin`).
  const target =
    named === undefined || named.origin === requestUrl.origin
      ? named
      : onLoopbackOrigin(named, requestUrl);
  if (named !== undefined && target === undefined) {
    return { kind: 'external-rewrite', url: named, requestHeaders: forwarded, responseHeaders };
  }
  // A `Location` is the middleware's answer whatever the status: on a redirect status Next.js
  // finishes with the redirect, and on any other status it finishes with the middleware's body and
  // status and passes the header through — only the *redirect* treatment is skipped, never the
  // response. Reading it as `continue` served the document or file underneath in place of a
  // middleware's own 401 or 403 that names a login page.
  if (response.headers.has('location')) {
    return { kind: 'responded', response };
  }
  if (target === undefined) {
    return {
      kind: 'continue',
      url: requestUrl,
      rewritten: false,
      requestHeaders: forwarded,
      responseHeaders,
      setCookie,
    };
  }
  return {
    kind: 'continue',
    url: target,
    rewritten: target.pathname !== requestUrl.pathname || target.search !== requestUrl.search,
    requestHeaders: forwarded,
    responseHeaders,
    setCookie,
  };
}

/** The matchers compiled, once for the list rather than on every request. */
type Matchers = readonly CompiledRule<MiddlewareMatcher>[];

function matchesAny(matchers: Matchers, pathname: string, url: URL, headers: Headers): boolean {
  return matchers.some((compiled) => {
    // A deployment whose Functions match with case is one whose Functions read a condition as Next.js
    // does: both are of the same builds (`routesAsWritten`).
    const reading = compiled.flags === '' ? 'next' : 'router';
    return (
      matcherHolds(patternOf(compiled), pathname) &&
      matcherConditionsHold(compiled.rule, url, headers, reading)
    );
  });
}

/** The pathname with its escapes decoded; `undefined` when it has none, or one that does not decode. */
function decodedPathname(pathname: string): string | undefined {
  if (!pathname.includes('%')) {
    return undefined;
  }
  try {
    return decodeURIComponent(pathname);
  } catch {
    return undefined;
  }
}

/**
 * Whether the application's middleware would run for this request: any matcher whose pattern the
 * pathname matches, and whose `has` conditions all hold and `missing` conditions all fail, a query
 * key or a cookie the request repeats read by every value of it (`matcherConditionsHold`).
 *
 * The patterns are the ones Next.js compiled for its own router, without the unicode flag, matched
 * under the flags the deployment's Functions match them under (`routeFlagsOf`): with case, as Next.js
 * does, so that `/((?!api).*)` covers `/API/report`, which is a member of `/[...path]` and none of
 * `/api`.
 *
 * A matcher is written as a path reads (`/vercel copy.svg`), and a request carries it escaped
 * (`/vercel%20copy.svg`), so a pathname that matches none as it came is tried again decoded, as
 * `@next/routing` tries it (`shouldInvokeMiddlewareForRequest`). One that does not decode is not.
 */
export function middlewareApplies(
  matchers: readonly MiddlewareMatcher[],
  flags: PatternFlags,
  url: URL,
  headers: Headers,
): boolean {
  return middlewareAppliesAt(url.pathname, matchers, flags, { url, headers });
}

/**
 * The same (`middlewareApplies`) with the patterns matched on `pathname`, where that is not the path
 * the request came at.
 */
export function middlewareAppliesAt(
  pathname: string,
  matchers: readonly MiddlewareMatcher[],
  flags: PatternFlags,
  { url, headers }: { readonly url: URL; readonly headers: Headers },
): boolean {
  const compiled = compiledRules(matchers, flags);
  if (matchesAny(compiled, pathname, url, headers)) {
    return true;
  }
  const decoded = decodedPathname(pathname);
  return decoded !== undefined && matchesAny(compiled, decoded, url, headers);
}

/**
 * A `Link` routing set — a middleware's, a `next.config` rule's — laid ahead of the one the answer
 * carries, not in its place. Next.js's router sets what it collected on the response before the
 * page renders (`server/lib/router-server.ts`), and the page then appends its own: the preloads
 * React names (`onHeaders`, `server/app-render/app-render.tsx`), or a prerender's recorded ones
 * (`res.appendHeader`, `build/templates/app-page-runtime.ts`). Both go out, routing's first: a
 * Proxy's alternate-language links beside the font preloads of `next/font`. A list field (RFC 8288
 * §3, RFC 9110 §5.3) is one header joined with a comma. An empty value adds nothing.
 *
 * Routing's own is one value: Next.js's router keeps a middleware's `Link` in place of a rule's
 * (`resolve-routes.ts`), so a caller that lays both says which `Link` on the answer is the page's
 * (`LinkLaying`).
 */
export function layLinkAhead(target: Headers, value: string): void {
  const own = target.get(LINK_HEADER);
  if (own === null || own === '') {
    target.set(LINK_HEADER, value);
  } else if (value !== '') {
    target.set(LINK_HEADER, `${value}, ${own}`);
  }
}

/**
 * How a middleware's `Link` meets the one already on an answer, which each caller says of the answer
 * it composes:
 * - `ahead` of it, where that one is a page's own, which Next.js appends after what its router
 *   collected (`layLinkAhead`);
 * - `over` it, where that one is a rule's, which Next.js's router replaces with the middleware's
 *   (`resolve-routes.ts`), or where the answer carries none appended after routing's: a file, an
 *   image, a part of a page (which carries none of its page's), another origin's answer to an
 *   external rewrite, or a route handler's answer, whose own `Link` Next.js sends only where
 *   routing set none (`sendResponse`).
 */
export type LinkLaying = 'ahead' | 'over';

/**
 * The response headers a middleware asked to add, merged onto a response the edge composed: over
 * its own, but for cookies, which go beside them, and a `Link`, laid as `laying` says (`LinkLaying`)
 * where it is not empty.
 */
export function mergeMiddlewareResponseHeaders(
  target: Headers,
  added: Headers,
  laying: LinkLaying,
): void {
  for (const [name, value] of added) {
    if (UNMERGEABLE_RESPONSE_HEADERS.has(name)) {
      continue;
    }
    if (name === SET_COOKIE_HEADER) {
      target.append(name, value);
    } else if (name === LINK_HEADER) {
      // An empty one replaces nothing either: Next.js's router skips a middleware's empty header
      // (`if (value)`, `resolve-routes.ts`), and a rule's stands.
      if (laying === 'ahead') layLinkAhead(target, value);
      else if (value !== '') target.set(name, value);
    } else {
      target.set(name, value);
    }
  }
}
