import { Hono } from 'hono';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { BODY_ROOM_BYTES, UNCOUNTED_BODY_BYTES, withBodyRoom } from '../src/gateway/body-room.ts';
import { inBodyRoom, readBody } from '../src/gateway/body.ts';

/** How long a claim lasts without its request renewing it (`CLAIM_LAPSE_MS`). */
const CLAIM_LAPSE_MS = 5000;
/** How long the writes here wait for room before they are refused. */
const WAIT_MS = 10_000;
const MINUTE_MS = 60_000;
/** The least a write's body may hold and still take room. */
const COUNTED = UNCOUNTED_BODY_BYTES + 1;

/** What a write refused for want of room comes to here. */
function refused(): string {
  return 'refused';
}

/** A write that records its name as it is made, and ends once `ended` settles, if given. */
function writing(made: string[], name: string, ended?: Promise<undefined>): () => Promise<string> {
  return async () => {
    made.push(name);
    await ended;
    return name;
  };
}

/** The room an isolate of the gateway reads the bodies of its writes in, one for them all. */
describe('the room for the bodies of writes', () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it('lets a write alone hold it, however long its body', async () => {
    vi.useFakeTimers();
    const made: string[] = [];

    const answer = await withBodyRoom(
      2 * BODY_ROOM_BYTES,
      WAIT_MS,
      writing(made, 'alone'),
      refused,
    );

    expect(answer).toBe('alone');
  });

  it('lets writes that do not fit together hold it in turn, in the order they asked', async () => {
    vi.useFakeTimers();
    const made: string[] = [];
    const first = Promise.withResolvers<undefined>();

    const writes = [
      withBodyRoom(BODY_ROOM_BYTES, WAIT_MS, writing(made, 'first', first.promise), refused),
      withBodyRoom(BODY_ROOM_BYTES, WAIT_MS, writing(made, 'second'), refused),
      // Room for it beside nothing but the first, and it waits behind the second all the same.
      withBodyRoom(COUNTED, WAIT_MS, writing(made, 'third'), refused),
    ];
    await vi.advanceTimersByTimeAsync(1000);
    const whileFirstHolds = [...made];
    first.resolve(undefined);
    await vi.advanceTimersByTimeAsync(1000);

    await expect(Promise.all(writes)).resolves.toStrictEqual(['first', 'second', 'third']);
    expect(whileFirstHolds).toStrictEqual(['first']);
    expect(made).toStrictEqual(['first', 'second', 'third']);
  });

  it('lets a write that fits beside those holding it in at once', async () => {
    vi.useFakeTimers();
    const made: string[] = [];
    const first = Promise.withResolvers<undefined>();

    const holding = withBodyRoom(
      BODY_ROOM_BYTES - COUNTED,
      WAIT_MS,
      writing(made, 'first', first.promise),
      refused,
    );
    const beside = await withBodyRoom(COUNTED, WAIT_MS, writing(made, 'beside'), refused);
    first.resolve(undefined);

    expect(beside).toBe('beside');
    await expect(holding).resolves.toBe('first');
  });

  /**
   * A write of a mebibyte or less takes no room at all: it is made at once, ahead of a write that
   * waits, beside one that holds all of it.
   */
  it('lets a write of a mebibyte or less in at once, ahead of one that waits', async () => {
    vi.useFakeTimers();
    const made: string[] = [];
    const first = Promise.withResolvers<undefined>();

    const holding = withBodyRoom(
      BODY_ROOM_BYTES,
      WAIT_MS,
      writing(made, 'first', first.promise),
      refused,
    );
    const waiting = withBodyRoom(BODY_ROOM_BYTES, WAIT_MS, writing(made, 'waiting'), refused);
    await vi.advanceTimersByTimeAsync(100);
    const small = withBodyRoom(UNCOUNTED_BODY_BYTES, WAIT_MS, writing(made, 'small'), refused);
    await vi.advanceTimersByTimeAsync(1000);
    const whileFirstHolds = [...made];
    first.resolve(undefined);
    await vi.advanceTimersByTimeAsync(1000);

    expect(whileFirstHolds).toStrictEqual(['first', 'small']);
    await expect(Promise.all([holding, waiting, small])).resolves.toStrictEqual([
      'first',
      'waiting',
      'small',
    ]);
  });

  /**
   * A write that waits past its wait is refused, unmade, and the one after it goes on: it holds
   * nothing it did not have, and is no longer first in line.
   */
  it('refuses a write given no room within its wait, and lets the next one in', async () => {
    vi.useFakeTimers();
    const made: string[] = [];
    const first = Promise.withResolvers<undefined>();

    const holding = withBodyRoom(
      BODY_ROOM_BYTES,
      2 * WAIT_MS,
      writing(made, 'first', first.promise),
      refused,
    );
    const waiting = withBodyRoom(BODY_ROOM_BYTES, WAIT_MS, writing(made, 'waiting'), refused);
    const after = withBodyRoom(COUNTED, 2 * WAIT_MS, writing(made, 'after'), refused);
    await vi.advanceTimersByTimeAsync(WAIT_MS - 1000);
    const beforeItsWaitEnds = [...made];
    await vi.advanceTimersByTimeAsync(2000);
    const answered = await waiting;
    first.resolve(undefined);
    await vi.advanceTimersByTimeAsync(1000);

    expect(beforeItsWaitEnds).toStrictEqual(['first']);
    expect(answered).toBe('refused');
    await expect(Promise.all([holding, after])).resolves.toStrictEqual(['first', 'after']);
    expect(made).toStrictEqual(['first', 'after']);
  });

  /** A write whose storage takes minutes still holds its room: its request renews its claim. */
  it('keeps the room of a write that holds it past what a claim lasts unrenewed', async () => {
    vi.useFakeTimers();
    const made: string[] = [];
    const slow = Promise.withResolvers<undefined>();
    const holding = withBodyRoom(
      BODY_ROOM_BYTES,
      WAIT_MS,
      writing(made, 'slow', slow.promise),
      refused,
    );
    await vi.advanceTimersByTimeAsync(2 * MINUTE_MS);

    const next = withBodyRoom(BODY_ROOM_BYTES, WAIT_MS, writing(made, 'next'), refused);
    await vi.advanceTimersByTimeAsync(1000);
    const whileSlowHolds = [...made];
    slow.resolve(undefined);
    await vi.advanceTimersByTimeAsync(1000);

    expect(whileSlowHolds).toStrictEqual(['slow']);
    await expect(Promise.all([holding, next])).resolves.toStrictEqual(['slow', 'next']);
  });

  /** The room goes back whatever the write came to: one that throws gives it back as it does. */
  it('takes back the room of a write that failed', async () => {
    vi.useFakeTimers();
    const made: string[] = [];

    const failing = withBodyRoom(
      BODY_ROOM_BYTES,
      WAIT_MS,
      () => Promise.reject(new Error('storage refused it')),
      refused,
    );

    await expect(failing).rejects.toThrow('storage refused it');

    const next = await withBodyRoom(BODY_ROOM_BYTES, WAIT_MS, writing(made, 'next'), refused);

    expect(next).toBe('next');
  });

  /**
   * A request the runtime cancelled while its write held room never comes back to give it back,
   * and its timers go with it: nothing renews its claim, which lapses rather than holding every
   * other deployment's writes for good.
   */
  it('takes back the room of a write whose request was cancelled as it held it', async () => {
    vi.useFakeTimers();
    void withBodyRoom(
      BODY_ROOM_BYTES,
      WAIT_MS,
      () => {
        return new Promise<string>(() => {
          // Never settles, as the write of a request cancelled under it does not.
        });
      },
      refused,
    ).catch(() => {
      // Nor fails: nothing of it is heard again.
    });
    // Its request cancelled: the timer that renewed its claim never fires again.
    vi.clearAllTimers();
    const made: string[] = [];

    const next = withBodyRoom(BODY_ROOM_BYTES, WAIT_MS, writing(made, 'next'), refused);
    await vi.advanceTimersByTimeAsync(CLAIM_LAPSE_MS - 1000);
    const beforeLapse = [...made];
    await vi.advanceTimersByTimeAsync(2000);

    expect(beforeLapse).toStrictEqual([]);
    await expect(next).resolves.toBe('next');
  });
});

const MIB = 1024 * 1024;
const NONE = new Uint8Array();

/** A body of `count` chunks, one every `everyMs`, that then ends: the first is there at once. */
function arriving(chunk: Uint8Array, count: number, everyMs: number): ReadableStream<Uint8Array> {
  let sent = 0;
  return new ReadableStream<Uint8Array>({
    async pull(controller) {
      if (sent === count) {
        controller.close();
        return;
      }
      if (sent > 0) {
        await new Promise((resolve) => {
          setTimeout(resolve, everyMs);
        });
      }
      sent += 1;
      controller.enqueue(chunk);
    },
  });
}

/** A write whose body says no length, and so takes the whole room; what it is told, and when. */
async function writeOf(body: ReadableStream<Uint8Array>) {
  const app = new Hono();
  const limit = 2 * BODY_ROOM_BYTES;
  app.put('/', (c) => {
    return inBodyRoom(c, limit, 'too large', async () => {
      const bytes = await readBody(c, limit, 'too large');
      return bytes instanceof Response ? bytes : c.text(`${String(bytes.byteLength)} bytes`);
    });
  });
  const began = Date.now();
  const response = await app.request('/', { method: 'PUT', body });
  const text = await response.text();
  return { status: response.status, text, after: Date.now() - began };
}

/** The room is taken for the whole of a body before any of it is there: a sender may never send it. */
describe('a body that holds the room another write waits for', () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it.each([
    { how: 'sends nothing', body: () => arriving(NONE, 1000, 100) },
    { how: 'comes a byte at a time', body: () => arriving(new Uint8Array(1), 1000, 100) },
    { how: 'stops after megabytes', body: () => arriving(new Uint8Array(8 * MIB), 2, MINUTE_MS) },
  ])('gives it up within seconds where it $how', async ({ body }) => {
    vi.useFakeTimers();
    const holding = writeOf(body());
    await vi.advanceTimersByTimeAsync(500);
    const waiting = writeOf(arriving(new Uint8Array(MIB), 2, 1));
    await vi.advanceTimersByTimeAsync(3000);

    await expect(waiting).resolves.toMatchObject({ status: 200, text: `${2 * MIB} bytes` });

    const givenUp = await holding;

    expect(givenUp.status).toBe(400);
    expect(givenUp.text).toContain('the body did not arrive whole');
  });

  it.each([
    { how: 'steadily', chunkMib: 1, count: 30, everyMs: 200 },
    { how: 'with a pause of a second now and then', chunkMib: 5, count: 6, everyMs: 1900 },
  ])('keeps it for as long as it comes $how', async ({ chunkMib, count, everyMs }) => {
    vi.useFakeTimers();
    const holding = writeOf(arriving(new Uint8Array(chunkMib * MIB), count, everyMs));
    await vi.advanceTimersByTimeAsync(500);
    const waiting = writeOf(arriving(new Uint8Array(MIB), 2, 1));
    await vi.advanceTimersByTimeAsync(WAIT_MS);

    await expect(holding).resolves.toMatchObject({ status: 200, text: `${30 * MIB} bytes` });
    await expect(waiting).resolves.toMatchObject({ status: 200 });
  });

  it('may take its time while none waits', async () => {
    vi.useFakeTimers();
    const slow = writeOf(arriving(new Uint8Array(1), 5, 5000));
    await vi.advanceTimersByTimeAsync(4 * 5000);

    await expect(slow).resolves.toMatchObject({ status: 200, text: '5 bytes', after: 20_000 });
  });
});
