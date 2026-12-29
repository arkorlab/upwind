import { buildProjectManifest, requestHeaderRulesFor } from '@stayingupwind/core/manifest';
import {
  HEADER_RULES_AFTER_COOKIE_COUNT_HEADER,
  HEADER_RULES_AFTER_HEADER,
  HEADER_RULES_LEFT_HEADER,
} from '@stayingupwind/core/paas';
import type { ForwardingContext } from '@stayingupwind/core/request';
import { env } from 'cloudflare:workers';
import { describe, expect, it } from 'vitest';

import {
  layConfiguredUnder,
  layImageConfiguredUnder,
  layStoredConfiguredOver,
} from '../src/handlers/configured-headers.ts';
import { replayedDocumentHeaders } from '../src/handlers/document-headers.ts';
import { handlePassthrough } from '../src/handlers/passthrough.ts';
import { createEdgeMemory } from '../src/memory/caches.ts';
import { standaloneHost, standaloneRuntime } from '../src/standalone/index.ts';

const SCOPE: ForwardingContext = {
  previewDomain: 'example.test',
  previewHost: 'customer.example.test',
  clientIp: undefined,
};
const ORIGINAL_COOKIE = 'own=1; Path=/';
const RULE_COOKIE = 'rule=1; Path=/';
const MIDDLEWARE_COOKIE = 'mw=1; Path=/';

interface DeferredRequest {
  readonly method?: string;
  readonly headers?: Readonly<Record<string, string>>;
}

/** A Function answer after the edge ran middleware and judged the request's header rules. */
async function handedOn(
  answer: Response,
  middlewareHeaders = new Headers(),
  configured: DeferredRequest = {},
): Promise<Response> {
  const request = new Request('https://customer.example.test/api/hello', {
    method: configured.method ?? 'GET',
  });
  return handlePassthrough({
    request,
    forwarding: SCOPE,
    runtime: standaloneRuntime(env, {
      memory: createEdgeMemory(() => Date.now()),
      dispatchApp: () => Promise.resolve(answer),
    }),
    host: standaloneHost(env),
    app: { deploymentId: 'dpl_site', scriptName: 'site-app' },
    reason: 'route-not-proved',
    middleware: {
      kind: 'continue',
      url: new URL(request.url),
      rewritten: false,
      requestHeaders: request.headers,
      responseHeaders: middlewareHeaders,
      setCookie: undefined,
      judgedRules: {
        headers: {
          'x-rule': 'configured',
          'x-precedence': 'configured',
          'set-cookie': RULE_COOKIE,
          ...configured.headers,
        },
        conditioned: false,
      },
    },
  });
}

/** The route's own response; a runtime from before the handshake lays the rules itself. */
function functionAnswer(leaves: boolean, connection?: string): Response {
  const headers = new Headers({
    'x-rule': 'origin',
    'x-precedence': 'origin',
    'set-cookie': ORIGINAL_COOKIE,
  });
  if (leaves) headers.set(HEADER_RULES_LEFT_HEADER, '1');
  if (connection !== undefined) headers.set('connection', connection);
  return new Response('from the Function', { headers });
}

describe('deferred configured headers', () => {
  it('keeps a Function-nominated rule off the forwarded answer', async () => {
    const origin = functionAnswer(true, 'X-Rule, , not a name');
    const original = [...origin.headers];
    const response = await handedOn(origin);

    expect(response.headers.get('x-rule')).toBeNull();
    expect(response.headers.get('connection')).toBeNull();
    expect(response.headers.get('x-precedence')).toBe('configured');
    expect(response.headers.getSetCookie()).toStrictEqual([RULE_COOKIE, ORIGINAL_COOKIE]);
    expect([...origin.headers]).toStrictEqual(original);
    await expect(response.text()).resolves.toBe('from the Function');
  });

  it('keeps nominated rule cookies off while retaining independent middleware cookies', async () => {
    const middleware = new Headers({ 'set-cookie': MIDDLEWARE_COOKIE });
    const response = await handedOn(functionAnswer(true, 'Set-Cookie'), middleware);

    expect(response.headers.getSetCookie()).toStrictEqual([MIDDLEWARE_COOKIE]);
    expect(response.headers.get('x-rule')).toBe('configured');
  });

  it('retains independent middleware fields after dropping the nominated configured rule', async () => {
    const response = await handedOn(
      functionAnswer(true, 'X-Rule'),
      new Headers({ 'x-rule': 'middleware' }),
    );

    expect(response.headers.get('x-rule')).toBe('middleware');
  });

  it('keeps ordinary rule and middleware precedence and cookie order without Connection', async () => {
    const response = await handedOn(
      functionAnswer(true),
      new Headers({ 'x-precedence': 'middleware', 'set-cookie': MIDDLEWARE_COOKIE }),
    );

    expect(response.headers.get('x-rule')).toBe('configured');
    expect(response.headers.get('x-precedence')).toBe('middleware');
    expect(response.headers.getSetCookie()).toStrictEqual([
      RULE_COOKIE,
      MIDDLEWARE_COOKIE,
      ORIGINAL_COOKIE,
    ]);
    expect(response.headers.has(HEADER_RULES_LEFT_HEADER)).toBe(false);
  });

  it('keeps later routing fields above earlier rules and middleware, but rules above handler fields', async () => {
    const origin = functionAnswer(true);
    origin.headers.set('cache-control', 'public,max-age=31536000,immutable');
    origin.headers.set(HEADER_RULES_AFTER_HEADER, 'cache-control,x-precedence');
    origin.headers.set('x-precedence', 'later-rule');
    const response = await handedOn(
      origin,
      new Headers({ 'cache-control': 'no-store', 'x-precedence': 'middleware' }),
      { headers: { 'cache-control': 'no-store' } },
    );

    expect(response.headers.get('cache-control')).toContain('max-age=31536000');
    expect(response.headers.get('cache-control')).toContain('immutable');
    expect(response.headers.get('x-precedence')).toBe('later-rule');
    expect(response.headers.get('x-rule')).toBe('configured');
    expect(response.headers.has(HEADER_RULES_AFTER_HEADER)).toBe(false);
    expect(response.headers.has(HEADER_RULES_LEFT_HEADER)).toBe(false);
  });

  it('retains distinct cookies from every phase, with the later routing block last', async () => {
    const laterCookie = 'later=1; Path=/';
    const origin = functionAnswer(true);
    origin.headers.append('set-cookie', laterCookie);
    origin.headers.set(HEADER_RULES_AFTER_HEADER, 'set-cookie');
    origin.headers.set(HEADER_RULES_AFTER_COOKIE_COUNT_HEADER, '1');
    const response = await handedOn(origin, new Headers({ 'set-cookie': MIDDLEWARE_COOKIE }));

    expect(response.headers.getSetCookie()).toStrictEqual([
      RULE_COOKIE,
      MIDDLEWARE_COOKIE,
      ORIGINAL_COOKIE,
      laterCookie,
    ]);
    expect(response.headers.get('x-rule')).toBe('configured');
    expect(response.headers.has(HEADER_RULES_AFTER_COOKIE_COUNT_HEADER)).toBe(false);
  });

  it('keeps the last same-name cookie in routing phase order', async () => {
    const origin = functionAnswer(true);
    origin.headers.set('set-cookie', 'choice=handler; Path=/');
    origin.headers.append('set-cookie', 'choice=later; Path=/');
    origin.headers.set(HEADER_RULES_AFTER_HEADER, 'set-cookie');
    origin.headers.set(HEADER_RULES_AFTER_COOKIE_COUNT_HEADER, '1');
    const response = await handedOn(
      origin,
      new Headers({ 'set-cookie': 'choice=middleware; Path=/' }),
      { headers: { 'set-cookie': 'choice=earlier; Path=/' } },
    );

    expect(response.headers.getSetCookie()).toStrictEqual([
      'choice=earlier; Path=/',
      'choice=middleware; Path=/',
      'choice=handler; Path=/',
      'choice=later; Path=/',
    ]);
  });

  it('keeps a handler cookie above an earlier rule’s when the later rule sets another cookie', async () => {
    const origin = functionAnswer(true);
    origin.headers.set('set-cookie', 'choice=handler; Path=/');
    origin.headers.append('set-cookie', 'later=1; Path=/');
    origin.headers.set(HEADER_RULES_AFTER_HEADER, 'set-cookie');
    origin.headers.set(HEADER_RULES_AFTER_COOKIE_COUNT_HEADER, '1');
    const response = await handedOn(origin, new Headers({ 'set-cookie': MIDDLEWARE_COOKIE }), {
      headers: { 'set-cookie': 'choice=earlier; Path=/' },
    });

    expect(response.headers.getSetCookie()).toStrictEqual([
      'choice=earlier; Path=/',
      MIDDLEWARE_COOKIE,
      'choice=handler; Path=/',
      'later=1; Path=/',
    ]);
  });

  it('moves only the counted routing cookies and keeps their forwarded scopes', async () => {
    const origin = functionAnswer(true);
    origin.headers.append('set-cookie', 'late-a=1; Path=/; Domain=example.test');
    origin.headers.append('set-cookie', 'late-b=1; Path=/');
    origin.headers.set(HEADER_RULES_AFTER_HEADER, 'set-cookie');
    origin.headers.set(HEADER_RULES_AFTER_COOKIE_COUNT_HEADER, '2');
    const response = await handedOn(origin, new Headers({ 'set-cookie': MIDDLEWARE_COOKIE }));

    expect(response.headers.getSetCookie()).toStrictEqual([
      RULE_COOKIE,
      MIDDLEWARE_COOKIE,
      ORIGINAL_COOKIE,
      'late-a=1; Path=/',
      'late-b=1; Path=/',
    ]);
  });

  it('retains every cookie when a legacy runtime sends no later-cookie count', async () => {
    const laterCookie = 'later=1; Path=/';
    const origin = functionAnswer(true);
    origin.headers.append('set-cookie', laterCookie);
    origin.headers.set(HEADER_RULES_AFTER_HEADER, 'set-cookie');
    const response = await handedOn(origin, new Headers({ 'set-cookie': MIDDLEWARE_COOKIE }));

    expect(response.headers.getSetCookie()).toStrictEqual([
      RULE_COOKIE,
      MIDDLEWARE_COOKIE,
      ORIGINAL_COOKIE,
      laterCookie,
    ]);
    expect(response.headers.has(HEADER_RULES_AFTER_COOKIE_COUNT_HEADER)).toBe(false);
  });

  it.each(['0', '-1', '1.5', '3', '9007199254740992', 'not-a-count'])(
    'retains every cookie with an invalid later-cookie count: %s',
    async (count) => {
      const laterCookie = 'later=1; Path=/';
      const origin = functionAnswer(true);
      origin.headers.append('set-cookie', laterCookie);
      origin.headers.set(HEADER_RULES_AFTER_HEADER, 'set-cookie');
      origin.headers.set(HEADER_RULES_AFTER_COOKIE_COUNT_HEADER, count);
      const response = await handedOn(origin, new Headers({ 'set-cookie': MIDDLEWARE_COOKIE }));

      expect(response.headers.getSetCookie()).toStrictEqual([
        RULE_COOKIE,
        MIDDLEWARE_COOKIE,
        ORIGINAL_COOKIE,
        laterCookie,
      ]);
      expect(response.headers.has(HEADER_RULES_AFTER_COOKIE_COUNT_HEADER)).toBe(false);
    },
  );

  it('never reattaches counted cookies excluded by the surviving earlier Connection', async () => {
    const origin = functionAnswer(true);
    origin.headers.append('set-cookie', 'later=1; Path=/');
    origin.headers.set(HEADER_RULES_AFTER_HEADER, 'set-cookie');
    origin.headers.set(HEADER_RULES_AFTER_COOKIE_COUNT_HEADER, '1');
    const response = await handedOn(origin, new Headers({ 'set-cookie': MIDDLEWARE_COOKIE }), {
      headers: { connection: 'Set-Cookie' },
    });

    expect(response.headers.getSetCookie()).toStrictEqual([MIDDLEWARE_COOKIE]);
  });

  it('never restores cookies excluded by the final routing Connection', async () => {
    const origin = functionAnswer(true, 'Set-Cookie');
    origin.headers.append('set-cookie', 'later=1; Path=/');
    origin.headers.set(HEADER_RULES_AFTER_HEADER, 'connection,set-cookie');
    origin.headers.set(HEADER_RULES_AFTER_COOKIE_COUNT_HEADER, '1');
    const response = await handedOn(origin, new Headers({ 'set-cookie': MIDDLEWARE_COOKIE }));

    expect(response.headers.getSetCookie()).toStrictEqual([]);
  });

  it('lets a later Connection replace the earlier rule Connection without restoring its nominations', async () => {
    const origin = functionAnswer(true, 'X-Precedence');
    origin.headers.set(HEADER_RULES_AFTER_HEADER, 'connection,x-rule,x-precedence');
    const response = await handedOn(origin, new Headers(), {
      headers: { connection: 'X-Rule' },
    });

    expect(response.headers.get('x-rule')).toBe('origin');
    expect(response.headers.get('x-precedence')).toBeNull();
    expect(response.headers.get('connection')).toBeNull();
  });

  it('uses a later Connection for middleware additions instead of the superseded middleware Connection', async () => {
    const origin = functionAnswer(true, 'X-Precedence');
    origin.headers.set(HEADER_RULES_AFTER_HEADER, 'connection');
    const response = await handedOn(
      origin,
      new Headers({
        connection: 'X-Kept',
        'x-kept': 'middleware',
        'x-precedence': 'middleware',
      }),
    );

    expect(response.headers.get('x-kept')).toBe('middleware');
    expect(response.headers.get('x-precedence')).toBeNull();
    expect(response.headers.get('connection')).toBeNull();
  });

  it('does not restore a later field nominated by the surviving earlier Connection', async () => {
    const origin = functionAnswer(true);
    origin.headers.set(HEADER_RULES_AFTER_HEADER, 'x-rule');
    const response = await handedOn(origin, new Headers(), {
      headers: { connection: 'X-Rule' },
    });

    expect(response.headers.get('x-rule')).toBeNull();
  });

  it.each(['x-rule,', 'not a name', 'X-Rule'])(
    'keeps the existing ordering for a malformed later-field marker: %s',
    async (marker) => {
      const origin = functionAnswer(true);
      origin.headers.set(HEADER_RULES_AFTER_HEADER, marker);
      const response = await handedOn(origin);

      expect(response.headers.get('x-rule')).toBe('configured');
      expect(response.headers.has(HEADER_RULES_AFTER_HEADER)).toBe(false);
    },
  );

  it('does not accept later-field claims without the Function deferring the early rules', async () => {
    const origin = functionAnswer(false);
    origin.headers.set(HEADER_RULES_AFTER_HEADER, 'x-precedence');
    const response = await handedOn(origin, new Headers({ 'x-precedence': 'middleware' }));

    expect(response.headers.get('x-rule')).toBe('origin');
    expect(response.headers.get('x-precedence')).toBe('middleware');
    expect(response.headers.has(HEADER_RULES_AFTER_HEADER)).toBe(false);
  });

  it('leaves rules to a Function that did not defer them', async () => {
    const response = await handedOn(functionAnswer(false, 'X-Rule'));

    expect(response.headers.get('x-rule')).toBeNull();
    expect(response.headers.get('x-precedence')).toBe('origin');
    expect(response.headers.getSetCookie()).toStrictEqual([ORIGINAL_COOKIE]);
  });
});

describe('captured policies at the composed document boundary', () => {
  const source = "'sha256-recovery'";
  const policy = "script-src 'none'";
  const manifest = buildProjectManifest({
    projectId: 'captured-policies',
    runId: 'run',
    originHost: 'customer.example.test',
    generatedAt: '2026-10-18T00:00:00.000Z',
    deployment: { assetSetHash: 'assets', observedAt: '2026-10-18T00:00:00.000Z' },
    app: { deploymentId: 'dpl_policy', scriptName: 'policy-app' },
    routes: [],
    headerRules: [
      {
        sourceRegex: '^/docs/(.*)$',
        headers: { $1: policy },
        documentRecoverySources: { $1: source },
      },
    ],
  });

  it('sends each matching rule cookie as a separate field and scopes every one', () => {
    const one = 'region=JP; Expires=Wed, 21 Oct 2037 07:28:00 GMT; Path=/';
    const two = 'theme=dark; Path=/';
    const headerRules = [one, two].map((value) => {
      return {
        sourceRegex: '^/docs$',
        phase: 'beforeMiddleware' as const,
        headers: { 'Set-Cookie': `${value}; Domain=example.test` },
      };
    });
    const judged = requestHeaderRulesFor(
      { ...manifest, headerRules },
      new URL('https://customer.example.test/docs'),
      new Headers(),
    );

    expect(judged.response.aheadOfMiddleware?.setCookies).toStrictEqual(judged.response.setCookies);

    const document = replayedDocumentHeaders({}, judged.document, SCOPE, 'ahead');
    const stored = new Headers();
    const image = new Headers();
    layStoredConfiguredOver(stored, judged.response, SCOPE, new Set());
    layImageConfiguredUnder(image, judged.response, SCOPE);
    for (const headers of [document, stored, image]) {
      expect(headers.getSetCookie()).toStrictEqual([one, two]);
    }
    const middleware = new Headers({ 'set-cookie': MIDDLEWARE_COOKIE });
    layConfiguredUnder(middleware, judged.response, SCOPE, new Headers(middleware));

    expect(middleware.getSetCookie()).toStrictEqual([one, two, MIDDLEWARE_COOKIE]);
  });

  it('replays the resolved policy with recovery after it replaces the recorded policy', () => {
    const judged = requestHeaderRulesFor(
      manifest,
      new URL('https://customer.example.test/docs/content-security-policy'),
      new Headers(),
    );
    const headers = replayedDocumentHeaders(
      { 'content-security-policy': "script-src 'self'" },
      judged.document,
      SCOPE,
      'ahead',
    );

    expect(headers.get('content-security-policy')).toBe(`${policy} ${source}`);
    expect(judged.response.headers['content-security-policy']).toBe(policy);
  });

  it('keeps report-only policies unchanged and leaves the recorded enforcing policy alone', () => {
    const judged = requestHeaderRulesFor(
      manifest,
      new URL('https://customer.example.test/docs/content-security-policy-report-only'),
      new Headers(),
    );
    const headers = replayedDocumentHeaders(
      { 'content-security-policy': "script-src 'self'" },
      judged.document,
      SCOPE,
      'ahead',
    );

    expect(headers.get('content-security-policy-report-only')).toBe(policy);
    expect(headers.get('content-security-policy')).toBe("script-src 'self'");
    expect(judged.document).toStrictEqual(judged.response);
  });
});

/** A bodyless Function answer carrying the length a corresponding GET would have. */
function lengthAnswer(status: number, length: string | undefined, connection?: string): Response {
  const headers = new Headers({ [HEADER_RULES_LEFT_HEADER]: '1' });
  if (length !== undefined) headers.set('content-length', length);
  if (connection !== undefined) headers.set('connection', connection);
  return new Response(null, { status, headers });
}

describe('transport fields in deferred configured headers', () => {
  it('removes rule-nominated fields from both the Function and the deferred rules', async () => {
    const origin = functionAnswer(true);
    origin.headers.set('x-origin-only', 'private');
    const original = [...origin.headers];
    const response = await handedOn(origin, new Headers(), {
      headers: { connection: 'X-Rule, X-Origin-Only, Set-Cookie, not a name, , ' },
    });

    expect(response.headers.get('x-rule')).toBeNull();
    expect(response.headers.get('x-origin-only')).toBeNull();
    expect(response.headers.getSetCookie()).toStrictEqual([]);
    expect(response.headers.get('connection')).toBeNull();
    expect(response.headers.get('x-precedence')).toBe('configured');
    expect([...origin.headers]).toStrictEqual(original);
  });

  it('keeps an independent middleware field and cookie after rule nominations', async () => {
    const response = await handedOn(
      functionAnswer(true),
      new Headers({ 'x-rule': 'middleware', 'set-cookie': MIDDLEWARE_COOKIE }),
      { headers: { connection: 'x-rule, set-cookie' } },
    );

    expect(response.headers.get('x-rule')).toBe('middleware');
    expect(response.headers.getSetCookie()).toStrictEqual([MIDDLEWARE_COOKIE]);
  });

  it('honors both the Function and configured Connection options', async () => {
    const response = await handedOn(functionAnswer(true, 'X-Precedence'), new Headers(), {
      headers: { connection: 'x-rule' },
    });

    expect(response.headers.get('x-rule')).toBeNull();
    expect(response.headers.get('x-precedence')).toBeNull();
  });

  it('keeps a later HEAD length above an earlier rule without changing GET framing', async () => {
    for (const method of ['HEAD', 'GET']) {
      const origin = lengthAnswer(200, '11');
      origin.headers.set(HEADER_RULES_AFTER_HEADER, 'content-length');
      const response = await handedOn(origin, new Headers(), {
        method,
        headers: { 'content-length': '17' },
      });

      expect(response.headers.get('content-length')).toBe(method === 'HEAD' ? '11' : null);
    }
  });

  it.each([
    { method: 'HEAD', status: 200, original: '11', configured: '17', expected: '17' },
    { method: 'HEAD', status: 304, original: '11', configured: '17', expected: '17' },
    { method: 'HEAD', status: 204, original: '11', configured: '17', expected: null },
    { method: 'HEAD', status: 205, original: undefined, configured: '0', expected: '0' },
    { method: 'HEAD', status: 205, original: '100', configured: '0', expected: '0' },
    { method: 'HEAD', status: 205, original: '0', configured: '100', expected: null },
    { method: 'HEAD', status: 205, original: '0', configured: '0', expected: '0' },
    { method: 'HEAD', status: 205, original: undefined, configured: '100', expected: null },
    { method: 'GET', status: 200, original: '11', configured: '17', expected: null },
    { method: 'GET', status: 304, original: '11', configured: '17', expected: null },
  ])(
    'restores $method $status length $original -> $configured under the existing forwarding policy',
    async ({ method, status, original, configured, expected }) => {
      const response = await handedOn(lengthAnswer(status, original), new Headers(), {
        method,
        headers: { 'content-length': configured },
      });

      expect(response.status).toBe(status);
      expect(response.headers.get('content-length')).toBe(expected);
      await expect(response.text()).resolves.toBe('');
    },
  );

  it.each(['Function', 'rule'])(
    'drops HEAD length nominated by the %s Connection',
    async (where) => {
      const response = await handedOn(
        lengthAnswer(200, '11', where === 'Function' ? 'Content-Length' : undefined),
        new Headers(),
        {
          method: 'HEAD',
          headers: {
            'content-length': '17',
            ...(where === 'rule' && { connection: 'Content-Length' }),
          },
        },
      );

      expect(response.headers.get('content-length')).toBeNull();
    },
  );
});
