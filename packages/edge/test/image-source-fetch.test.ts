import type { ImagesConfig } from '@stayingupwind/core/images';
import { createExecutionContext, waitOnExecutionContext } from 'cloudflare:test';
import { env } from 'cloudflare:workers';
import { describe, expect, it } from 'vitest';

import { createEdgeMemory } from '../src/memory/caches.ts';
import type { IncomingRequest } from '../src/request-context.ts';
import { serveFromPointer } from '../src/route.ts';
import { standaloneHost, standaloneRuntime } from '../src/standalone/index.ts';
import { pprDocument, seedSite } from './helpers/site.ts';

/** What an image's source is asked for with, and where it is asked for next. */

const HOST = 'site.example';
const CDN = 'https://cdn.example';
const CONFIG: ImagesConfig = {
  path: '/_next/image',
  basePath: '',
  dangerouslyAllowLocalIP: false,
  sizes: [64],
  qualities: [75],
  formats: ['image/webp'],
  minimumCacheTTL: 60,
  maximumRedirects: 2,
  maximumResponseBody: 1_000_000,
  remotePatterns: [
    { protocol: 'https', hostname: String.raw`^(?:cdn\.example)$`, pathname: '^.*$' },
  ],
  domains: [],
  localPatterns: [{ pathname: '^/images(?:/.*)?$', search: '' }],
  dangerouslyAllowSVG: false,
  contentSecurityPolicy: "script-src 'none'; frame-src 'none'; sandbox;",
  contentDispositionType: 'attachment',
};
/** What the `fetch` of Next.js's own server sends, as a server asked by `next start` sees it. */
const SENT_BY_NEXT = {
  accept: '*/*',
  'accept-language': '*',
  'sec-fetch-mode': 'cors',
  'user-agent': 'node',
};

/** An image the optimizer passes on as it is, so that an answer says which source it is of. */
function image(name: string): Response {
  return new Response(`GIF89a ${name}`);
}

function redirect(location: string, status = 307): Response {
  return new Response(null, { status, headers: { location } });
}

/** Answers by URL; what is asked for at any other is not there. */
type Answers = Readonly<Record<string, () => Response>>;

/** A site, and the internet its sources are fetched from. */
async function served(options: { readonly internet?: Answers } = {}) {
  const site = await seedSite({ document: pprDocument(), images: CONFIG });
  const fetched: Request[] = [];
  const answer = (answers: Answers | undefined, request: Request): Promise<Response> =>
    Promise.resolve(answers?.[request.url]?.() ?? new Response('not found', { status: 404 }));
  const runtime = standaloneRuntime(env, {
    memory: createEdgeMemory(() => Date.now()),
    fetchImpl: (input) => {
      const request = new Request(input);
      fetched.push(request);
      return answer(options.internet, request);
    },
  });
  const get = async (source: string, headers: Readonly<Record<string, string>> = {}) => {
    const query = new URLSearchParams({ url: source, w: '64', q: '75' });
    const request: IncomingRequest = new Request(
      `https://${HOST}/_next/image?${query.toString()}`,
      { headers: { accept: 'image/webp', 'sec-fetch-dest': 'image', ...headers } },
    );
    const ctx = createExecutionContext();
    const response = await serveFromPointer({
      request,
      url: new URL(request.url),
      env,
      ctx,
      runtime,
      host: standaloneHost(env),
      pointer: site.pointer,
      pointerMs: 0,
      privateDelivery: false,
      cspReportingPath: undefined,
    });
    const body = new TextDecoder().decode(await response.arrayBuffer());
    await waitOnExecutionContext(ctx);
    return { status: response.status, body };
  };
  return { get, fetched };
}

describe('an image source on the internet', () => {
  it('is asked for as Next.js’s own server asks, wherever a redirect leads, with nothing of the client’s', async () => {
    const path = `${crypto.randomUUID()}.gif`;
    const site = await served({
      internet: {
        [`${CDN}/${path}`]: () => redirect(`https://moved.example/${path}`),
        [`https://moved.example/${path}`]: () => image(path),
      },
    });

    const answer = await site.get(`${CDN}/${path}`, {
      cookie: 'session=visitor',
      'accept-language': 'ja',
      'user-agent': 'a browser',
    });

    expect(answer).toStrictEqual({ status: 200, body: `GIF89a ${path}` });
    expect(
      site.fetched.map(({ url, headers }) => [url, Object.fromEntries(headers)]),
    ).toStrictEqual([
      [`${CDN}/${path}`, SENT_BY_NEXT],
      [`https://moved.example/${path}`, SENT_BY_NEXT],
    ]);
  });
});
