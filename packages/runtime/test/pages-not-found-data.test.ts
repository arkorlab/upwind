import { IncomingMessage, ServerResponse } from 'node:http';
import { Socket } from 'node:net';

import { assert, describe, expect, it, vi } from 'vitest';

import { renderCaptured } from '../src/cache/capture.ts';
import { renderStatically } from '../src/cache/static-render.ts';
import { render404 } from '../src/error-pages.ts';
import { invokeNodeHandler } from '../src/node-bridge.ts';

vi.mock(import('../src/error-pages.ts'), () => ({ render404: vi.fn(() => Promise.resolve()) }));
vi.mock(import('../src/node-bridge.ts'), () => ({ invokeNodeHandler: vi.fn() }));

const HTML =
  '<script id="__NEXT_DATA__" type="application/json">{"props":{"pageProps":{"message":"Sold out"},"__N_SSG":true}}</script>';

async function capture(status: number, html = HTML, missing = false) {
  vi.mocked(invokeNodeHandler).mockImplementationOnce(async ({ requestMeta }) => {
    if (missing) {
      const renderMissing = requestMeta['render404'] as typeof render404 | undefined;
      assert(typeof renderMissing === 'function');
      const request = new IncomingMessage(new Socket());
      const response = new ServerResponse(request);
      const path = { path: '/ja/library/retired' };
      await renderMissing(request, response, path);

      expect(render404).toHaveBeenLastCalledWith(request, response, path);
    }
    return new Response(html, { status, headers: { 'cache-control': 's-maxage=60' } });
  });
  const { captured } = await renderStatically({
    request: new Request('https://catalog.test/ja/library/retired'),
    handler: () => Promise.resolve(),
    kind: 'pages',
    pathname: '/ja/library/retired',
    invocationId: 'test',
    waitUntil: vi.fn(),
    run: (work) => work(),
  });
  return captured;
}

describe('the data captured alongside a Pages Router document', () => {
  it.each([
    { source: 'a page with props', html: HTML },
    { source: 'a static document', html: '<h1>Sold out</h1>' },
  ])(
    'signals notFound on a blocking fallback and keeps the 404 HTML from $source',
    async ({ html }) => {
      const render = await capture(404, html, true);

      expect(render?.status).toBe(404);
      expect(new TextDecoder().decode(render?.html)).toBe(html);
      expect(new TextDecoder().decode(render?.data)).toBe('{"notFound":true}');
    },
  );

  it('keeps the props of the 404 page itself when Next.js renders it successfully', async () => {
    const render = await capture(200);

    expect(new TextDecoder().decode(render?.data)).toBe(
      '{"pageProps":{"message":"Sold out"},"__N_SSG":true}',
    );
  });

  it('does not turn a route handler’s own 404 into Pages data', async () => {
    const render = await renderCaptured('app-route', () => {
      return Promise.resolve(
        new Response('Missing', { status: 404, headers: { 'cache-control': 's-maxage=60' } }),
      );
    });

    expect(render?.data).toBeUndefined();
    expect(new TextDecoder().decode(render?.html)).toBe('Missing');
  });
});
