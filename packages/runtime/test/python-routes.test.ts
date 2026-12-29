import {
  FUNCTION_HEADER,
  MISDIRECTED_STATUS,
  publishFunctionEnv,
  ROUTED_HEADER,
} from '@stayingupwind/core/paas';
import {
  PYTHON_BINDING,
  PYTHON_BODY_CHUNKED,
  PYTHON_BODY_HEADER,
  PYTHON_ENTRY_HEADER,
} from '@stayingupwind/core/paas/python';
import { PLATFORM_HEADER_PREFIX } from '@stayingupwind/core/request';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { WebHandler } from '../src/app-module.ts';
import { handleRequest } from '../src/handle.ts';
import { getStore, routerDynamicRoutes, routerPathnames, type Store } from '../src/store.ts';
import { outOfChunks } from '../src/upload-chunks.ts';

/**
 * A route one of the deployment's Python Functions answers, with the router running for real: the
 * request reaches the private binding a host gives the first app Function, at the URL the client
 * asked for, with every method and its body, and the rules of `next.config` still apply to it.
 */

vi.mock(import('../src/store.ts'), async (importOriginal) => {
  const original = await importOriginal();
  return { ...original, getStore: vi.fn() };
});
vi.mock(import('../src/node-bridge.ts'), () => ({ invokeNodeHandler: vi.fn() }));

const MIDDLEWARE = '/_middleware';
const COMPUTE = '/api/compute';
/** A route whose name a header value cannot carry as it is. */
const GREETING = '/api/挨拶';

/** A route of the application's that a split placed in the second app Function. */
const PLACED = {
  id: 'app/run/route',
  kind: 'app-route' as const,
  pathname: '/run',
  function: 'app-2',
};

function deployment(placed = false): Store {
  const manifest = {
    buildId: 'build',
    config: {
      basePath: '',
      trailingSlash: false,
      skipTrailingSlashRedirect: false,
      poweredByHeader: false,
    },
    routing: {
      beforeMiddleware: [
        { sourceRegex: `^${COMPUTE}(?:/)?$`, headers: { 'x-rule': 'compute' } },
        { sourceRegex: '^/moved(?:/)?$', headers: { Location: COMPUTE }, status: 308 },
      ],
      middlewareMatchers: [{ sourceRegex: '^/run$' }],
      beforeFiles: [{ sourceRegex: '^/legacy/compute(?:/)?$', destination: COMPUTE }],
      afterFiles: [],
      dynamicRoutes: [],
      onMatch: [],
      fallback: [],
      shouldNormalizeNextData: false,
    },
    entrypoints: [
      ...[COMPUTE, GREETING].map((pathname) => {
        return {
          id: `python:${pathname}`,
          kind: 'app-route' as const,
          pathname,
          runtime: 'python' as const,
        };
      }),
      ...(placed ? [PLACED] : []),
    ],
    prerenders: [],
    staticFiles: [],
  };
  return {
    manifest,
    pythonRoutes: new Set([COMPUTE, GREETING]),
    ...routerPathnames(manifest),
    dynamicRoutes: routerDynamicRoutes(manifest),
    renderedPages: new Set(),
    staticFiles: new Map(),
    shellsByRoute: new Map(),
    prerendersById: new Map(),
    prerendersByPathname: new Map(),
    readBlob: () => new Uint8Array(),
  } as unknown as Store;
}

function handle(path: string, init?: RequestInit, middleware?: WebHandler): Promise<Response> {
  return handleRequest({
    app: {
      entries: middleware === undefined ? {} : { [MIDDLEWARE]: () => ({ handler: middleware }) },
    },
    edge: { entries: {} },
    request: new Request(`https://app.test${path}`, init),
    waitUntil: () => {
      // Nothing is scheduled for these requests.
    },
  });
}

/** A rewrite on app-2 sends the body through a 421 before app dispatches it to Python. */
async function handOffUpload(init: RequestInit): Promise<Response> {
  vi.mocked(getStore).mockReturnValue(deployment(true));
  vi.stubGlobal('__ARKOR_FUNCTION_NAME__', 'app-2');
  const rewrite = () => {
    return Promise.resolve(
      new Response(null, {
        headers: {
          'x-middleware-rewrite': `https://app.test${COMPUTE}`,
          'x-middleware-override-headers': 'content-length, x-flag',
          'x-middleware-request-content-length': '1',
          'x-middleware-request-x-flag': 'changed',
        },
      }),
    );
  };
  const response = await handle('/run', init, rewrite);

  expect(response.status).toBe(MISDIRECTED_STATUS);
  expect(response.headers.get(FUNCTION_HEADER)).toBe('app');

  const headers = new Headers({ [ROUTED_HEADER]: response.headers.get(ROUTED_HEADER) ?? '' });
  // The returned stream can reach the owner without a native length or a Content-Length.
  vi.stubGlobal('__ARKOR_FUNCTION_NAME__', 'app');
  const next = { method: 'POST', headers, body: response.body, duplex: 'half' };
  return handle('/run', next);
}

/** What a Worker sends of a stream: what came of it, and an end however the stream ended. */
async function sentOn(body: ReadableStream<Uint8Array>): Promise<ReadableStream<Uint8Array>> {
  const parts: Uint8Array<ArrayBuffer>[] = [];
  try {
    for await (const part of body) parts.push(new Uint8Array(part));
  } catch {
    // Nobody hears of it.
  }
  return new Blob(parts).stream();
}

/** An upload of no known length, whose client breaks it off half way unless it is `whole`. */
function unsizedUpload(headers: Record<string, string>, whole: boolean) {
  const parts = [new TextEncoder().encode('ab'), new TextEncoder().encode('cd')];
  const body = new ReadableStream<Uint8Array>({
    pull: (controller) => {
      const part = parts.shift();
      if (part !== undefined) controller.enqueue(part);
      else if (whole) controller.close();
      else controller.error(new Error('the client has gone'));
    },
  });
  return { method: 'POST', headers, body, duplex: 'half' };
}

/** Each way an upload comes to the Function that sends it to Python. */
const UPLOADS = {
  alone: (init: RequestInit) => handle(COMPUTE, init),
  split: (init: RequestInit) => {
    return handle(COMPUTE, init, () => {
      throw new Error('unexpected middleware');
    });
  },
  'handed-off': handOffUpload,
};

function recordLengths(): number[] {
  const lengths: number[] = [];
  class Fixed extends TransformStream<Uint8Array, Uint8Array> {
    constructor(length: number) {
      super();
      lengths.push(length);
    }
  }
  vi.stubGlobal('FixedLengthStream', Fixed);
  return lengths;
}

/** Whether headers carry one of the platform's marks, which a Python Function is never handed. */
function marked(headers: Headers): boolean {
  for (const name of headers.keys()) {
    if (name.startsWith(PLATFORM_HEADER_PREFIX)) return true;
  }
  return false;
}

/** A forwarded request's upload, as the Python server reads it. */
function uploadOf(request: Request): ReadableStream<Uint8Array> | null {
  const { body, headers } = request;
  return body !== null && headers.get(PYTHON_BODY_HEADER) === PYTHON_BODY_CHUNKED
    ? outOfChunks(body)
    : body;
}

/** What the binding was handed, read back as the Python Functions' host would read it. */
interface Forwarded {
  readonly url: string;
  readonly method: string;
  readonly redirect: string;
  readonly headers: Headers;
  readonly body: string;
}

describe('a route a Python Function answers', () => {
  const forwarded: Forwarded[] = [];

  beforeEach(() => {
    vi.stubGlobal('__ARKOR_FUNCTION_KIND__', 'app');
    vi.stubGlobal('__ARKOR_FUNCTION_NAME__', 'app');
    vi.mocked(getStore).mockReturnValue(deployment());
    publishFunctionEnv({
      [PYTHON_BINDING]: {
        async fetch(request: Request): Promise<Response> {
          forwarded.push({
            url: request.url,
            method: request.method,
            redirect: request.redirect,
            headers: request.headers,
            body: await new Response(uploadOf(request)).text(),
          });
          return new Response('from python', {
            status: 202,
            headers: { 'x-python': 'yes', location: '/elsewhere' },
          });
        },
      },
    });
  });

  afterEach(() => {
    forwarded.length = 0;
    publishFunctionEnv({});
    vi.unstubAllGlobals();
    vi.clearAllMocks();
  });

  it.each(['local', 'handed-off'])('streams %s uploads at their original length', async (path) => {
    const lengths = recordLengths();
    const upload = new TransformStream<Uint8Array, Uint8Array>();
    const writer = upload.writable.getWriter();
    const first = Promise.withResolvers<string>();
    publishFunctionEnv({
      [PYTHON_BINDING]: {
        async fetch(request: Request): Promise<Response> {
          const reader = request.body?.getReader();
          first.resolve(new TextDecoder().decode((await reader?.read())?.value));
          return new Response((await reader?.read())?.value);
        },
      },
    });
    const init = {
      method: 'POST',
      headers: { 'content-length': '4' },
      body: upload.readable,
      duplex: 'half',
    };
    // On the local route the middleware exists but does not match. Routing still splits the body.
    const response =
      path === 'local'
        ? handle(COMPUTE, init, () => {
            throw new Error('unexpected middleware');
          })
        : handOffUpload(init);
    await writer.write(new TextEncoder().encode('ab'));

    await expect(first.promise).resolves.toBe('ab');

    await writer.write(new TextEncoder().encode('cd'));
    await writer.close();

    await expect((await response).text()).resolves.toBe('cd');
    expect(lengths).toStrictEqual([4]);
  });

  it('leaves an unsplit upload on its native stream when the route is local', async () => {
    const lengths = recordLengths();
    const response = await handle(COMPUTE, {
      method: 'POST',
      headers: { 'content-length': '4' },
      body: 'abcd',
    });

    expect(response.status).toBe(202);
    expect(forwarded[0]?.body).toBe('abcd');
    expect(forwarded[0]?.headers.has(PYTHON_BODY_HEADER)).toBe(false);
    expect(lengths).toStrictEqual([]);
  });

  it.each([
    ['alone', { 'transfer-encoding': 'chunked' }],
    // HTTP/2 has no such header.
    ['alone', {}],
    ['split', { 'transfer-encoding': 'chunked' }],
    ['handed-off', { 'transfer-encoding': 'chunked' }],
  ] as const)(
    'says of an upload of no known length, %s under %j, whether all of it came',
    async (path, headers) => {
      const seen: (string | null)[] = [];
      publishFunctionEnv({
        [PYTHON_BINDING]: {
          async fetch({ headers: sent, body }: Request): Promise<Response> {
            seen.push(sent.get(PYTHON_BODY_HEADER));
            const upload = body === null ? null : outOfChunks(await sentOn(body));
            try {
              seen.push(await new Response(upload).text());
            } catch {
              seen.push('cut short');
            }
            return new Response();
          },
        },
      });
      await UPLOADS[path](unsizedUpload(headers, true));
      await UPLOADS[path](unsizedUpload(headers, false));

      expect(seen).toStrictEqual([PYTHON_BODY_CHUNKED, 'abcd', PYTHON_BODY_CHUNKED, 'cut short']);
    },
  );

  it.each([
    {},
    { 'content-length': '4', 'transfer-encoding': 'chunked' },
    { 'content-length': '4, 4' },
    { 'content-length': '9007199254740992' },
  ])('does not infer a length from middleware after a hand-off for %j', async (headers) => {
    const lengths = recordLengths();
    const response = await handOffUpload({ method: 'POST', headers, body: 'abcd' });

    expect(response.status).toBe(202);
    expect(forwarded[0]?.body).toBe('abcd');
    expect(forwarded[0]?.headers.get('x-flag')).toBe('changed');
    expect(lengths).toStrictEqual([]);
  });

  it.each(['GET', 'POST', 'PUT', 'DELETE', 'PATCH', 'OPTIONS'])(
    'forwards a %s with its body, naming the function',
    async (method) => {
      const body = method === 'GET' ? undefined : `${method} body`;
      const response = await handle(`${COMPUTE}?force=1`, {
        method,
        ...(body !== undefined && { body }),
        headers: {
          ...(body !== undefined && { 'content-length': String(body.length) }),
          'content-type': 'text/plain',
          [PYTHON_ENTRY_HEADER]: '/api/other',
          [PYTHON_BODY_HEADER]: PYTHON_BODY_CHUNKED,
        },
      });

      expect({
        status: response.status,
        body: await response.text(),
        python: response.headers.get('x-python'),
        // The function's own redirect, as it answered it: none is followed.
        location: response.headers.get('location'),
        // `next.config`'s rules apply to the answer, as to any route's.
        rule: response.headers.get('x-rule'),
      }).toStrictEqual({
        status: 202,
        body: 'from python',
        python: 'yes',
        location: '/elsewhere',
        rule: 'compute',
      });
      expect(forwarded).toHaveLength(1);

      const [request] = forwarded;
      const headers = request?.headers ?? new Headers();

      expect({
        url: request?.url,
        method: request?.method,
        redirect: request?.redirect,
        body: request?.body,
        type: headers.get('content-type'),
        // The route, over what the client sent under the same name, and nothing it said of the body.
        entry: headers.get(PYTHON_ENTRY_HEADER),
        framing: headers.get(PYTHON_BODY_HEADER),
        marked: marked(headers),
      }).toStrictEqual({
        url: `https://app.test${COMPUTE}?force=1`,
        method,
        redirect: 'manual',
        body: body ?? '',
        type: 'text/plain',
        entry: COMPUTE,
        framing: null,
        marked: false,
      });
    },
  );

  it('forwards a request a rewrite led to at the URL the client asked for', async () => {
    const response = await handle('/legacy/compute?q=1', { headers: { rsc: '1' } });

    expect(response.status).toBe(202);
    expect(forwarded.map((request) => request.url)).toStrictEqual([
      'https://app.test/legacy/compute?q=1',
    ]);
    expect(forwarded[0]?.headers.get(PYTHON_ENTRY_HEADER)).toBe(COMPUTE);
  });

  it('names a route a header cannot carry as it is, percent-encoded', async () => {
    const response = await handle(encodeURI(GREETING));

    expect(response.status).toBe(202);
    expect(forwarded[0]?.headers.get(PYTHON_ENTRY_HEADER)).toBe(encodeURI(GREETING));
  });

  it('is forwarded by the first app Function of a split deployment', async () => {
    vi.mocked(getStore).mockReturnValue(deployment(true));
    const response = await handle(COMPUTE);

    expect(response.status).toBe(202);
    expect(forwarded).toHaveLength(1);
  });

  it('is handed to the first app Function by another, a rewrite to it included', async () => {
    vi.stubGlobal('__ARKOR_FUNCTION_NAME__', 'app-2');
    vi.mocked(getStore).mockReturnValue(deployment(true));

    for (const path of [COMPUTE, '/legacy/compute']) {
      const response = await handle(path, { method: 'POST', body: 'payload' });

      expect({
        status: response.status,
        owner: response.headers.get(FUNCTION_HEADER),
      }).toStrictEqual({ status: MISDIRECTED_STATUS, owner: 'app' });
    }

    expect(forwarded).toStrictEqual([]);
  });

  it('answers a redirect of `next.config` before the function hears of the request', async () => {
    const response = await handle('/moved');

    expect(response.status).toBe(308);
    expect(response.headers.get('location')).toBe(COMPUTE);
    expect(forwarded).toStrictEqual([]);
  });

  it('answers 500 where the host left the binding out', async () => {
    publishFunctionEnv({ [PYTHON_BINDING]: 'not a service' });
    const error = vi.spyOn(console, 'error').mockImplementation(() => {
      // The Function's log, kept out of the test's.
    });
    const response = await handle(COMPUTE);

    expect(response.status).toBe(500);
    expect(error).toHaveBeenCalledWith(expect.stringContaining(PYTHON_BINDING));
    expect(forwarded).toStrictEqual([]);
  });
});
