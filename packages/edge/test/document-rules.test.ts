import type { HeaderRule, ProjectManifest, RouteEntry } from '@stayingupwind/core/manifest';
import { DEFAULT_DELIVERY_POLICY } from '@stayingupwind/host/delivery';
import { createExecutionContext, waitOnExecutionContext } from 'cloudflare:test';
import { env } from 'cloudflare:workers';
import { describe, expect, it } from 'vitest';

import { createEdgeMemory } from '../src/memory/caches.ts';
import { serveFromPointer } from '../src/route.ts';
import { standaloneHost, standaloneRuntime } from '../src/standalone/index.ts';
import { htmlResponse, navigation, pprDocument, seedSite } from './helpers/site.ts';

/**
 * The rules of `next.config` on a document the edge composes. A render's headers are recorded, and
 * replayed by name, for a resume may answer otherwise once they are sent. The rules are judged on
 * the request itself, ahead of the first byte: Next.js sets every one, whatever it is called.
 */

const PAGE = '/docs/start';
const NOW = 1_800_000_000_000;
const EVERY_PATH = String.raw`^(?:\/((?:[^\/]+?)(?:\/(?:[^\/]+?))*))?(?:\/)?$`;

/** How the build left the page: with a resume behind its shell, or complete in itself. */
type Left = 'complete' | 'resumed';

/** What of a manifest says its rules, and who judges them. */
type Rules = Pick<
  ProjectManifest,
  'dynamicRoutes' | 'foldedHeaderRules' | 'headerRules' | 'routerReferences'
>;

interface Asked {
  readonly left?: Left;
  readonly path?: string;
  readonly manifest?: Rules;
  /** What the render set, as the build recorded it. */
  readonly recorded?: Readonly<Record<string, string>>;
  /** What the application's middleware sets as it lets the request through; none, no middleware. */
  readonly middleware?: Readonly<Record<string, string>>;
}

/** What the edge answers a navigation to the page with, and what was asked of the application. */
async function served(asked: Asked) {
  const document = pprDocument();
  const site = await seedSite({ document, pathname: PAGE });
  const stored = site.manifest.routes[PAGE];
  if (stored === undefined) throw new Error('the fixture must have its page');
  const entry: RouteEntry = {
    ...stored,
    headers: { ...stored.headers, ...asked.recorded },
    ...(asked.left === 'complete' && {
      cache: { entryId: 'ent_start', kind: 'app-page', delivery: 'complete', route: PAGE },
    }),
  };
  const { middleware } = asked;
  const manifest: ProjectManifest = {
    ...site.manifest,
    routes: { [PAGE]: entry },
    ...(middleware !== undefined && { middleware: { matchers: [{ sourceRegex: '^.*$' }] } }),
    ...asked.manifest,
  };
  const dispatched: string[] = [];
  const runtime = standaloneRuntime(env, {
    now: () => NOW,
    memory: createEdgeMemory(() => NOW),
    dispatchApp: (script) => {
      dispatched.push(script);
      return Promise.resolve(
        script === 'site-middleware'
          ? new Response(null, { headers: { 'x-middleware-next': '1', ...middleware } })
          : htmlResponse(document.suffix),
      );
    },
  });
  const ctx = createExecutionContext();
  const request = navigation(asked.path ?? PAGE);
  const response = await serveFromPointer(
    {
      request,
      url: new URL(request.url),
      env,
      runtime,
      ctx,
      host: standaloneHost(env),
      pointer: {
        ...site.pointer,
        app: {
          deploymentId: 'dpl_site',
          scriptName: 'site-app',
          ...(middleware !== undefined && { middlewareScriptName: 'site-middleware' }),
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
  const { headers, status } = response;
  return { status, headers, body, dispatched, account: headers.get('x-arkor-edge') ?? '' };
}

/** A build whose rules the edge judges on the request, every path of it under these. */
function judged(headers: Readonly<Record<string, string>>, more: Partial<HeaderRule> = {}) {
  const rule: HeaderRule = { sourceRegex: EVERY_PATH, headers, ...more };
  return { dynamicRoutes: [], headerRules: [rule] };
}

/** What the answer has of `names`, those it lacks as `null`. */
function namedIn(headers: Headers, names: Iterable<string>): Record<string, string | null> {
  return Object.fromEntries(Array.from(names, (name) => [name, headers.get(name)]));
}

const LEFT = ['resumed', 'complete'] as const;

describe('the rules of next.config on a document the edge composes', () => {
  const POLICIES = {
    'access-control-allow-origin': 'https://partner.example',
    'clear-site-data': '"cache"',
    'cross-origin-embedder-policy-report-only': 'require-corp',
    'cross-origin-opener-policy-report-only': 'same-origin',
    'document-policy': 'js-profiling',
    expires: '0',
    'integrity-policy': 'blocked-destinations=(script)',
    'last-modified': 'Wed, 21 Oct 2015 07:28:00 GMT',
    nel: '{"report_to":"default","max_age":2592000}',
    'permissions-policy-report-only': 'camera=()',
    refresh: '5;url=/next',
    'report-to': '{"group":"default","max_age":2592000}',
    'speculation-rules': '"/rules.json"',
    'timing-allow-origin': '*',
    'x-custom': 'yes',
    'x-frame-options': 'DENY',
    'x-permitted-cross-domain-policies': 'none',
  };

  it.each(LEFT)('are all laid on it, whatever they are called: %s', async (left) => {
    const answer = await served({ left, manifest: judged(POLICIES) });

    expect(answer.account).toMatch(/^shell;/u);
    expect(namedIn(answer.headers, Object.keys(POLICIES))).toStrictEqual(POLICIES);
  });

  /** A render's are replayed by name alone, as a resume may answer otherwise. */
  it('take the place of what the render recorded, which is still replayed by name', async () => {
    const { headers } = await served({
      recorded: { 'x-custom': 'rendered', 'x-frame-options': 'SAMEORIGIN', 'x-robots-tag': 'all' },
      manifest: judged({ 'X-Frame-Options': 'DENY' }),
    });

    expect(namedIn(headers, ['x-custom', 'x-frame-options', 'x-robots-tag'])).toStrictEqual({
      'x-custom': null,
      'x-frame-options': 'DENY',
      'x-robots-tag': 'all',
    });
  });

  it.each(LEFT)('say nothing of its bytes, its connection or the edge: %s', async (left) => {
    const { account, body, headers, status } = await served({
      left,
      manifest: judged({
        'accept-ranges': 'bytes',
        connection: 'X-Hop',
        'content-encoding': 'gzip',
        'content-length': '5',
        'content-range': 'bytes 0-4/5',
        etag: '"rule"',
        'keep-alive': 'timeout=1',
        location: '/elsewhere',
        'x-arkor-edge': 'forged',
        'x-hop': 'no',
        'x-kept': 'yes',
      }),
    });

    expect(status).toBe(200);
    expect(body).toContain('<!DOCTYPE html>');
    expect(account).toMatch(/^shell;/u);
    expect(
      namedIn(headers, [
        'accept-ranges',
        'connection',
        'content-encoding',
        'content-length',
        'content-range',
        'etag',
        'keep-alive',
        'location',
        'x-hop',
        'x-kept',
      ]),
    ).toStrictEqual({
      'accept-ranges': null,
      connection: null,
      'content-encoding': null,
      'content-length': null,
      'content-range': null,
      etag: null,
      'keep-alive': null,
      location: null,
      'x-hop': null,
      'x-kept': 'yes',
    });
  });

  it('keep the document private, whatever they say of caching it', async () => {
    const { headers } = await served({
      left: 'complete',
      manifest: judged({
        'cache-control': 'public, max-age=60',
        'cdn-cache-control': 'max-age=60',
      }),
    });

    expect(namedIn(headers, ['cache-control', 'cdn-cache-control'])).toStrictEqual({
      'cache-control': 'private, no-cache, no-transform',
      'cdn-cache-control': null,
    });
  });

  it('set a cookie beside the middleware’s, scoped as a Function’s is', async () => {
    const { headers } = await served({
      manifest: judged({ 'set-cookie': 'rule=1; Domain=.elsewhere.example; Path=/' }),
      middleware: { 'set-cookie': 'proxy=1; Path=/' },
    });

    expect(headers.getSetCookie()).toStrictEqual(['rule=1; Path=/', 'proxy=1; Path=/']);
  });

  /** Next.js types a page it renders only where nothing has (`sendRenderResult`). */
  it('type it, where one says a type', async () => {
    const typed = await served({ manifest: judged({ 'content-type': 'text/plain' }) });
    const untyped = await served({ manifest: judged({ 'x-custom': 'yes' }) });

    expect(typed.headers.get('content-type')).toBe('text/plain');
    expect(untyped.headers.get('content-type')).toBe('text/html; charset=utf-8');
  });

  it('are laid by the condition of each, on the request it holds for alone', async () => {
    const manifest = judged(
      { 'x-custom': 'beta' },
      { has: [{ type: 'query', key: 'beta', value: '^(?:1)$' }] },
    );

    const without = await served({ manifest });
    const within = await served({ manifest, path: `${PAGE}?beta=1` });

    expect(without.headers.get('x-custom')).toBeNull();
    expect(within.headers.get('x-custom')).toBe('beta');
  });
});

describe('a rule that makes a header of the request', () => {
  const embedded: HeaderRule = {
    sourceRegex: EVERY_PATH,
    has: [{ type: 'query', key: 'from', value: '^(?<from>[^]*)$' }],
    headers: { 'content-security-policy': 'frame-ancestors $from' },
  };
  const named: HeaderRule = { sourceRegex: EVERY_PATH, headers: { 'x-of-$1': 'by the path' } };

  /** Left off, a policy a rule makes would be the visitor's to take off a document. */
  it('leaves the document to the Function where no header can have the value', async () => {
    const manifest = {
      dynamicRoutes: [],
      headerRules: [embedded],
      routerReferences: 'one-pass' as const,
    };
    const kept = await served({ manifest, path: `${PAGE}?from=partner.example` });
    const unsent = await served({ manifest, path: `${PAGE}?from=a%0Ab` });

    expect(kept.account).toMatch(/^shell;/u);
    expect(kept.headers.get('content-security-policy')).toBe('frame-ancestors partner.example');
    expect(unsent.account).toBe('passthrough;reason=shell-corrupt');
    expect(unsent.dispatched).toStrictEqual(['site-app']);
  });

  /** The path decides the name of every page under the rule: the edge would serve none of them. */
  it('goes without the header where none can have the name', async () => {
    const { account, headers } = await served({
      manifest: {
        dynamicRoutes: [],
        headerRules: [named, ...judged({ 'x-kept': 'yes' }).headerRules],
      },
    });

    expect(account).toMatch(/^shell;/u);
    expect(headers.get('x-kept')).toBe('yes');
    expect([...headers.keys()].filter((name) => name.startsWith('x-of-'))).toStrictEqual([]);
  });
});

describe('the timings on a document the edge composes', () => {
  const rule = { 'server-timing': 'rule;dur=1' };

  it.each([
    { set: 'a rule', manifest: judged(rule), middleware: undefined, first: 'rule;dur=1' },
    {
      set: 'the middleware, in place of a rule’s',
      manifest: judged(rule),
      middleware: { 'server-timing': 'proxy;dur=2' },
      first: 'proxy;dur=2',
    },
    {
      set: 'a rule, where the middleware set it empty',
      manifest: judged(rule),
      middleware: { 'server-timing': '' },
      first: 'rule;dur=1',
    },
  ])('has the edge’s own list behind the one $set set', async ({ manifest, middleware, first }) => {
    const { headers } = await served({
      manifest,
      ...(middleware !== undefined && { middleware }),
    });
    const list = (headers.get('server-timing') ?? '').split(', ');

    expect(list[0]).toBe(first);
    expect(list.filter((entry) => /^(?:rule|proxy);/u.test(entry))).toStrictEqual([first]);
    expect(list.some((entry) => entry.startsWith('shell;'))).toBe(true);
  });

  it('is the edge’s own where neither says any', async () => {
    const { headers } = await served({ manifest: judged({ 'server-timing': ' ' }) });

    expect(headers.get('server-timing')).toMatch(/^ptr;/u);
  });
});

/**
 * A build with `i18n` from before its manifest said so has the rules no condition limits apart, for
 * the edge to judge on the route's own pathname, and what a shell is replayed with of them among the
 * route's headers.
 */
describe('the rules a build with locales has apart', () => {
  const folded: HeaderRule = {
    sourceRegex: String.raw`^\/docs\/start(?:\/)?$`,
    headers: { 'x-custom': 'yes', 'x-frame-options': 'DENY' },
  };
  const manifest = { foldedHeaderRules: [folded] };

  it.each(LEFT)('are all laid on its documents: %s', async (left) => {
    const { account, headers } = await served({
      left,
      manifest,
      recorded: { 'x-frame-options': 'DENY' },
    });

    expect(account).toMatch(/^shell;/u);
    expect(namedIn(headers, ['x-custom', 'x-frame-options'])).toStrictEqual({
      'x-custom': 'yes',
      'x-frame-options': 'DENY',
    });
  });

  it('go under one the edge judges on the request', async () => {
    const { headers } = await served({
      manifest: { ...manifest, headerRules: judged({ 'x-custom': 'judged' }).headerRules },
    });

    expect(namedIn(headers, ['x-custom', 'x-frame-options'])).toStrictEqual({
      'x-custom': 'judged',
      'x-frame-options': 'DENY',
    });
  });
});
