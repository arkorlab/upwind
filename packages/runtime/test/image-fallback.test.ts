import {
  type ImageRequestParams,
  type ImagesConfig,
  MAX_SOURCE_BYTES,
} from '@stayingupwind/core/images';
import { ROUTED_HEADER } from '@stayingupwind/core/paas';
import { concatBytes, encodeUtf8 } from '@stayingupwind/core/util';
import { assert, describe, expect, it, vi } from 'vitest';

import {
  applicationHosts,
  fetchRemoteSource,
  imageFallback,
  imageSource,
  sourceResponse,
} from '../src/image-fallback.ts';

/**
 * What the Worker's own answer for `/_next/image` holds a source to — the fallback for when the
 * edge has no manifest to optimize from: a URL of the internet is fetched as the optimizer
 * fetches one, and what comes back goes out only as far as the optimizer would let it.
 */

const HTTP_OK = 200;
const HTTP_FOUND = 302;
const HTTP_BAD_REQUEST = 400;
const HTTP_PAYLOAD_TOO_LARGE = 413;
const HTTP_MISDIRECTED = 421;
const HTTP_LOOP_DETECTED = 508;
const KIB = 1024;
const UPSTREAM_INVALID = '"url" parameter is valid but upstream response is invalid';
const INTERNAL_INVALID = '"url" parameter is valid but internal response is invalid';
const PNG_SIGNATURE = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
const IMAGES: ImagesConfig = {
  path: '/_next/image',
  basePath: '',
  sizes: [64],
  qualities: [75],
  formats: ['image/avif', 'image/webp'],
  minimumCacheTTL: 60,
  maximumRedirects: 2,
  maximumResponseBody: 4 * KIB,
  remotePatterns: [{ protocol: 'https', hostname: String.raw`^cdn\.example$`, pathname: '^.*$' }],
  domains: [],
  localPatterns: [{ pathname: '^.*$', search: '' }],
  dangerouslyAllowLocalIP: false,
  dangerouslyAllowSVG: false,
  contentSecurityPolicy: "script-src 'none'; frame-src 'none'; sandbox;",
  contentDispositionType: 'attachment',
};
const OWN_HOSTS: ReadonlySet<string> = new Set(['app.example']);
/** What the `fetch` of Next.js's own server sends. */
const SENT_BY_NEXT = {
  accept: '*/*',
  'accept-language': '*',
  'sec-fetch-mode': 'cors',
  'user-agent': 'node',
};
const PARAMS: ImageRequestParams = {
  href: 'https://cdn.example/a.png',
  isAbsolute: true,
  isStatic: false,
  width: 64,
  quality: 75,
  mimeType: 'image/webp',
};

/** A PNG by its signature, padded to `length` bytes. */
function png(length = PNG_SIGNATURE.byteLength): Uint8Array {
  return concatBytes([PNG_SIGNATURE, new Uint8Array(length - PNG_SIGNATURE.byteLength)]);
}

/** The client's request for the image, by its method. */
function asked(method: string): Request {
  return new Request('https://app.example/_next/image?url=x&w=64&q=75', { method });
}

function redirect(location: string): Response {
  return new Response(null, { status: HTTP_FOUND, headers: { location } });
}

interface FakeNetwork {
  readonly fetched: Request[];
  readonly fetchImpl: typeof fetch;
}

/** A network answering by pathname, recording what was asked of it. */
function network(answers: readonly (readonly [string, () => Response])[]): FakeNetwork {
  const fetched: Request[] = [];
  const byPathname = new Map(answers);
  const fetchImpl: typeof fetch = (input, init) => {
    const request = new Request(input, init);
    fetched.push(request);
    const answer = byPathname.get(new URL(request.url).pathname);
    return Promise.resolve(answer === undefined ? new Response('lost', { status: 404 }) : answer());
  };
  return { fetched, fetchImpl };
}

function body(bytes: Uint8Array): Blob {
  return new Blob([new Uint8Array(bytes)]);
}

/** The remote source `https://cdn.example/a.png`, fetched over `net` under `images`. */
function remote(net: FakeNetwork, images = IMAGES) {
  return fetchRemoteSource({
    href: 'https://cdn.example/a.png',
    images,
    ownHosts: OWN_HOSTS,
    fetchImpl: net.fetchImpl,
  });
}

describe('the Worker’s own answer for an image source', () => {
  it('follows a remote source’s redirects up to the configured count, nothing forwarded', async () => {
    const net = network([
      ['/a.png', () => redirect('/b.png')],
      ['/b.png', () => redirect('https://cdn.example/c.png')],
      ['/c.png', () => new Response(body(png()))],
    ]);

    const result = await remote(net);

    expect(result.kind).toBe('ok');
    expect(result.response.status).toBe(HTTP_OK);
    expect(net.fetched.map((request) => request.url)).toStrictEqual([
      'https://cdn.example/a.png',
      'https://cdn.example/b.png',
      'https://cdn.example/c.png',
    ]);
    expect(net.fetched.every((request) => request.redirect === 'manual')).toBe(true);
    expect(net.fetched[0]?.headers.has('cookie')).toBe(false);
  });

  /** By the transport itself, for which every other test here gives one of its own. */
  it('asks for a remote source as Next.js’s own server does', async () => {
    const net = network([
      ['/a.png', () => redirect('/b.png')],
      ['/b.png', () => new Response(body(png()))],
    ]);
    vi.stubGlobal('fetch', net.fetchImpl);
    try {
      const result = await fetchRemoteSource({
        href: 'https://cdn.example/a.png',
        images: IMAGES,
        ownHosts: OWN_HOSTS,
      });

      expect(result.kind).toBe('ok');
      expect(net.fetched.map(({ headers }) => Object.fromEntries(headers))).toStrictEqual([
        SENT_BY_NEXT,
        SENT_BY_NEXT,
      ]);
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it('refuses a redirect past the count, in the optimizer’s words', async () => {
    const net = network([['/a.png', () => redirect('/a.png')]]);

    const result = await remote(net, {
      ...IMAGES,
      maximumRedirects: 1,
    });

    expect(result.kind).toBe('refused');
    expect(result.response.status).toBe(HTTP_LOOP_DETECTED);
    await expect(result.response.text()).resolves.toBe(UPSTREAM_INVALID);
    expect(net.fetched).toHaveLength(2);
  });

  it.each([
    ['back to this application', 'https://app.example/_next/image?url=%2Fa.png&w=64&q=75'],
    [
      'back to this application with a trailing FQDN dot',
      'https://app.example./_next/image?url=%2Fa.png&w=64&q=75',
    ],
    ['off the web', 'ftp://cdn.example/a.png'],
    ['to a local address', 'http://169.254.169.254/latest/a.png'],
    ['to a local address with a trailing FQDN dot', 'http://127.0.0.1./a.png'],
    ['to localhost with multiple trailing dots', 'http://localhost../a.png'],
  ])('refuses a redirect %s without following it', async (_label, location) => {
    const net = network([['/a.png', () => redirect(location)]]);

    const result = await remote(net);

    expect(result.kind).toBe('refused');
    expect(result.response.status).toBe(HTTP_BAD_REQUEST);
    expect(net.fetched).toHaveLength(1);
  });

  it('refuses a redirect back to a bracketed IPv6 x-forwarded-host', async () => {
    const net = network([['/a.png', () => redirect('http://[::1]:4000/b.png')]]);
    const request = new Request('https://internal.example/_next/image?url=x&w=64&q=75', {
      headers: { 'x-forwarded-host': '[::1]:3000' },
    });

    const result = await fetchRemoteSource({
      href: 'https://cdn.example/a.png',
      images: { ...IMAGES, dangerouslyAllowLocalIP: true },
      ownHosts: applicationHosts(request),
      fetchImpl: net.fetchImpl,
    });

    expect(result.kind).toBe('refused');
    expect(result.response.status).toBe(HTTP_BAD_REQUEST);
    expect(net.fetched).toHaveLength(1);
  });

  it('follows a URL of this application where it redirects within it, but to the optimizer', async () => {
    const own = network([
      ['/a.png', () => redirect('https://app.example/b.png')],
      ['/b.png', () => new Response(body(png()))],
      ['/back.png', () => redirect('/_next/image?url=%2Fa.png&w=64&q=75')],
    ]);
    const input = { images: IMAGES, ownHosts: OWN_HOSTS, fetchImpl: own.fetchImpl };

    const within = await fetchRemoteSource({ ...input, href: 'https://app.example/a.png' });
    const back = await fetchRemoteSource({ ...input, href: 'https://app.example/back.png' });

    expect(within.kind).toBe('ok');
    expect(back.kind).toBe('refused');
    expect(own.fetched.map((request) => new URL(request.url).pathname)).toStrictEqual([
      '/a.png',
      '/b.png',
      '/back.png',
    ]);
  });

  it('follows a redirect to a local address when the application allows one', async () => {
    const net = network([
      ['/a.png', () => redirect('http://127.0.0.1/b.png')],
      ['/b.png', () => new Response(body(png()))],
    ]);
    const allowing = { ...IMAGES, dangerouslyAllowLocalIP: true };

    const result = await remote(net, allowing);

    expect(result.kind).toBe('ok');
    expect(net.fetched.map((request) => request.url)).toStrictEqual([
      'https://cdn.example/a.png',
      'http://127.0.0.1/b.png',
    ]);
  });

  it('refuses a source larger than the configuration allows when it says so', async () => {
    const source = new Response(body(png()), {
      headers: { 'content-length': String(IMAGES.maximumResponseBody + 1) },
    });

    const response = await sourceResponse({
      source,
      params: PARAMS,
      images: IMAGES,
      internal: false,
      request: asked('GET'),
    });

    expect(response.status).toBe(HTTP_PAYLOAD_TOO_LARGE);
    await expect(response.text()).resolves.toBe(UPSTREAM_INVALID);
  });

  it('refuses a source larger than the edge takes, whatever the configuration allows', async () => {
    const source = new Response(body(png()), {
      headers: { 'content-length': String(MAX_SOURCE_BYTES + 1) },
    });

    const response = await sourceResponse({
      source,
      params: PARAMS,
      images: { ...IMAGES, maximumResponseBody: MAX_SOURCE_BYTES * 2 },
      internal: false,
      request: asked('GET'),
    });

    expect(response.status).toBe(HTTP_PAYLOAD_TOO_LARGE);
  });

  /** Read whole before anything is answered, as the edge reads one: no 200 cut short. */
  it('refuses a source that runs past the size without having said so', async () => {
    const source = new Response(body(png(IMAGES.maximumResponseBody + KIB)));

    const response = await sourceResponse({
      source,
      params: PARAMS,
      images: IMAGES,
      internal: false,
      request: asked('GET'),
    });

    expect(response.status).toBe(HTTP_PAYLOAD_TOO_LARGE);
    await expect(response.text()).resolves.toBe(UPSTREAM_INVALID);
  });

  it('answers HEAD with the optimizer’s headers and no body', async () => {
    const bytes = png(2 * KIB);

    const head = await sourceResponse({
      source: new Response(body(bytes), { headers: { 'cache-control': 'public, max-age=600' } }),
      params: PARAMS,
      images: IMAGES,
      internal: false,
      request: asked('HEAD'),
    });
    const get = await sourceResponse({
      source: new Response(body(bytes)),
      params: PARAMS,
      images: IMAGES,
      internal: false,
      request: asked('GET'),
    });
    const got = new Uint8Array(await get.arrayBuffer());

    expect(head.status).toBe(HTTP_OK);
    expect(head.headers.get('content-type')).toBe('image/png');
    expect(head.headers.get('cache-control')).toBe('public, max-age=600, must-revalidate');
    expect(head.body).toBeNull();
    expect(head.headers.get('content-length')).toBe(String(bytes.byteLength));
    expect(got).toStrictEqual(bytes);
    expect(get.headers.get('content-disposition')).toBe('attachment; filename="a.png"');
  });

  it('refuses what is not an image in the optimizer’s words', async () => {
    const html = body(encodeUtf8('<!doctype html>'));
    const response = await sourceResponse({
      source: new Response(html),
      params: PARAMS,
      images: IMAGES,
      internal: false,
      request: asked('GET'),
    });

    expect(response.status).toBe(HTTP_BAD_REQUEST);
    await expect(response.text()).resolves.toBe("The requested resource isn't a valid image.");
  });
});

describe('a source at a URL of the application itself', () => {
  const allowing: ImagesConfig = {
    ...IMAGES,
    domains: ['shop.example', '127.0.0.1', 'localhost'],
    dangerouslyAllowLocalIP: true,
  };

  /** What asking for `url` comes to, of a request that reached the application as `headers` say. */
  function askedFor(url: string, headers: Readonly<Record<string, string>> = {}) {
    const request = new Request('http://127.0.0.1:3000/_next/image', { headers });
    return imageFallback(request, new URLSearchParams({ url, w: '64', q: '75' }), allowing);
  }

  it('is fetched as any other the configuration allows', () => {
    expect(askedFor('http://127.0.0.1:3000/a.png')).toMatchObject({
      kind: 'remote',
      params: { href: 'http://127.0.0.1:3000/a.png' },
    });
  });

  it.each([
    ['http://127.0.0.1:3000/_next/image?url=%2Fa.png&w=64&q=75', {}],
    ['http://localhost:3000/_next/image?url=%2Fa.png&w=64&q=75', {}],
    [
      'https://shop.example/_next/image?url=%2Fa.png&w=64&q=75',
      { 'x-forwarded-host': 'shop.example' },
    ],
    [
      'https://shop.example:8443/_next/image?url=%2Fa.png&w=64&q=75',
      { 'x-forwarded-host': 'other.example, shop.example:8443' },
    ],
  ])('is refused where it is the optimizer’s own: %s', async (url, headers) => {
    const refused = askedFor(url, headers);

    assert(refused.kind === 'response');

    expect(refused.response.status).toBe(HTTP_BAD_REQUEST);
    await expect(refused.response.text()).resolves.toBe('"url" parameter cannot be recursive');
  });

  /** Another server of the machine is free to answer at `/_next/image`, as another host is. */
  it('is another server’s at another port, and at a host this application is not named by', () => {
    const optimizer = '/_next/image?url=%2Fa.png&w=64&q=75';

    expect(askedFor(`http://127.0.0.1:4000${optimizer}`).kind).toBe('remote');
    expect(askedFor(`http://localhost:4000${optimizer}`).kind).toBe('remote');
    expect(askedFor(`https://shop.example${optimizer}`).kind).toBe('remote');
  });
});

describe('a source of the application itself', () => {
  const client = new Request('http://127.0.0.1:3000/_next/image?url=%2Fa.png&w=64&q=75', {
    headers: { 'x-forwarded-host': 'shop.example', cookie: 'session=visitor' },
  });

  /** What the source `/a.png` comes to where the application answers by `answers`, path by path. */
  async function sourceOf(answers: Parameters<typeof network>[0], routing?: string) {
    const application = network(answers);
    const source = await imageSource({
      request: client,
      params: { ...PARAMS, href: '/a.png', isAbsolute: false },
      images: IMAGES,
      routed: routing,
      route: (request) => application.fetchImpl(request),
      isElsewhere: ({ status }) => status === HTTP_MISDIRECTED,
    });
    return { source, routed: application.fetched };
  }

  it('is asked of the router, wherever in the application it leads, with nothing of the client’s', async () => {
    const { source, routed } = await sourceOf(
      [
        ['/a.png', () => redirect('/drawn/b.png?v=2')],
        ['/drawn/b.png', () => redirect('https://shop.example/c.png')],
        ['/c.png', () => new Response(body(png()))],
      ],
      'the routing the image came with',
    );

    expect(source).toMatchObject({ kind: 'ok', internal: true });
    expect(source.response.status).toBe(HTTP_OK);
    expect(
      routed.map(({ url, headers }) => [url, headers.get(ROUTED_HEADER), headers.get('cookie')]),
    ).toStrictEqual([
      ['http://127.0.0.1:3000/a.png', 'the routing the image came with', null],
      ['http://127.0.0.1:3000/drawn/b.png?v=2', null, null],
      ['https://shop.example/c.png', null, null],
    ]);
  });

  /** The address a proxy reaches it at, say: as it is, or as Next.js writes it in a handler's URL. */
  it.each(['127.0.0.1', 'localhost'])(
    'leads to itself by a local address it was reached at, as %s, which the network is not asked for',
    async (hostname) => {
      const { source, routed } = await sourceOf([
        ['/a.png', () => redirect(`http://${hostname}:3000/b.png`)],
        ['/b.png', () => new Response(body(png()))],
      ]);

      expect(source.kind).toBe('ok');
      expect(routed).toHaveLength(2);
    },
  );

  it('leads out to the internet, to a host no pattern names, with what is left of its redirects', async () => {
    const net = network([
      ['/near.png', () => redirect('/last.png')],
      ['/far.png', () => redirect('/near.png')],
      ['/last.png', () => new Response(body(png()))],
    ]);
    vi.stubGlobal('fetch', net.fetchImpl);
    try {
      const near = await sourceOf([['/a.png', () => redirect('https://moved.example/near.png')]]);
      const far = await sourceOf([['/a.png', () => redirect('https://moved.example/far.png')]]);

      expect(near.source).toMatchObject({ kind: 'ok', internal: false });
      expect(far.source.response.status).toBe(HTTP_LOOP_DETECTED);
      await expect(far.source.response.text()).resolves.toBe(UPSTREAM_INVALID);
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it('is refused once it has led through as many redirects as the configuration lets one', async () => {
    const { source, routed } = await sourceOf([['/a.png', () => redirect('/a.png')]]);

    expect(source.kind).toBe('refused');
    expect(source.response.status).toBe(HTTP_LOOP_DETECTED);
    await expect(source.response.text()).resolves.toBe(INTERNAL_INVALID);
    expect(routed).toHaveLength(IMAGES.maximumRedirects + 1);
  });

  it.each([
    ['the optimizer', '/_next/image?url=%2Fa.png&w=64&q=75', 'cannot be recursive'],
    [
      'the optimizer by a URL of its own',
      'https://shop.example/_next/image?url=%2Fa.png&w=64&q=75',
      'cannot be recursive',
    ],
    ['another server of the machine', 'http://127.0.0.1:4000/b.png', 'is not allowed'],
    ['off the web', 'ftp://cdn.example/b.png', 'is invalid'],
  ])('leads no source to %s', async (_label, location, message) => {
    const { source, routed } = await sourceOf([['/a.png', () => redirect(location)]]);

    expect(source.kind).toBe('refused');
    expect(source.response.status).toBe(HTTP_BAD_REQUEST);
    await expect(source.response.text()).resolves.toBe(`"url" parameter ${message}`);
    expect(routed).toHaveLength(1);
  });

  it('is another app Function’s to answer whole, and none where it only leads to one', async () => {
    const elsewhere = () => new Response(null, { status: HTTP_MISDIRECTED });

    const whole = await sourceOf([['/a.png', elsewhere]]);
    const led = await sourceOf([
      ['/a.png', () => redirect('/b.png')],
      ['/b.png', elsewhere],
    ]);

    expect(whole.source).toMatchObject({ kind: 'refused', response: { status: HTTP_MISDIRECTED } });
    expect(led.source).toMatchObject({ kind: 'refused', response: { status: HTTP_BAD_REQUEST } });
  });

  it.each([
    [404, 404],
    [503, 503],
    [304, 500],
    [204, HTTP_BAD_REQUEST],
  ])('is refused under a %s as the optimizer refuses it, with a %s', async (status, refused) => {
    const response = await sourceResponse({
      source: new Response(null, { status }),
      params: PARAMS,
      images: IMAGES,
      internal: true,
      request: asked('GET'),
    });

    expect(response.status).toBe(refused);
    await expect(response.text()).resolves.toBe(INTERNAL_INVALID);
  });
});

describe('applicationHosts and allowed domain normalization', () => {
  it('parses bracketed IPv6 literals in x-forwarded-host with or without ports', () => {
    const withPort = new Request('https://internal.example/_next/image', {
      headers: { 'x-forwarded-host': '[::1]:3000, [2001:0DB8:0:0::1]:8443' },
    });
    const withoutPort = new Request('https://internal.example/_next/image', {
      headers: { 'x-forwarded-host': '[2001:db8::1]' },
    });
    const malformed = new Request('https://internal.example/_next/image', {
      headers: { 'x-forwarded-host': '[unclosed:3000' },
    });

    expect([...applicationHosts(withPort)]).toStrictEqual([
      'internal.example',
      '[::1]',
      '[2001:db8::1]',
    ]);
    expect([...applicationHosts(withoutPort)]).toStrictEqual(['internal.example', '[2001:db8::1]']);
    expect([...applicationHosts(malformed)]).toStrictEqual(['internal.example']);
  });

  it('strips trailing FQDN dots on request hosts, forwarded hosts and imageFallback domains', () => {
    const request = new Request('https://App.Example./_next/image', {
      headers: { 'x-forwarded-host': 'Edge.Example.COM.:8443' },
    });
    const byDomain: ImagesConfig = {
      ...IMAGES,
      domains: ['allowed.example.com.'],
      remotePatterns: [],
    };

    const allowed = imageFallback(
      asked('GET'),
      new URLSearchParams({ url: 'https://allowed.example.com./a.png', w: '64', q: '75' }),
      byDomain,
    );
    const evil = imageFallback(
      asked('GET'),
      new URLSearchParams({ url: 'https://evil.com./a.png', w: '64', q: '75' }),
      byDomain,
    );

    expect([...applicationHosts(request)]).toStrictEqual(['app.example', 'edge.example.com']);
    expect(allowed.kind).toBe('remote');
    expect(evil.kind).toBe('response');
  });
});
