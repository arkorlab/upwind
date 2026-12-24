import { UPWIND_AUTH_BASE_PATH } from '@stayingupwind/core/paas';

/**
 * Where auth is served, as a browser asks for it: below the project's own `basePath`, if it has one.
 *
 * Better Auth goes by the whole path of a URL. It finds an endpoint by it, and it writes it into every
 * address it gives out, such as the callback a provider sends a browser back to. Next.js takes
 * `basePath` off the URL it hands a route. So the whole path is what Better Auth is configured with,
 * and what Next.js took off a request is put back before Better Auth reads it.
 */

/**
 * `next.config`'s `basePath`, or an empty string.
 *
 * Next.js puts its value in the place of this exact expression, in all it bundles for the server and
 * for the browser (`define-env.js`), and says it nowhere else. In a bundle of somebody else's there
 * may be no `process` to read it from.
 */
function projectBasePath(): string {
  return typeof process === 'undefined'
    ? ''
    : ((process.env as { __NEXT_ROUTER_BASEPATH?: string }).__NEXT_ROUTER_BASEPATH ?? '');
}

/** The path the route upwind writes is served at. */
export function servedAt(): string {
  return `${projectBasePath()}${UPWIND_AUTH_BASE_PATH}`;
}

/** Is `pathname` this path, or one below it? */
function isUnder(pathname: string, path: string): boolean {
  return pathname === path || pathname.startsWith(`${path}/`);
}

/**
 * `request` under the whole path a browser asked for, where `basePath`, the one Better Auth is
 * configured with, is whole too. A project may have configured the path its route sees instead, and
 * those two already agree.
 */
export function asAsked(request: Request, basePath: string): Request {
  const prefix = projectBasePath();
  if (prefix === '' || !isUnder(basePath, prefix)) {
    return request;
  }
  const url = new URL(request.url);
  if (isUnder(url.pathname, basePath)) {
    return request;
  }
  url.pathname = `${prefix}${url.pathname}`;
  // Field by field, since what Next.js hands a route may be a stand-in for a request, which the
  // constructor does not take for one.
  const { body, headers, method, signal } = request;
  const init: RequestInit & { duplex: 'half' } = { body, duplex: 'half', headers, method, signal };
  return new Request(url, init);
}

/** As much of an auth instance as answering a request takes. */
interface Answering {
  readonly fetch: (request: Request) => Promise<Response>;
  readonly handler: (request: Request) => Promise<Response>;
}

/** `auth`, which finds its endpoints from any route of the project's that hands it a request. */
export function mountable<T extends Answering>(auth: T, basePath: string): T {
  if (projectBasePath() === '') {
    return auth;
  }
  const handler = async (request: Request): Promise<Response> =>
    auth.handler(asAsked(request, basePath));
  return { ...auth, fetch: handler, handler };
}
