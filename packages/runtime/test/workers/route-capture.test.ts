import { once } from 'node:events';

import { CAPTURE_GET_SYMBOL } from '@stayingupwind/core/next';
import { assert, describe, expect, it, vi } from 'vitest';

import type { NodeHandler } from '../../src/app-module.ts';
import { yieldFirstWrite } from '../../src/cache/first-lease.ts';
import { HeldTags } from '../../src/cache/held-tags.ts';
import { createCacheRuntime } from '../../src/cache/runtime.ts';
import { renderStatically } from '../../src/cache/static-render.ts';
import { captureGet } from '../../src/capture-get.ts';
import { invokeNodeHandler } from '../../src/node-bridge.ts';

function render(handler: NodeHandler) {
  const pending: Promise<unknown>[] = [];
  const answer = invokeNodeHandler({
    request: new Request('http://localhost:3000/daily/b'),
    url: '/daily/b?id=b',
    captureGet,
    handler,
    requestMeta: { minimalMode: true },
    waitUntil(work) {
      pending.push(work);
    },
  });
  return { answer, pending };
}

async function routeGet(handler: NodeHandler) {
  const pending: Promise<unknown>[] = [];
  const result = await renderStatically({
    request: new Request('https://visitor.test/daily/b'),
    pathname: '/daily/b',
    kind: 'app-route',
    invocationId: 'synthetic',
    handler,
    waitUntil(work) {
      pending.push(work);
    },
    run: (work) => work(),
  });
  await Promise.all(pending);
  return result;
}

function sendBody(response: Parameters<NodeHandler>[1], raw: Response): Promise<void> {
  const take = Reflect.get(response, Symbol.for(CAPTURE_GET_SYMBOL)) as
    | ((body: Response) => Promise<void>)
    | undefined;
  assert.isDefined(take);
  return take(raw);
}

describe('a synthetic GET inside a Worker', () => {
  it('keeps the synthetic response open until its bounded reader reaches the last byte', async () => {
    const finished = vi.fn();
    const result = await routeGet(async (_req, res) => {
      res.statusCode = 201;
      res.setHeader('cache-control', 's-maxage=60');
      res.setHeader('content-type', 'text/csv');
      res.on('finish', finished);
      let part = 0;
      const stream = new ReadableStream<Uint8Array>({
        pull(controller) {
          expect(finished).not.toHaveBeenCalled();
          controller.enqueue(new TextEncoder().encode(part === 0 ? 'a,' : 'b'));
          part += 1;
          if (part === 2) controller.close();
        },
      });
      await sendBody(res, new Response(stream));
    });
    expect(result.captured?.status).toBe(201);
    expect(result.captured?.headers['content-type']).toBe('text/csv');
    expect(new TextDecoder().decode(result.captured?.html)).toBe('a,b');
    await vi.waitFor(() => {
      expect(finished).toHaveBeenCalledTimes(1);
    });
  });

  it.each(['set-cookie', 'content-encoding'])(
    'releases the direct body on %s without waiting for its end',
    async (field) => {
      const cancel = vi.fn();
      const closed = vi.fn();
      const result = await routeGet(async (_req, res) => {
        res.on('close', closed);
        res.setHeader('cache-control', 's-maxage=60');
        res.setHeader(field, field === 'set-cookie' ? 'private=1' : 'gzip');
        await sendBody(res, new Response(new ReadableStream({ cancel })));
      });
      expect(result.privateRoute).toBe(true);
      expect(result.captured).toBeUndefined();
      expect(cancel).toHaveBeenCalledTimes(1);
      await vi.waitFor(() => {
        expect(closed).toHaveBeenCalledTimes(1);
      });
    },
  );

  it('releases an uncacheable stream even when the writer never acknowledges cancellation', async () => {
    const stopped = Promise.withResolvers<undefined>();
    const cancel = vi.fn(() => stopped.promise);
    try {
      const result = await routeGet(async (_req, res) => {
        res.setHeader('cache-control', 'private, no-store');
        await sendBody(res, new Response(new ReadableStream({ cancel })));
      });
      expect(result.captured).toBeUndefined();
      expect(cancel).toHaveBeenCalledTimes(1);
    } finally {
      stopped.resolve(undefined);
    }
  });

  it('closes the synthetic response when its source fails after the first byte', async () => {
    const closed = vi.fn();
    const failed = routeGet(async (_req, res) => {
      res.on('close', closed);
      res.setHeader('cache-control', 's-maxage=60');
      const body = new ReadableStream<Uint8Array>({
        start(controller) {
          controller.enqueue(Uint8Array.of(1));
        },
        pull(controller) {
          controller.error(new Error('lost stream'));
        },
      });
      await sendBody(res, new Response(body));
    });
    await expect(failed).rejects.toThrow('lost stream');
    await vi.waitFor(() => {
      expect(closed).toHaveBeenCalledTimes(1);
    });
  });

  it('retains Next request metadata, split body writes, and private response headers', async () => {
    const { answer, pending } = render(async (req, res, meta) => {
      expect(req.headers.host).toBe('localhost:3000');
      expect(req.url).toBe('/daily/b?id=b');
      expect(meta.requestMeta).toMatchObject({ minimalMode: true });
      res.setHeader('set-cookie', ['a=1', 'b=2']);
      res.setHeader('location', '/from');
      res.appendHeader('location', '/to');
      res.setHeader('content-type', 'text/csv');
      if (!res.write('a,')) await once(res, 'drain');
      res.end('b');
    });
    const response = await answer;
    expect(response.status).toBe(200);
    expect(response.headers.get('location')).toBe('/to');
    expect(response.headers.getSetCookie()).toStrictEqual(['a=1', 'b=2']);
    expect(response.headers.get('content-type')).toBe('text/csv');
    await expect(response.text()).resolves.toBe('a,b');
    await Promise.all(pending);
  });

  it.each([204, 205, 304])(
    'leaves a %i body null even if a handler tried to write',
    async (status) => {
      const { answer, pending } = render((_req, res) => {
        res.statusCode = status;
        res.end('ignored');
        return Promise.resolve();
      });
      const response = await answer;
      expect(response.status).toBe(status);
      expect(response.body).toBeNull();
      await Promise.all(pending);
    },
  );

  it('yields to delivery before starting the first write timer in workerd', async () => {
    const runtime = createCacheRuntime({
      env: {
        NEXT_DEPLOYMENT_ID: 'dpl_4Fixture2Minima1AppXy',
        ARKOR_CACHE_GATEWAY_URL: 'https://cache.fixture.test',
        ARKOR_CACHE_TOKEN: 'test-token',
      },
      now: Date.now,
    });
    assert.isDefined(runtime);
    const { answer } = render((_req, res) => {
      res.end('ready');
      return Promise.resolve();
    });
    const response = await answer;
    const html = await response.bytes();
    const at = Date.now();
    // Use real Worker timers. An absolute time threshold would depend on the test runner's load.
    const timers = vi.spyOn(globalThis, 'setTimeout');
    try {
      const writing = yieldFirstWrite(runtime, 'entry', {
        render: {
          html,
          headers: {},
          cacheControl: { revalidate: 60 },
          status: response.status,
          segments: new Map(),
          data: undefined,
          rscData: undefined,
          postponed: undefined,
        },
        observedAt: at,
        at,
        began: at,
        observedTagRevision: 0,
        observedLosses: 0,
        held: new HeldTags(),
      });
      // No I/O turn has elapsed yet. The handoff deadline must not already be ticking.
      expect(timers.mock.calls.map((call) => call[1])).toStrictEqual([0]);
      await writing;
      expect(timers.mock.calls[1]?.[1]).toBeGreaterThan(0);
    } finally {
      timers.mockRestore();
    }
  });

  it('releases a render that the capture reader has cancelled', async () => {
    const closed = Promise.withResolvers<true>();
    const { answer } = render(async (_req, res) => {
      const done = once(res, 'close');
      res.write('first');
      await done;
      closed.resolve(true);
    });
    const response = await answer;
    await response.body?.cancel();
    await expect(closed.promise).resolves.toBe(true);
  });
});
