import {
  DOCUMENT_ASKED_HEADER,
  DOCUMENT_MADE_HEADER,
  type DocumentMade,
  documentMadeValue,
} from '@stayingupwind/core/paas';
import { EDGE_DEBUG_HEADER, NAVIGATION_REQUEST_HEADERS } from '@stayingupwind/core/request';
import type { CspNonceMode } from '@stayingupwind/host/delivery';
import { env } from 'cloudflare:workers';
import { describe, expect, it } from 'vitest';

import { handlePassthrough, type PassthroughInput } from '../src/handlers/passthrough.ts';
import { createEdgeMemory } from '../src/memory/caches.ts';
import { standaloneHost, standaloneRuntime } from '../src/standalone/index.ts';

/**
 * A document the deployment's Function answers with, for a project that handed CSP nonces over: the
 * nonce in the policy it goes out under, and on the scripts the deployment wrote. Next.js names
 * those of a render with the nonce the edge puts on the request; the edge names those that were
 * stored before the request came, as the Function says they were; and nothing names a script a
 * visitor put in the page.
 */

const CSP = 'content-security-policy';
const REPORT_ONLY = 'content-security-policy-report-only';
const HTML = 'text/html; charset=utf-8';
const SITE = 'https://site.example';
const APP = { deploymentId: 'dpl_site', scriptName: 'site-app' };
const POLICY = "script-src 'self'";
const NONCE = /'nonce-([\w+/]{22}==)'/u;
/** What a visitor put in the page: another host's script, reflected into what is rendered. */
const REFLECTED = '<script src="https://elsewhere.example/x.js"></script>';
/** Its void tag closed as the rewriter closes one it changed, so nothing else of it may differ. */
const SHELL =
  '<!DOCTYPE html><html><head>' +
  '<link rel="preload" as="script" href="/_next/static/chunks/a.js" />' +
  '<script src="/_next/static/chunks/main.js" async=""></script></head><body>' +
  '<main>é<!--$?--><template id="B:0"></template><!--/$--></main>' +
  '<script>(self.__next_f=self.__next_f||[]).push([0])</script>';
const encoder = new TextEncoder();
const SHELL_BYTES = encoder.encode(SHELL).byteLength;

const DOCUMENT_REQUEST = { accept: 'text/html', ...NAVIGATION_REQUEST_HEADERS };

function nonceIn(policy: string | null): string | undefined {
  return NONCE.exec(policy ?? '')?.[1];
}

/** The part Next.js renders for the request: its own script named, the visitor's as they sent it. */
function renderedPart(nonce = ''): string {
  return `<div hidden id="S:0">${REFLECTED}</div><script nonce="${nonce}">$RC("B:0")</script>`;
}

/** The nonce Next.js names its scripts with, in the render of `request`. */
function handed(request: Request): string | undefined {
  return nonceIn(request.headers.get(CSP));
}

/** The document as the Function makes it, of the request it was handed. */
type Answers = (request: Request) => Response;

interface Asked {
  readonly headers?: Readonly<Record<string, string>>;
  readonly method?: string;
  readonly mode?: CspNonceMode;
  readonly strictDynamic?: boolean;
  readonly input?: Partial<PassthroughInput>;
}

interface Exchange {
  readonly response: Response;
  readonly body: string;
  /** The request the Function was handed. */
  readonly asked: Request;
  /** The nonce the enforcing policy of the answer names. */
  readonly nonce: string | undefined;
}

async function sent(answers: Answers, options: Asked = {}): Promise<Omit<Exchange, 'body'>> {
  const requests: Request[] = [];
  const response = await handlePassthrough({
    request: new Request(`${SITE}/page`, {
      method: options.method ?? 'GET',
      headers: options.headers ?? DOCUMENT_REQUEST,
    }),
    forwarding: { previewDomain: 'example', previewHost: 'site.example', clientIp: undefined },
    runtime: standaloneRuntime(env, {
      memory: createEdgeMemory(() => 0),
      dispatchApp: (_app, request) => {
        requests.push(request);
        return Promise.resolve(answers(request));
      },
    }),
    host: standaloneHost(env),
    app: APP,
    reason: 'route-not-proved',
    cspNonce: { mode: options.mode ?? 'enforce', strictDynamic: options.strictDynamic ?? false },
    ...options.input,
  });
  const [asked] = requests;
  if (asked === undefined) {
    throw new Error('the Function was asked nothing');
  }
  return { response, asked, nonce: nonceIn(response.headers.get(CSP)) };
}

async function exchanged(answers: Answers, options: Asked = {}): Promise<Exchange> {
  const exchange = await sent(answers, options);
  return { ...exchange, body: await exchange.response.text() };
}

/** An answer that says `made` of itself, under the headers a page of the project goes out with. */
function page(
  body: BodyInit | null,
  made: DocumentMade | undefined,
  headers: Readonly<Record<string, string>> = {},
): Response {
  return new Response(body, {
    headers: {
      'content-type': HTML,
      [CSP]: POLICY,
      ...(made !== undefined && { [DOCUMENT_MADE_HEADER]: documentMadeValue(made) }),
      ...headers,
    },
  });
}

/** `text` in chunks of `size` bytes, which no tag and no character of it lines up with. */
function chunked(text: string, size: number): ReadableStream<Uint8Array> {
  const bytes = encoder.encode(text);
  let at = 0;
  return new ReadableStream<Uint8Array>({
    pull(controller) {
      if (at >= bytes.byteLength) {
        controller.close();
        return;
      }
      controller.enqueue(bytes.slice(at, at + size));
      at += size;
    },
  });
}

const rendered: Answers = (request) =>
  page(`${SHELL}${renderedPart(handed(request))}`, { kind: 'rendered' });

describe('a document rendered for the request', () => {
  it('names the nonce Next.js was handed, and leaves the markup to the render', async () => {
    const { response, body, asked, nonce } = await exchanged(rendered);

    expect(asked.headers.get(DOCUMENT_ASKED_HEADER)).toBe('1');
    expect(nonce).toBeDefined();
    expect(handed(asked)).toBe(nonce);
    expect(response.headers.get(CSP)).toBe(`script-src 'self' 'nonce-${nonce}'`);
    // What the render left unnamed stays so: a visitor's script among it.
    expect(body).toBe(`${SHELL}${renderedPart(nonce)}`);
  });

  it('mints one for each answer', async () => {
    const [first, second] = await Promise.all([exchanged(rendered), exchanged(rendered)]);

    expect(first.nonce).not.toBe(second.nonce);
  });

  it('says so on the header the edge explains itself with, and hands on no word of its own', async () => {
    const { response } = await exchanged(rendered);

    expect(response.headers.get(EDGE_DEBUG_HEADER)).toBe(
      'passthrough;reason=route-not-proved;csp=nonce',
    );
    expect(response.headers.has(DOCUMENT_MADE_HEADER)).toBe(false);
  });

  /** What the application's own scripts carry stays in force. */
  it('goes beside a nonce the application names itself', async () => {
    const { response, nonce } = await exchanged(() =>
      page(SHELL, { kind: 'rendered' }, { [CSP]: "script-src 'nonce-b3duIG5vbmNlIG9mIHRoZQ=='" }),
    );

    expect(response.headers.get(CSP)).toMatch(
      /^script-src 'nonce-b3duIG5vbmNlIG9mIHRoZQ==' 'nonce-[\w+/]{22}=='$/u,
    );
    expect(nonce).toBe('b3duIG5vbmNlIG9mIHRoZQ==');
  });

  /** A nonce beside `'unsafe-inline'` would stop the inline scripts of the page nobody named. */
  it.each([
    ['lets every inline script run', "script-src 'self' 'unsafe-inline'"],
    ['lets no script run', "script-src 'none'"],
    ['says nothing of scripts', "frame-ancestors 'none'"],
  ])('leaves a policy that %s as it is', async (_what, policy) => {
    const { response, body } = await exchanged((request) =>
      page(renderedPart(handed(request)), { kind: 'rendered' }, { [CSP]: policy }),
    );

    expect(response.headers.get(CSP)).toBe(policy);
    expect(response.headers.get(EDGE_DEBUG_HEADER)).toBe('passthrough;reason=route-not-proved');
    expect(body).toContain(REFLECTED);
  });

  it('is kept from every shared cache, whatever the application says of it', async () => {
    const answers = { 'cache-control': 'public, max-age=60, s-maxage=600' };
    const { response } = await exchanged(() => page(SHELL, { kind: 'rendered' }, answers));
    const { response: head } = await exchanged(() => page(null, { kind: 'rendered' }, answers), {
      method: 'HEAD',
    });

    expect(response.headers.get('cache-control')).toBe('private, max-age=60');
    // A HEAD refreshes what a browser kept of a GET, whose scripts carry another nonce.
    expect(head.headers.get('cache-control')).toBe('private, no-store');
  });

  it('carries the setting the project handed its nonces over with', async () => {
    const trial = await exchanged(rendered, { mode: 'report-only', strictDynamic: true });
    const strict = await exchanged(rendered, { strictDynamic: true });
    const tried = nonceIn(trial.response.headers.get(REPORT_ONLY));

    expect(trial.response.headers.get(CSP)).toBe(POLICY);
    expect(trial.response.headers.get(REPORT_ONLY)).toBe(
      `script-src 'self' 'nonce-${tried}' 'strict-dynamic'`,
    );
    expect(trial.body).toBe(`${SHELL}${renderedPart(tried)}`);
    expect(trial.response.headers.get(EDGE_DEBUG_HEADER)).toContain(
      ';csp=nonce;csp-mode=report-only;csp-strict-dynamic',
    );
    expect(strict.response.headers.get(CSP)).toBe(
      `script-src 'self' 'nonce-${strict.nonce}' 'strict-dynamic'`,
    );
  });

  it('adds a trial to the report-only policies the application has', async () => {
    const reporting = { [REPORT_ONLY]: "style-src 'self'" };
    const { response } = await exchanged(() => page(SHELL, { kind: 'rendered' }, reporting), {
      mode: 'report-only',
    });

    expect(response.headers.get(CSP)).toBe(POLICY);
    expect(response.headers.get(REPORT_ONLY)).toMatch(
      /^style-src 'self', script-src 'self' 'nonce-[\w+/]{22}=='$/u,
    );
  });
});

/** How many scripts of `html`, and preloads of one, carry `nonce`. */
function named(html: string, nonce: string | undefined): number {
  return html.split(` nonce="${nonce}"`).length - 1;
}

const STORED_HEADERS = {
  etag: '"stored"',
  'content-length': '400',
  'last-modified': 'Fri, 25 Dec 2026 00:00:00 GMT',
};

describe('a document stored before the request', () => {
  it('has every script named by the edge, and nothing said of the bytes it was', async () => {
    const { response, body, nonce } = await exchanged(() =>
      page(SHELL, { kind: 'stored' }, STORED_HEADERS),
    );

    expect(response.headers.get(CSP)).toBe(`script-src 'self' 'nonce-${nonce}'`);
    expect(named(body, nonce)).toBe(3);
    expect(body.replaceAll(` nonce="${nonce}"`, '')).toBe(SHELL);

    for (const name of Object.keys(STORED_HEADERS)) {
      expect(response.headers.has(name)).toBe(false);
    }
  });

  /** A policy that names the nonce of a render that is over names nobody's. */
  it('has the nonce in place of any its policy names', async () => {
    const { response, nonce } = await exchanged(() =>
      page(SHELL, { kind: 'stored' }, { [CSP]: "script-src 'nonce-c3RhbGUgbm9uY2Ugb2YgYQ=='" }),
    );

    expect(nonce).not.toBe('c3RhbGUgbm9uY2Ugb2YgYQ==');
    expect(response.headers.get(CSP)).toBe(`script-src 'nonce-${nonce}'`);
  });

  it('goes out as it came where its bytes are in a coding', async () => {
    const coded = { 'content-encoding': 'x-own', etag: '"coded"' };
    const { response, body } = await exchanged(() => page(SHELL, { kind: 'stored' }, coded));

    expect(response.headers.get(CSP)).toBe(POLICY);
    expect(response.headers.get('etag')).toBe('"coded"');
    expect(body).toBe(SHELL);
  });
});

describe('a document stored in its first bytes alone', () => {
  const answers = (size: number): Answers => {
    return (request) => {
      const part = renderedPart(handed(request));
      return page(chunked(`${SHELL}${part}`, size), { kind: 'stored', bytes: SHELL_BYTES });
    };
  };

  /** The boundary falls between two characters of the page, and into no chunk's edge but by chance. */
  it.each([1, 7, 64, SHELL_BYTES, SHELL_BYTES + 9, 10_000])(
    'has the scripts of those named, and no other, in chunks of %i bytes',
    async (size) => {
      const { body, nonce } = await exchanged(answers(size));
      const part = renderedPart(nonce);

      expect(body.endsWith(part)).toBe(true);
      expect(named(body.slice(0, -part.length), nonce)).toBe(3);
      expect(body.slice(0, -part.length).replaceAll(` nonce="${nonce}"`, '')).toBe(SHELL);
    },
  );

  it('names none where the shell is empty, and all of a document shorter than it says', async () => {
    const none = await exchanged(() => page(REFLECTED, { kind: 'stored', bytes: 0 }));
    const all = await exchanged(() => page(SHELL, { kind: 'stored', bytes: SHELL_BYTES * 2 }));

    expect(none.body).toBe(REFLECTED);
    expect(none.nonce).toBeDefined();
    expect(named(all.body, all.nonce)).toBe(3);
  });

  /** The shell is what the visitor is waiting for: it waits for nothing that comes after it. */
  it('sends the shell on before the rest has begun, and lets go of the rest with its reader', async () => {
    const gone = Promise.withResolvers<unknown>();
    const { response } = await sent(() => {
      const stream = new ReadableStream<Uint8Array>({
        start(controller) {
          controller.enqueue(encoder.encode(SHELL));
        },
        cancel: gone.resolve,
      });
      return page(stream, { kind: 'stored', bytes: SHELL_BYTES });
    });
    const reader = (response.body as ReadableStream<Uint8Array>).getReader();
    const decoder = new TextDecoder();
    let text = '';
    while (!text.endsWith('push([0])</script>')) {
      const read = await reader.read();
      text += decoder.decode(read.value, { stream: true });
    }
    await reader.cancel('the visitor left');

    await expect(gone.promise).resolves.toBeDefined();
  });

  it('passes on the failure of the rest', async () => {
    const { response } = await sent(() => {
      let sentShell = false;
      const stream = new ReadableStream<Uint8Array>({
        pull(controller) {
          if (sentShell) {
            controller.error(new Error('the render failed'));
            return;
          }
          sentShell = true;
          controller.enqueue(encoder.encode(SHELL));
        },
      });
      return page(stream, { kind: 'stored', bytes: SHELL_BYTES });
    });

    await expect(response.text()).rejects.toThrow('the render failed');
  });
});

describe('an answer that is no document of the deployment', () => {
  /** A route handler's HTML, another origin's, one of a runtime from before the question. */
  it('goes out as it came where it says nothing of itself', async () => {
    const headers = { ...STORED_HEADERS, 'cache-control': 'public, max-age=60' };
    const { response, body } = await exchanged(() => page(REFLECTED, undefined, headers), {
      headers: { ...DOCUMENT_REQUEST },
    });

    expect(response.headers.get(CSP)).toBe(POLICY);
    expect(response.headers.get('etag')).toBe('"stored"');
    expect(response.headers.get('cache-control')).toBe('public, max-age=60');
    expect(response.headers.get(EDGE_DEBUG_HEADER)).toBe('passthrough;reason=route-not-proved');
    expect(body).toBe(REFLECTED);
  });

  it.each([
    ['is no HTML', { 'content-type': 'application/json' }, 200],
    ['is part of a document', {}, 206],
    ['has no body', {}, 304],
  ])('goes out as it came where it %s', async (_what, headers, status) => {
    const { response } = await exchanged(() => {
      const whole = page(status === 304 ? null : SHELL, { kind: 'stored' }, headers);
      return new Response(whole.body, { status, headers: whole.headers });
    });

    expect(response.headers.get(CSP)).toBe(POLICY);
    expect(response.headers.has(DOCUMENT_MADE_HEADER)).toBe(false);
  });
});

describe('the request the Function is handed', () => {
  /** The page a browser holds carries another nonce than the policy on a 304 would name. */
  it('has no validators where a browser loads a document, and those of any other client', async () => {
    const validators = {
      'if-none-match': '"stored"',
      'if-modified-since': STORED_HEADERS['last-modified'],
    };
    const visit = await exchanged(rendered, { headers: { ...DOCUMENT_REQUEST, ...validators } });
    const client = await exchanged(rendered, { headers: { accept: '*/*', ...validators } });

    expect(visit.asked.headers.has('if-none-match')).toBe(false);
    expect(visit.asked.headers.has('if-modified-since')).toBe(false);
    expect(client.asked.headers.get('if-none-match')).toBe('"stored"');
    expect(client.nonce).toBeDefined();
  });

  it.each([
    ['a payload of the router', { ...DOCUMENT_REQUEST, rsc: '1' }],
    ['an action', { accept: 'text/x-component', 'next-action': 'a' }],
    ['a script', { accept: '*/*', 'sec-fetch-dest': 'script' }],
    ["a script's own fetch", { accept: '*/*', 'sec-fetch-dest': 'empty' }],
    ['a WebSocket', { upgrade: 'websocket', connection: 'upgrade' }],
  ])('is asked nothing for %s', async (_what, headers) => {
    const { asked, response } = await exchanged(() => page(SHELL, { kind: 'stored' }), { headers });

    expect(asked.headers.has(DOCUMENT_ASKED_HEADER)).toBe(false);
    expect(asked.headers.has(CSP)).toBe(false);
    expect(response.headers.get(CSP)).toBe(POLICY);
  });

  it('is asked nothing of a project that handed no nonces over', async () => {
    const { asked, response, body } = await exchanged(
      () => page(SHELL, { kind: 'stored' }, STORED_HEADERS),
      { input: { cspNonce: undefined } },
    );

    expect(asked.headers.has(DOCUMENT_ASKED_HEADER)).toBe(false);
    expect(response.headers.get(CSP)).toBe(POLICY);
    expect(response.headers.get('etag')).toBe('"stored"');
    expect(body).toBe(SHELL);
  });

  /** What the edge's own run of a middleware that sets `policy` leaves the Function to be asked. */
  function policed(policy: string): Partial<PassthroughInput> {
    return {
      middleware: {
        kind: 'continue',
        url: new URL(`${SITE}/page`),
        rewritten: false,
        requestHeaders: new Headers({ ...DOCUMENT_REQUEST, [CSP]: policy }),
        responseHeaders: new Headers({ [CSP]: policy }),
        setCookie: undefined,
      },
    };
  }

  /**
   * A middleware that mints nonces of its own puts its policy on the request, as Next.js documents:
   * the render names its scripts with that nonce, and the application its own.
   */
  it('keeps the policy the middleware put on it where that names a nonce', async () => {
    const own = "script-src 'nonce-b3duIG5vbmNlIG9mIHRoZQ=='";
    const input = policed(own);
    const render = await exchanged(rendered, { input });
    const store = await exchanged(() => page(SHELL, { kind: 'stored' }), { input });

    expect(render.asked.headers.get(CSP)).toBe(own);
    expect(render.response.headers.get(CSP)).toBe(own);
    expect(render.body).toContain('nonce="b3duIG5vbmNlIG9mIHRoZQ=="');
    // Nothing rendered the stored page with the middleware's nonce, so the edge names its scripts.
    expect(store.nonce).not.toBe('b3duIG5vbmNlIG9mIHRoZQ==');
    expect(named(store.body, store.nonce)).toBe(3);
  });

  /** Set for every page, with no nonce in it, it is a policy like one of `next.config`. */
  it('has the nonce in the place of a policy the middleware set without one', async () => {
    const { asked, body, nonce, response } = await exchanged(rendered, {
      input: policed("script-src 'self' 'strict-dynamic'"),
    });

    expect(nonce).toBeDefined();
    expect(handed(asked)).toBe(nonce);
    expect(response.headers.get(CSP)).toBe(`script-src 'self' 'strict-dynamic' 'nonce-${nonce}'`);
    expect(body).toContain(`<script nonce="${nonce}">`);
  });
});
