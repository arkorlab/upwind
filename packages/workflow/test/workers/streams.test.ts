import { equalBytes } from '@stayingupwind/core/util';
import { runInDurableObject } from 'cloudflare:test';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { MAX_STREAMS_PER_RUN, WITHOUT_RUN_RETENTION_MS } from '../../src/limits.ts';
import { DAY_MS } from '../../src/time.ts';
import {
  bytes,
  createRun,
  deployed,
  nextRunId,
  passTime,
  stopClock,
  runAlarm,
  runObject,
  tablesOf,
  untilDeleted,
  world,
  write,
} from './helpers.ts';

function textOf(chunks: readonly Uint8Array[]): string[] {
  return chunks.map((chunk) => new TextDecoder().decode(chunk));
}

/**
 * All a reader is handed until the stream is over, as one text: a stream that crosses a binding keeps
 * its bytes and their order, and not where one chunk ended and the next began. The SDK writes a
 * length before each of its own.
 */
async function readAll(runId: string, name: string, startIndex?: number): Promise<string> {
  return new Response(await world.streams.get(runId, name, startIndex)).text();
}

/** Bytes that differ from one place to the next, so that a part out of its order shows. */
function pattern(length: number): Uint8Array {
  return Uint8Array.from({ length }, (_, index) => (index * 31 + Math.trunc(index / 256)) % 256);
}

/** Vitest walks a typed array as millions of properties, past the test timeout for these writes. */
function expectBytes(actual: Uint8Array, expected: Uint8Array): void {
  expect(actual).toBeInstanceOf(Uint8Array);
  expect(actual).toHaveLength(expected.length);
  expect(equalBytes(actual, expected)).toBe(true);
}

/** How many rows the run's streams take, each of which is paid for as it is written. */
function rowsOf(runId: string): Promise<number> {
  return runInDurableObject(runObject(runId), (_instance, state) => {
    return state.storage.sql
      .exec<{ count: number }>('SELECT count(*) AS count FROM stream_chunks')
      .one().count;
  });
}

describe('a run’s stream', () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it('is read in the order it was written, from where a reader asks', async () => {
    const runId = await createRun(await deployed());
    await world.streams.write(runId, 'out', 'a');
    await world.streams.writeMulti?.(runId, 'out', [bytes('b'), bytes('c')]);
    await world.streams.close(runId, 'out');

    await expect(world.streams.getInfo(runId, 'out')).resolves.toStrictEqual({
      tailIndex: 2,
      done: true,
    });
    await expect(readAll(runId, 'out')).resolves.toBe('abc');
    await expect(readAll(runId, 'out', 1)).resolves.toBe('bc');
    await expect(readAll(runId, 'out', 3)).resolves.toBe('');
    // Counted back from the end, as it was when the reader asked.
    await expect(readAll(runId, 'out', -1)).resolves.toBe('c');
    await expect(readAll(runId, 'out', -9)).resolves.toBe('abc');
  });

  it('hands a reader that waits what is written next, until it is closed', async () => {
    const runId = await createRun(await deployed());
    const reader = (await world.streams.get(runId, 'out')).getReader();
    const first = reader.read();
    await world.streams.write(runId, 'out', 'late');

    await expect(first).resolves.toStrictEqual({ done: false, value: bytes('late') });

    const end = reader.read();
    await world.streams.close(runId, 'out');

    await expect(end).resolves.toMatchObject({ done: true });
  });

  it('is over once: what is written after its end is dropped', async () => {
    const runId = await createRun(await deployed());
    await world.streams.write(runId, 'out', 'a');
    await world.streams.close(runId, 'out');
    await world.streams.close(runId, 'out');
    await world.streams.write(runId, 'out', 'b');

    await expect(readAll(runId, 'out')).resolves.toBe('a');
  });

  it('counts no chunk that holds nothing, which a reader could not count either', async () => {
    const runId = await createRun(await deployed());
    await world.streams.writeMulti?.(runId, 'out', ['', 'a', new Uint8Array(0), 'b']);
    await world.streams.close(runId, 'out');

    await expect(world.streams.getInfo(runId, 'out')).resolves.toStrictEqual({
      tailIndex: 1,
      done: true,
    });

    const { data } = await world.streams.getChunks(runId, 'out');

    expect(data.map(({ index }) => index)).toStrictEqual([0, 1]);
  });

  it('keeps a chunk larger than a row, or than a call, whole', async () => {
    const runId = await createRun(await deployed());
    const large = pattern(1_500_000);
    const chunks = Array.from({ length: 7 }, () => large);
    await world.streams.writeMulti?.(runId, 'out', chunks);
    await world.streams.write(runId, 'out', 'end');
    await world.streams.close(runId, 'out');

    await expect(world.streams.getInfo(runId, 'out')).resolves.toStrictEqual({
      tailIndex: 7,
      done: true,
    });

    const last = await world.streams.getChunks(runId, 'out', { cursor: '6' });

    expect(last.data.map(({ index }) => index)).toStrictEqual([6, 7]);

    expectBytes(last.data[0]!.data, large);

    const read = await new Response(await world.streams.get(runId, 'out', 6)).bytes();

    expect(read).toHaveLength(large.length + 3);

    expectBytes(read.subarray(0, large.length), large);
  });

  it('keeps in one row what one write brought, each chunk under an index of its own', async () => {
    const runId = await createRun(await deployed());
    const words = ['one ', 'two ', 'three ', 'four ', 'five ', 'six '];
    await world.streams.writeMulti?.(runId, 'out', words.slice(0, 5));
    await world.streams.write(runId, 'out', words[5] ?? '');
    await world.streams.close(runId, 'out');

    await expect(rowsOf(runId)).resolves.toBe(2);
    await expect(world.streams.getInfo(runId, 'out')).resolves.toStrictEqual({
      tailIndex: 5,
      done: true,
    });

    for (const from of [0, 1, 2, 3, 4, 5, 6]) {
      const rest = words.slice(from);

      await expect(readAll(runId, 'out', from)).resolves.toBe(rest.join(''));

      const page = await world.streams.getChunks(runId, 'out', { limit: 2, cursor: String(from) });

      expect(textOf(page.data.map(({ data }) => data))).toStrictEqual(rest.slice(0, 2));
      expect(page.data.map(({ index }) => index)).toStrictEqual(
        [from, from + 1].slice(0, rest.length),
      );
      expect(page.hasMore).toBe(rest.length > 2);
    }
  });

  it('starts another row where a write is more than one holds', async () => {
    const runId = await createRun(await deployed());
    const [half, large] = [pattern(500_000), pattern(1_500_000)];
    // `ab` and a half in a row, a half that no longer fits in the next, one past a row in two, `z`.
    const chunks = [bytes('a'), bytes('b'), half, half, large, bytes('z')];
    await world.streams.writeMulti?.(runId, 'out', chunks);
    await world.streams.close(runId, 'out');

    await expect(rowsOf(runId)).resolves.toBe(5);

    const { data } = await world.streams.getChunks(runId, 'out');

    expect(data).toStrictEqual(
      chunks.map((_, index) => ({ index, data: expect.any(Uint8Array) as Uint8Array })),
    );

    for (const [from, chunk] of chunks.entries()) {
      expectBytes(data[from]!.data, chunk);

      const read = await new Response(await world.streams.get(runId, 'out', from)).bytes();

      expectBytes(read, await new Blob(chunks.slice(from)).bytes());
    }
  });

  it('is paged through, a page held to a size as well as a number', async () => {
    const runId = await createRun(await deployed());
    await world.streams.writeMulti?.(runId, 'out', ['a', 'b', 'c']);
    const first = await world.streams.getChunks(runId, 'out', { limit: 2 });

    expect(textOf(first.data.map(({ data }) => data))).toStrictEqual(['a', 'b']);
    expect(first).toMatchObject({ done: false, hasMore: true });

    const second = await world.streams.getChunks(runId, 'out', { cursor: first.cursor ?? '' });

    expect(textOf(second.data.map(({ data }) => data))).toStrictEqual(['c']);
    expect(second).toMatchObject({ done: false, hasMore: false });
    await expect(world.streams.getChunks(runId, 'out', { cursor: 'x' })).rejects.toMatchObject({
      status: 400,
    });
  });

  it('is listed among the run’s, one that ended with nothing in it too', async () => {
    const runId = await createRun(await deployed());
    await world.streams.write(runId, 'b', '1');
    await world.streams.write(runId, 'a', '1');
    await world.streams.close(runId, 'c');

    await expect(world.streams.list(runId)).resolves.toStrictEqual(['a', 'b', 'c']);
  });

  it('may be written before its run is, and is there once the run is', async () => {
    const deployment = await deployed();
    const runId = nextRunId();
    await world.streams.write(runId, 'in', 'first');
    await createRun(deployment, runId);
    await world.streams.close(runId, 'in');

    await expect(readAll(runId, 'in')).resolves.toBe('first');
  });

  it('is kept a day where its run never comes', async () => {
    stopClock();
    const runId = nextRunId();
    await world.streams.write(runId, 'in', 'first');
    passTime(WITHOUT_RUN_RETENTION_MS);
    await runAlarm(runId);

    await expect(tablesOf(runId)).resolves.toStrictEqual([]);
  });

  it('lets a reader go that stopped reading, and one whose run is deleted', async () => {
    stopClock();
    const runId = await createRun(await deployed());
    const gone = (await world.streams.get(runId, 'out')).getReader();
    const waited = gone.read();
    await gone.cancel();

    await expect(waited).rejects.toThrow('cancelled');

    const left = (await world.streams.get(runId, 'out')).getReader();
    const end = left.read();
    await write(runId, { eventType: 'run_cancelled' });
    passTime(31 * DAY_MS);
    await untilDeleted(runId);

    await expect(end).resolves.toMatchObject({ done: true });
  });

  it('is refused a name that is empty or past its bound, and a write past what one may carry', async () => {
    const runId = await createRun(await deployed());

    await expect(world.streams.write(runId, '', 'a')).rejects.toMatchObject({ status: 400 });
    await expect(world.streams.write(runId, 'n'.repeat(1025), 'a')).rejects.toMatchObject({
      status: 400,
    });
    await expect(
      world.streams.write(runId, 'out', new Uint8Array(17_000_000)),
    ).rejects.toMatchObject({ status: 413 });
    await expect(world.streams.list(runId)).resolves.toStrictEqual([]);
  });

  it('is one of so many a run may hold', async () => {
    const runId = await createRun(await deployed());
    await runInDurableObject(runObject(runId), (_instance, state) => {
      state.storage.sql.exec(
        `INSERT INTO entities (name, json)
         WITH RECURSIVE streams (number) AS (
           SELECT 1 UNION ALL SELECT number + 1 FROM streams WHERE number < ?
         )
         SELECT 'stream:' || number, '{}' FROM streams`,
        MAX_STREAMS_PER_RUN,
      );
    });

    await expect(world.streams.write(runId, 'one more', 'a')).rejects.toMatchObject({
      code: 'STREAM_LIMIT',
    });
  });
});
