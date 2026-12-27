import type { Event, World } from '@workflow/world';
import { runInDurableObject } from 'cloudflare:test';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { MINUTE_MS } from '../../src/time.ts';
import {
  bytes,
  createRun,
  deployed,
  eventually,
  nextRunId,
  passTime,
  queueTurn,
  runAlarm,
  runObject,
  startOf,
  stopClock,
  tablesOf,
  unique,
  world,
  write,
} from './helpers.ts';

/** What every payload of these runs holds, and nothing that is to stay of one. */
const SECRET = 'hunter2';

type Deletion = Awaited<ReturnType<NonNullable<World['runs']['deleteDataMany']>>>;

/** Delete the data of these runs, as `deleteRuns()` does. */
async function deleteData(...runIds: readonly string[]): Promise<Deletion> {
  const deletion = await world.runs.deleteDataMany?.({ runIds: [...runIds] });
  if (deletion === undefined) {
    throw new Error('the World deletes no data');
  }
  return deletion;
}

function secret(what: string): Uint8Array {
  return bytes(`devl["${what} ${SECRET}"]`);
}

/** A run under way that holds its secret in every place a run holds what an application gave it. */
async function runWithData(
  fields: Readonly<Record<string, unknown>> = {},
): Promise<{ readonly runId: string; readonly token: string }> {
  const deployment = await deployed();
  const runId = nextRunId();
  const token = unique('order');
  await write(runId, {
    eventType: 'run_created',
    eventData: { ...startOf(deployment.id, secret('run input')), ...fields },
  });
  await write(runId, { eventType: 'run_started' });
  await write(runId, {
    eventType: 'step_created',
    correlationId: 'step_1',
    eventData: { stepName: 'charge', input: secret('step input') },
  });
  await write(runId, { eventType: 'step_started', correlationId: 'step_1' });
  await write(runId, {
    eventType: 'step_completed',
    correlationId: 'step_1',
    eventData: { result: secret('step output') },
  });
  await write(runId, {
    eventType: 'hook_created',
    correlationId: 'hook_1',
    eventData: { token, metadata: secret('hook metadata') },
  });
  await write(
    runId,
    {
      eventType: 'hook_received',
      correlationId: 'hook_1',
      eventData: { payload: secret('hook payload') },
    },
    { resumeId: 'resume_1', resumePayloadDigest: `sha256:${SECRET}` },
  );
  // Left running, as a step that lost a race to another is when its run ends.
  await write(runId, {
    eventType: 'step_created',
    correlationId: 'step_2',
    eventData: { stepName: 'slow', input: secret('step input') },
  });
  await write(runId, { eventType: 'step_started', correlationId: 'step_2' });
  await world.streams.write(runId, 'out', `chunk ${SECRET}`);
  return { runId, token };
}

async function completed(runId: string): Promise<void> {
  await write(runId, { eventType: 'run_completed', eventData: { output: secret('run output') } });
}

/** Every value the run's object holds in a row, as text. */
async function rowsOf(runId: string): Promise<string> {
  return runInDurableObject(runObject(runId), (_instance, state) => {
    const { sql } = state.storage;
    const tables = ['events', 'entities', 'messages', 'stream_chunks'];
    return tables
      .flatMap((table) => sql.exec(`SELECT * FROM ${table}`).toArray())
      .flatMap((row) => Object.values(row))
      .map((value) => (value instanceof ArrayBuffer ? new TextDecoder().decode(value) : value))
      .join('\n');
  });
}

function typesOf(events: readonly Event[]): string[] {
  return events.map(({ eventType }) => eventType);
}

describe('deleting the data of a run that has ended', () => {
  it('leaves nothing of what it carried', async () => {
    const { runId } = await runWithData();
    await completed(runId);

    await expect(rowsOf(runId)).resolves.toContain(SECRET);
    await expect(deleteData(runId)).resolves.toStrictEqual({
      summary: {
        requested: 1,
        deleted: 1,
        alreadyDeleted: 0,
        skipped: 0,
        notCreated: 0,
        notFound: 0,
        failed: 0,
      },
      results: [{ runId, outcome: 'deleted' }],
    });
    await expect(rowsOf(runId)).resolves.not.toContain(SECRET);

    const { data: steps } = await world.steps.list({ runId });

    expect(steps.flatMap(({ input, output }) => [input, output])).toStrictEqual(
      Array.from({ length: 4 }),
    );
  });

  it('keeps the run, its steps and its log as they were, and says since when', async () => {
    const { runId, token } = await runWithData({ attributes: { team: 'payments' } });
    await completed(runId);
    const bare = { runId, resolveData: 'none' } as const;
    const before = await world.runs.get(runId, bare);
    const steps = await world.steps.list(bare);
    const events = await world.events.list(bare);
    await deleteData(runId);
    const run = await world.runs.get(runId, bare);

    expect(before).toMatchObject({ status: 'completed', attributes: { team: 'payments' } });
    expect(run).toStrictEqual({ ...before, expiredAt: run.expiredAt });
    expect(run.expiredAt).toBeInstanceOf(Date);
    await expect(world.steps.list(bare)).resolves.toStrictEqual(steps);
    await expect(world.events.list(bare)).resolves.toStrictEqual(events);
    expect(JSON.stringify(events)).toContain(token);
  });

  it('empties its streams, which are listed as before and have ended', async () => {
    const { runId } = await runWithData();
    await completed(runId);
    await deleteData(runId);

    await expect(world.streams.list(runId)).resolves.toStrictEqual(['out']);
    await expect(world.streams.getChunks(runId, 'out')).resolves.toMatchObject({
      data: [],
      done: true,
      hasMore: false,
    });
    await expect(new Response(await world.streams.get(runId, 'out')).text()).resolves.toBe('');
  });

  it('lets go of whoever waits for more of a stream', async () => {
    const { runId } = await runWithData();
    await completed(runId);
    const reader = (await world.streams.get(runId, 'out', 1)).getReader();
    const next = reader.read();
    await deleteData(runId);

    await expect(next).resolves.toMatchObject({ done: true });
  });

  it('does it once, and says so of a run that was started to keep none as well', async () => {
    const { runId } = await runWithData();
    await completed(runId);
    await deleteData(runId);
    const { expiredAt } = await world.runs.get(runId);

    await expect(deleteData(runId)).resolves.toMatchObject({
      summary: { requested: 1, deleted: 0, alreadyDeleted: 1 },
      results: [{ runId, outcome: 'already_deleted' }],
    });
    await expect(world.runs.get(runId)).resolves.toMatchObject({ expiredAt });

    const { runId: kept } = await runWithData({
      attributes: { $retention: '0' },
      allowReservedAttributes: true,
    });
    await completed(kept);

    await expect(deleteData(kept)).resolves.toMatchObject({
      results: [{ runId: kept, outcome: 'already_deleted' }],
    });
  });

  it.each([
    ['cancelled', { eventType: 'run_cancelled' }],
    ['failed', { eventType: 'run_failed', eventData: { error: secret('run error') } }],
  ])('does so of one that %s', async (status, event) => {
    const { runId } = await runWithData();
    await write(runId, event);

    await expect(deleteData(runId)).resolves.toMatchObject({ results: [{ outcome: 'deleted' }] });
    await expect(rowsOf(runId)).resolves.not.toContain(SECRET);

    const run = await world.runs.get(runId);

    expect(run).toMatchObject({ status });
    expect(run.error).toBeUndefined();
  });
});

describe('what comes of a run whose data was deleted', () => {
  it.each([
    ['step_completed', { result: secret('late') }, 'completed'],
    ['step_failed', { error: secret('late') }, 'failed'],
  ])('is kept without what it carries: a %s', async (eventType, eventData, status) => {
    const { runId } = await runWithData();
    await completed(runId);
    await deleteData(runId);
    const { step } = await write(runId, { eventType, correlationId: 'step_2', eventData });

    expect(step).toMatchObject({ status });

    const { data } = await world.events.list({ runId });

    expect(typesOf(data).at(-1)).toBe(eventType);
    await expect(rowsOf(runId)).resolves.not.toContain(SECRET);
  });

  it('is an end with nothing in it, for a stream', async () => {
    const { runId } = await runWithData();
    await completed(runId);
    await deleteData(runId);
    const reader = (await world.streams.get(runId, 'late')).getReader();
    const next = reader.read();
    await world.streams.write(runId, 'late', SECRET);
    await world.streams.write(runId, 'out', SECRET);

    // Read by somebody before anything was written to it: told that nothing more comes.
    await expect(next).resolves.toMatchObject({ done: true });
    await expect(world.streams.list(runId)).resolves.toStrictEqual(['late', 'out']);
    await expect(world.streams.getInfo(runId, 'late')).resolves.toStrictEqual({
      tailIndex: -1,
      done: true,
    });
    await expect(rowsOf(runId)).resolves.not.toContain(SECRET);
  });
});

describe('a run started to keep none of its data', () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it('keeps none in a message that is out as it ends, nor lets a reader wait for more', async () => {
    stopClock();
    const { promise, resolve } = Promise.withResolvers<undefined>();
    const deployment = await deployed(() => promise);
    const runId = nextRunId();
    const start = {
      ...startOf(deployment.id, secret('run input')),
      attributes: { $retention: '0' },
      allowReservedAttributes: true,
    };
    await write(runId, { eventType: 'run_created', eventData: start });
    await queueTurn(runId, {}, { runInput: start });
    await runAlarm(runId);
    await eventually(() => {
      expect(deployment.deliveries).toHaveLength(1);
    });
    await world.streams.write(runId, 'out', SECRET);
    const reader = (await world.streams.get(runId, 'out', 1)).getReader();
    const next = reader.read();
    await write(runId, { eventType: 'run_started' });
    await completed(runId);

    await expect(rowsOf(runId)).resolves.not.toContain(SECRET);
    await expect(next).resolves.toMatchObject({ done: true });

    // The delivery comes back to a message that is gone, and nothing is delivered after it.
    resolve(undefined);
    passTime(2 * MINUTE_MS);
    await runAlarm(runId);

    expect(deployment.deliveries).toHaveLength(1);
  });
});

describe('deleting the data of many runs', () => {
  it('answers each in its place, and leaves alone what has not ended or is not there', async () => {
    const { runId: ended } = await runWithData();
    await completed(ended);
    const { runId: running } = await runWithData();
    const waiting = await createRun(await deployed());
    const unknown = nextRunId();

    await expect(deleteData(unknown, running, ended, waiting, '../escape')).resolves.toStrictEqual({
      summary: {
        requested: 5,
        deleted: 1,
        alreadyDeleted: 0,
        skipped: 2,
        notCreated: 0,
        notFound: 2,
        failed: 0,
      },
      results: [
        { runId: unknown, outcome: 'not_found' },
        { runId: running, outcome: 'skipped', reason: 'run_not_terminal', status: 'running' },
        { runId: ended, outcome: 'deleted' },
        { runId: waiting, outcome: 'skipped', reason: 'run_not_terminal', status: 'pending' },
        { runId: '../escape', outcome: 'not_found' },
      ],
    });
    await expect(rowsOf(running)).resolves.toContain(SECRET);
    await expect(world.runs.get(running)).resolves.toMatchObject({ status: 'running' });
    await expect(tablesOf(unknown)).resolves.toStrictEqual([]);
  });

  it('is refused for none, for more than the SDK asks for at once, and for one named twice', async () => {
    const many = Array.from({ length: 101 }, () => nextRunId());

    await expect(deleteData()).rejects.toMatchObject({ status: 400 });
    await expect(deleteData(...many)).rejects.toMatchObject({ status: 400 });
    await expect(deleteData('wrun_1', 'wrun_1')).rejects.toMatchObject({ status: 400 });
  });
});
