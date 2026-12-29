import { describe, expect, it } from 'vitest';

import {
  mergeMiddlewareResponseHeaders,
  middlewareApplies,
  type PageSlash,
  readMiddlewareResponse,
  routedTarget,
  spelledRewrite,
} from '../src/paas/middleware.ts';
import { routeFlagsOf } from '../src/request/index.ts';

const REQUEST_URL = new URL('https://app.example.app/?utm=1');

function read(headers: Record<string, string>, status = 200) {
  return readMiddlewareResponse(
    new Response(null, { status, headers }),
    REQUEST_URL,
    new Headers({ accept: 'text/html', cookie: 'a=1' }),
  );
}

describe('readMiddlewareResponse', () => {
  it('continues on the same request when the middleware says next', () => {
    const result = read({ 'x-middleware-next': '1', 'set-cookie': 'locale=ja; Path=/' });

    expect(result.kind).toBe('continue');
    expect(result.kind === 'continue' && result.rewritten).toBe(false);
    expect(result.kind === 'continue' && result.url.href).toBe(REQUEST_URL.href);
    expect(result.kind === 'continue' && result.responseHeaders.get('set-cookie')).toBe(
      'locale=ja; Path=/',
    );
    expect(result.kind === 'continue' && result.requestHeaders.get('cookie')).toBe('a=1');
  });

  it('resolves a rewrite on the same origin and carries the query along', () => {
    const result = read({ 'x-middleware-rewrite': '/en?utm=1' });

    expect(result.kind).toBe('continue');
    expect(result.kind === 'continue' && result.rewritten).toBe(true);
    expect(result.kind === 'continue' && result.url.pathname).toBe('/en');
    expect(result.kind === 'continue' && result.url.search).toBe('?utm=1');
  });

  it('reports a rewrite to another origin instead of following it', () => {
    const result = read({ 'x-middleware-rewrite': 'https://elsewhere.example/x' });

    expect(result.kind).toBe('external-rewrite');
  });

  /**
   * Next.js's `NextURL` spells every loopback host `localhost` (`server/web/next-url.ts`), so a
   * middleware on a site reached at `127.0.0.1` that rewrites to `new URL('/b', request.url)` names
   * `http://localhost:<port>/b`: the same server, which Next.js's own router compares in that spelling
   * too. Read as another origin, it was proxied back to the same server by name.
   */
  it.each([
    ['http://127.0.0.1:3000/a', 'http://localhost:3000/b?x=1', 'http://127.0.0.1:3000/b?x=1'],
    ['http://[::1]:3000/a', 'http://localhost:3000/b', 'http://[::1]:3000/b'],
    ['http://localhost:3000/a', 'http://127.0.0.2:3000/b', 'http://localhost:3000/b'],
    [
      'http://127.0.0.1:3000/a',
      'http://localhost:3000//elsewhere/b',
      'http://127.0.0.1:3000//elsewhere/b',
    ],
  ])(
    'follows a rewrite from %s to the same loopback server as %s, on its own origin',
    (from, to, at) => {
      const result = readMiddlewareResponse(
        new Response(null, { headers: { 'x-middleware-rewrite': to } }),
        new URL(from),
        new Headers(),
      );

      expect(result.kind).toBe('continue');
      expect(result.kind === 'continue' && result.url.href).toBe(at);
      expect(result.kind === 'continue' && result.rewritten).toBe(true);
    },
  );

  it.each([
    ['another port', 'http://127.0.0.1:3000/a', 'http://localhost:3001/b'],
    ['another scheme', 'http://127.0.0.1:3000/a', 'https://localhost:3000/b'],
    ['a name that is not loopback', 'http://127.0.0.1:3000/a', 'http://localhost.example:3000/b'],
    ['a request that is not on loopback', 'https://app.example.app/a', 'https://localhost/b'],
  ])('still reports a rewrite to %s as another origin', (_, from, to) => {
    const result = readMiddlewareResponse(
      new Response(null, { headers: { 'x-middleware-rewrite': to } }),
      new URL(from),
      new Headers(),
    );

    expect(result.kind).toBe('external-rewrite');
    expect(result.kind === 'external-rewrite' && result.url.href).toBe(new URL(to).href);
  });

  it('hands back a redirect and a whole response as the middleware answered', () => {
    const redirect = read({ location: '/ja' }, 307);
    const responded = read({ 'content-type': 'text/plain' });

    expect(redirect.kind).toBe('responded');
    expect(responded.kind).toBe('responded');
  });

  /**
   * A `Location` on a status that is not a redirect is not a redirect — but it is still the
   * middleware's own answer. Next.js's router (`server/lib/router-utils/resolve-routes.js`) skips
   * only the redirect treatment for it (no relativizing, no re-routing to that URL) and returns
   * `finished: true` with the middleware's `bodyStream` and status; the page underneath never
   * runs. Reading it as `continue` served the document or static file in place of a middleware's
   * own 401 or 403 that names a login page.
   */
  it('answers with a Location on a non-redirect status rather than routing to it', () => {
    const result = read({ location: '/ja', 'content-type': 'text/plain' }, 401);

    expect(result.kind).toBe('responded');
    expect(result.kind === 'responded' && result.response.status).toBe(401);
    expect(result.kind === 'responded' && result.response.headers.get('location')).toBe('/ja');
  });

  /**
   * The order is Next.js's: an external rewrite finishes the request before the `Location` is
   * read, and a `Location` finishes it before a same-origin rewrite or `x-middleware-next` is.
   */
  it('answers with a Location set alongside next or a rewrite, and follows an external one', () => {
    expect(read({ 'x-middleware-next': '1', location: '/login' }, 401).kind).toBe('responded');
    expect(read({ 'x-middleware-rewrite': '/en', location: '/login' }, 401).kind).toBe('responded');
    expect(
      read({ 'x-middleware-rewrite': 'https://elsewhere.example/x', location: '/login' }, 401).kind,
    ).toBe('external-rewrite');
  });

  /** The override list is the whole request header set afterwards; anything unlisted is gone. */
  it('keeps the cookies the middleware set for the render apart from both header sets', () => {
    const result = read({
      'x-middleware-next': '1',
      'set-cookie': 'session=abc; Path=/',
      'x-middleware-set-cookie': 'session=abc; Path=/',
    });

    expect(result.kind === 'continue' && result.setCookie).toBe('session=abc; Path=/');
    expect(result.kind === 'continue' && result.requestHeaders.has('x-middleware-set-cookie')).toBe(
      false,
    );
    expect(
      result.kind === 'continue' && result.responseHeaders.has('x-middleware-set-cookie'),
    ).toBe(false);
    expect(result.kind === 'continue' && result.responseHeaders.get('set-cookie')).toBe(
      'session=abc; Path=/',
    );
  });

  it('takes the render cookies from the middleware alone, never from the request', () => {
    const result = readMiddlewareResponse(
      new Response(null, { headers: { 'x-middleware-next': '1' } }),
      REQUEST_URL,
      new Headers({ 'x-middleware-set-cookie': 'forged=1' }),
    );

    expect(result.kind === 'continue' && result.setCookie).toBeUndefined();
  });

  /**
   * Next.js's router puts what a middleware answered with on the request it renders as well: a
   * `Content-Security-Policy` set with `NextResponse.next({ headers })` is how a page reads its nonce.
   */
  it('puts what the middleware answered with on the request as well, after the overrides', () => {
    const result = read({
      'x-middleware-next': '1',
      'content-security-policy': "script-src 'nonce-abc'",
      'x-middleware-override-headers': 'x-trace',
      'x-middleware-request-x-trace': 'from-override',
      'x-trace': 'answered',
      'accept-encoding': 'br',
      connection: 'keep-alive',
    });

    expect(result.kind === 'continue' && result.requestHeaders.get('content-security-policy')).toBe(
      "script-src 'nonce-abc'",
    );
    expect(result.kind === 'continue' && result.requestHeaders.get('x-trace')).toBe('answered');
    expect(result.kind === 'continue' && result.requestHeaders.has('accept-encoding')).toBe(false);
    expect(result.kind === 'continue' && result.requestHeaders.has('connection')).toBe(false);
    expect(
      result.kind === 'continue' && result.responseHeaders.get('content-security-policy'),
    ).toBe("script-src 'nonce-abc'");
  });

  it('replaces the request headers the middleware overrode', () => {
    const result = read({
      'x-middleware-next': '1',
      'x-middleware-override-headers': 'accept, x-locale',
      'x-middleware-request-accept': 'text/html',
      'x-middleware-request-x-locale': 'ja',
    });

    expect(result.kind === 'continue' && [...result.requestHeaders.entries()]).toStrictEqual([
      ['accept', 'text/html'],
      ['x-locale', 'ja'],
    ]);
    expect(result.kind === 'continue' && result.responseHeaders.has('x-locale')).toBe(false);
    expect(result.kind === 'continue' && result.responseHeaders.has('x-middleware-next')).toBe(
      false,
    );
  });
});

/** An application whose pages are under their names alone. */
const BARE: PageSlash = { kept: false, either: false };
/** One that keeps them behind a slash (`trailingSlash`). */
const KEPT: PageSlash = { kept: true, either: true };
/** One that has no redirect take a slash off (`skipTrailingSlashRedirect`). */
const EITHER: PageSlash = { kept: false, either: true };

/** Where a middleware's rewrite to `target` is looked for, and what a Function is asked for it at. */
function lookedForAt(target: string, slash: PageSlash) {
  const result = read({ 'x-middleware-rewrite': target });
  const spelled = spelledRewrite(result, REQUEST_URL, slash);

  expect(spelled).toHaveProperty('rewritten', true);

  const { url, written = url } = spelled as Extract<typeof result, { kind: 'continue' }>;
  return [url, written].map((at) => `${at.pathname}${at.search}`);
}

describe('spelledRewrite', () => {
  /** Next.js takes one slash off before it looks for what is there, whatever the name reads like. */
  it.each([
    ['/news/', '/news'],
    ['/news/?page=2', '/news?page=2'],
    ['/news', '/news'],
    ['/news//', '/news/'],
    ['/hello.txt/', '/hello.txt'],
    ['/', '/'],
  ])('looks for %s at %s where pages are under their names alone', (target, expected) => {
    expect(lookedForAt(target, BARE)).toStrictEqual([expected, expected]);
  });

  /**
   * A page is named with its slash there, and one a middleware rewrites to without it is the same
   * page: the Function is asked at the path as the middleware wrote it, which `useSearchParams` and a
   * handler's `request.url` read, and which its router finds by either spelling.
   */
  it.each([
    ['/en/about', '/en/about/', '/en/about'],
    ['/en/about?x=1', '/en/about/?x=1', '/en/about?x=1'],
    ['/en/about/', '/en/about/', '/en/about/'],
    ['/hello.txt/', '/hello.txt', '/hello.txt'],
    ['/hello.txt', '/hello.txt', '/hello.txt'],
    ['/.well-known/acme', '/.well-known/acme', '/.well-known/acme'],
    // Next.js takes one slash off, and finds no page by what is left.
    ['/news//', '/news//', '/news//'],
    ['/', '/', '/'],
  ])('looks for %s at %s, and asks the Function at %s, behind a slash', (target, at, asked) => {
    expect(lookedForAt(target, KEPT)).toStrictEqual([at, asked]);
  });

  it.each([
    ['/news/', '/news', '/news/'],
    ['/news', '/news', '/news'],
    ['/hello.txt/', '/hello.txt', '/hello.txt'],
    ['/news//', '/news//', '/news//'],
  ])('looks for %s at %s, and asks at %s, where no redirect takes one off', (target, at, asked) => {
    expect(lookedForAt(target, EITHER)).toStrictEqual([at, asked]);
  });

  it('is no rewrite where the request’s own path is left', () => {
    const own = new URL('https://app.example.app/news?page=2');
    const answer = new Response(null, { headers: { 'x-middleware-rewrite': '/news/?page=2' } });
    const result = spelledRewrite(readMiddlewareResponse(answer, own, new Headers()), own, BARE);

    expect(result).toMatchObject({ kind: 'continue', rewritten: false, url: own });
    expect(result).not.toHaveProperty('written');
  });

  it('leaves another origin’s path, and a request the middleware let on', () => {
    const away = read({ 'x-middleware-rewrite': 'https://api.example.com/v1/' });
    const on = read({ 'x-middleware-next': '1' });

    expect(spelledRewrite(away, REQUEST_URL, KEPT)).toBe(away);
    expect(spelledRewrite(on, REQUEST_URL, KEPT)).toBe(on);
  });

  /** A rewrite spelled as the deployment names the page costs no copy of it. */
  it('hands back the very result it was given where the path is spelled so already', () => {
    const result = read({ 'x-middleware-rewrite': '/news' });

    expect(spelledRewrite(result, REQUEST_URL, BARE)).toBe(result);
    expect(spelledRewrite(result, REQUEST_URL, EITHER)).toBe(result);
  });
});

describe('routedTarget', () => {
  it('leaves the slash to a router that finds a page either way, but for a file’s name', () => {
    const page = new URL('https://app.example.app/news/?page=2');
    const file = new URL('https://app.example.app/notes/v1.2/');

    expect(routedTarget(page, true)).toBe(page);
    expect(routedTarget(page, false).href).toBe('https://app.example.app/news?page=2');
    expect(routedTarget(file, true).href).toBe('https://app.example.app/notes/v1.2');
    expect(file.pathname).toBe('/notes/v1.2/');
  });
});

describe('middlewareApplies', () => {
  const matchers = [
    {
      sourceRegex: String.raw`^(?:\/((?!api\/|_next\/|.*\..*).*))(\.json)?[\/#\?]?$`,
      missing: [{ type: 'header' as const, key: 'x-prerender-revalidate' }],
    },
  ];

  function applies(path: string, headers: Record<string, string> = {}): boolean {
    return middlewareApplies(
      matchers,
      '',
      new URL(`https://app.example.app${path}`),
      new Headers(headers),
    );
  }

  it('matches the patterns Next.js compiled, with their conditions', () => {
    expect(applies('/')).toBe(true);
    expect(applies('/en/login')).toBe(true);
    expect(applies('/api/auth')).toBe(false);
    expect(applies('/_next/static/x.js')).toBe(false);
    expect(applies('/favicon.ico')).toBe(false);
    expect(applies('/', { 'x-prerender-revalidate': 'x' })).toBe(false);
  });

  /**
   * `/API/report` is a member of `/[...path]`, and none of `/api`: a middleware that leaves the API
   * out runs for it. Matched without regard to case it was left out, and the page was served with
   * the middleware unasked. The Functions of an earlier adapter match so, and for one of its builds
   * the edge does as well.
   */
  it('matches with case, but for a deployment whose Functions do not', () => {
    const url = new URL('https://app.example.app/API/report');

    expect(applies('/API/report')).toBe(true);
    expect(middlewareApplies(matchers, 'i', url, new Headers())).toBe(false);
    expect(routeFlagsOf({ routesAsWritten: true })).toBe('');
    expect(routeFlagsOf({ routesAsWritten: 1 })).toBe('');
    expect(routeFlagsOf({})).toBe('i');
  });

  /**
   * A matcher's conditions decide whether the application's own middleware runs at all, and the
   * length of a header is a visitor's to choose. Both forms are answered as Next.js answers
   * them however long the value: the whole-value attempt is never the one that is bounded
   * (`conditions.ts`).
   */
  it('runs the middleware for a `missing` value longer than the substring bound', () => {
    const guarded = [
      {
        sourceRegex: '^/private$',
        missing: [{ type: 'header' as const, key: 'x-skip', value: '^trusted$' }],
      },
    ];
    const asked = new URL('https://app.example.app/private');

    const skipping = (value: string): boolean =>
      middlewareApplies(guarded, '', asked, new Headers({ 'x-skip': value }));

    expect(skipping('trusted')).toBe(false);
    expect(skipping('other')).toBe(true);
    expect(skipping('a'.repeat(4097))).toBe(true);
  });

  /** And the positive form of the same: a very long bearer token still runs the middleware. */
  it('runs the middleware for a `has` value longer than the substring bound', () => {
    const guarded = [
      {
        sourceRegex: '^/private$',
        has: [{ type: 'header' as const, key: 'authorization', value: 'Bearer .*' }],
      },
    ];
    const asked = new URL('https://app.example.app/private');
    const bearing = (value: string): boolean =>
      middlewareApplies(guarded, '', asked, new Headers({ authorization: value }));

    expect(bearing('Bearer short')).toBe(true);
    expect(bearing('Basic short')).toBe(false);
    expect(bearing(`Bearer ${'t'.repeat(4097)}`)).toBe(true);
  });

  it('tries an escaped pathname again decoded, as @next/routing does', () => {
    const named = [{ sourceRegex: String.raw`^\/vercel copy\.svg[\/#\?]?$` }];

    expect(
      middlewareApplies(
        named,
        '',
        new URL('https://app.example.app/vercel copy.svg'),
        new Headers(),
      ),
    ).toBe(true);
    expect(
      middlewareApplies(
        named,
        '',
        new URL('https://app.example.app/vercel%20copy.svg'),
        new Headers(),
      ),
    ).toBe(true);
    expect(
      middlewareApplies(named, '', new URL('https://app.example.app/vercel%2'), new Headers()),
    ).toBe(false);
  });

  /** GHSA-v3w4-h9c5-whmh: a second value of the key passes no request by the middleware. */
  it('runs the middleware where any value of a repeated query key asks for it', () => {
    const having = [
      {
        sourceRegex: '^/api$',
        has: [{ type: 'query' as const, key: 'resource', value: 'private' }],
      },
    ];
    const lacking = [
      {
        sourceRegex: '^/api$',
        missing: [{ type: 'query' as const, key: 'resource', value: 'public' }],
      },
    ];
    const runs = (matcher: typeof having | typeof lacking, query: string): boolean =>
      middlewareApplies(matcher, '', new URL(`https://app.example.app/api${query}`), new Headers());

    for (const query of [
      '?resource=private&resource=public',
      '?resource=public&resource=private',
      '?resource=public&%72esource=private',
    ]) {
      expect(runs(having, query)).toBe(true);
      expect(runs(lacking, query)).toBe(true);
    }

    // Every value allows the middleware to be passed over: it is.
    expect(runs(having, '?resource=public&resource=public')).toBe(false);
    expect(runs(lacking, '?resource=public&resource=public')).toBe(false);
    expect(runs(having, '')).toBe(false);
    expect(runs(lacking, '')).toBe(true);
  });

  it('honours has conditions on headers, cookies, queries and hosts', () => {
    const conditioned = [
      {
        sourceRegex: '^/x$',
        has: [
          { type: 'cookie' as const, key: 'beta', value: 'on|yes' },
          { type: 'query' as const, key: 'v' },
          { type: 'host' as const, value: String.raw`app\.example\.app` },
        ],
      },
    ];
    const url = new URL('https://app.example.app/x?v=2');

    expect(middlewareApplies(conditioned, '', url, new Headers({ cookie: 'beta=yes' }))).toBe(true);
    expect(middlewareApplies(conditioned, '', url, new Headers({ cookie: 'beta=no' }))).toBe(false);
    expect(middlewareApplies(conditioned, '', url, new Headers())).toBe(false);
  });
});

describe('mergeMiddlewareResponseHeaders', () => {
  it('appends cookies, sets the rest and leaves the body headers alone', () => {
    const target = new Headers({ 'content-type': 'text/html', 'set-cookie': 'a=1' });

    mergeMiddlewareResponseHeaders(
      target,
      new Headers({
        'set-cookie': 'b=2',
        'x-robots-tag': 'noindex',
        'content-type': 'text/plain',
        'cache-control': 'public',
      }),
      'ahead',
    );

    expect(target.getSetCookie()).toStrictEqual(['a=1', 'b=2']);
    expect(target.get('x-robots-tag')).toBe('noindex');
    expect(target.get('content-type')).toBe('text/html');
    expect(target.has('cache-control')).toBe(false);
  });

  /**
   * Next.js's router sets the middleware's `Link` before the page renders, and the page appends its
   * own preloads after it (`router-server.ts`, `app-page-runtime.ts`): both go out, the
   * middleware's first (`proxy-link-header-cache-revalidation`).
   */
  it('puts the middleware’s Link ahead of the answer’s own, not in its place', () => {
    const alternate =
      '</ru>; rel="alternate"; hreflang="ru", </en>; rel="alternate"; hreflang="en"';
    const preload = '</_next/static/media/font.woff2>; rel=preload; as="font"; crossorigin=""';
    const target = new Headers({ link: preload, 'x-robots-tag': 'all' });

    mergeMiddlewareResponseHeaders(
      target,
      new Headers({ link: alternate, 'x-robots-tag': 'noindex' }),
      'ahead',
    );

    expect(target.get('link')).toBe(`${alternate}, ${preload}`);
    expect(target.get('x-robots-tag')).toBe('noindex');
  });

  it.each([
    ['an answer with none', undefined, '</a>; rel=preload', '</a>; rel=preload'],
    ['an empty one of the answer', '', '</a>; rel=preload', '</a>; rel=preload'],
    ['an empty one of the middleware', '</b>; rel=preload', '', '</b>; rel=preload'],
  ])('lays a Link over %s as the one that says something', (_, own, added, expected) => {
    const target = new Headers(own === undefined ? {} : { link: own });

    mergeMiddlewareResponseHeaders(target, new Headers({ link: added }), 'ahead');

    expect(target.get('link')).toBe(expected);
  });

  /** Where what is there is a rule's, or nothing a page appends (`LinkLaying`). */
  it('lays a Link over a rule’s where no page appends one', () => {
    const target = new Headers({ link: '</b>; rel=canonical' });

    mergeMiddlewareResponseHeaders(target, new Headers({ link: '</a>; rel=canonical' }), 'over');

    expect(target.get('link')).toBe('</a>; rel=canonical');
  });

  /** Next.js's router skips a middleware's empty header (`if (value)`, `resolve-routes.ts`). */
  it('leaves a rule’s Link where the middleware’s is empty', () => {
    const target = new Headers({ link: '</b>; rel=canonical' });

    mergeMiddlewareResponseHeaders(target, new Headers({ link: '' }), 'over');

    expect(target.get('link')).toBe('</b>; rel=canonical');
  });
});
