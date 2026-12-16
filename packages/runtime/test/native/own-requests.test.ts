import { createServer, type IncomingHttpHeaders, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';

import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { withActionRedirectsOnOrigin } from '../../src/action-redirects.ts';
import { ownRequestHost, withOwnRequests } from '../../src/native/own-requests.ts';
import { askedByAction } from '../action-request.ts';

/** What a server given no public origin takes the host of a request from, over HTTP. */

const HOST = 'tenant.example';
const HEADERS = { 'x-forwarded-host': HOST };
const ASKED = askedByAction({ method: 'GET', headers: HEADERS });
/** A server given a public origin, which leaves Next.js none of its own. */
const PUBLIC: { readonly privateOrigin?: string } = {};

describe('the requests an action makes of its own server', () => {
  let server: Server;
  let asked: IncomingHttpHeaders[];
  let origin: string;

  beforeEach(async () => {
    asked = [];
    server = createServer((request, response) => {
      asked.push(request.headers);
      if (request.url === '/moved') {
        response.writeHead(307, { location: `http://${HOST}/page` }).end();
      } else {
        response.end();
      }
    });
    await new Promise<void>((resolve, reject) => {
      server.once('error', reject);
      server.listen(0, '127.0.0.1', resolve);
    });
    origin = `http://127.0.0.1:${String((server.address() as AddressInfo).port)}`;
  });

  afterEach(async () => {
    server.closeAllConnections();
    await new Promise<void>((resolve) => {
      server.close(() => {
        resolve();
      });
    });
  });

  it.each([
    { name: 'the page it redirected to', init: ASKED },
    {
      name: 'an action another page holds',
      init: { ...ASKED, method: 'POST', redirect: 'manual' as const },
    },
  ])('are for the host the client asked: $name', async ({ init }) => {
    await withOwnRequests(fetch, () => origin)(new URL('/page', origin), init);

    expect(asked.map((headers) => ownRequestHost(headers))).toStrictEqual([HOST]);
  });

  it('are so after a redirect too', async () => {
    const own = withActionRedirectsOnOrigin(withOwnRequests(fetch, () => origin));
    await own(new URL('/moved', origin), ASKED);

    expect(asked.map((headers) => ownRequestHost(headers))).toStrictEqual([HOST, HOST]);
  });

  it.each([
    { name: 'an application’s request', init: { headers: HEADERS }, own: () => origin },
    { name: 'a request of another origin', init: ASKED, own: () => 'http://127.0.0.1:1' },
    { name: 'a server with an origin of its own', init: ASKED, own: () => PUBLIC.privateOrigin },
  ])('are the only ones marked: not $name', async ({ init, own }) => {
    await withOwnRequests(fetch, own)(new URL('/page', origin), init);

    expect(asked).toHaveLength(1);
    expect(Object.keys(asked[0] ?? {})).not.toContain('x-upwind-own-request');
    expect(ownRequestHost(asked[0] ?? {})).toBeUndefined();
  });

  it.each(['', '0', '0'.repeat(64)])('are not what a client says with %j', (token) => {
    expect(
      ownRequestHost({ 'x-forwarded-host': HOST, 'x-upwind-own-request': token }),
    ).toBeUndefined();
  });
});
