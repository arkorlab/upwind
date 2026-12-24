import { createServer, type IncomingHttpHeaders, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { fileURLToPath } from 'node:url';

import { convertV4MiniflareOptions, Log, LogLevel, Miniflare } from 'miniflare';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

import {
  FUNCTION_COMPATIBILITY_DATE,
  FUNCTION_COMPATIBILITY_FLAGS,
} from '../../adapter/src/function.ts';
import { withActionRedirectsOnOrigin } from '../src/action-redirects.ts';
import { withSupportedCacheModes } from '../src/fetch-cache-mode.ts';
import { withOwnRequests } from '../src/native/own-requests.ts';
import { askedByAction } from './action-request.ts';
import { bundleInlineWorker } from './inline-worker.ts';

/**
 * The `fetch` a Server Action's handler asks for the page the action redirected to
 * (`createRedirectRenderResult`), over HTTP, where a Next.js before 16.5.2 leaves it to follow
 * redirects: what it carries reaches the application's origin, and no other.
 *
 * Two servers stand for the application and for the origin a route of it redirects to; each keeps
 * what it was asked. The values are markers, not credentials.
 */

const CLIENT_HOST = 'app.example';
const CARRIED = {
  authorization: 'Bearer marker-authorization',
  cookie: 'session=marker-session',
  host: CLIENT_HOST,
  rsc: '1',
  'x-forwarded-host': CLIENT_HOST,
  'x-middleware-set-cookie': 'refreshed=marker-refreshed',
  'x-next-revalidate-tag-token': 'marker-preview-mode-id',
} as const;
/** What the action's handler calls `fetch` with, through Next.js 16.5.1. */
const ASKED = askedByAction({ method: 'GET', headers: CARRIED });
const PAYLOAD = 'the payload of the page redirected to';

interface Asked {
  readonly url: string | undefined;
  readonly headers: IncomingHttpHeaders;
}

interface Origin {
  readonly server: Server;
  readonly origin: string;
  readonly asked: Asked[];
}

/** A server that answers each path with the `Location` `routes` gives it, and any other with 200. */
async function originOf(
  routes: (origin: string) => Readonly<Record<string, string>>,
): Promise<Origin> {
  const asked: Asked[] = [];
  const server = createServer((request, response) => {
    asked.push({ url: request.url, headers: request.headers });
    const { port } = server.address() as AddressInfo;
    const location = routes(`http://127.0.0.1:${String(port)}`)[request.url ?? ''];
    if (location === undefined) {
      response.writeHead(200, { 'content-type': 'text/x-component' }).end(PAYLOAD);
    } else {
      response.writeHead(307, { location }).end();
    }
  });
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', resolve);
  });
  const { port } = server.address() as AddressInfo;
  return { server, origin: `http://127.0.0.1:${String(port)}`, asked };
}

async function closed(server: Server): Promise<void> {
  server.closeAllConnections();
  await new Promise<void>((resolve) => {
    server.close(() => {
      resolve();
    });
  });
}

const WORKER = `
import { withActionRedirectsOnOrigin } from './action-redirects.ts';

export default {
  fetch(request) {
    const { url, init } = JSON.parse(request.headers.get('x-ask'));
    return withActionRedirectsOnOrigin(fetch)(new URL(url), init);
  },
};
`;

const workerd: { runtime: Miniflare | undefined } = { runtime: undefined };

async function askWorkerd(url: string): Promise<Response> {
  const { runtime } = workerd;
  if (runtime === undefined) throw new Error('workerd is not running');
  const response = await runtime.dispatchFetch('http://worker.test/', {
    headers: { 'x-ask': JSON.stringify({ url, init: ASKED }) },
    redirect: 'manual',
  });
  return response as unknown as Response;
}

describe('the redirects Next.js follows for a Server Action', () => {
  let application: Origin;
  let external: Origin;

  beforeAll(async () => {
    const bundled = await bundleInlineWorker({
      stdin: {
        contents: WORKER,
        sourcefile: 'action-redirects-worker.mjs',
        resolveDir: fileURLToPath(new URL('../src/', import.meta.url)),
      },
      bundle: true,
      write: false,
      format: 'esm',
      platform: 'browser',
      target: 'es2024',
    });
    workerd.runtime = new Miniflare({
      ...convertV4MiniflareOptions({
        workers: [
          {
            name: 'action-redirects',
            modulesRoot: '/action-redirects',
            modules: [
              {
                type: 'ESModule',
                path: '/action-redirects/index.mjs',
                contents: bundled.outputFiles[0]!.text,
              },
            ],
            compatibilityDate: FUNCTION_COMPATIBILITY_DATE,
            compatibilityFlags: [...FUNCTION_COMPATIBILITY_FLAGS],
          },
        ],
      }),
      log: new Log(LogLevel.NONE),
    });
    await workerd.runtime.ready;
  });

  beforeEach(async () => {
    const other = await originOf(() => ({}));
    external = other;
    application = await originOf((origin) => {
      return {
        '/sign-in': `${other.origin}/authorize`,
        '/twice': '/sign-in',
        '/moved': '/page?kept=1',
        '/by-host': `https://${CLIENT_HOST}/page`,
        '/by-host-again': `https://${CLIENT_HOST}/by-host-again`,
        '/absolute': `${origin}/page`,
        '/round': '/round?again',
        '/round?again': '/round',
        '/unread': 'http://[/',
        '/inline': 'data:text/plain,inline',
      };
    });
  });

  afterEach(async () => {
    await Promise.all([closed(application.server), closed(external.server)]);
  });

  afterAll(async () => {
    await workerd.runtime?.dispose();
    workerd.runtime = undefined;
  });

  describe.each([
    { on: 'Node.js', ask: (url: string) => withActionRedirectsOnOrigin(fetch)(url, ASKED) },
    { on: 'workerd', ask: askWorkerd },
  ])('on $on', ({ ask }) => {
    it.each(['/sign-in', '/twice'])('end at %s’s redirect to another origin', async (path) => {
      const response = await ask(`${application.origin}${path}`);

      expect(response.status).toBe(307);
      expect(response.headers.get('location')).toBe(`${external.origin}/authorize`);
      expect(external.asked).toStrictEqual([]);
      expect(application.asked.at(-1)?.url).toBe('/sign-in');
    });

    it.each([
      { path: '/moved', at: '/page?kept=1' },
      { path: '/absolute', at: '/page' },
      { path: '/by-host', at: '/page' },
    ])('are followed on the origin, from $path to $at', async ({ path, at }) => {
      const response = await ask(`${application.origin}${path}`);

      expect(response.status).toBe(200);
      await expect(response.text()).resolves.toBe(PAYLOAD);
      expect(application.asked.map(({ url }) => url)).toStrictEqual([path, at]);
      expect(application.asked[1]?.headers).toMatchObject({
        cookie: CARRIED.cookie,
        rsc: '1',
        'x-next-revalidate-tag-token': CARRIED['x-next-revalidate-tag-token'],
      });
    });

    it.each([
      { path: '/by-host-again', asked: 1 },
      { path: '/unread', asked: 1 },
      { path: '/inline', asked: 1 },
      { path: '/round', asked: 6 },
    ])('are handed back where $path leads nowhere else', async ({ path, asked }) => {
      const response = await ask(`${application.origin}${path}`);

      expect(response.status).toBe(307);
      expect(application.asked).toHaveLength(asked);
    });
  });

  it.each([
    { name: 'an application’s own', init: { method: 'GET', headers: CARRIED } },
    { name: 'one Next.js marks otherwise', init: askedByAction(ASKED, true) },
    { name: 'one that names how it follows', init: { ...ASKED, redirect: 'follow' as const } },
    { name: 'one without options', init: undefined },
  ])('are the only ones judged: $name goes through as asked', async ({ init }) => {
    const response = await withActionRedirectsOnOrigin(fetch)(
      `${application.origin}/sign-in`,
      init,
    );

    expect(response.redirected).toBe(true);
    expect(external.asked).toHaveLength(1);
  });

  it.each([undefined, null])(
    'leave a fetch given %s for its options as it was asked',
    async (init) => {
      const beneath = vi.fn<typeof fetch>(() => Promise.resolve(new Response(PAYLOAD)));
      const given = init as RequestInit | undefined;

      for (const wrapped of [
        withActionRedirectsOnOrigin(beneath),
        withOwnRequests(beneath, () => application.origin),
      ]) {
        const response = await wrapped(application.origin, given);

        await expect(response.text()).resolves.toBe(PAYLOAD);
        expect(beneath).toHaveBeenLastCalledWith(application.origin, init);
      }
    },
  );

  it('keep what the runtime hung on the fetch beneath', () => {
    const beneath = withSupportedCacheModes(fetch);
    const marks = Object.getOwnPropertySymbols(beneath);

    expect(marks).not.toHaveLength(0);
    expect(Object.getOwnPropertySymbols(withActionRedirectsOnOrigin(beneath))).toStrictEqual(
      expect.arrayContaining(marks),
    );
  });
});
