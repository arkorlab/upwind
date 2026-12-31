import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { ObjectAlarm } from '../src/run/alarm.ts';
import { DAY_MS, MINUTE_MS, SECOND_MS } from '../src/time.ts';

/** What the storage of a Durable Object keeps of its alarm, on a Cloudflare that never runs it. */
function storedAlarm(initial: number | null = null) {
  let stored = initial;
  return {
    getAlarm: vi.fn(() => Promise.resolve(stored)),
    setAlarm: vi.fn((at: number) => {
      stored = at;
      return Promise.resolve();
    }),
    deleteAlarm: vi.fn(() => {
      stored = null;
      return Promise.resolve();
    }),
  };
}

/** The alarm of an object that has `storage`, and by how much it was late each time it was. */
function alarmOver(storage: ReturnType<typeof storedAlarm>) {
  const late: number[] = [];
  const alarm = new ObjectAlarm(storage as unknown as DurableObjectStorage, (lateMs) => {
    late.push(lateMs);
  });
  return { alarm, late };
}

/** Wanted in `ms`, at a moment that stays where it is. */
function dueIn(ms: number) {
  return (now: number) => ({ at: now + ms, moves: false });
}

describe('an alarm that does not go off', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it('is set again when it is a second late, then twice as late each time, for a minute', async () => {
    const storage = storedAlarm();
    const { alarm, late } = alarmOver(storage);
    await alarm.set(dueIn(0));
    await vi.advanceTimersByTimeAsync(SECOND_MS);

    expect(late).toStrictEqual([]);

    await vi.advanceTimersByTimeAsync(1);

    expect(late).toStrictEqual([SECOND_MS]);
    await expect(storage.getAlarm()).resolves.toBe(Date.now() + 1);

    await vi.advanceTimersByTimeAsync(DAY_MS);

    expect(late).toStrictEqual([1000, 2000, 4000, 8000, 16_000, 32_000]);
    expect(storage.setAlarm).toHaveBeenCalledTimes(7);
  });

  it('is waited for where it is due within seconds, and else keeps no object in memory', async () => {
    const { alarm } = alarmOver(storedAlarm());
    await alarm.set(dueIn(5 * SECOND_MS + 1));

    expect(vi.getTimerCount()).toBe(0);

    await alarm.set(dueIn(5 * SECOND_MS));

    expect(vi.getTimerCount()).toBe(1);
  });

  it('is waited for from when something is due that it was not set for', async () => {
    const storage = storedAlarm();
    const { alarm, late } = alarmOver(storage);
    await alarm.set(dueIn(MINUTE_MS));
    await vi.advanceTimersByTimeAsync(MINUTE_MS);
    await alarm.set(dueIn(0));

    expect(storage.setAlarm).toHaveBeenCalledTimes(1);

    await vi.advanceTimersByTimeAsync(SECOND_MS);

    expect(late).toStrictEqual([SECOND_MS]);
  });

  it('is in doubt once it is late and nothing waits for it, until it is set again', async () => {
    const storage = storedAlarm();
    const { alarm } = alarmOver(storage);
    await alarm.set(dueIn(MINUTE_MS));
    await vi.advanceTimersByTimeAsync(MINUTE_MS + SECOND_MS);

    expect(alarm.isInDoubt(Date.now())).toBe(false);

    await vi.advanceTimersByTimeAsync(1);

    expect(alarm.isInDoubt(Date.now())).toBe(true);

    await alarm.set(dueIn(0));

    expect(alarm.isInDoubt(Date.now())).toBe(false);
    await expect(storage.getAlarm()).resolves.toBe(Date.now() + 1);
  });

  it('is not in doubt while it is waited for, however late it is', async () => {
    const storage = storedAlarm();
    const { alarm } = alarmOver(storage);
    await alarm.set(dueIn(0));
    // It was set again after one second, and will be after two more.
    await vi.advanceTimersByTimeAsync(2.5 * SECOND_MS);

    expect(alarm.isInDoubt(Date.now())).toBe(false);

    await alarm.set(dueIn(0));

    expect(storage.setAlarm).toHaveBeenCalledTimes(2);
  });

  it('is in doubt where it could not be set', async () => {
    const storage = storedAlarm();
    const { alarm, late } = alarmOver(storage);
    await alarm.set(dueIn(0));
    storage.setAlarm.mockRejectedValueOnce(new Error('the storage is overloaded'));
    await vi.advanceTimersByTimeAsync(MINUTE_MS);

    expect(late).toStrictEqual([SECOND_MS]);
    expect(alarm.isInDoubt(Date.now())).toBe(true);

    storage.setAlarm.mockRejectedValueOnce(new Error('the storage is overloaded'));

    await expect(alarm.set(dueIn(0))).rejects.toThrow('overloaded');
    expect(alarm.isInDoubt(Date.now())).toBe(true);
  });
});

describe('an alarm nothing waits for any more', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it('is one that went off, or that was cleared', async () => {
    const { alarm } = alarmOver(storedAlarm());
    await alarm.set(dueIn(0));
    alarm.wentOff(Date.now() + 1);

    expect(vi.getTimerCount()).toBe(0);

    await alarm.set(dueIn(0));

    expect(vi.getTimerCount()).toBe(1);

    await alarm.clear();

    expect(vi.getTimerCount()).toBe(0);
  });
});

describe('the alarm after one that ran', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it('is for a later moment than that one was, whatever the object takes for now', async () => {
    const storage = storedAlarm();
    const { alarm } = alarmOver(storage);
    const running = Date.now() + SECOND_MS;
    alarm.wentOff(running);
    await alarm.set(dueIn(SECOND_MS));

    await expect(storage.getAlarm()).resolves.toBe(running + 1);

    alarm.wentOff(Date.now());
    await alarm.set(dueIn(0));

    await expect(storage.getAlarm()).resolves.toBe(running + 1);
  });

  it('leaves the object a minute of rest where that one failed, whatever comes in between', async () => {
    const storage = storedAlarm();
    const { alarm } = alarmOver(storage);
    const rested = Date.now() + MINUTE_MS;
    alarm.failed();
    await alarm.set(dueIn(0));

    await expect(storage.getAlarm()).resolves.toBe(rested);

    alarm.wentOff(Date.now());
    await alarm.set(dueIn(0));

    await expect(storage.getAlarm()).resolves.toBe(rested);
  });
});

describe('an alarm two calls set at once', () => {
  it('is for the sooner, where neither had looked up what was set', async () => {
    const storage = storedAlarm(Date.now() + MINUTE_MS);
    const { alarm } = alarmOver(storage);
    const sooner = Date.now() + MINUTE_MS + SECOND_MS;
    await Promise.all([alarm.set(dueIn(DAY_MS)), alarm.set(() => ({ at: sooner, moves: true }))]);

    await expect(storage.getAlarm()).resolves.toBe(sooner);
  });
});
