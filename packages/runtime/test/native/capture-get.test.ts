import assert from 'node:assert/strict';
import { once } from 'node:events';
import { ServerResponse } from 'node:http';

import { describe, it, onTestFinished } from 'vitest';

import type { NodeHandler } from '../../src/app-module.ts';
import { captureGet } from '../../src/capture-get.ts';
import type { InvokeInput } from '../../src/invocation.ts';
import { NativeBridge } from '../../src/native/bridge.ts';

function handlerInput(handler: NodeHandler): InvokeInput {
  return {
    handler,
    request: new Request('http://localhost:3000/daily/one'),
    url: '/daily/one?id=one',
    waitUntil: () => {
      // This fixture registers no background work.
    },
    requestMeta: { minimalMode: true },
    captureGet,
  };
}
function fixture(limit = 2000) {
  const bridge = new NativeBridge({ headersTimeoutMs: limit, maxInFlight: 1 });
  onTestFinished(async () => {
    await bridge.close(500);
  });
  return bridge;
}

describe('in-process static GET captures on Node', () => {
  it('hands the Next.js entrypoint just the synthetic request and streams the bytes in order', async () => {
    const bridge = fixture();
    const input = handlerInput((req, res, ctx) => {
      assert.equal(req.url, '/daily/one?id=one');
      assert.equal(req.headers.host, 'localhost:3000');
      assert.equal(req.headers.cookie, undefined);
      assert.equal(req.method, 'GET');
      assert.deepEqual(ctx.requestMeta, { minimalMode: true });
      res.setHeader('cache-control', 's-maxage=300');
      res.setHeader('set-cookie', ['first=1', 'second=2']);
      res.setHeader('location', '/old');
      res.appendHeader('Location', '/new');
      res.statusCode = 201;
      assert.equal(res.write(Uint8Array.of(1, 2)), true);
      res.end(Uint8Array.of(3));
      return Promise.resolve();
    });
    const answer = await bridge.invokeNodeHandler(input);
    assert.equal(answer.status, 201);
    assert.deepEqual(answer.headers.getSetCookie(), ['first=1', 'second=2']);
    assert.equal(answer.headers.get('location'), '/new');
    assert.deepEqual(await answer.bytes(), Uint8Array.of(1, 2, 3));
    assert.equal(await bridge.close(), true);
  });

  it('resumes a full response queue as the reader drains it', async () => {
    const bridge = fixture();
    const block = new Uint8Array(16_384);
    const answer = await bridge.invokeNodeHandler(
      handlerInput(async (_req, res) => {
        assert.equal(res.write(block), false);
        await once(res, 'drain');
        res.end('!');
      }),
    );
    const bytes = await answer.bytes();
    assert.equal(bytes.byteLength, block.byteLength + 1);
    assert.equal(bytes.at(-1), 33);
    assert.equal(await bridge.close(), true);
  });

  it('keeps capacity until a handler finishes even with a bodyless response', async () => {
    const bridge = fixture();
    const done = Promise.withResolvers<undefined>();
    const input = handlerInput(async (_req, res) => {
      res.statusCode = 204;
      res.end();
      await done.promise;
    });
    try {
      const answer = await bridge.invokeNodeHandler(input);
      assert.equal(answer.body, null);
      await assert.rejects(bridge.invokeNodeHandler(input), { code: 'capacity' });
    } finally {
      done.resolve(undefined);
    }
    assert.equal(await bridge.close(), true);
  });

  it('cancels an unread render and closes the response when capture gives it up', async () => {
    const bridge = fixture();
    const answer = await bridge.invokeNodeHandler(
      handlerInput(async (_req, res) => {
        const closed = once(res, 'close');
        res.write('teaser');
        await closed;
      }),
    );
    await answer.body?.cancel();
    assert.equal(await bridge.close(), true);
    assert.equal(bridge.activeInvocations, 0);
  });

  it('preserves the native deadline before response headers', async () => {
    const bridge = fixture(50);
    const answer = bridge.invokeNodeHandler(handlerInput(() => Promise.resolve()));
    await assert.rejects(answer, { code: 'headers-timeout' });
    assert.equal(await bridge.close(), true);
  });

  it('keeps visitors on the normal server even with a lookalike header', async () => {
    const bridge = fixture();
    const input = handlerInput((_req, res) => {
      assert.ok(res instanceof ServerResponse);
      res.end('visitor');
      return Promise.resolve();
    });
    const request = new Request('https://visitor.test/daily/one', {
      headers: { 'x-invocation-id': 'client-value' },
    });
    const answer = await bridge.invokeNodeHandler({ ...input, request, captureGet: undefined });
    assert.equal(await answer.text(), 'visitor');
  });
});
