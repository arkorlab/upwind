import { HEADER_RULES_LEFT_HEADER, PROXIED_ANSWER_HEADER } from '@stayingupwind/core/paas';
import type { ForwardingContext } from '@stayingupwind/core/request';
import { env } from 'cloudflare:workers';
import { describe, expect, it } from 'vitest';

import { handlePassthrough } from '../src/handlers/passthrough.ts';
import { createEdgeMemory } from '../src/memory/caches.ts';
import { standaloneHost, standaloneRuntime } from '../src/standalone/index.ts';

/**
 * The cookies of a route's answer beside the ones the middleware set ahead of it, as Next.js's server
 * sends them: the middleware's first (`patchSetHeaderWithCookieSupport`,
 * `server/lib/patch-set-header.ts`), so that of a cookie both set a browser keeps the route's.
 */

const APEX = 'example.test';
const RENEWED = 'choice=renewed; Path=/; HttpOnly';
const DELETED = 'choice=; Path=/; Expires=Thu, 01 Jan 1970 00:00:00 GMT';

interface Answered {
  /** What the middleware set, through `NextResponse`'s cookies: the render is handed those. */
  readonly middleware: readonly string[];
  /** One it set on its response alone, which the render is not handed. */
  readonly unhanded?: string;
  /** Headers the middleware set beside its cookies. */
  readonly routed?: Readonly<Record<string, string>>;
  /** What the route's answer sets. */
  readonly own: readonly string[];
  /** Headers of the route's answer beside its cookies. */
  readonly headers?: Readonly<Record<string, string>>;
  /** What the rules of `next.config` set, where the edge judged them. */
  readonly rules?: Readonly<Record<string, string>>;
  /** The host the client used; a preview's, under the shared apex, unless one says. */
  readonly host?: string;
  readonly path?: string;
}

/** The cookies the client is sent, of an answer to a request the edge ran the middleware for. */
async function sent(answered: Answered): Promise<string[]> {
  const { host = `customer.${APEX}`, middleware, own, rules } = answered;
  const answer = new Response('answered', { headers: { ...answered.headers } });
  for (const cookie of own) answer.headers.append('set-cookie', cookie);
  if (rules !== undefined) answer.headers.set(HEADER_RULES_LEFT_HEADER, '1');
  const responseHeaders = new Headers({ ...answered.routed });
  for (const cookie of middleware) responseHeaders.append('set-cookie', cookie);
  if (answered.unhanded !== undefined) responseHeaders.append('set-cookie', answered.unhanded);
  const request = new Request(`https://${host}${answered.path ?? '/'}`, { method: 'POST' });
  const forwarding: ForwardingContext = {
    previewDomain: APEX,
    previewHost: host,
    clientIp: undefined,
  };
  const response = await handlePassthrough({
    request,
    forwarding,
    runtime: standaloneRuntime(env, {
      memory: createEdgeMemory(() => Date.now()),
      dispatchApp: () => Promise.resolve(answer),
    }),
    host: standaloneHost(env),
    app: { deploymentId: 'dpl_site', scriptName: 'site-app' },
    reason: 'action',
    middleware: {
      kind: 'continue',
      url: new URL(request.url),
      rewritten: false,
      requestHeaders: request.headers,
      responseHeaders,
      setCookie: middleware.length === 0 ? undefined : middleware.join(','),
      ...(rules !== undefined && { judgedRules: { headers: rules, conditioned: false } }),
    },
  });
  return response.headers.getSetCookie();
}

describe('the cookies of an answer, beside the middleware’s', () => {
  it.each([
    ['deletes', DELETED],
    ['deletes by an age of none', 'choice=; Path=/; Max-Age=0'],
    ['sets to another value', 'choice=own; Path=/; HttpOnly'],
    ['sets for the browser’s session alone', 'choice=; Path=/; HttpOnly'],
  ])('leave the route the last word on one it %s', async (_, own) => {
    await expect(sent({ middleware: [RENEWED], own: [own] })).resolves.toStrictEqual([
      RENEWED,
      own,
    ]);
  });

  it('are all sent, the middleware’s first and each side’s in its order', async () => {
    const middleware = ['a=1; Path=/', 'b=2; Path=/'];
    const own = ['c=3; Path=/', 'b=own; Path=/', 'd=4; Path=/'];

    await expect(sent({ middleware, own })).resolves.toStrictEqual([...middleware, ...own]);
  });

  /**
   * Next.js writes what a render was handed back on its response (`mergeMiddlewareCookies`), and
   * drops a `Max-Age=0` as it does: a copy sent last would set the cookie the middleware deleted.
   */
  it.each([
    ['a deletion it lost', 'gone=; Path=/; Max-Age=0', 'gone=; Path=/'],
    ['a value encoded once more', 'to=%252Faccount; Path=/', 'to=%2Faccount; Path=/'],
    [
      'an expiry counted again',
      'seen=1; Path=/; Max-Age=60; Expires=Fri, 25 Dec 2026 08:01:00 GMT',
      'seen=1; Path=/; Max-Age=60; Expires=Fri, 25 Dec 2026 08:01:02 GMT',
    ],
    ['nothing changed', RENEWED, RENEWED],
  ])('leave out the render’s copy of the middleware’s, with %s', async (_, set, copy) => {
    const own = 'own=1; Path=/';

    await expect(sent({ middleware: [set], own: [copy, own] })).resolves.toStrictEqual([set, own]);
  });

  it('keep one the render was not handed as the route’s own, however like a copy', async () => {
    const unhanded = 'gone=; Path=/; Max-Age=0';
    const own = 'gone=; Path=/';

    await expect(sent({ middleware: [], unhanded, own: [own] })).resolves.toStrictEqual([
      unhanded,
      own,
    ]);
  });

  /** Next.js writes a cookie back once: one that follows another of its name is no copy of its. */
  it.each([
    ['sets otherwise and then as the middleware did', ['choice=own; Path=/', RENEWED]],
    ['deletes and then sets as the middleware did', [DELETED, RENEWED]],
  ])('leave the route the last word on one it %s', async (_, own) => {
    await expect(sent({ middleware: [RENEWED], own })).resolves.toStrictEqual([RENEWED, ...own]);
  });

  /** A cookie that names no path is kept under the page's, and the render's copy at the root. */
  it('keep a copy the browser stores elsewhere than the middleware’s', async () => {
    const asked = { middleware: ['raw=1'], own: ['raw=1; Path=/'] };

    await expect(sent({ ...asked, path: '/account/page' })).resolves.toStrictEqual([
      'raw=1',
      'raw=1; Path=/',
    ]);
    await expect(sent({ ...asked, path: '/account' })).resolves.toStrictEqual(['raw=1']);
  });

  it.each([
    ['taken off on a host under the shared apex', undefined, ''],
    ['kept on a hostname of the project’s own', 'www.customer.test', '; Domain=.customer.test'],
  ])('are told apart and scoped with a Domain %s', async (_, host, domain) => {
    const written = '; Domain=.customer.test';
    const middleware = [`gone=; Path=/${written}; Max-Age=0`, `choice=renewed; Path=/${written}`];
    const own = [`gone=; Path=/${written}`, `choice=; Path=/${written}; Max-Age=0`];

    await expect(
      sent({ middleware, own, ...(host !== undefined && { host }) }),
    ).resolves.toStrictEqual([
      `gone=; Path=/${domain}; Max-Age=0`,
      `choice=renewed; Path=/${domain}`,
      `choice=; Path=/${domain}; Max-Age=0`,
    ]);
  });

  it('go out as the route sent them where the middleware set none', async () => {
    const own = ['a=1; Path=/', 'a=2; Path=/', 'a=1; Path=/'];

    await expect(sent({ middleware: [], own })).resolves.toStrictEqual(own);
  });

  /** A rule's `Connection` keeps the rule's fields and the answer's to one hop, not the middleware's. */
  it('leave the middleware’s where a rule’s `Connection` takes the route’s off', async () => {
    const cookies = await sent({
      middleware: [RENEWED],
      own: [RENEWED, DELETED],
      rules: { connection: 'Set-Cookie' },
    });

    expect(cookies).toStrictEqual([RENEWED]);
  });

  /** Its own `Connection` keeps the middleware's to one hop: the client is not sent them. */
  it('keep one the middleware set too, where the client is not sent the middleware’s', async () => {
    const cookies = await sent({
      middleware: [RENEWED],
      routed: { connection: 'Set-Cookie' },
      own: [RENEWED],
      rules: { 'set-cookie': 'rule=1; Path=/' },
    });

    expect(cookies).toStrictEqual(['rule=1; Path=/', RENEWED]);
  });

  it('take nothing of another origin’s for a copy of the middleware’s', async () => {
    const cookies = await sent({
      middleware: ['gone=; Path=/; Max-Age=0'],
      own: ['gone=; Path=/'],
      headers: { [PROXIED_ANSWER_HEADER]: '1' },
    });

    expect(cookies).toStrictEqual(['gone=; Path=/; Max-Age=0', 'gone=; Path=/']);
  });
});
