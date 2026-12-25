import { AsyncLocalStorage } from 'node:async_hooks';
import { once } from 'node:events';
import { ServerResponse } from 'node:http';
import { Readable, Writable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { setTimeout as delay } from 'node:timers/promises';

import { pipeNodeReadableToNodeResponse, pipeToNodeResponse } from 'next/dist/server/pipe-readable';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { NodeHandler } from '../../src/app-module.ts';
import { endAfter } from '../../src/held-end.ts';
import { invokeNodeHandler } from '../../src/node-bridge.ts';

/**
 * How far ahead of its reader a Node.js handler writes.
 *
 * workerd's `ServerResponse` answers true to every `write`, so a handler that sends a file as fast
 * as storage reads it had all of the file in the isolate for a client that reads slowly. Node.js's
 * answers false once the client is behind and emits `drain` once it has caught up, which is what
 * `pipe`, `pipeline` and Next.js's own pipes go by.
 */

const CHUNK_BYTES = 65_536;
/** 4 MB in all: far more than may wait for a reader. */
const CHUNKS = 64;
/** What may wait, in chunks, and what a source and a writer hold of their own besides. */
const WAITING_AT_MOST = 4;

/** Chunk `index` of the file, of bytes no other has: one lost, or out of place, shows. */
function chunk(index: number): Buffer {
  return Buffer.alloc(CHUNK_BYTES, index);
}

const FILE = Buffer.concat(Array.from({ length: CHUNKS }, (_, index) => chunk(index)));

/** The file as storage reads it, and how many chunks of it were asked for. */
class Source extends Readable {
  asked = 0;

  constructor() {
    super({ highWaterMark: CHUNK_BYTES });
  }

  override _read(): void {
    this.push(this.asked < CHUNKS ? chunk(this.asked) : null);
    this.asked += 1;
  }
}

type Send = (file: Source, res: ServerResponse) => Promise<unknown>;

const sendAndDrain: Send = async (file, res) => {
  for await (const piece of file) {
    if (!res.write(piece)) {
      await once(res, 'drain');
    }
  }
  res.end();
};

/** The ways a handler sends a file at the pace it is read at. */
const SENDS: readonly (readonly [name: string, send: Send])[] = [
  ['`write` and `drain`', sendAndDrain],
  [
    "each write's callback",
    async (file, res) => {
      for await (const piece of file) {
        await new Promise<void>((resolve, reject) => {
          res.write(piece, (error) => {
            if (error) reject(error);
            else resolve();
          });
        });
      }
      res.end();
    },
  ],
  ['`pipe`', (file, res) => once(file.pipe(res), 'close')],
  ['`pipeline`', (file, res) => pipeline(file, res)],
  [
    '`Writable.toWeb`',
    async (file, res) => {
      const read = Readable.toWeb(file) as ReadableStream<Uint8Array>;
      await read.pipeTo(Writable.toWeb(res) as WritableStream<Uint8Array>);
    },
  ],
  [
    "Next.js's pipe of a web stream",
    async (file, res) => {
      await pipeToNodeResponse(Readable.toWeb(file) as ReadableStream<Uint8Array>, res);
    },
  ],
  [
    "Next.js's pipe of a Node.js stream",
    async (file, res) => {
      await pipeNodeReadableToNodeResponse(file, res);
    },
  ],
];

interface Answered {
  readonly response: Response;
  readonly body: ReadableStream<Uint8Array>;
  /** What the handler left with `waitUntil`. */
  readonly kept: Promise<unknown>[];
}

async function answered(handler: NodeHandler, init: RequestInit = {}): Promise<Answered> {
  const kept: Promise<unknown>[] = [];
  const response = await invokeNodeHandler({
    handler,
    request: new Request('https://app.test/file', init),
    requestMeta: {},
    waitUntil: (work) => {
      kept.push(work);
    },
  });
  return { response, body: response.body ?? new ReadableStream(), kept };
}

/** Sends the file by `send`. */
async function sent(send: Send, init?: RequestInit): Promise<Answered & { file: Source }> {
  const file = new Source();
  const answer = await answered(async (_req, res) => {
    await send(file, res);
  }, init);
  return { ...answer, file };
}

async function bytes(body: ReadableStream<Uint8Array>): Promise<Buffer> {
  return Buffer.from(await new Response(body).arrayBuffer());
}

/** Writes until it is asked to wait, which it is long before the whole file. */
function fill(res: ServerResponse): void {
  for (let index = 0; index < CHUNKS; index += 1) {
    if (!res.write(chunk(index))) {
      return;
    }
  }
  throw new Error('The writer was never asked to wait');
}

describe('an answer written faster than it is read', () => {
  beforeEach(() => {
    vi.spyOn(console, 'error').mockImplementation(() => {
      // The bridge logs the writer whose reader left, where that fails it.
    });
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it.each(SENDS)('waits for its reader, and arrives whole: %s', async (_name, send) => {
    const { body, file } = await sent(send);
    await delay(20);
    const unread = file.asked;
    const read = await bytes(body);

    expect(unread).toBeGreaterThan(1);
    expect(unread).toBeLessThanOrEqual(WAITING_AT_MOST);
    expect(read.equals(FILE)).toBe(true);
  });

  it.each(SENDS)('is let go of by a reader that leaves meanwhile: %s', async (_name, send) => {
    const { body, file, kept } = await sent(send, { method: 'POST' });
    await delay(20);
    await body.cancel(new Error('the client left'));
    // A change is kept past its answer: a writer still waiting would never let go of it.
    await Promise.all(kept);

    expect(kept).toHaveLength(1);
    expect(file.asked).toBeLessThanOrEqual(WAITING_AT_MOST);
  });

  it('arrives whole from a response that was given another prototype', async () => {
    const { body } = await sent((file, res) => {
      Object.setPrototypeOf(res, Object.create(ServerResponse.prototype) as ServerResponse);
      return pipeline(file, res);
    });
    const read = await bytes(body);

    expect(read.equals(FILE)).toBe(true);
  });

  it('arrives whole from a handler that takes no notice', async () => {
    const { body } = await answered((_req, res) => {
      for (let index = 0; index < CHUNKS; index += 1) {
        res.write(chunk(index));
      }
      res.end();
      return Promise.resolve();
    });
    const read = await bytes(body);

    expect(read.equals(FILE)).toBe(true);
  });

  it('is written at the pace of the half that is read, of a body read in two', async () => {
    const { body, file } = await sent(sendAndDrain);
    const [read, left] = body.tee();
    const first = await bytes(read);
    const asked = file.asked;
    const second = await bytes(left);

    expect(first.equals(FILE)).toBe(true);
    expect(asked).toBeGreaterThan(CHUNKS);
    expect(second.equals(FILE)).toBe(true);
  });

  it('is written for the half that stays, of a body whose other half is let go of', async () => {
    const { body } = await sent(sendAndDrain);
    const [read, left] = body.tee();
    await left.cancel();
    const whole = await bytes(read);

    expect(whole.equals(FILE)).toBe(true);
  });

  it.each([
    ['empty', undefined, ''],
    ['past the length it states', CHUNKS * CHUNK_BYTES, 'more'],
  ])('is not held up by a chunk that sends nothing: %s', async (_name, length, nothing) => {
    const { body } = await answered(async (_req, res) => {
      if (length !== undefined) {
        res.setHeader('content-length', length);
      }
      await pipeline(new Source(), res, { end: false });
      // By now the half that is read waits for more, which it has asked for.
      await delay(5);
      if (!res.write(nothing)) {
        await once(res, 'drain');
      }
      res.end();
    });
    const [half] = body.tee();
    const read = await bytes(half);

    expect(read.equals(FILE)).toBe(true);
  });

  it('is written for a read of more than may wait', async () => {
    const { body } = await sent(sendAndDrain);
    const least = 1_000_000;
    // `min` is newer than the DOM's types.
    const options = { min: least } as unknown as undefined;
    const reader = body.getReader({ mode: 'byob' });
    const { value } = await reader.read(new Uint8Array(2 * least), options);

    expect(value?.byteLength).toBeGreaterThanOrEqual(least);

    await reader.cancel();
  });
});

describe('what a writer is told', () => {
  it('is true, and no `drain`, for as long as little of the answer waits', async () => {
    const told: unknown[] = [];
    const { body } = await answered(async (_req, res) => {
      res.once('drain', () => {
        told.push('drain');
      });
      for (let index = 0; index < 3; index += 1) {
        told.push(res.write('a line\n'), res.writableNeedDrain);
        await delay(1);
      }
      res.end();
    });
    await delay(5);
    const read = await bytes(body);

    expect(read.toString()).toBe('a line\n'.repeat(3));
    expect(told).toStrictEqual([true, false, true, false, true, false]);
  });

  it('is false from as much as the response says may wait', async () => {
    const told: unknown[] = [];
    await answered((_req, res) => {
      const mark = res.writableHighWaterMark;
      told.push(mark, res.write(Buffer.alloc(mark - 1)), res.write('.'));
      res.end();
      return Promise.resolve();
    });

    expect(told).toStrictEqual([65_536, true, false]);
  });

  it('is false until its reader has caught up, by `writableNeedDrain` too', async () => {
    const told: boolean[] = [];
    const { body } = await answered(async (_req, res) => {
      fill(res);
      told.push(res.writableNeedDrain);
      await once(res, 'drain');
      told.push(res.writableNeedDrain);
      fill(res);
      res.end();
      told.push(res.writableNeedDrain);
    });
    await delay(5);
    const unread = [...told];
    await bytes(body);

    expect(unread).toStrictEqual([true]);
    expect(told).toStrictEqual([true, false, false]);
  });

  it('comes in the context it wrote in, as from Node.js', async () => {
    const store = new AsyncLocalStorage<string>();
    const told: unknown[] = [];
    const { body } = await answered((_req, res) => {
      return store.run('the writer', async () => {
        fill(res);
        res.write('last', () => {
          told.push(store.getStore());
        });
        await new Promise<void>((resolve) => {
          res.once('drain', () => {
            told.push(store.getStore());
            resolve();
          });
        });
        res.end();
      });
    });
    await delay(5);
    await store.run('the reader', () => bytes(body));

    expect(told).toStrictEqual(['the writer', 'the writer']);
  });

  it('is false, and an error, once its reader has left', async () => {
    const code = Promise.withResolvers<string | undefined>();
    const later = Promise.withResolvers<boolean>();
    const { body } = await answered(async (_req, res) => {
      fill(res);
      res.write('waiting', (error: NodeJS.ErrnoException | null | undefined) => {
        code.resolve(error?.code);
      });
      await once(res, 'close');
      later.resolve(res.write('late'));
    });
    await delay(5);
    await body.cancel();

    await expect(code.promise).resolves.toBe('ERR_STREAM_DESTROYED');
    await expect(later.promise).resolves.toBe(false);
  });

  it('is an error for what an answer cannot be written with', async () => {
    const codes: (string | undefined)[] = [];
    const { response } = await answered((_req, res) => {
      res.write('a');
      for (const wrong of [null, 7, {}]) {
        try {
          res.write(wrong);
        } catch (error) {
          codes.push((error as NodeJS.ErrnoException).code);
        }
      }
      res.end('b');
      return Promise.resolve();
    });

    await expect(response.text()).resolves.toBe('ab');
    expect(codes).toStrictEqual([
      'ERR_STREAM_NULL_VALUES',
      'ERR_INVALID_ARG_TYPE',
      'ERR_INVALID_ARG_TYPE',
    ]);
  });
});

describe('the bytes of an answer', () => {
  it('leave with its headers at the first write, and then each as it is written', async () => {
    const go = Promise.withResolvers<undefined>();
    const { response, body } = await answered(async (_req, res) => {
      res.setHeader('x-page', '1');
      res.write('<html>');
      await go.promise;
      res.write('<body>');
      await delay(5);
      res.end('</html>');
    });
    const reader = body.getReader();
    const next = async (): Promise<string | undefined> => {
      const { value } = await reader.read();
      return value && new TextDecoder().decode(value);
    };
    const first = await next();
    const second = next();
    go.resolve(undefined);

    expect(response.headers.get('x-page')).toBe('1');
    expect(first).toBe('<html>');
    await expect(second).resolves.toBe('<body>');
    await expect(next()).resolves.toBe('</html>');
    await expect(next()).resolves.toBeUndefined();
  });

  it('are paced after headers that were sent alone', async () => {
    const { body, file } = await sent(async (source, res) => {
      res.flushHeaders();
      await delay(5);
      await sendAndDrain(source, res);
    });
    await delay(20);
    const unread = file.asked;
    const read = await bytes(body);

    expect(unread).toBeLessThanOrEqual(WAITING_AT_MOST);
    expect(read.equals(FILE)).toBe(true);
  });

  it('are those a buffer had when it was written, in the encoding it was given', async () => {
    const { body } = await answered(async (_req, res) => {
      const reused = Buffer.from('one ');
      res.write(reused);
      reused.fill('x');
      await delay(1);
      res.write('dHdvIA==', 'base64');
      res.write('');
      res.write('7468726565', 'hex');
      res.write('é', 'latin1');
      res.end('é');
    });
    const read = await bytes(body);

    expect(read.toString('latin1')).toBe('one two threeéÃ©');
  });

  it('pass once through a handler that wraps `write` and `end` to see them', async () => {
    const seen: unknown[] = [];
    const { response } = await answered(async (_req, res) => {
      const write = res.write.bind(res);
      const end = res.end.bind(res);
      res.write = (piece: unknown) => {
        seen.push(piece);
        return write(piece);
      };
      res.end = (piece?: unknown) => {
        seen.push(piece);
        return end(piece);
      };
      res.write('a');
      await delay(1);
      res.end('b');
    });

    await expect(response.text()).resolves.toBe('ab');
    expect(seen).toStrictEqual(['a', 'b']);
  });

  it.each([
    ['all of it', FILE.byteLength],
    ['a part of it', 100_000],
    ['none of it', 0],
  ])('are as many as it states, and its writer gets to the end: %s', async (_name, length) => {
    const finished = Promise.withResolvers<undefined>();
    const { body } = await sent(async (file, res) => {
      res.writeHead(200, { 'content-length': length });
      await sendAndDrain(file, res);
      finished.resolve(undefined);
    });
    const read = await bytes(body);
    await finished.promise;

    expect(read.equals(FILE.subarray(0, length))).toBe(true);
  });

  it('are held to what it states where the handler asks for that', async () => {
    const codes: (string | undefined)[] = [];
    const { response } = await answered((_req, res) => {
      res.strictContentLength = true;
      res.setHeader('content-length', 5);
      res.write('hello');
      try {
        res.write('!');
      } catch (error) {
        codes.push((error as NodeJS.ErrnoException).code);
      }
      res.end();
      return Promise.resolve();
    });

    await expect(response.text()).resolves.toBe('hello');
    expect(codes).toStrictEqual(['ERR_HTTP_CONTENT_LENGTH_MISMATCH']);
  });

  it.each([
    ['HEAD', 200],
    ['GET', 204],
    ['GET', 304],
  ])('are waited for by nobody where it has none: %s, %i', async (method, status) => {
    const finished = Promise.withResolvers<undefined>();
    const { response } = await sent(
      async (file, res) => {
        res.statusCode = status;
        await sendAndDrain(file, res);
        finished.resolve(undefined);
      },
      { method },
    );
    await finished.promise;

    expect(response.status).toBe(status);
    expect(response.body).toBeNull();
  });
});

/** What an answer's end waits for, how often it was asked for, and what settles it. */
interface Held {
  readonly landed: () => Promise<void>;
  readonly land: () => void;
  readonly asked: () => number;
}

function held(): Held {
  const { promise, resolve } = Promise.withResolvers<undefined>();
  const calls = { made: 0 };
  return {
    landed: async () => {
      calls.made += 1;
      await promise;
    },
    land: () => {
      resolve(undefined);
    },
    asked: () => calls.made,
  };
}

/** Whether `read` ends within a while. */
async function ends(read: Promise<{ done: boolean }>): Promise<boolean> {
  const first = await Promise.race([read, delay(20, { done: false })]);
  return first.done;
}

/** For the cache writes of its request (`withWritesLanded`). */
describe('an answer whose end waits', () => {
  it('gives its bytes as they are written, and ends once that has settled', async () => {
    const { landed, land } = held();
    const { body } = await answered(async (_req, res) => {
      res.write('some');
      await delay(1);
      res.end(' more');
    });

    expect(endAfter(body, landed)).toBe(true);

    const reader = body.getReader();

    expect(new TextDecoder().decode((await reader.read()).value)).toBe('some');
    expect(new TextDecoder().decode((await reader.read()).value)).toBe(' more');

    const end = reader.read();

    await expect(ends(end)).resolves.toBe(false);

    land();

    await expect(end).resolves.toMatchObject({ done: true });
  });

  it('is not made to wait before its reader has come to it', async () => {
    const { landed, land, asked } = held();
    const { body } = await answered(async (_req, res) => {
      res.flushHeaders();
      await delay(1);
      res.end(FILE);
    });
    endAfter(body, landed);
    const reader = body.getReader();
    let { done, value } = await reader.read();
    await delay(10);

    expect(asked()).toBe(0);

    land();
    let read = 0;
    while (!done) {
      read += value?.byteLength ?? 0;
      ({ done, value } = await reader.read());
    }

    expect(read).toBe(FILE.byteLength);
    expect(asked()).toBe(1);
  });

  it.each<[string, (body: ReadableStream<Uint8Array>) => Promise<number | undefined>]>([
    [
      'a read of more than is left',
      async (body) => {
        const reader = body.getReader({ mode: 'byob' });
        const { value } = await reader.read(new Uint8Array(500), { min: 400 });
        return value?.byteLength;
      },
    ],
    [
      'one half of a body read in two',
      async (body) => {
        const [half] = body.tee();
        const read = await bytes(half);
        return read.byteLength;
      },
    ],
  ])('ends for %s', async (_name, read) => {
    const { landed, land, asked } = held();
    const { body } = await answered(async (_req, res) => {
      res.write(new Uint8Array(100));
      await delay(5);
      res.end();
    });
    endAfter(body, landed);
    land();

    await expect(read(body)).resolves.toBe(100);
    expect(asked()).toBe(1);
  });

  it('is let go of by a reader that leaves while it waits', async () => {
    const { landed, land, asked } = held();
    const { body } = await answered(async (_req, res) => {
      res.write('some');
      await delay(1);
      res.end();
    });
    endAfter(body, landed);
    const reader = body.getReader();
    await reader.read();
    const end = reader.read();
    await delay(10);

    expect(asked()).toBe(1);

    await reader.cancel();
    land();

    await expect(end).resolves.toMatchObject({ done: true });
  });

  it('has nothing left to hold once it was ended', async () => {
    const { landed } = held();
    const { body } = await answered((_req, res) => {
      res.write('some');
      res.end();
      return Promise.resolve();
    });

    expect(endAfter(body, landed)).toBe(false);
    await expect(new Response(body).text()).resolves.toBe('some');
  });
});

describe('an answer given up before its end', () => {
  beforeEach(() => {
    vi.spyOn(console, 'error').mockImplementation(() => {
      // The bridge logs the handler that failed.
    });
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('breaks off with what failed its handler', async () => {
    const failure = new Error('storage failed');
    const { response } = await answered(async (_req, res) => {
      res.write('some');
      await delay(1);
      throw failure;
    });

    await expect(response.text()).rejects.toBe(failure);
  });

  it('is not made whole by a listener of its error that ends it', async () => {
    const failure = new Error('storage failed');
    const { response } = await answered(async (_req, res) => {
      res.once('error', () => res.end());
      res.write('some');
      await delay(1);
      res.destroy(failure);
    });

    await expect(response.text()).rejects.toBe(failure);
  });

  it('is not made whole by an end that comes after, handed over or not', async () => {
    const { response } = await answered((_req, res) => {
      res.write('some');
      res.destroy();
      res.end('more');
      return Promise.resolve();
    });

    await expect(response.text()).rejects.toThrow('Premature close');
  });

  it('is whole where it was ended first', async () => {
    const { response } = await answered(async (_req, res) => {
      res.write('some');
      await delay(1);
      res.end(' more');
      res.destroy(new Error('too late'));
    });

    await expect(response.text()).resolves.toBe('some more');
  });
});
