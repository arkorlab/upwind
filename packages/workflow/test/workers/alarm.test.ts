import { abortAllDurableObjects, runInDurableObject } from 'cloudflare:test';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { MINUTE_MS, SECOND_MS } from '../../src/time.ts';
import {
  createRun,
  deployed,
  eventually,
  passTime,
  queueTurn,
  runAlarm,
  runObject,
  stopClock,
  wokenAt,
  world,
} from './helpers.ts';

/**
 * That a run is woken, whatever becomes of its object's alarm: one whose alarm was lost stands still
 * for good, as `running`, and nothing says so. With workerd's own alarms, and as many runs as it takes
 * for one to be lost, that is tested where the World runs as uploaded (`workflow-flow.test.ts`).
 */
describe('the alarm of a run that has more due', () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it('is set for a moment after the one that is running', async () => {
    stopClock();
    const runId = await createRun(await deployed());
    await queueTurn(runId);
    await queueTurn(runId);
    await runAlarm(runId);

    await expect(wokenAt(runId)).resolves.toBe(Date.now() + 1);
  });

  it('is so where what wakes the object is ahead of its clock', async () => {
    stopClock();
    const runId = await createRun(await deployed());
    await queueTurn(runId, { delaySeconds: 1 });
    const due = Date.now() + SECOND_MS;

    await expect(wokenAt(runId)).resolves.toBe(due);

    await runInDurableObject(runObject(runId), (instance) =>
      instance.alarm({ isRetry: false, retryCount: 0, scheduledTime: due }),
    );

    await expect(wokenAt(runId)).resolves.toBe(due + 1);
  });
});

describe('the alarm of a run that was lost', () => {
  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it('is set again by the object, soon after it was due', async () => {
    const warned = vi.spyOn(console, 'warn').mockReturnValue(undefined);
    const deployment = await deployed();
    const runId = await createRun(deployment);
    await queueTurn(runId, { delaySeconds: 0.2 });
    await runInDurableObject(runObject(runId), (_instance, state) => state.storage.deleteAlarm());
    await eventually(() => {
      expect(deployment.deliveries).toHaveLength(1);
    });

    const said = warned.mock.calls.map(String).filter((line) => line.includes(runId));

    expect(said).toStrictEqual([
      expect.stringContaining('an alarm has not come, and is set again') as string,
    ]);
  });

  it.each([
    ['is looked at', (runId: string) => world.runs.get(runId)],
    ['is waited for', (runId: string) => runObject(runId).waitForRun(runId, undefined, 1)],
    ['has its streams listed', (runId: string) => world.streams.list(runId)],
    ['is sent something', (runId: string) => queueTurn(runId)],
    [
      'is looked at after its object was restarted',
      async (runId: string) => {
        await abortAllDurableObjects();
        return world.runs.get(runId);
      },
    ],
  ])('is set again as the run %s', async (_what, look) => {
    stopClock();
    const runId = await createRun(await deployed());
    await queueTurn(runId, { delaySeconds: 60 });
    passTime(MINUTE_MS + MINUTE_MS);
    await look(runId);

    await expect(wokenAt(runId)).resolves.toBe(Date.now() + 1);
  });
});
