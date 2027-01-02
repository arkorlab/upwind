import { describe, expect, it, vi } from 'vitest';

import { FirstBody, FirstBodyFullError } from '../../src/cache/first-body.ts';

function oneByte(): ReadableStream<Uint8Array> {
  return new ReadableStream({
    start(controller) {
      controller.enqueue(Uint8Array.of(7));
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
      for (const other of others) await other.read(oneByte(), 1);
      await expect(later.read(oneByte(), 1)).rejects.toThrow(FirstBodyFullError);
      vi.advanceTimersByTime(30_001);
      await expect(later.read(oneByte(), 1)).resolves.toStrictEqual(Uint8Array.of(7));
      finish.resolve(true);
      await expect(pending).rejects.toThrow(FirstBodyFullError);
    } finally {
      finish.resolve(true);
      for (const read of earlier) read.release();
      later.release();
      vi.useRealTimers();
    }
  });
});
