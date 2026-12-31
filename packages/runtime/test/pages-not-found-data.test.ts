import { describe, expect, it } from 'vitest';

import { renderCaptured } from '../src/cache/capture.ts';

const HTML =
  '<script id="__NEXT_DATA__" type="application/json">{"props":{"pageProps":{"message":"Sold out"},"__N_SSG":true}}</script>';

function capture(status: number, html = HTML) {
  return renderCaptured('pages', () =>
    Promise.resolve(new Response(html, { status, headers: { 'cache-control': 's-maxage=60' } })),
  );
}

describe('the data captured alongside a Pages Router document', () => {
  it.each([
    { source: 'a page with props', html: HTML },
    { source: 'a static document', html: '<h1>Sold out</h1>' },
  ])(
    'signals notFound on a blocking fallback and keeps the 404 HTML from $source',
    async ({ html }) => {
      const render = await capture(404, html);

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
