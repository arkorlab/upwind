import { kvTagKey, tagIdFor } from '@stayingupwind/core/cache';
import { createId } from '@stayingupwind/core/util';
import { evictDurableObject, runInDurableObject } from 'cloudflare:test';
import { env } from 'cloudflare:workers';
import { describe, expect, it, vi } from 'vitest';

import { CacheScope } from '../src/scope/cache-scope.ts';
import { NO_HISTORY, NOTHING_PUBLISHED } from '../src/scope/history.ts';
import type { RecordCopyPurger } from '../src/scope/record-copy-purges.ts';
import { scopeStub } from '../src/scope/stub.ts';

const NOW = 1_800_000_000_000;

function watched(promise: Promise<unknown>) {
  const state = { settled: false };
  void promise
    .finally(() => {
      state.settled = true;
    })
    .catch(() => {
      // This observer also records rejection; the caller checks its outcome separately.
    });
  return state;
}

describe('a scope whose host records history', () => {
  it('recovers queued record purges through the alarm on a new scope instance', async () => {
    const scopeId = createId('dpl');
    const stub = scopeStub(env, scopeId);
    const entryId = createId('ent');
    const purge = vi.fn<RecordCopyPurger>(() => Promise.resolve());
    class PurgingScope extends CacheScope {
      static override readonly recordCopyPurgerOf = () => purge;
    }
    await runInDurableObject(stub, async (_instance, state) => {
      const scope = new PurgingScope(state, { ...env, ARKOR_TEST_HOOKS: '1' });
      await scope.seedScope(
        {
          scope: {
            scopeId,
            organizationId: 'owner',
            projectId: 'site',
            environmentId: 'production',
            deploymentId: scopeId,
            keySchemaVersion: 1,
            buildId: 'build',
          },
        },
        Date.now(),
      );
      await scope.testSettled();
      // The durable state after projection, immediately before attempting the hand-off.
      state.storage.sql.exec(
        'INSERT INTO record_copy_interests (entry_id, revision, expires_at, obsolete) VALUES (?, 3, ?, 1)',
        entryId,
        Date.now() + 30 * 60_000,
      );
      let armed: number | null = null;
      purge.mockImplementationOnce(async () => {
        armed = await state.storage.getAlarm();
        throw new Error('purge interrupted');
      });
      await scope.alarm();

      expect(purge).toHaveBeenCalledTimes(1);
      expect(armed).toBeGreaterThan(0);
      expect(armed).toBeLessThanOrEqual(Date.now() + 5 * 60_000);
    });
    await evictDurableObject(stub);
    await runInDurableObject(stub, async (_instance, state) => {
      const scope = new PurgingScope(state, env);
      await scope.alarm();

      expect(purge).toHaveBeenCalledTimes(2);
      expect(purge).toHaveBeenLastCalledWith(scopeId, [{ entryId, revision: 3 }], 'owner');
      expect(
        state.storage.sql.exec('SELECT revision FROM record_copy_interests').toArray(),
      ).toStrictEqual([]);
    });
  });

  it('acknowledges a later invalidation after KV publication while prior history still runs', async () => {
    const scopeId = createId('dpl');
    await runInDurableObject(scopeStub(env, scopeId), async (_instance, state) => {
      const publish = vi.fn(() => Promise.resolve(NOTHING_PUBLISHED));
      const history = { ...NO_HISTORY, publish };
      class RecordingScope extends CacheScope {
        static override readonly historyOf = () => history;
      }
      const scope = new RecordingScope(state, { ...env, ARKOR_TEST_HOOKS: '1' });
      await scope.seedScope(
        {
          scope: {
            scopeId,
            organizationId: 'owner',
            projectId: 'site',
            environmentId: 'production',
            deploymentId: scopeId,
            keySchemaVersion: 1,
            buildId: 'build',
          },
        },
        NOW,
      );
      await scope.testSettled();
      publish.mockClear();

      const releaseHistory = Promise.withResolvers<undefined>();
      const historyStarted = Promise.withResolvers<undefined>();
      publish.mockImplementationOnce(async () => {
        historyStarted.resolve(undefined);
        await releaseHistory.promise;
        return NOTHING_PUBLISHED;
      });

      try {
        await scope.invalidate({ tags: [{ value: 'first' }], cause: { source: 'control' } }, NOW);
        await historyStarted.promise;
        await scope.invalidate(
          { tags: [{ value: 'next' }], cause: { source: 'control' } },
          NOW + 1,
        );

        const tagId = await tagIdFor(scopeId, 'next-explicit', 'next');
        const published = await env.CACHE_STATE.get(kvTagKey(scopeId, tagId));

        expect(published).not.toBeNull();
        expect(publish).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ scopeId }));

        const draining = scope.testSettled();
        const drained = watched(draining);
        for (let turn = 0; turn < 12; turn += 1) {
          await Promise.resolve();
        }

        expect(drained.settled).toBe(false);

        releaseHistory.resolve(undefined);
        await draining;

        expect(publish).toHaveBeenCalledTimes(2);
      } finally {
        releaseHistory.resolve(undefined);
        await scope.testSettled();
      }
    });
  });
});
