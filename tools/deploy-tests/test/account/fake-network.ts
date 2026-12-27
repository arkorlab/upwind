/* eslint-disable unicorn/no-global-object-property-assignment, unicorn/no-top-level-side-effects -- what this is loaded for. */

import http from 'node:http';
import https, { type RequestOptions } from 'node:https';

/**
 * Loaded into every Node.js process of a check that has no account (`node --import`): what is asked
 * of a Worker — by its name on `workers.dev`, or by a hostname of the zone — is asked of the fake
 * account instead, and Cloudflare's own API is never reached, whatever a tool was told.
 */

export const FAKE_URL_HEADER = 'x-deploy-tests-url';
/** Where a remote preview would be served: a name that resolves nowhere, and not on `workers.dev`. */
export const PREVIEW_HOST = 'preview.workers.invalid';
/** What OpenNext asks of the Worker that fills its cache, through wrangler's proxy on this machine. */
const POPULATE = '/populate';
/** Where the fake account listens, and the domain of its zone. */
export const FAKE_ORIGIN_ENV = 'DEPLOY_TESTS_FAKE_ORIGIN';
export const FAKE_DOMAIN_ENV = 'DEPLOY_TESTS_FAKE_DOMAIN';

const origin = process.env[FAKE_ORIGIN_ENV];
const domain = process.env[FAKE_DOMAIN_ENV];

if (origin !== undefined && domain !== undefined) {
  /** Whether it is a Worker of the account that has this name. */
  const isWorker = (hostname: string): boolean => {
    if (hostname === 'api.cloudflare.com') {
      throw new Error('a check without an account asked for Cloudflare');
    }
    return hostname.endsWith('.workers.dev') || hostname.endsWith(`.${domain}`);
  };
  const direct = fetch;
  globalThis.fetch = async (input, init) => {
    const request = new Request(input, init);
    const { hostname, pathname } = new URL(request.url);
    const populates = pathname === POPULATE && ['127.0.0.1', 'localhost'].includes(hostname);
    if (!populates && !isWorker(hostname)) {
      return direct(input, init);
    }
    const headers = new Headers(request.headers);
    // That proxy passes a request on over TLS to a host of Cloudflare's, so it is not asked.
    headers.set(FAKE_URL_HEADER, populates ? `https://${PREVIEW_HOST}${POPULATE}` : request.url);
    const body = ['GET', 'HEAD'].includes(request.method) ? undefined : await request.arrayBuffer();
    return direct(origin, {
      method: request.method,
      headers,
      redirect: 'manual',
      signal: request.signal,
      ...(body !== undefined && { body }),
    });
  };
  const { request: open } = https;
  // What upwind asks with a credential of its own, of the deploy agent for one: of a URL.
  const asked = (...args: Parameters<typeof https.request>): http.ClientRequest => {
    const [url, options] = args as unknown as [unknown, RequestOptions];
    if (!(url instanceof URL && isWorker(url.hostname))) return open(...args);
    const headers = {
      ...(options.headers as http.OutgoingHttpHeaders),
      [FAKE_URL_HEADER]: url.href,
    };
    return http.request(origin, { ...options, headers });
  };
  https.request = asked as typeof https.request;
}
