import { REDIRECT_STATUSES } from '@stayingupwind/core/request';
import { releaseStream } from '@stayingupwind/core/util';

/**
 * The redirects Next.js's own `fetch` follows for a Server Action, kept on the application's origin.
 *
 * An action that redirects to a route of the application is answered with that route's payload, which
 * the action's handler fetches from the application's own origin (`createRedirectRenderResult`,
 * `server/app-render/action-handler.ts`) with the headers of the request it is answering. Not only
 * what the visitor sent: what was added on the way — the visitor's address and country, the cookies a
 * middleware set (`x-middleware-set-cookie`) and the action's own — and, where the action invalidated
 * something, the token that vouches for it (`x-next-revalidate-tag-token`), which is the build's
 * preview mode id: the value of the cookie draft mode is turned on by. Before 16.5.2 that `fetch` is
 * left to follow redirects (GHSA-4f2j-f7g9-g3gf), so where the route redirects to another origin — a
 * sign-in that goes on to an identity provider — the other origin is sent all of it. workerd sends
 * even the `Cookie` on to another origin; Node.js takes `Cookie` and `Authorization` off, and nothing
 * else.
 *
 * So here that `fetch` follows a redirect as 16.5.2 does (`getRedirectFollowUrl`): while it stays on
 * the origin it was sent to, or names the host the client asked, which is asked at that same origin.
 * Any other is handed back unfollowed. Next.js finds no payload in it, and the client, which is told
 * where the action redirected either way (`x-action-redirect`), goes there itself.
 *
 * It is told apart by what Next.js calls it with: a `GET` marked `next: { internal: 1 }` that names no
 * `redirect`. From 16.5.2 it names one, and every other `fetch` goes through as it was asked.
 */

/** As many as Next.js 16.5.2 follows (`MAX_FOLLOWED_REDIRECTS`); the next one is handed back. */
const MAX_FOLLOWED_REDIRECTS = 5;
const HTTP_PROTOCOLS: ReadonlySet<string> = new Set(['http:', 'https:']);
/** Set on the `fetch` installed here, so a realm that evaluates this twice wraps it once. */
const WRAPPED = Symbol.for('upwind.action-redirects');

type Fetch = typeof globalThis.fetch;
type FetchInput = Parameters<Fetch>[0];

/** Whether a Server Action's handler makes this `fetch`: of the application itself, as it marks it. */
export function madeByAction(init: RequestInit | null | undefined): init is RequestInit {
  // An application may say it has no options with `null`, which `fetch` takes as it takes `undefined`.
  const next: unknown = init === undefined || init === null ? undefined : Reflect.get(init, 'next');
  return typeof next === 'object' && next !== null && Reflect.get(next, 'internal') === 1;
}

/** Whether it makes it for the page an action redirected to, redirects and all. */
function followsActionRedirect(init: RequestInit | null | undefined): init is RequestInit {
  return madeByAction(init) && init.method === 'GET' && init.redirect === undefined;
}

/** The host the client asked, as Next.js reads it off the request (`parseHostHeader`). */
function clientHost(init: RequestInit): string | undefined {
  const headers = new Headers(init.headers);
  const forwarded = headers.get('x-forwarded-host')?.split(',', 1)[0]?.trim();
  return forwarded ?? headers.get('host') ?? undefined;
}

/**
 * Where to follow a redirect from `current`: `undefined` for anywhere but the origin `current` is on.
 * A `Location` may name that origin by the host the client asked, where the request was sent to the
 * server at another address of its own, or under the other scheme; it is asked at `current`'s then,
 * and one that comes back to `current` itself is followed no further.
 */
function followUrl(location: string, current: URL, init: RequestInit): URL | undefined {
  const next = URL.parse(location, current);
  if (next === null || !HTTP_PROTOCOLS.has(next.protocol)) {
    return undefined;
  }
  if (next.origin === current.origin) {
    return next;
  }
  if (next.host !== clientHost(init)) {
    return undefined;
  }
  const own = new URL(`${current.origin}${next.pathname}${next.search}`);
  return own.href === current.href ? undefined : own;
}

async function followOnOrigin(
  fetch: Fetch,
  input: FetchInput,
  init: RequestInit,
): Promise<Response> {
  const manual: RequestInit = { ...init, redirect: 'manual' };
  let current = new URL(input instanceof Request ? input.url : input);
  let response = await fetch(input, manual);
  for (let followed = 0; followed < MAX_FOLLOWED_REDIRECTS; followed += 1) {
    const location = REDIRECT_STATUSES.has(response.status)
      ? response.headers.get('location')
      : null;
    const next = location === null ? undefined : followUrl(location, current, init);
    if (next === undefined) {
      break;
    }
    releaseStream(response.body, 'action redirect followed');
    current = next;
    response = await fetch(next, manual);
  }
  return response;
}

/**
 * `fetch`, following the redirects of an action's own on the origin it was sent to alone. What is hung
 * on the one beneath is on this one too: the runtime marks the `fetch` it has wrapped already
 * (`fetch-cache-mode.ts`).
 */
export function withActionRedirectsOnOrigin(fetch: Fetch): Fetch {
  const wrapped: Fetch = (input, init) =>
    followsActionRedirect(init) ? followOnOrigin(fetch, input, init) : fetch(input, init);
  return Object.assign(wrapped, fetch, { [WRAPPED]: true });
}

/** Put in place before any of Next.js is evaluated, so that the `fetch` it wraps is this one. */
export function installActionRedirects(): void {
  if (Reflect.get(globalThis.fetch, WRAPPED) === true) {
    return;
  }
  Reflect.set(globalThis, 'fetch', withActionRedirectsOnOrigin(globalThis.fetch));
}
