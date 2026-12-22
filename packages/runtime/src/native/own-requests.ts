import { randomBytes, timingSafeEqual } from 'node:crypto';
import type { IncomingHttpHeaders } from 'node:http';

import { madeByAction } from '../action-redirects.ts';

/**
 * The requests Next.js's Server Actions make of this server at its own address.
 *
 * A server given no public origin is asked by whatever `Host` a client sends, and has Next.js reach
 * it at the address it bound instead (`__NEXT_PRIVATE_ORIGIN`, which the server writes as it starts
 * to listen). Fetch names the host of the URL it is given and lets no header say another, so the page
 * an action redirected to would be rendered for that address rather than for the host the client
 * asked: an application that answers by its host — a tenant's own subdomain — would answer as none.
 *
 * So each of those requests carries a token of this process beside the host it is for, which the
 * action's handler passes on (`x-forwarded-host`). Only a request with the token is taken at its word:
 * any client may send the other header. The token goes to this server's own address alone, and is
 * taken off with every header under its prefix before the application sees the request.
 */

const OWN_REQUEST_HEADER = 'x-upwind-own-request';
const TOKEN_BYTES = 32;
const TOKEN = randomBytes(TOKEN_BYTES).toString('base64url');

type Fetch = typeof globalThis.fetch;

/** `fetch`, marking what an action asks of this server at its own address (`origin`) as its own. */
export function withOwnRequests(fetch: Fetch, origin: () => string | undefined): Fetch {
  const wrapped: Fetch = (input, init) => {
    if (!madeByAction(init)) {
      return fetch(input, init);
    }
    const { origin: asked } = new URL(input instanceof Request ? input.url : input);
    if (asked !== origin()) {
      return fetch(input, init);
    }
    const headers = new Headers(init.headers);
    headers.set(OWN_REQUEST_HEADER, TOKEN);
    return fetch(input, { ...init, headers });
  };
  return Object.assign(wrapped, fetch);
}

/** Put in place before any of Next.js is evaluated, beneath the `fetch` it wraps. */
export function installOwnRequests(): void {
  Reflect.set(
    globalThis,
    'fetch',
    withOwnRequests(globalThis.fetch, () => process.env['__NEXT_PRIVATE_ORIGIN']),
  );
}

/** The host a request of this server's own is for; `undefined` for a client's. */
export function ownRequestHost(headers: IncomingHttpHeaders): string | undefined {
  const token = headers[OWN_REQUEST_HEADER];
  const host = headers['x-forwarded-host'];
  if (typeof token !== 'string' || typeof host !== 'string') {
    return undefined;
  }
  const given = Buffer.from(token);
  const own = Buffer.from(TOKEN);
  return given.byteLength === own.byteLength && timingSafeEqual(given, own) ? host : undefined;
}
