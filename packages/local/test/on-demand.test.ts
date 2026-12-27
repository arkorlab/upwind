import { createHash } from 'node:crypto';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';

import { OUT_DIR_NAME } from '@stayingupwind/adapter';
import type { BlobRef, DeploymentBundle } from '@stayingupwind/core/bundle';
import { validationPathnameFor } from '@stayingupwind/core/manifest';
import { createId } from '@stayingupwind/core/util';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { checkOnDemand, type OnDemandResult } from '../src/on-demand.ts';
import { type LocalStack, startStack } from '../src/stack.ts';

/**
 * The routes that run for each request, of a stack whose one Function answers as Next.js does where a
 * route's code loads and where it does not: what it is asked, what is made of the answer, and what is
 * said of the routes it is not asked for.
 */

const START_MS = 60_000;
const NOT_ASKED = 'runs for each request, and what it answers was not asked';
const LOADED = 'runs for each request: its code loads here, and what it answers was not asked';
const FAILED = 'to OPTIONS, which a Route Handler answers once its code has loaded';

const APP = `
const asked = [];
export default {
  fetch(request) {
    const requested = new URL(request.url).pathname;
    const pathname = requested.endsWith('/') ? requested.slice(0, -1) : requested;
    if (pathname === '/asked') {
      return Response.json(asked);
    }
    asked.push(request.method + ' ' + requested);
    if (pathname === '/api/native') {
      console.warn('Error: of something else');
      console.error(' \u{2A2F} Error: Failed to load external module native: it needs an addon\\n    at load');
      return new Response('Internal Server Error', { status: 500 });
    }
    if (pathname === '/api/silent') {
      return new Response(null, { status: 503 });
    }
    if (pathname === '/api/moved') {
      return Response.redirect(new URL('/elsewhere', request.url), 307);
    }
    if (pathname === '/api/missing') {
      return new Response(null, { status: 404 });
    }
    if (pathname === '/api/refused') {
      return new Response(null, { status: 401 });
    }
    return new Response(null, { status: 204, headers: { allow: 'GET, HEAD, OPTIONS' } });
  },
};
`;

type Entry = DeploymentBundle['entrypoints'][number];

function handler(pathname: string, more: Partial<Entry> = {}): Entry {
  return { id: `app${pathname}/route`, kind: 'app-route', pathname, ...more };
}

const ENTRYPOINTS: readonly Entry[] = [
  { id: 'app/cart/page', kind: 'app-page', pathname: '/cart' },
  handler('/api/loads'),
  handler('/api/native'),
  handler('/api/silent'),
  handler('/api/moved'),
  handler('/api/missing'),
  handler('/api/refused'),
  handler('/api/items/[id]'),
  handler('/api/edge', { runtime: 'edge' }),
  // Where a rule sends every request for it elsewhere.
  handler('/api/proxied'),
  // Whose answer the build wrote.
  handler('/api/written'),
  { id: 'pages/api/old', kind: 'pages-api', pathname: '/api/old' },
];

async function writeBundle(dir: string, trailingSlash: boolean): Promise<string> {
  const bundleDir = path.join(dir, OUT_DIR_NAME);
  await mkdir(path.join(bundleDir, 'blobs'), { recursive: true });
  const blob = async (contents: string, contentType: string): Promise<BlobRef> => {
    const bytes = Buffer.from(contents);
    const sha256 = createHash('sha256').update(bytes).digest('hex');
    await writeFile(path.join(bundleDir, 'blobs', sha256), bytes);
    return { sha256, byteLength: bytes.byteLength, contentType };
  };
  const bundle: DeploymentBundle = {
    v: 1,
    deploymentId: createId('dpl'),
    nextVersion: '16.4.2',
    buildId: 'test',
    projectDir: '.',
    generatedAt: new Date().toISOString(),
    config: {
      basePath: '',
      trailingSlash,
      skipTrailingSlashRedirect: false,
      poweredByHeader: false,
    },
    routing: {
      beforeMiddleware: trailingSlash
        ? [
            // What \`next build\` writes for the setting.
            {
              source: '/:notfile((?!\\\\.well-known(?:/.*)?)(?:[^/]+/)*[^/\\\\.]+)',
              sourceRegex: String.raw`^(?:\/((?!\.well-known(?:\/.*)?)(?:[^/]+\/)*[^/\.]+))$`,
              headers: { Location: '/$1/' },
              status: 308,
            },
          ]
        : [],
      middlewareMatchers: [],
      beforeFiles: [
        {
          source: '/api/proxied',
          sourceRegex: '^/api/proxied(?:/)?$',
          destination: 'https://origin.invalid/api',
        },
      ],
      afterFiles: [],
      dynamicRoutes: [],
      onMatch: [],
      fallback: [],
      shouldNormalizeNextData: false,
      rsc: {
        header: 'rsc',
        varyHeader: 'rsc',
        prefetchHeader: 'next-router-prefetch',
        didPostponeHeader: 'x-nextjs-postponed',
        contentTypeHeader: 'text/x-component',
        suffix: '.rsc',
        prefetchSegmentHeader: 'next-router-segment-prefetch',
        prefetchSegmentSuffix: '.segment.rsc',
        prefetchSegmentDirSuffix: '.segments',
      },
    },
    entrypoints: [...ENTRYPOINTS],
    prerenders: [],
    staticFiles: [
      {
        pathname: '/api/written',
        blob: await blob('{}', 'application/json'),
        immutable: false,
      },
    ],
    functions: {
      app: {
        mainModule: 'index.mjs',
        modules: [{ name: 'index.mjs', type: 'esm', blob: await blob(APP, 'text/javascript') }],
        compatibilityDate: '2026-09-15',
        compatibilityFlags: [],
      },
    },
  };
  await writeFile(path.join(bundleDir, 'bundle.json'), JSON.stringify(bundle));
  return bundleDir;
}

describe.each([false, true])('the routes that run for each request, trailingSlash %s', (slash) => {
  const state: { dir?: string; stack?: LocalStack; found?: OnDemandResult } = {};
  const logged: string[] = [];

  beforeAll(async () => {
    state.dir = await mkdtemp(path.join(tmpdir(), 'upwind-on-demand-'));
    state.stack = await startStack({
      bundleDir: await writeBundle(state.dir, slash),
      env: {},
      backstage: true,
      log: (message) => {
        logged.push(message);
      },
    });
    state.found = await checkOnDemand(state.stack);
  }, START_MS);

  afterAll(async () => {
    await state.stack?.dispose();
    if (state.dir !== undefined) {
      await rm(state.dir, { recursive: true, force: true });
    }
  });

  it('fails a Route Handler whose code does not load, with what it logged', () => {
    expect(state.found?.failures).toStrictEqual([
      {
        path: '/api/native',
        reason: `answered 500 ${FAILED}: Error: Failed to load external module native: it needs an addon`,
      },
      { path: '/api/silent', reason: `answered 503 ${FAILED}` },
    ]);
    // Beside what the stack's own reader is told, and not in its place.
    expect(logged.join('\n')).toContain('it needs an addon');
  });

  it('names every other, and says of which the code loads', () => {
    expect(state.found?.notAsked).toStrictEqual([
      { path: '/cart', reason: NOT_ASKED },
      { path: '/api/loads', reason: LOADED },
      { path: '/api/moved', reason: NOT_ASKED },
      { path: '/api/missing', reason: NOT_ASKED },
      { path: '/api/refused', reason: LOADED },
      { path: '/api/items/[id]', reason: LOADED },
      { path: '/api/edge', reason: LOADED },
      { path: '/api/proxied', reason: NOT_ASKED },
      { path: '/api/old', reason: NOT_ASKED },
    ]);
    expect(state.found?.checked).toBe(6);
  });

  it('asks each once and with nothing but OPTIONS, and no other route', async () => {
    const answer = await fetch(new URL(slash ? '/asked/' : '/asked', state.stack?.url));
    const asked = (await answer.json()) as string[];
    const end = slash ? '/' : '';

    expect(asked).toStrictEqual(
      [
        '/api/loads',
        '/api/native',
        '/api/silent',
        '/api/moved',
        '/api/missing',
        '/api/refused',
        validationPathnameFor('/api/items/[id]') ?? 'no path',
        '/api/edge',
      ].map((pathname) => `OPTIONS ${pathname}${end}`),
    );
  });
});
