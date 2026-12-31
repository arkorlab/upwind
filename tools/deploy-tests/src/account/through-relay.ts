import http from 'node:http';
import https, { type RequestOptions } from 'node:https';

import { NO_TOKEN, relayUrl } from './client.ts';

/**
 * Loaded into `upwind deploy` ahead of it (`node --import`), which has no setting for where
 * Cloudflare's API is: its requests to the API go to the relay instead, whether it makes them with
 * `fetch` or, as it does what carries its token, with `node:https`. Everything else it asks — the
 * deploy agent and the site, on `workers.dev` — goes where it went.
 *
 * A request to the API can wait at the relay for its place in the budget, longer than the ten
 * seconds upwind gives a read. The relay ends each one, so the signal and the timeouts that would
 * end it sooner are left out; the request is then answered once, late, instead of being asked for
 * again and again.
 */

const CLOUDFLARE = 'https://api.cloudflare.com/client/v4/';
const RELAY = new URL('/client/v4/', relayUrl()).href;
const direct = fetch;
const { request: open } = https;

// eslint-disable-next-line unicorn/no-global-object-property-assignment -- what this is loaded for.
globalThis.fetch = async (input, init) => {
  const url = input instanceof Request ? input.url : String(input);
  if (!url.startsWith(CLOUDFLARE)) {
    return direct(input, init);
  }
  if (input instanceof Request) {
    throw new TypeError('a request to the API was made in a form this does not redirect');
  }
  const headers = new Headers(init?.headers);
  headers.set('authorization', `Bearer ${NO_TOKEN}`);
  return direct(`${RELAY}${url.slice(CLOUDFLARE.length)}`, { ...init, headers, signal: null });
};

/** Of a URL and options, which is the form upwind asks in. */
function redirected(...args: Parameters<typeof https.request>): http.ClientRequest {
  const [url, options] = args as unknown as [unknown, RequestOptions];
  if (!(url instanceof URL && url.href.startsWith(CLOUDFLARE))) return open(...args);
  const { method, headers } = options;
  const request = http.request(`${RELAY}${url.href.slice(CLOUDFLARE.length)}`, {
    // The global agent gives sockets a five-second timeout of its own. Overriding
    // setTimeout below alone left it in force during a wait for the API budget.
    agent: false,
    method,
    headers: { ...(headers as http.OutgoingHttpHeaders), authorization: `Bearer ${NO_TOKEN}` },
  });
  request.setTimeout = () => request;
  return request;
}
https.request = redirected as typeof https.request;
