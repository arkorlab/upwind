import { MAX_PACK_BYTES } from '@stayingupwind/core/cache';
import { describe, expect, it, vi } from 'vitest';

import { FirstBody, FirstBodyFullError } from '../../src/cache/first-body.ts';

function chunk(length = 1): ReadableStream<Uint8Array> {
  return new ReadableStream({
    start(controller) {
      controller.enqueue(new Uint8Array(length).fill(7));
      controller.close();
    },
  });
}

describe('first GET body storage in a Worker', () => {
  it('reclaims dropped work without letting a late read claim its place back', async () => {
    const earlier = Array.from({ length: 256 }, () => new FirstBody());
    const later = new FirstBody();
    const finish = Promise.withResolvers<true>();
    const reading = Promise.withResolvers<true>();
    const paused = new ReadableStream<Uint8Array>(
      {
        start(controller) {
          controller.enqueue(Uint8Array.of(1));
        },
        async pull(controller) {
          reading.resolve(true);
          await finish.promise;
          controller.close();
        },
      },
      { highWaterMark: 0 },
    );
    vi.useFakeTimers({ toFake: ['performance'] });
    try {
      const [first, ...others] = earlier;
      if (first === undefined) throw new Error('missing first read');
      const pending = first.read(paused, 1);
      await reading.promise;
      for (const other of others) await other.read(chunk(), 1);
      await expect(later.read(chunk(), 1)).rejects.toThrow(FirstBodyFullError);
      vi.advanceTimersByTime(30_001);
      await expect(later.read(chunk(), 1)).resolves.toStrictEqual(Uint8Array.of(7));
      finish.resolve(true);
      await expect(pending).rejects.toThrow(FirstBodyFullError);
    } finally {
      finish.resolve(true);
      for (const read of earlier) read.release();
      later.release();
      vi.useRealTimers();
    }
  });

  it('keeps the bytes of a completed GET charged until its publication has settled', async () => {
    const publishing = new FirstBody();
    const later = new FirstBody();
    const size = MAX_PACK_BYTES / 2 + 1;
    vi.useFakeTimers({ toFake: ['performance'] });
    try {
      const kept = await publishing.read(chunk(size), size);
      vi.advanceTimersByTime(60_000);
      const readNext = async () => (await later.read(chunk(size), size))?.byteLength;
      await expect(readNext()).rejects.toThrow(FirstBodyFullError);
      expect(kept).toHaveLength(size);
      publishing.release();
      await expect(readNext()).resolves.toBe(size);
    } finally {
      publishing.release();
      later.release();
      vi.useRealTimers();
    }
  });
});
