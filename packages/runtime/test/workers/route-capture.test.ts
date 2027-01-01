import { once } from 'node:events';

import { describe, expect, it } from 'vitest';

import type { NodeHandler } from '../../src/app-module.ts';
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

describe('a synthetic GET inside a Worker', () => {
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
