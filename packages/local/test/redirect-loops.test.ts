import { once } from 'node:events';
import { createServer } from 'node:http';

import type { DeploymentBundle, RouteHas } from '@stayingupwind/core/bundle';
import { buildProjectManifest } from '@stayingupwind/core/manifest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';

import { type CheckedStack, failed, skipped, type Verdict } from '../src/answers.ts';
import { checkRedirects } from '../src/redirect-loops.ts';
import type { CheckShard } from '../src/sharding.ts';

type Route = DeploymentBundle['routing']['beforeMiddleware'][number];
type Page = Pick<
  DeploymentBundle['prerenders'][number],
  'pathname' | 'initialStatus' | 'initialHeaders'
>;
type Said = readonly (readonly [string, Verdict])[];

const SITE = new URL('https://localhost:4321');
const AT = '2026-12-01T00:00:00.000Z';
const SHA = 'a'.repeat(64);
const MANIFEST = buildProjectManifest({
  projectId: 'site',
  runId: 'run',
  generatedAt: AT,
  originHost: SITE.hostname,
  deployment: { assetSetHash: SHA, observedAt: AT },
  app: { deploymentId: 'dpl_site', scriptName: 'app' },
  routes: [],
  // As of a build whose Functions read a condition as Next.js does, by the whole of a value: read by a
  // part of it, `example.com` holds for `www.example.com` as well.
  routesAsWritten: true,
});
const ENDLESS = "redirected past the 20 redirects a browser's fetch follows, where it fails";
const NO_REQUEST =
  'a redirect of next.config the check finds no request for: no request proves that it ends';

/** Next.js's own rule in a build without `trailingSlash`, which takes the slash off a path. */
const SLASH_TAKEN_OFF: Route = {
  source: '/:path+/',
  sourceRegex: String.raw`^(?:\/((?:[^\/]+?)(?:\/(?:[^\/]+?))*))\/$`,
  headers: { Location: '/$1' },
  status: 308,
  priority: true,
};
const SLASH = String.raw`\/`;
/** What Next.js compiles a `source` of a rule below to, where it is no plain path (`redirect`). */
const COMPILED: Readonly<Record<string, string>> = {
  '/:path*': String.raw`^(?!/_next)(?:\/((?:[^\/]+?)(?:\/(?:[^\/]+?))*))?(?:\/)?$`,
  '/en/:path*': String.raw`^\/en(?:\/((?:[^\/]+?)(?:\/(?:[^\/]+?))*))?(?:\/)?$`,
  '/docs/:path*': String.raw`^\/docs(?:\/((?:[^\/]+?)(?:\/(?:[^\/]+?))*))?(?:\/)?$`,
  '/specific/:path*': String.raw`^\/specific(?:\/((?:[^\/]+?)(?:\/(?:[^\/]+?))*))?(?:\/)?$`,
  '/:path((?!another-page$).*)': String.raw`^(?!/_next)(?:\/((?!another-page$).*))(?:\/)?$`,
  [String.raw`/item/:id([a-z]{3}-\d{4})`]: String.raw`^\/item(?:\/([a-z]{3}-\d{4}))(?:\/)?$`,
};

/** The site a stand-in answers for: where it redirects a URL, with the cookie it sets there. */
const site = {
  origin: new URL('http://127.0.0.1'),
  leads: undefined as ((at: string) => string | undefined) | undefined,
  /** Set on every redirect, and redirected no more where a request carries it. */
  cookie: undefined as string | undefined,
};
const asked: string[] = [];

const server = createServer((request, response) => {
  const url = new URL(request.url ?? '/', `https://${request.headers.host ?? ''}`);
  const at = url.host === SITE.host ? `${url.pathname}${url.search}` : url.href;
  asked.push(at);
  const { cookie } = site;
  const back = cookie !== undefined && request.headers.cookie === cookie;
  const location = back ? undefined : site.leads?.(at);
  if (location === undefined) {
    response.writeHead(200, { 'content-type': 'text/html' }).end('a page');
    return;
  }
  response.writeHead(307, { location, ...(cookie !== undefined && { 'set-cookie': cookie }) });
  response.end();
});

/** Where a stand-in redirects the URLs of `table`, and no other. */
function by(table: Readonly<Record<string, string>>): (at: string) => string | undefined {
  return (at) => table[at];
}

/** A redirect of `next.config` as the build routes it, with what it asks of a request besides. */
function redirect(
  source: string,
  location: string,
  asks: { readonly has?: RouteHas[]; readonly missing?: RouteHas[] } = {},
): Route {
  const sourceRegex = COMPILED[source] ?? `^${source.replaceAll('/', () => SLASH)}(?:${SLASH})?$`;
  return { source, sourceRegex, headers: { Location: location }, status: 307, ...asks };
}

/** A page prerendered as a redirect. */
function page(pathname: string, location: string): Page {
  return { pathname, initialStatus: 307, initialHeaders: { location } };
}

/** What the check says of a build's redirects, in its order: what it asked at, and the verdict. */
async function saidOf(
  routes: readonly Route[],
  how: {
    readonly pages?: readonly Page[];
    /** The hostnames the site has besides the stack's own. */
    readonly hostnames?: readonly string[];
    readonly shard?: CheckShard;
  } = {},
): Promise<Said> {
  const stack = {
    url: site.origin,
    site: SITE,
    siteOrigins: [SITE.host, ...(how.hostnames ?? [])].map((host) => `https://${host}`),
    manifest: MANIFEST,
    bundle: {
      routing: { beforeMiddleware: [SLASH_TAKEN_OFF, ...routes] },
      prerenders: how.pages ?? [],
    },
  } as unknown as CheckedStack;
  const said: (readonly [string, Verdict])[] = [];
  const tally = {
    add(at: string, verdict: Verdict): void {
      said.push([at, verdict]);
    },
  };
  await checkRedirects(stack, tally, { prover: 'upwind-check', shard: how.shard });
  return said;
}

/** Why the redirect of `source` fails, which leads a browser round by `way`. */
function round(source: string, way: string): string {
  return `the redirect of next.config from ${source} (${way}), ${ENDLESS}`;
}

describe('the redirects of a build', () => {
  beforeAll(async () => {
    server.listen(0, '127.0.0.1');
    await once(server, 'listening');
    const address = server.address();
    if (address === null || typeof address === 'string') throw new Error('no stand-in');
    site.origin = new URL(`http://127.0.0.1:${address.port}`);
  });

  beforeEach(() => {
    asked.length = 0;
    site.leads = undefined;
    site.cookie = undefined;
  });

  afterAll(async () => {
    server.close();
    await once(server, 'close');
  });

  it.each([
    {
      what: 'to its own path in another case, as Next.js matches a path in any',
      rule: redirect('/About', '/about'),
      leads: by({ '/About': '/about', '/about': '/about' }),
      way: '/About → /about → /about',
    },
    {
      what: "to its own path with the slash Next.js's rule takes off",
      rule: redirect('/news', '/news/'),
      leads: by({ '/news': '/news/', '/news/': '/news' }),
      way: '/news → /news/ → /news',
    },
    {
      what: 'to itself for a query, which it hands on',
      rule: redirect('/search', '/search', { has: [{ type: 'query', key: 'q' }] }),
      leads: by({ '/search?q=1': '/search?q=1' }),
      way: '/search?q=1 → /search?q=1',
    },
    {
      what: 'to a path it takes as well, longer each time',
      rule: redirect('/en/:path*', '/en/new/$1'),
      leads: (at: string) => `${at}/new`,
      way: '/en → /en/new → /en/new/new → /en/new/new/new → …',
    },
  ])('fails one that leads $what', async ({ rule, leads, way }) => {
    site.leads = leads;

    await expect(saidOf([rule])).resolves.toStrictEqual([
      [way.split(' → ', 1)[0], failed(round(rule.source ?? '', way))],
    ]);
  });

  it('fails one that leads to another, or to a page prerendered as one, which leads back', async () => {
    site.leads = by({ '/blue': '/green', '/green': '/blue', '/start': '/home', '/home': '/start' });
    const routes = [
      redirect('/blue', '/green'),
      redirect('/green', '/blue'),
      redirect('/start', '/home'),
    ];

    await expect(saidOf(routes, { pages: [page('/home', '/start')] })).resolves.toStrictEqual([
      ['/blue', failed(round('/blue', '/blue → /green → /blue'))],
      ['/green', failed(round('/green', '/green → /blue → /green'))],
      ['/start', failed(round('/start', '/start → /home → /start'))],
      ['/home', failed(`the redirect it was prerendered as (/home → /start → /home), ${ENDLESS}`)],
    ]);
  });

  it('passes one that sets the cookie it asks for, and comes back', async () => {
    site.leads = by({ '/gate': '/gate' });
    site.cookie = 'seen=1';
    const gate = redirect('/gate', '/gate', { missing: [{ type: 'cookie', key: 'seen' }] });

    await expect(saidOf([gate])).resolves.toStrictEqual([['/gate', failed(undefined)]]);
    // Not asked again: the rule takes no request that carries the cookie.
    expect(asked).toStrictEqual(['/gate']);
  });

  it('asks for nothing where each leads to an end, as those of the example Next.js documents', async () => {
    const anotherPage = '/:path((?!another-page$).*)';
    const routes = [
      redirect(anotherPage, '/another-page', { has: [{ type: 'header', key: 'x-redirect-me' }] }),
      redirect('/specific/:path*', '/another/$1', {
        has: [
          { type: 'query', key: 'page', value: 'home' },
          { type: 'cookie', key: 'authorized', value: 'true' },
        ],
      }),
      redirect('/', '/home?authorized=$authorized', {
        has: [{ type: 'header', key: 'x-authorized', value: '(?<authorized>yes|true)' }],
      }),
      redirect(anotherPage, '/another-page', { has: [{ type: 'host', value: 'example.com' }] }),
      // One that leads on to another, and one that would lead round were it not for the one before.
      redirect('/old', '/older'),
      redirect('/older', '/oldest/'),
      redirect('/old', '/old'),
    ];

    await expect(saidOf(routes, { pages: [page('/', '/en')] })).resolves.toStrictEqual([]);
    expect(asked).toStrictEqual([]);
  });

  describe('that lead to a host', () => {
    const WWW = 'https://www.example.com/';
    const toWww = (condition: RouteHas): Route =>
      redirect('/:path*', `${WWW}$1`, { has: [condition] });
    const everyHost = { type: 'host', value: String.raw`(.*)example\.com` } as const;

    beforeEach(() => {
      site.leads = by({ [WWW]: WWW, 'https://example.com/': WWW });
    });

    it.each<{ readonly how: string; readonly condition: RouteHas }>([
      { how: 'as the host', condition: everyHost },
      { how: 'by the header', condition: { ...everyHost, type: 'header', key: 'Host' } },
    ])('fails one that takes a hostname of the site it leads to, asked $how', async (each) => {
      const said = await saidOf([toWww(each.condition)], { hostnames: ['www.example.com'] });

      expect(said).toStrictEqual([[WWW, failed(round('/:path*', `${WWW} → ${WWW}`))]]);
    });

    it('fails two that lead to each other by the hosts they name', async () => {
      const bare = 'https://example.com/';
      site.leads = by({ [WWW]: bare, [bare]: WWW });
      const routes = [
        toWww({ type: 'host', value: 'example.com' }),
        redirect('/:path*', `${bare}$1`, { has: [{ type: 'host', value: 'www.example.com' }] }),
      ];

      await expect(saidOf(routes)).resolves.toStrictEqual([
        [bare, failed(round('/:path*', `${bare} → ${WWW} → ${bare}`))],
        [WWW, failed(round('/:path*', `${WWW} → ${bare} → ${WWW}`))],
      ]);
    });

    it('does not judge one that goes round where nothing says that the site answers', async () => {
      const way = round('/:path*', `${WWW} → ${WWW}`);

      await expect(saidOf([toWww(everyHost)])).resolves.toStrictEqual([
        [
          WWW,
          skipped(
            `${way} — if the site answers at www.example.com, which is no hostname the check was given`,
          ),
        ],
      ]);
    });

    it('says nothing of one that leads to a site of its own', async () => {
      const routes = [
        toWww({ type: 'host', value: 'example.com' }),
        redirect('/docs/:path*', 'https://docs.example.com/docs/$1'),
      ];

      await expect(saidOf(routes)).resolves.toStrictEqual([]);
      expect(asked).toStrictEqual([]);
    });
  });

  it('does not judge one it finds no request for, where it may lead round', async () => {
    const item = String.raw`/item/:id([a-z]{3}-\d{4})`;
    const scheme = { type: 'header', key: 'x-forwarded-proto', value: 'http' } as const;
    const routes = [
      redirect(item, '/item/$1'),
      redirect(item, '/gone'),
      redirect(item, 'https://shop.example.com/$1'),
      // No request is handed on under it.
      redirect('/docs/:path*', '/docs/$1', { has: [scheme] }),
    ];

    await expect(saidOf(routes)).resolves.toStrictEqual([[item, skipped(NO_REQUEST)]]);
    expect(asked).toStrictEqual([]);
  });

  it('is shared out among the shards of a check', async () => {
    site.leads = (at) => at;
    const routes = ['/a', '/b', '/c', '/a'].map((source) => redirect(source, source));
    const said = await Promise.all(
      [1, 2].map((index) => saidOf(routes, { shard: { index, total: 2 } })),
    );

    expect(said.map((each) => each.map(([at]) => at))).toStrictEqual([['/a', '/c', '/a'], ['/b']]);
  });
});
