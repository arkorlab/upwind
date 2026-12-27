import type { Hook } from '@workflow/world';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { RUN_RETENTION_DAYS, RUN_RETENTION_MS } from '../../src/limits.ts';
import { DAY_MS, dateOf, HOUR_MS, MINUTE_MS } from '../../src/time.ts';
import {
  bytes,
  eventually,
  hookCreated,
  hookReceived,
  passTime,
  startedRun,
  stopClock,
  tokenObject,
  unique,
  untilDeleted,
  world,
  write,
} from './helpers.ts';

/** `createHook({ token, minRetention })`, for a hook that is to be kept `ms` from now. */
function hookKept(token: string, ms: number): Readonly<Record<string, unknown>> {
  return hookCreated('hook_1', token, { tokenRetentionUntil: dateOf(Date.now() + ms) });
}

async function complete(runId: string): Promise<void> {
  await write(runId, { eventType: 'run_completed', eventData: { output: bytes('1') } });
}

async function hooksOf(runId: string): Promise<Hook[]> {
  const { data } = await world.hooks.list({ runId });
  return data;
}

/** A run that has ended, and the token its hook is kept for, an hour from now. */
async function endedRunWithHook(): Promise<{ readonly runId: string; readonly token: string }> {
  const runId = await startedRun();
  const token = unique('order');
  await write(runId, hookKept(token, HOUR_MS));
  await complete(runId);
  return { runId, token };
}

describe('a hook that asks to be kept past its run', () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it.each([
    { eventType: 'run_completed', eventData: { output: bytes('1') } },
    { eventType: 'run_failed', eventData: { error: bytes('"no"') } },
    { eventType: 'run_cancelled' },
  ])('stands after $eventType, until its time is up', async (end) => {
    stopClock();
    const runId = await startedRun();
    const token = unique('order');
    const until = dateOf(Date.now() + HOUR_MS);
    const { hook } = await write(
      runId,
      hookCreated('hook_1', token, { tokenRetentionUntil: until }),
    );
    await write(runId, end);

    expect(hook?.tokenRetentionUntil).toStrictEqual(until);

    passTime(HOUR_MS - 1);

    await expect(world.hooks.getByToken(token)).resolves.toMatchObject({
      hookId: 'hook_1',
      runId,
      tokenRetentionUntil: until,
    });
    await expect(hooksOf(runId)).resolves.toHaveLength(1);

    passTime(1);

    await expect(world.hooks.getByToken(token)).rejects.toMatchObject({
      name: 'HookNotFoundError',
    });
    await expect(hooksOf(runId)).resolves.toStrictEqual([]);
  });

  it('keeps its token from every other hook until then', async () => {
    stopClock();
    const { runId, token } = await endedRunWithHook();
    const second = await startedRun();
    const early = await write(second, hookCreated('hook_1', token));

    expect(early.event).toMatchObject({
      eventType: 'hook_conflict',
      eventData: { token, conflictingRunId: runId },
    });

    passTime(HOUR_MS);
    const late = await write(second, hookCreated('hook_2', token));

    expect(late.hook).toMatchObject({ hookId: 'hook_2', runId: second });
  });

  it('gives its token to one alone of all who ask for it once its time is up', async () => {
    stopClock();
    const { token } = await endedRunWithHook();
    const contenders = await Promise.all(Array.from({ length: 10 }, () => startedRun()));
    passTime(HOUR_MS);
    const asked = await Promise.all(
      contenders.map(async (runId) => write(runId, hookCreated('hook_1', token))),
    );
    const owners = asked.flatMap(({ hook }) => (hook === undefined ? [] : [hook.runId]));

    expect(owners).toHaveLength(1);
    await expect(world.hooks.getByToken(token)).resolves.toMatchObject({ runId: owners[0] });
  });

  it('holds its token for as long as its run goes on, past the moment it named', async () => {
    stopClock();
    const runId = await startedRun();
    const second = await startedRun();
    const token = unique('order');
    await write(runId, hookKept(token, MINUTE_MS));
    passTime(HOUR_MS);
    const { event } = await write(second, hookCreated('hook_1', token));
    const received = await write(runId, hookReceived('hook_1', '1'));

    expect(event).toMatchObject({ eventType: 'hook_conflict' });
    expect(received.event).toMatchObject({ eventType: 'hook_received' });

    // Its time was up before the run was: the token goes back as any other does.
    await complete(runId);

    await eventually(async () => {
      await expect(tokenObject(token).owner()).resolves.toBeUndefined();
    });
  });

  it('takes nothing more once its run has ended, and says that it has', async () => {
    const runId = await startedRun();
    await write(runId, hookKept(unique('order'), HOUR_MS));
    const resume = { resumeId: 'resume_1', resumePayloadDigest: 'sha256:1' };
    const first = await write(runId, hookReceived('hook_1', '1'), resume);
    await complete(runId);

    await expect(write(runId, hookReceived('hook_1', '2'))).rejects.toMatchObject({
      name: 'RunExpiredError',
    });

    // What came before the end is answered as it was, however late its repeat.
    const again = await write(runId, hookReceived('hook_1', '1'), resume);

    expect(again.event?.eventId).toBe(first.event?.eventId);
    expect(again.hook).toMatchObject({ hookId: 'hook_1' });
  });

  it('gives its token back at once where it is disposed of, before the end or after', async () => {
    const { runId, token } = await endedRunWithHook();
    const second = await startedRun();
    await write(runId, { eventType: 'hook_disposed', correlationId: 'hook_1' });
    const { hook } = await write(second, hookKept(token, HOUR_MS));

    expect(hook).toMatchObject({ runId: second });

    await write(second, { eventType: 'hook_disposed', correlationId: 'hook_1' });
    await write(second, hookCreated('hook_2', token));

    await expect(world.hooks.getByToken(token)).resolves.toMatchObject({ hookId: 'hook_2' });
  });

  it('is all that stays of its run’s hooks', async () => {
    const runId = await startedRun();
    const [kept, other] = [unique('order'), unique('order')];
    await write(runId, hookKept(kept, HOUR_MS));
    await write(runId, hookCreated('hook_2', other));
    await complete(runId);

    await eventually(async () => {
      await expect(tokenObject(other).owner()).resolves.toBeUndefined();
    });

    await expect(tokenObject(kept).owner()).resolves.toMatchObject({ runId });
    await expect(hooksOf(runId)).resolves.toMatchObject([{ hookId: 'hook_1' }]);
  });

  it('is refused past thirty days, and nothing of it is written', async () => {
    stopClock();
    const runId = await startedRun();
    const token = unique('order');

    await expect(
      write(runId, hookKept(token, (RUN_RETENTION_DAYS + 1) * DAY_MS)),
    ).rejects.toMatchObject({ status: 400, code: 'RETENTION_TOO_LONG' });
    await expect(tokenObject(token).owner()).resolves.toBeUndefined();
    await expect(hooksOf(runId)).resolves.toStrictEqual([]);

    // Thirty days by a clock that is ahead of the World's.
    const { hook } = await write(runId, hookKept(token, RUN_RETENTION_MS));

    expect(hook).toMatchObject({ hookId: 'hook_1' });
  });

  it('goes with its run, when that is deleted', async () => {
    stopClock();
    const runId = await startedRun();
    const token = unique('order');
    await write(runId, hookKept(token, RUN_RETENTION_MS));
    await complete(runId);
    passTime(RUN_RETENTION_MS - 1);

    await expect(world.hooks.getByToken(token)).resolves.toMatchObject({ runId });

    passTime(1);
    await untilDeleted(runId);

    await expect(tokenObject(token).owner()).resolves.toBeUndefined();
  });
});
