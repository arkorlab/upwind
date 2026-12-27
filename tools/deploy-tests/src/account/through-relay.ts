import { NO_TOKEN, relayUrl } from './client.ts';

/**
 * Loaded into `upwind deploy` ahead of it (`node --import`), which has no setting for where
 * Cloudflare's API is: its requests to the API go to the relay instead. Everything else it asks —
 * the deploy agent and the site, on `workers.dev` — goes where it went.
 *
 * A request to the API can wait at the relay for its place in the budget, longer than the ten
 * seconds upwind gives a read. The relay ends each one, so the signal that would end it sooner is
 * left out; the request is then answered once, late, instead of being asked for again and again.
 */

const CLOUDFLARE = 'https://api.cloudflare.com/client/v4/';
const RELAY = new URL('/client/v4/', relayUrl()).href;
const direct = fetch;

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
