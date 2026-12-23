/* eslint-disable unicorn/no-global-object-property-assignment, unicorn/no-top-level-side-effects -- what this is loaded for. */

/**
 * Loaded into every Node.js process of a check that has no account (`node --import`): what is asked
 * of a Worker — by its name on `workers.dev`, or by a hostname of the zone — is asked of the fake
 * account instead, and Cloudflare's own API is never reached, whatever a tool was told.
 */

export const FAKE_URL_HEADER = 'x-deploy-tests-url';
/** Where the fake account listens, and the domain of its zone. */
export const FAKE_ORIGIN_ENV = 'DEPLOY_TESTS_FAKE_ORIGIN';
export const FAKE_DOMAIN_ENV = 'DEPLOY_TESTS_FAKE_DOMAIN';

const origin = process.env[FAKE_ORIGIN_ENV];
const domain = process.env[FAKE_DOMAIN_ENV];

if (origin !== undefined && domain !== undefined) {
  const direct = fetch;
  globalThis.fetch = async (input, init) => {
    const request = new Request(input, init);
    const { hostname } = new URL(request.url);
    if (hostname === 'api.cloudflare.com') {
      throw new Error('a check without an account asked for Cloudflare');
    }
    if (!hostname.endsWith('.workers.dev') && !hostname.endsWith(`.${domain}`)) {
      return direct(input, init);
    }
    const headers = new Headers(request.headers);
    headers.set(FAKE_URL_HEADER, request.url);
    const body = ['GET', 'HEAD'].includes(request.method) ? undefined : await request.arrayBuffer();
    return direct(origin, {
      method: request.method,
      headers,
      redirect: 'manual',
      ...(body !== undefined && { body }),
    });
  };
}
