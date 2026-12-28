import { atomicStartHookConformance } from '@workflow/world/test-support/atomic-start-hook-conformance.js';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';

import { createWorldOver } from '../../src/client/world.ts';
import { COMING_MS } from '../../src/grants.ts';
import { startHookId } from '../../src/start-hook.ts';
import { DAY_MS, SECOND_MS } from '../../src/time.ts';
import {
  connect,
  datedRunId,
  deployed,
  passTime,
  queueTurn,
  runAlarm,
  startOf,
  stopClock,
  tokenObject,
  unique,
  world,
  write,
} from './helpers.ts';

/** The deployment every run of the SDK's suite is started on. */
const DEPLOYMENT = 'dpl_start_hook_conformance';

/** Have the clock stand `ms` later than it does, or go on as it was for none. */
function advanceClock(ms: number): void {
  if (ms === 0) {
    vi.useRealTimers();
  } else {
    vi.useFakeTimers({ toFake: ['Date'], now: Date.now() + ms });
  }
}

describe('a start with a hook, as the SDK has every World take one', () => {
  beforeAll(async () => {
    await deployed(undefined, DEPLOYMENT);
  });

  // eslint-disable-next-line vitest/require-hook -- the SDK's own suite, which defines its tests as it is called.
  atomicStartHookConformance({
    name: 'the World of a self-hosted project',
    storage: () => world,
    secondEvents: () => createWorldOver(connect).events,
    capabilities: () => world.capabilities,
    // eslint-disable-next-line unicorn/no-keyword-prefix -- the suite's option.
    newRunId: () => datedRunId(),
    advanceClock,
    retentionReadsAdvanceClock: true,
    // What is left where the object stopped between the token and the run: the first turn that is to
    // make the run, and a token that is the run's though the run is not there.
    stageUnacknowledgedClaim: async (runId, token) => {
      await queueTurn(runId, {}, { runInput: { ...startOf(DEPLOYMENT), startHook: { token } } });
      await tokenObject(token).claim({ runId, hookId: startHookId(runId) });
    },
    orphanHoldMs: COMING_MS,
  });
});

describe('what the SDK’s suite leaves to a World', () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it('is for how long it knows what came of a start: here for as long as that may come again', async () => {
    stopClock();
    const deployment = await deployed();
    const start = {
      eventType: 'run_created',
      eventData: { ...startOf(deployment.id), startHook: { token: unique('order') } },
    };
    const owner = datedRunId();
    // By a clock that is ahead of the World's, which has the start come again after a day of the
    // World's own.
    const ahead = 50 * SECOND_MS;
    const runId = datedRunId(Date.now() + ahead);
    const refusal = { name: 'HookConflictError', conflictingRunId: owner };
    await write(owner, start);

    await expect(write(runId, start)).rejects.toMatchObject(refusal);

    await write(owner, { eventType: 'run_cancelled' });
    passTime(DAY_MS + ahead);
    await runAlarm(runId);

    await expect(write(runId, start)).rejects.toMatchObject(refusal);
  });
});
