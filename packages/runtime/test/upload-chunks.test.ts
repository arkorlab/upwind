import { FUNCTION_HEADER, MISDIRECTED_STATUS, ROUTED_HEADER } from '@stayingupwind/core/paas';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { WebHandler } from '../src/app-module.ts';
import { handleRequest } from '../src/handle.ts';
import { getStore, routerDynamicRoutes, routerPathnames, type Store } from '../src/store.ts';
import { inChunks, outOfChunks } from '../src/upload-chunks.ts';

vi.mock(import('../src/store.ts'), async (importOriginal) => {
  const original = await importOriginal();
  return { ...original, getStore: vi.fn() };
});

// The route these requests reach is an edge one; nothing here enters the Cloudflare-only Node bridge.
vi.mock(import('../src/node-bridge.ts'), () => {
  return {
    invokeNodeHandler: () => {
      throw new Error('unexpected Node render');
    },
  };
});

const encoder = new TextEncoder();

/** An upload of these parts, whose client breaks it off after them unless it is `whole`. */
function upload(parts: readonly string[], whole = true): ReadableStream<Uint8Array<ArrayBuffer>> {
  const left = parts.map((part) => encoder.encode(part));
  return new ReadableStream({
    pull: (controller) => {
      const part = left.shift();
      if (part !== undefined) controller.enqueue(part);
      else if (whole) controller.close();
      else controller.error(new Error('the client has gone'));
    },
  });
}

/** What a hop that says nothing of a failure carries of a body: what came, and then an end. */
async function carried(body: ReadableStream<Uint8Array>): Promise<string> {
  let text = '';
  try {
    for await (const part of body) {
      text += new TextDecoder().decode(part);
    }
  } catch {
    // Not a word of it.
  }
  return text;
}

/** What an upload of these parts is carried as, in chunks. */
function sentInChunks(parts: readonly string[], whole = true): Promise<string> {
  return carried(inChunks(upload(parts, whole)));
}

/** What is read of an upload that was carried in these parts, or that it failed. */
async function read(parts: readonly string[]): Promise<string> {
  const out = outOfChunks(upload(parts));
  try {
    return await new Response(out).text();
  } catch (error) {
    return String(error);
  }
}

describe('an upload in chunks', () => {
  it('has a chunk for each part of it, and the last one after its end', async () => {
    const whole = await sentInChunks(['ab', '', 'c'.repeat(26)]);
    const empty = await sentInChunks([]);
    const cut = await sentInChunks(['ab'], false);

    expect(whole).toBe(`2\r\nab\r\n1a\r\n${'c'.repeat(26)}\r\n0\r\n\r\n`);
    expect(empty).toBe('0\r\n\r\n');
    expect(cut).toBe('2\r\nab\r\n');
  });

  it('comes out of them however the hop cut them up', async () => {
    const text = `ab\r\n${'c'.repeat(300)}`;
    const sent = await sentInChunks([text.slice(0, 3), text.slice(3)]);
    const sizes = [1, 2, 3, 7, sent.length];
    const texts = await Promise.all(
      sizes.map((size) => {
        const starts = Array.from({ length: Math.ceil(sent.length / size) }, (_, at) => at * size);
        return read(starts.map((start) => sent.slice(start, start + size)));
      }),
    );

    expect(texts).toStrictEqual(sizes.map(() => text));
  });

  it('fails wherever they stop short of the last', async () => {
    const sent = await sentInChunks(['ab', 'c'.repeat(20)]);
    // The last chunk says it, whether or not the empty line after it came.
    const length = sent.length - '\r\n\r\n'.length;
    const texts = await Promise.all(
      Array.from({ length }, (_, came) => read([sent.slice(0, came)])),
    );
    const failure = 'Error: the client closed the connection before it had sent the whole body';

    expect(new Set(texts)).toStrictEqual(new Set([failure]));
  });
});

const MIDDLEWARE = '/_middleware';
/** A route a split placed in the second app Function, to which the middleware rewrites. */
const PLACED = {
  id: '/stores',
  kind: 'app-route' as const,
  pathname: '/stores',
  runtime: 'edge' as const,
  function: 'app-2',
};

function deployment(): Store {
  const manifest = {
    buildId: 'build',
    config: {
      basePath: '',
      trailingSlash: false,
      skipTrailingSlashRedirect: false,
      poweredByHeader: false,
    },
    routing: {
      beforeMiddleware: [],
      middlewareMatchers: [{ sourceRegex: '^/.*$' }],
      beforeFiles: [],
      afterFiles: [],
      dynamicRoutes: [],
      onMatch: [],
      fallback: [],
      shouldNormalizeNextData: false,
    },
    entrypoints: [PLACED],
    prerenders: [],
    staticFiles: [],
  };
  return {
    manifest,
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

const rewrites: WebHandler = () => {
  const headers = { 'x-middleware-rewrite': 'https://app.test/stores' };
  return Promise.resolve(new Response(null, { headers }));
};

const stores: WebHandler = async (request) => {
  try {
    return new Response(`stored ${await request.text()}`);
  } catch {
    return new Response('cut short');
  }
};

/** An upload as the app Function of this name answers it. */
function answered(name: string, init: RequestInit): Promise<Response> {
  vi.stubGlobal('__ARKOR_FUNCTION_NAME__', name);
  return handleRequest({
    app: { entries: { [MIDDLEWARE]: () => ({ handler: rewrites }) } },
    edge: { entries: { [PLACED.id]: () => ({ handler: stores }) } },
    request: new Request('https://app.test/upload', { method: 'POST', ...init }),
    waitUntil: () => {
      // Nothing is scheduled for these requests.
    },
  });
}

describe('an upload another app Function answers', () => {
  beforeEach(() => {
    vi.stubGlobal('__ARKOR_FUNCTION_KIND__', 'app');
    vi.mocked(getStore).mockReturnValue(deployment());
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.clearAllMocks();
  });

  it.each([
    [true, 'stored abcd'],
    [false, 'cut short'],
  ])('is whole there only if it is: %s', async (whole, stored) => {
    const sent = { body: upload(['ab', 'cd'], whole), duplex: 'half' };
    const { status, headers, body } = await answered('app', sent);

    expect(status).toBe(MISDIRECTED_STATUS);
    expect(headers.get(FUNCTION_HEADER)).toBe('app-2');

    // The edge sends on the body it was handed back, whose failure did not reach it.
    const handed = body === null ? null : await carried(body);
    const routed = { [ROUTED_HEADER]: headers.get(ROUTED_HEADER) ?? '' };
    const response = await answered('app-2', { headers: routed, body: handed });

    await expect(response.text()).resolves.toBe(stored);
  });
});
