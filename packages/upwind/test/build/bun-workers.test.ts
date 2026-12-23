import { once } from 'node:events';
import { fileURLToPath } from 'node:url';
import { MessageChannel, SHARE_ENV } from 'node:worker_threads';

import { describe, expect, it, vi } from 'vitest';

import { disposeOnWorkerEnd, withResourcePreload } from '../../src/resources/bun-workers.ts';
import { localResourcesEntry, PRERENDER_WORKER_ENV } from '../../src/resources/entry-path.ts';

const env = { [PRERENDER_WORKER_ENV]: '' };

describe('local storage in Bun build workers', () => {
  it('leaves unrelated workers and the native target alone', () => {
    const native = { env: { ...env, UPWIND_BUILD_TARGET: 'node' } };
    const regular = { env: {}, preload: ['app.js'] };

    expect(withResourcePreload(native)).toBe(native);
    expect(withResourcePreload(regular)).toBe(regular);
    expect(withResourcePreload({ env: SHARE_ENV })).toStrictEqual({ env: SHARE_ENV });
    expect(withResourcePreload()).toBeUndefined();
  });

  it('preserves an existing preload, the environment and the caller’s options', () => {
    const entry = fileURLToPath(localResourcesEntry());
    const options = { env, stdout: true, preload: ['app.js'] };

    expect(withResourcePreload(options)).toStrictEqual({ ...options, preload: ['app.js', entry] });
    expect(options.preload).toStrictEqual(['app.js']);
    expect(withResourcePreload({ env, preload: 'app.js' })?.preload).toStrictEqual([
      'app.js',
      entry,
    ]);
    expect(withResourcePreload({ env })?.preload).toStrictEqual([entry]);
  });

  it('acknowledges shutdown only once, after disposal completes', async () => {
    const { port1, port2 } = new MessageChannel();
    const deferred = Promise.withResolvers<undefined>();
    const dispose = vi.fn(() => deferred.promise);
    try {
      disposeOnWorkerEnd(port1, dispose);
      const closed = once(port2, 'message');
      const send = vi.spyOn(port1, 'postMessage');
      port1.emit('message', 'close');
      port1.emit('message', 'close');

      expect(dispose).toHaveBeenCalledExactlyOnceWith();
      expect(send).not.toHaveBeenCalled();

      deferred.resolve(undefined);

      await expect(closed).resolves.toStrictEqual(['closed']);
      expect(send).toHaveBeenCalledExactlyOnceWith('closed');
    } finally {
      port1.close();
      port2.close();
    }
  });
});
