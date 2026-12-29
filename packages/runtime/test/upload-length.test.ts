import { setImmediate } from 'node:timers/promises';

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { externalRewrite } from '../src/serve.ts';

// Nothing here renders; the bridge is Cloudflare's alone.
vi.mock(import('../src/node-bridge.ts'), () => {
  return {
    invokeNodeHandler: () => {
      throw new Error('unexpected render');
    },
  };
});

const TARGET = new URL('https://upstream.test/upload');
const encoder = new TextEncoder();

/** The Workers' stream that has a length, which this one keeps for the origin below to read. */
const lengths = new WeakMap<ReadableStream, number>();
class FixedLength extends TransformStream<Uint8Array, Uint8Array> {
  constructor(length: number) {
    super();
    lengths.set(this.readable, length);
  }
}

/** An upload of `ab` and `cd`, whose client breaks it off after them unless it is `whole`. */
function upload(whole: boolean) {
  const cancelled = vi.fn<(reason: unknown) => void>();
  const parts = [encoder.encode('ab'), encoder.encode('cd')];
  const body = new ReadableStream<Uint8Array>(
    {
      pull: (controller) => {
        const part = parts.shift();
        if (part !== undefined) controller.enqueue(part);
        else if (whole) controller.close();
        else controller.error(new Error('the client has gone'));
      },
      cancel: cancelled,
    },
    { highWaterMark: 0 },
  );
  return { body, cancelled };
}

/**
 * Another origin, as a Worker's `fetch` reaches it: a stream that has a length is short of it where
 * it failed, and any other ends with the last chunk however it ended, unless the request is aborted.
 */
async function received(body: ReadableStream<Uint8Array>, signal?: AbortSignal | null) {
  const length = lengths.get(body);
  let came = '';
  try {
    for await (const part of body) came += new TextDecoder().decode(part);
  } catch {
    // The hop that carries the body says nothing of it.
  }
  const whole = length === undefined ? signal?.aborted !== true : came.length === length;
  return { came, whole, length };
}

async function rewritten(body: ReadableStream<Uint8Array>, splitUnder?: Headers) {
  const arrived: unknown[] = [];
  vi.stubGlobal(
    'fetch',
    vi.fn<typeof fetch>(async (_target, init) => {
      arrived.push(await received(init?.body as ReadableStream<Uint8Array>, init?.signal));
      return new Response('stored');
    }),
  );
  const init = { method: 'POST', body, duplex: 'half' };
  const response = await externalRewrite(new Request(TARGET, init), TARGET, splitUnder);
  return { arrived, response };
}

describe('an upload split for the middleware, sent to another origin', () => {
  beforeEach(() => {
    vi.stubGlobal('FixedLengthStream', FixedLength);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it.each([true, false])('has the length the client declared: %s', async (whole) => {
    const under = new Headers({ 'content-length': whole ? '4' : '10' });
    const { arrived } = await rewritten(upload(whole).body, under);

    expect(arrived).toStrictEqual([{ came: 'abcd', whole, length: whole ? 4 : 10 }]);
  });

  it.each([true, false])(
    'ends the request, without a length, only if it is whole: %s',
    async (whole) => {
      const under = new Headers({ 'transfer-encoding': 'chunked' });
      const { arrived } = await rewritten(upload(whole).body, under);

      expect(arrived).toStrictEqual([{ came: 'abcd', whole, length: undefined }]);
    },
  );

  it.each([{ 'content-length': '4' }, { 'transfer-encoding': 'chunked' }])(
    'is let go of where the origin answers without reading it (%j)',
    async (under) => {
      const { body, cancelled } = upload(true);
      let signal: AbortSignal | null | undefined;
      vi.stubGlobal(
        'fetch',
        vi.fn<typeof fetch>(async (_target, init) => {
          signal = init?.signal;
          // An answer takes a while to come, and the upload is on its way by then.
          await setImmediate();
          await (init?.body as ReadableStream<Uint8Array>).cancel('answered');
          return new Response('too large', { status: 413 });
        }),
      );
      const init = { method: 'POST', body, duplex: 'half' };
      const response = await externalRewrite(new Request(TARGET, init), TARGET, new Headers(under));

      // The answer is the origin's, and is not cut off with the upload.
      expect(response.status).toBe(413);
      await expect(response.text()).resolves.toBe('too large');
      expect(signal?.aborted ?? false).toBe(false);

      await vi.waitFor(() => {
        expect(cancelled).toHaveBeenCalledTimes(1);
      });
    },
  );

  it("goes on as it came where it is the client's own", async () => {
    const { arrived, response } = await rewritten(upload(true).body);

    expect(arrived).toStrictEqual([{ came: 'abcd', whole: true, length: undefined }]);
    await expect(response.text()).resolves.toBe('stored');
  });
});
