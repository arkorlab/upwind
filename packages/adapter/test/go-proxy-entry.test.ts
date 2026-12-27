import type { Route, RouteHas } from '@stayingupwind/core/bundle';
import { type MatcherLocales, matcherLocalesOfConfig } from '@stayingupwind/core/paas';
import { describe, expect, it, vi } from 'vitest';

import { goProxyCandidateMatchers } from '../src/go-proxy/matchers.ts';

interface Context {
  signal?: AbortSignal;
  waitUntil?(done: Promise<void>): void;
}
type Handler = (request: Request, context?: Context) => Promise<Response>;
interface Guards {
  conditionHeaders?: string[];
  conditionCookies?: string[];
  locales?: MatcherLocales | undefined;
}
type Create = (matchers: Route[], invoke: Handler, guards?: Guards) => Handler;
const asset = new URL('../src/go-proxy/entry.mjs', import.meta.url);
const { createGoProxyHandler } = (await import(asset.href)) as { createGoProxyHandler: Create };
const gate = { source: '/gate', sourceRegex: '^/gate$' };
const origin = 'https://shop.example';
const terminal = () => Promise.resolve(new Response('proxy'));

describe('go Proxy entry', () => {
  it('deduplicates candidate paths and leaves the originals available for exact conditions', () => {
    const query: Route = { ...gate, has: [{ type: 'query', key: 'role', value: 'staff' }] };

    expect(goProxyCandidateMatchers([query, gate])).toStrictEqual([gate]);
    expect(query.has).toHaveLength(1);
  });

  it('matches path-only and conditional rules regardless of pathname case', async () => {
    const pathOnly = createGoProxyHandler([gate], terminal);
    const conditional = createGoProxyHandler(
      [{ ...gate, has: [{ type: 'query', key: 'role', value: 'staff' }] }],
      terminal,
    );
    const direct = await pathOnly(new Request(`${origin}/GaTe`));
    const matched = await conditional(new Request(`${origin}/%47aTe?role=staff`));
    const missed = await conditional(new Request(`${origin}/GaTe?role=STAFF`));

    await expect(direct.text()).resolves.toBe('proxy');
    await expect(matched.text()).resolves.toBe('proxy');
    expect(missed.headers.get('x-middleware-next')).toBe('1');
  });

  /** Next.js compiles a matcher of an application with `i18n` to ask for a locale. */
  it('matches a path that names no locale under the default one', async () => {
    const localized = {
      source: '/gate',
      sourceRegex: String.raw`^(?:\/(_next\/data\/[^/]{1,}))?(?:\/((?!_next\/)[^/.]{1,}))\/gate(\.json)?[\/#\?]?$`,
    };
    const i18n = { locales: ['en', 'fr'], defaultLocale: 'en' };
    const handler = createGoProxyHandler([localized], terminal, {
      locales: matcherLocalesOfConfig({ basePath: '', i18n }),
    });
    const answered = async (path: string): Promise<string> => {
      const response = await handler(new Request(`${origin}${path}`));
      return response.headers.get('x-middleware-next') === '1' ? 'passed over' : response.text();
    };

    for (const path of ['/gate', '/en/gate', '/FR/gate', '/_next/data/build/en/gate.json']) {
      await expect(answered(path)).resolves.toBe('proxy');
    }

    await expect(answered('/blog/gate')).resolves.toBe('passed over');
  });

  /**
   * As Next.js's own matcher for `proxy.go` from 16.5.2 (GHSA-v3w4-h9c5-whmh), by the rows of its
   * test (`go-config.test.ts`). The installed `matchHas` reads the last value of a repeated key alone.
   */
  it.each([
    { query: '', present: { any: false, every: false }, valued: { any: false, every: false } },
    { query: '?q=yes', present: { any: true, every: true }, valued: { any: true, every: true } },
    { query: '?q=no', present: { any: true, every: true }, valued: { any: false, every: false } },
    { query: '?q=', present: { any: false, every: false }, valued: { any: false, every: false } },
    {
      query: '?q=yes&q=no',
      present: { any: true, every: true },
      valued: { any: true, every: false },
    },
    {
      query: '?q=no&q=yes',
      present: { any: true, every: true },
      valued: { any: true, every: false },
    },
    {
      query: '?q=yes&%71=no',
      present: { any: true, every: true },
      valued: { any: true, every: false },
    },
    {
      query: '?q=yes&q=yes',
      present: { any: true, every: true },
      valued: { any: true, every: true },
    },
    {
      query: '?q=no&q=no',
      present: { any: true, every: true },
      valued: { any: false, every: false },
    },
    {
      query: '?q=&q=yes',
      present: { any: true, every: false },
      valued: { any: true, every: false },
    },
    {
      query: '?q=yes&q=',
      present: { any: true, every: false },
      valued: { any: true, every: false },
    },
    {
      query: '?q=&q=',
      present: { any: false, every: false },
      valued: { any: false, every: false },
    },
  ])('tests every value of a repeated query key: $query', async ({ query, present, valued }) => {
    const conditions: { condition: RouteHas; held: typeof present }[] = [
      { condition: { type: 'query', key: 'q' }, held: present },
      { condition: { type: 'query', key: 'q', value: 'yes' }, held: valued },
      { condition: { type: 'query', key: 'q', value: '(?<answer>yes)' }, held: valued },
    ];
    const runs = async (rule: Pick<Route, 'has' | 'missing'>): Promise<boolean> => {
      const handler = createGoProxyHandler([{ ...gate, ...rule }], terminal);
      const response = await handler(new Request(`${origin}/%67ate${query}`));
      return response.headers.get('x-middleware-next') !== '1';
    };
    for (const { condition, held } of conditions) {
      await expect(runs({ has: [condition] })).resolves.toBe(held.any);
      await expect(runs({ missing: [condition] })).resolves.toBe(!held.every);
    }
  });

  it('finds no query key the request does not carry', async () => {
    const handler = createGoProxyHandler(
      [{ ...gate, has: [{ type: 'query', key: 'toString' }] }],
      terminal,
    );
    const skipped = await handler(new Request(`${origin}/gate`));
    const matched = await handler(new Request(`${origin}/gate?toString=1`));

    expect(skipped.headers.get('x-middleware-next')).toBe('1');
    expect(skipped.body).toBeNull();
    await expect(matched.text()).resolves.toBe('proxy');
  });

  it('rejects ambiguous condition fields before any other matching rule or condition-based skip', async () => {
    const invoke = vi.fn(terminal);
    const condition: Route = {
      ...gate,
      has: [{ type: 'cookie', key: 'session', value: 'two' }],
      missing: [{ type: 'header', key: 'x-mode' }],
    };
    const guards = { conditionHeaders: ['cookie', 'x-mode'], conditionCookies: ['session'] };
    for (const rules of [[gate, condition], [condition, gate], [condition]]) {
      const handler = createGoProxyHandler(rules, invoke, guards);
      for (const headers of [
        { cookie: 'session=one; session=two' },
        { cookie: 'session=one, session=two' },
        { cookie: 'session=two', connection: 'keep-alive, CoOkIe' },
        { cookie: 'session=other', connection: 'Cookie' },
        { 'x-mode': 'one, two' },
        { connection: 'X-Mode', 'x-mode': 'one' },
      ] as HeadersInit[]) {
        const result = await handler(new Request(`${origin}/gate`, { headers }));

        expect(result.status).toBe(400);
      }
    }

    expect(invoke).not.toHaveBeenCalled();
  });

  it('rejects a combined Accept-Language value only when that header is used as a condition', async () => {
    const invoke = vi.fn(terminal);
    const language = { type: 'header', key: 'accept-language' } as const;
    const checked = createGoProxyHandler([{ ...gate, has: [language] }], invoke, {
      conditionHeaders: ['accept-language'],
    });
    const unchecked = createGoProxyHandler([gate], invoke);
    const headers = { 'accept-language': 'en-US, en;q=0.9' };

    expect((await checked(new Request(`${origin}/gate`, { headers }))).status).toBe(400);
    await expect(
      (await unchecked(new Request(`${origin}/gate`, { headers }))).text(),
    ).resolves.toBe('proxy');
    expect(invoke).toHaveBeenCalledTimes(1);
  });

  it('checks cookie values using Next decoding and keeps skipped uploads readable', async () => {
    const handler = createGoProxyHandler(
      [{ ...gate, has: [{ type: 'cookie', key: 'topic', value: 'Go Proxy' }] }],
      terminal,
      { conditionHeaders: ['cookie'], conditionCookies: ['topic'] },
    );
    const matched = await handler(
      new Request(`${origin}/gate`, { headers: { cookie: 'topic=Go%20Proxy' } }),
    );
    const skipped = new Request(`${origin}/gate`, { method: 'POST', body: 'original input' });
    const next = await handler(skipped);

    await expect(matched.text()).resolves.toBe('proxy');
    expect(next.headers.get('x-middleware-next')).toBe('1');
    await expect(skipped.text()).resolves.toBe('original input');
  });

  it('passes request bytes, actual origin, manual redirects and the caller signal to the guest', async () => {
    const abort = new AbortController();
    const controls: Request[] = [];
    const handler = createGoProxyHandler([gate], (request) => {
      controls.push(request);
      return Promise.resolve(new Response(request.body));
    });
    const request = new Request(`${origin}/gate`, {
      method: 'POST',
      headers: {
        host: 'untrusted.example',
        'x-forwarded-proto': 'http',
        connection: 'X-Hop',
        'x-hop': 'removed',
        'x-next-internal-go-token': 'removed',
        rsc: '1',
      },
      body: Uint8Array.of(0, 255, 3),
    });
    const result = await handler(request, { signal: abort.signal });
    const forwarded = controls[0]!;
    const output = await result.arrayBuffer();
    abort.abort();

    expect([...new Uint8Array(output)]).toStrictEqual([0, 255, 3]);
    expect(forwarded.headers.get('host')).toBe('shop.example');
    expect(forwarded.headers.get('x-forwarded-proto')).toBe('https');
    expect(forwarded.headers.get('rsc')).toBe('1');
    expect(forwarded.headers.has('x-hop')).toBe(false);
    expect(forwarded.headers.has('x-next-internal-go-token')).toBe(false);
    expect(forwarded.redirect).toBe('manual');
    expect(forwarded.signal.aborted).toBe(true);
  });

  it('drops the drained control body while preserving separate cookies and the downstream copy', async () => {
    const done: Promise<void>[] = [];
    const headers = new Headers({
      'x-middleware-rewrite': `${origin}/target`,
      'x-middleware-set-cookie': 'first=1,second=2',
      'content-encoding': 'gzip',
    });
    headers.append('set-cookie', 'first=1');
    headers.append('set-cookie', 'second=2');
    const handler = createGoProxyHandler([gate], () =>
      Promise.resolve(new Response('ignored', { headers })),
    );
    const result = await handler(new Request(`${origin}/gate`), {
      waitUntil: (promise) => {
        done.push(promise);
      },
    });
    await Promise.all(done);

    expect(result.body).toBeNull();
    expect(result.headers.get('x-middleware-rewrite')).toBe(`${origin}/target`);
    expect(result.headers.getSetCookie()).toStrictEqual(['first=1', 'second=2']);
    expect(result.headers.get('x-middleware-set-cookie')).toBe('first=1,second=2');
    expect(result.headers.has('content-encoding')).toBe(false);
  });

  it('checks visible fragments and query limits even when a condition would skip the Go guest', async () => {
    const invoke = vi.fn(terminal);
    const handler = createGoProxyHandler([{ ...gate, has: [{ type: 'query', key: 'q' }] }], invoke);
    const fragment = await handler(new Request(`${origin}/gate#fragment`));
    const fields = await handler(new Request(`${origin}/gate?${'x&'.repeat(4096)}x`));
    const bytes = await handler(new Request(`${origin}/gate?${'x'.repeat(65_537)}`));

    expect(fragment.status).toBe(404);
    expect(fields.status).toBe(414);
    expect(bytes.status).toBe(414);
    expect(invoke).not.toHaveBeenCalled();
  });

  it.each([
    { status: 300, expectedBody: 'alternate representations' },
    { status: 307, expectedBody: null },
  ])('handles Location response bodies for status $status', async ({ status, expectedBody }) => {
    const guest = new Response('alternate representations', {
      status,
      headers: { location: '/html', 'content-type': 'text/plain' },
    });
    const handler = createGoProxyHandler([gate], () => Promise.resolve(guest));
    const result = await handler(new Request(`${origin}/gate`));

    expect(result.status).toBe(status);
    expect(result.headers.get('location')).toBe('/html');
    expect(result.body === null ? null : await result.text()).toBe(expectedBody);
  });

  it('retains the guest terminal stream and its representation headers', async () => {
    const terminalResponse = new Response(Uint8Array.of(0, 255), {
      status: 422,
      headers: { 'content-encoding': 'gzip' },
    });
    const handler = createGoProxyHandler([gate], () => Promise.resolve(terminalResponse));
    const response = await handler(new Request(`${origin}/gate`));

    expect(response).toBe(terminalResponse);
  });
});
