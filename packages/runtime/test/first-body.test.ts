import { afterEach, describe, expect, it, vi } from 'vitest';

import { FirstBody, FirstBodyFullError } from '../src/cache/first-body.ts';

vi.mock(import('@stayingupwind/core/cache'), async (original) => {
  const cache = await original();
  return { ...cache, MAX_PACK_BYTES: 16 };
});

function bytes(...chunks: Uint8Array[]) {
  return new ReadableStream<Uint8Array>({
    start(controller) {
      for (const chunk of chunks) controller.enqueue(chunk);
      controller.close();
    },
  });
}

describe('first GET body storage across requests', () => {
  const reads: FirstBody[] = [];

  function reader() {
    const read = new FirstBody();
    reads.push(read);
    return read;
  }

  function take(...sizes: number[]) {
    const chunks = sizes.map((size) => new Uint8Array(size));
    return reader().read(bytes(...chunks), 16);
  }

  afterEach(() => {
    for (const read of reads) read.release();
    reads.length = 0;
  });

  it('owns only the bytes received even when a small view keeps a large allocation alive', async () => {
    const source = new Uint8Array(8192).fill(7);
    const single = await reader().read(bytes(source.subarray(10, 20)), 16);
    source.fill(0);
    expect(single?.buffer.byteLength).toBe(10);
    expect(single).toStrictEqual(new Uint8Array(10).fill(7));
    await expect(take(6)).resolves.toHaveLength(6);
  });

  it('returns spare capacity after coalescing small chunks, including empty ones', async () => {
    const body = await reader().read(
      bytes(Uint8Array.of(1, 2, 3), new Uint8Array(), Uint8Array.of(4)),
      16,
    );
    expect(body).toStrictEqual(Uint8Array.of(1, 2, 3, 4));
    expect(body?.buffer.byteLength).toBe(4);
    await expect(take(8, 4)).resolves.toHaveLength(12);
    await expect(take(1)).rejects.toThrow(FirstBodyFullError);
    await expect(take()).resolves.toHaveLength(0);
  });

  it('counts in-progress allocations and releases only the failing read on cancellation', async () => {
    const held = reader();
    await held.read(bytes(new Uint8Array(10)), 16);
    const over = reader();
    const cancelled = vi.fn();
    const request = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(new Uint8Array(4));
        controller.enqueue(new Uint8Array(3));
      },
      cancel: cancelled,
    });
    await expect(over.read(request, 16)).rejects.toThrow(FirstBodyFullError);
    expect(cancelled).toHaveBeenCalledTimes(1);
    over.release();
    over.release();
    await expect(take(7)).rejects.toThrow(FirstBodyFullError);
    await expect(take(6)).resolves.toHaveLength(6);
    held.release();
    await expect(take(10)).resolves.toHaveLength(10);
  });

  it('keeps the individual response limit even with spare capacity', async () => {
    const cancelled = vi.fn();
    const source = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(Uint8Array.of(1, 2, 3));
        controller.enqueue(Uint8Array.of(4));
      },
      cancel: cancelled,
    });
    await expect(reader().read(source, 3)).resolves.toBeUndefined();
    expect(cancelled).toHaveBeenCalledTimes(1);
  });
});
