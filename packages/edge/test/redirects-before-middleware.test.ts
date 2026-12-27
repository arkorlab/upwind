import type { ProjectManifest, ReservedRoute } from '@stayingupwind/core/manifest';
import {
  MIDDLEWARE_DONE_HEADER,
  ORIGINAL_URL_HEADER,
  REDIRECTS_JUDGED_HEADER,
} from '@stayingupwind/core/paas';
import { NEXT_RESUME_HEADER } from '@stayingupwind/core/request';
import { DEFAULT_DELIVERY_POLICY } from '@stayingupwind/host/delivery';
import { createExecutionContext, waitOnExecutionContext } from 'cloudflare:test';
import { env } from 'cloudflare:workers';
import { describe, expect, it } from 'vitest';

import { serveFromPointer } from '../src/route.ts';
import { standaloneHost, standaloneRuntime } from '../src/standalone/index.ts';
import { htmlResponse, navigation, pprDocument, seedSite } from './helpers/site.ts';

/**
 * The redirects of `next.config` and the application's middleware, in the order Next.js answers
 * them in: a redirect ahead of the middleware, which is then not run, asked of the request as the
 * client sent it and never of what the middleware made of it.
 *
 * The site is one that serves its English pages under `/en` and shows them without it: a redirect
 * takes `/en` off a visitor's path, and the middleware puts it back in front of every one.
 */

const PAGE = '/en/about';
const FILE = '/en/notes.txt';
const MIDDLEWARE = 'site-middleware';
const APP = 'site-app';

/** `/en/:path*` to `/:path*`. */
const BARE_NAMES: ReservedRoute = {
  sourceRegex: '^/en(?:/(.*))?(?:/)?$',
  beforeFiles: true,
  beforeMiddleware: true,
};
/** `/member` to a login page, for a visitor without a session. */
const SIGNED_OUT: ReservedRoute = {
  sourceRegex: '^/member(?:/)?$',
  missing: [{ type: 'cookie', key: 'session' }],
  beforeFiles: true,
  beforeMiddleware: true,
};
/** A rewrite of `next.config` ahead of its files, which Next.js judges once the middleware ran. */
const REWRITTEN: ReservedRoute = { sourceRegex: '^/en/rewritten(?:/)?$', beforeFiles: true };

/** A rule as a manifest wrote it that said nothing of where its rules are judged. */
function unmarked({ sourceRegex, missing }: ReservedRoute): ReservedRoute {
  return { sourceRegex, beforeFiles: true, ...(missing !== undefined && { missing }) };
}

/** What a site's manifest says beside its page and its files. */
type Extra = Pick<
  ProjectManifest,
  | 'dynamicRoutes'
  | 'headerRules'
  | 'reservedRoutes'
  | 'routesAsWritten'
  | 'staticFileTrailingSlash'
  | 'trailingSlash'
> & { readonly app?: ProjectManifest['app'] };

interface Visit {
  readonly path: string;
  readonly headers?: Readonly<Record<string, string>>;
  /** The path the middleware rewrites the request to: its own under `/en`, unless said. */
  readonly rewrite?: string;
  /** The page's own path in the manifest, which `trailingSlash` spells with a slash after it. */
  readonly page?: string;
  readonly manifest?: Extra;
}

const ANSWERED = 'the Function answered';

/** The edge's answer to a visit, and what it asked of each script, in order. */
async function visited(visit: Visit) {
  const { path, headers = {}, rewrite = `/en${path}`, page = PAGE, manifest: extra = {} } = visit;
  const document = pprDocument('the completion');
  const site = await seedSite({
    document,
    pathname: page,
    files: { [FILE]: 'the notes', '/plain.txt': 'plain' },
  });
  const manifest: ProjectManifest = {
    ...site.manifest,
    routesAsWritten: true,
    middleware: { matchers: [{ sourceRegex: '^/(?!plain).*$' }] },
    reservedRoutes: [BARE_NAMES, SIGNED_OUT, REWRITTEN],
    dynamicRoutes: [],
    ...extra,
  };
  const request = navigation(path, { headers });
  const ctx = createExecutionContext();
  const asked: { readonly script: string; readonly request: Request }[] = [];
  const response = await serveFromPointer(
    {
      request,
      url: new URL(request.url),
      env,
      ctx,
      runtime: standaloneRuntime(env, {
        dispatchApp: (script, sent) => {
          asked.push({ script, request: sent });
          if (script === MIDDLEWARE) {
            const said = { 'x-middleware-rewrite': new URL(rewrite, sent.url).href };
            return Promise.resolve(
              new Response(null, { headers: { ...said, 'x-seen': 'middleware' } }),
            );
          }
          const resumes = sent.headers.has(NEXT_RESUME_HEADER);
          return Promise.resolve(htmlResponse(resumes ? document.suffix : ANSWERED));
        },
      }),
      host: standaloneHost(env),
      pointer: {
        ...site.pointer,
        app: {
          deploymentId: 'dpl_site',
          scriptName: APP,
          middlewareScriptName: MIDDLEWARE,
          ...(extra.app?.functions !== undefined && { functions: extra.app.functions }),
        },
      },
      pointerMs: 0,
      privateDelivery: false,
      cspReportingPath: undefined,
    },
    {
      manifestLookup: Promise.resolve({ kind: 'found', value: manifest }),
      policyLookup: Promise.resolve({
        kind: 'found',
        source: 'exact',
        policy: DEFAULT_DELIVERY_POLICY,
      }),
    },
  );
  const body = await response.text();
  await waitOnExecutionContext(ctx);
  return {
    response,
    body,
    shell: document.shellText,
    asked: asked.map((one) => `${one.script} ${new URL(one.request.url).pathname}`),
    handed: asked.at(-1)?.request.headers ?? new Headers(),
  };
}

/** A router's own requests for a path: its payload, and a prefetch of a segment. */
const PAYLOAD = { rsc: '1' };
const PREFETCH = {
  rsc: '1',
  'next-router-prefetch': '1',
  'next-router-segment-prefetch': '/_tree',
};

describe('a request a redirect of next.config claims', () => {
  it.each([
    { what: 'the path of a page the edge holds', visit: { path: PAGE } },
    { what: 'a path it holds nothing at', visit: { path: '/en/elsewhere' } },
    { what: 'the path of a file', visit: { path: FILE } },
    { what: 'a path claimed for what the request lacks', visit: { path: '/member' } },
    { what: "a router's payload of the page", visit: { path: PAGE, headers: PAYLOAD } },
    { what: "a router's prefetch of it", visit: { path: PAGE, headers: PREFETCH } },
  ])('is handed on with no middleware run for it: $what', async ({ visit }) => {
    const { asked, body, handed, response } = await visited(visit);

    expect(asked).toStrictEqual([`${APP} ${visit.path}`]);
    expect(body).toBe(ANSWERED);
    expect(handed.has(MIDDLEWARE_DONE_HEADER)).toBe(false);
    expect(handed.has(REDIRECTS_JUDGED_HEADER)).toBe(false);
    expect(response.headers.has('x-seen')).toBe(false);
  });

  /** The condition holds of another visitor: theirs is no redirect, and goes on to the middleware. */
  it('runs the middleware for a request the redirect leaves alone', async () => {
    const { asked, handed } = await visited({
      path: '/member',
      headers: { cookie: 'session=1' },
    });

    expect(asked).toStrictEqual([`${MIDDLEWARE} /member`, `${APP} /en/member`]);
    expect(handed.get(REDIRECTS_JUDGED_HEADER)).toBe('1');
  });
});

describe('a middleware that rewrites onto a path a redirect claims', () => {
  it('has the page there served from its shell', async () => {
    const { asked, body, response, shell } = await visited({ path: '/about' });

    expect(asked).toStrictEqual([`${MIDDLEWARE} /about`, `${APP} ${PAGE}`]);
    expect(response.status).toBe(200);
    expect(body.startsWith(shell)).toBe(true);
    expect(response.headers.get('x-seen')).toBe('middleware');
  });

  it('has the file there served from storage', async () => {
    const { asked, body, response } = await visited({ path: '/notes.txt' });

    expect(asked).toStrictEqual([`${MIDDLEWARE} /notes.txt`]);
    expect(body).toBe('the notes');
    expect(response.headers.get('x-seen')).toBe('middleware');
  });

  /** The Function asks the redirects of what it is handed, unless it is told they were asked. */
  it('tells the Function a path the edge holds nothing at was asked them', async () => {
    const { asked, body, handed } = await visited({ path: '/elsewhere' });

    expect(asked).toStrictEqual([`${MIDDLEWARE} /elsewhere`, `${APP} /en/elsewhere`]);
    expect(body).toBe(ANSWERED);
    expect(handed.get(MIDDLEWARE_DONE_HEADER)).toBe('1');
    expect(handed.get(REDIRECTS_JUDGED_HEADER)).toBe('1');
    expect(handed.get(ORIGINAL_URL_HEADER)).toBe('https://site.example/elsewhere');
  });

  /** Next.js judges `beforeFiles` rewrites once the middleware ran, on what it made of the request. */
  it('still leaves what a rewrite ahead of the files claims to the Function', async () => {
    const { asked, body } = await visited({ path: '/rewritten' });

    expect(asked).toStrictEqual([`${MIDDLEWARE} /rewritten`, `${APP} /en/rewritten`]);
    expect(body).toBe(ANSWERED);
  });

  /** The Function of the class the path is of, which no rule asked of the path takes from it. */
  it('asks the Function the path is of, in an application split across several', async () => {
    const { asked } = await visited({
      path: '/blog/first',
      manifest: {
        app: {
          deploymentId: 'dpl_site',
          scriptName: APP,
          functions: { 'app-2': 'site-blog' },
        },
        dynamicRoutes: [{ sourceRegex: '^/en/blog/(?<nxtPslug>[^/]+?)(?:/)?$', function: 'app-2' }],
      },
    });

    expect(asked).toStrictEqual([`${MIDDLEWARE} /blog/first`, 'site-blog /en/blog/first']);
  });

  it('sends a client no word of what the Function is told', async () => {
    const { response } = await visited({ path: '/elsewhere' });

    expect(response.headers.has(REDIRECTS_JUDGED_HEADER)).toBe(false);
  });

  /** A client that names the header itself is not believed. */
  it('hands on no word of a client’s own', async () => {
    const { asked, handed } = await visited({
      path: '/en/elsewhere',
      headers: { [REDIRECTS_JUDGED_HEADER]: '1', [MIDDLEWARE_DONE_HEADER]: '1' },
    });

    expect(asked).toStrictEqual([`${APP} /en/elsewhere`]);
    expect(handed.has(REDIRECTS_JUDGED_HEADER)).toBe(false);
    expect(handed.has(MIDDLEWARE_DONE_HEADER)).toBe(false);
  });
});

/**
 * A deployment an earlier adapter built, whose manifest does not say which of its rules are judged
 * ahead of the middleware. Its Functions answer a redirect ahead of it for a request they are handed
 * whole, and ask the redirects of what it left once they are told it ran, and so does the edge.
 */
describe('a deployment that does not say where its rules are judged', () => {
  const silent: Extra = {
    routesAsWritten: undefined,
    reservedRoutes: [BARE_NAMES, SIGNED_OUT, REWRITTEN].map((rule) => unmarked(rule)),
    headerRules: [
      {
        sourceRegex: BARE_NAMES.sourceRegex,
        headers: { Location: '/$1' },
        phase: 'beforeMiddleware',
      },
      {
        sourceRegex: SIGNED_OUT.sourceRegex,
        missing: SIGNED_OUT.missing,
        headers: { Location: '/login' },
        phase: 'beforeMiddleware',
      },
    ],
  };

  /**
   * Run first, its rewrite took the request to a path no redirect claims, and the visitor was never
   * redirected; where it rewrote nothing, its cookies and headers went out with the redirect.
   */
  it.each([
    { path: PAGE },
    { path: '/en/elsewhere' },
    { path: FILE },
    { path: '/member' },
    { path: PAGE, headers: PAYLOAD },
  ])('has a redirect of $path answered with no middleware run for it', async (visit) => {
    const { asked, body, handed, response } = await visited({ ...visit, manifest: silent });

    expect(asked).toStrictEqual([`${APP} ${visit.path}`]);
    expect(body).toBe(ANSWERED);
    expect(handed.has(MIDDLEWARE_DONE_HEADER)).toBe(false);
    expect(response.headers.has('x-seen')).toBe(false);
  });

  it.each(['/about', '/elsewhere'])('asks the Function for a rewrite of %s', async (path) => {
    const { asked, body, handed } = await visited({ path, manifest: silent });

    expect(asked).toStrictEqual([`${MIDDLEWARE} ${path}`, `${APP} /en${path}`]);
    expect(body).toBe(ANSWERED);
    expect(handed.get(MIDDLEWARE_DONE_HEADER)).toBe('1');
    expect(handed.has(REDIRECTS_JUDGED_HEADER)).toBe(false);
  });
});

/**
 * An application that keeps its pages behind a slash: a middleware that writes the page's path
 * without it names the same page, which the redirect that gives a visitor's own path its slash
 * claims nothing of.
 */
describe('a middleware’s rewrite, in an application with trailingSlash', () => {
  const slashed: Extra = {
    trailingSlash: true,
    staticFileTrailingSlash: true,
    reservedRoutes: [
      {
        sourceRegex: String.raw`^(?:\/((?!\.well-known(?:\/.*)?)(?:[^/]+\/)*[^/\.]+))$`,
        beforeFiles: true,
        beforeMiddleware: true,
      },
      {
        sourceRegex: String.raw`^(?:\/((?!\.well-known(?:\/.*)?)(?:[^/]+\/)*[^/]+\.\w+))\/$`,
        missing: [{ type: 'header', key: 'x-nextjs-data' }],
        beforeFiles: true,
        beforeMiddleware: true,
      },
    ],
  };

  const other = { path: '/other/', page: `${PAGE}/`, manifest: slashed };

  it.each([
    ['with it', `${PAGE}/`],
    ['without it', PAGE],
  ])('to a page written %s is served from its shell', async (_, rewrite) => {
    const { asked, body, shell } = await visited({ ...other, rewrite });

    expect(asked).toStrictEqual([`${MIDDLEWARE} /other/`, `${APP} ${PAGE}/`]);
    expect(body.startsWith(shell)).toBe(true);
  });

  /** `request.nextUrl.clone()` keeps the slash the request's own path had, whatever is put before it. */
  it.each([`${FILE}/`, FILE])('to a file written %s is served from storage', async (rewrite) => {
    const { asked, body } = await visited({ ...other, rewrite });

    expect(asked).toStrictEqual([`${MIDDLEWARE} /other/`]);
    expect(body).toBe('the notes');
  });

  /** What the application reads of the path is what its middleware wrote. */
  it.each(['/en/elsewhere/', '/en/elsewhere'])(
    'to %s, which the edge holds nothing at, is asked of the Function so',
    async (rewrite) => {
      const { asked, handed } = await visited({ ...other, rewrite });

      expect(asked).toStrictEqual([`${MIDDLEWARE} /other/`, `${APP} ${rewrite}`]);
      expect(handed.get(REDIRECTS_JUDGED_HEADER)).toBe('1');
    },
  );

  it('is the Function’s to answer where the visitor’s own path lacks the slash', async () => {
    const { asked, handed } = await visited({ ...other, path: '/other' });

    expect(asked).toStrictEqual([`${APP} /other`]);
    expect(handed.has(MIDDLEWARE_DONE_HEADER)).toBe(false);
  });
});
