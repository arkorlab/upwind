import { evictDurableObject, runInDurableObject } from 'cloudflare:test';
import { describe, expect, it } from 'vitest';

import {
  bytes,
  createRun,
  deployed,
  queueTurn,
  runObject,
  startOf,
  world,
  write,
} from './helpers.ts';

/** The most an event may carry, and the kind of value that comes nearest to what a row may hold. */
const LARGEST = 7_900_000;
/** More than one call of an object may carry, which is 32 MiB (Workers RPC). */
const PAST_A_CALL = 34_000_000;

function stepCreated(input: unknown) {
  return {
    eventType: 'step_created',
    correlationId: 'step_1',
    eventData: { stepName: 'large', input },
  };
}

/** A run whose log stands as far as it is let come: 25,000 events, and the margin past them. */
async function fullRun(): Promise<string> {
  const runId = await createRun(await deployed());
  await write(runId, { eventType: 'run_started' });
  await runInDurableObject(runObject(runId), (_instance, state) => {
    state.storage.sql.exec(
      'INSERT INTO events (slot, correlation_id, json, blob) SELECT 25100, correlation_id, json, blob FROM events WHERE slot = 1',
    );
  });
  await evictDurableObject(runObject(runId));
  return runId;
}

interface Page<T> {
  readonly data: readonly T[];
  readonly cursor: string | null;
  readonly hasMore: boolean;
}

/** Every page of a list, each asked for with the cursor of the one before. */
async function pagesOf<T>(
  list: (from: { readonly cursor?: string }) => Promise<Page<T>>,
): Promise<(readonly T[])[]> {
  const pages: (readonly T[])[] = [];
  let from: { readonly cursor?: string } = {};
  let hasMore = true;
  while (hasMore) {
    const page = await list(from);
    pages.push(page.data);
    from = { cursor: page.cursor ?? '' };
    ({ hasMore } = page);
  }
  return pages;
}

describe('what one event may carry', () => {
  it('is what a row holds, a run’s first turn as much as the run', async () => {
    const deployment = await deployed();
    const input = new Uint8Array(LARGEST - 1000);
    const runId = await createRun(deployment);
    const start = startOf(deployment.id, input);
    await write(runId, {
      eventType: 'step_created',
      correlationId: 'step_1',
      eventData: { stepName: 'large', input },
    });
    await queueTurn(runId, { delaySeconds: 60 }, { runInput: start });
    const step = await world.steps.get(runId, 'step_1');

    expect(step.input).toHaveLength(input.length);
  });

  it('is refused past that, in words that have the SDK fail the step rather than try again', async () => {
    const runId = await createRun(await deployed());
    const large = stepCreated(new Uint8Array(LARGEST + 1));
    // Counted in bytes, not in characters.
    const text = stepCreated('あ'.repeat(LARGEST / 2));
    const message = { body: new Uint8Array(LARGEST + 100_000) };
    const refusal = { name: 'WorkflowWorldError', code: 'PAYLOAD_TOO_LARGE', status: 413 };

    await expect(write(runId, large)).rejects.toMatchObject(refusal);
    await expect(write(runId, text)).rejects.toMatchObject(refusal);
    await expect(queueTurn(runId, {}, message)).rejects.toMatchObject(refusal);

    // What would not reach the World at all, too.
    const beyond = new Uint8Array(PAST_A_CALL);

    await expect(write(runId, stepCreated(beyond))).rejects.toMatchObject(refusal);
    await expect(queueTurn(runId, {}, { body: beyond })).rejects.toMatchObject(refusal);
    await expect(world.streams.write(runId, 'out', beyond)).rejects.toMatchObject(refusal);
    await expect(world.steps.list({ runId })).resolves.toMatchObject({ data: [] });
  });
});

describe('what a write is answered with', () => {
  it('is within what one answer may carry, however large all that its step holds is', async () => {
    const runId = await createRun(await deployed());
    const about = { correlationId: 'step_1' };
    const size = LARGEST - 1000;
    const payload = new Uint8Array(size);
    await write(runId, { eventType: 'run_started' });
    await write(runId, stepCreated(payload));
    await write(runId, { ...about, eventType: 'step_started' });
    await write(runId, { ...about, eventType: 'step_retrying', eventData: { error: payload } });
    const { event, step } = await write(runId, { ...about, eventType: 'step_started' });
    const end = await write(
      runId,
      { ...about, eventType: 'step_completed', eventData: { result: payload } },
      { sinceCursor: event?.eventId },
    );

    // By its length: bytes this many are minutes to compare.
    expect([step?.input, step?.error]).toMatchObject([{ length: size }, { length: size }]);
    expect(end).toMatchObject({ hasMore: false, step: { attempt: 2, status: 'completed' } });
    expect(end.events).toMatchObject([
      { eventId: end.event?.eventId, eventData: { result: { length: size } } },
    ]);
  });
});

describe('a page of what a run holds', () => {
  it('ends where its payloads come to what one answer may carry, and goes on from there', async () => {
    const runId = await createRun(await deployed());
    const input = new Uint8Array(1_900_000);
    for (let index = 1; index <= 12; index += 1) {
      await write(runId, {
        eventType: 'step_created',
        correlationId: `step_${String(index).padStart(2, '0')}`,
        eventData: { stepName: 'large', input },
      });
    }
    const events = await pagesOf((from) => world.events.list({ runId, pagination: from }));

    expect(events.length).toBeGreaterThan(1);
    expect(events.flat().map((event) => Number(event.eventId.slice(-2)))).toStrictEqual([
      1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13,
    ]);

    const steps = await pagesOf((from) =>
      world.steps.list({ runId, pagination: { ...from, sortOrder: 'asc' } }),
    );

    expect(steps.length).toBeGreaterThan(1);
    expect(steps.flat().map((step) => Number(step.stepId.slice(-2)))).toStrictEqual([
      1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12,
    ]);

    const small = await pagesOf((from) =>
      world.steps.list({ runId, pagination: from, resolveData: 'none' }),
    );

    expect(small).toHaveLength(1);
  });
});

describe('a run that holds as many events as one may', () => {
  it('takes nothing more, in words that have the SDK fail it', async () => {
    const runId = await fullRun();

    await expect(
      write(runId, {
        eventType: 'step_created',
        correlationId: 'step_1',
        eventData: { stepName: 'add', input: bytes('[]') },
      }),
    ).rejects.toMatchObject({ code: 'MAX_EVENTS_EXCEEDED', status: 409 });
  });

  it('can still be ended, once', async () => {
    const runId = await fullRun();
    await write(runId, { eventType: 'run_cancelled' });

    await expect(world.runs.get(runId, { resolveData: 'none' })).resolves.toMatchObject({
      status: 'cancelled',
    });
    await expect(write(runId, { eventType: 'run_cancelled' })).rejects.toMatchObject({
      code: 'MAX_EVENTS_EXCEEDED',
    });
  });
});

describe('what a call names', () => {
  it('is refused where it is empty or longer than a name may be', async () => {
    const runId = await createRun(await deployed());
    const long = 'n'.repeat(256);
    const events = [
      { eventType: 'step_created', correlationId: '', eventData: { stepName: 'add' } },
      { eventType: 'step_created', correlationId: long, eventData: { stepName: 'add' } },
      { eventType: 'step_created', correlationId: 'step_1', eventData: { stepName: long } },
      { eventType: 'hook_created', correlationId: 'hook_1', eventData: { token: '' } },
      { eventType: 'hook_created', correlationId: 'hook_1', eventData: { token: long } },
      { eventType: 'run_failed', eventData: { errorCode: long } },
      { eventType: 'wait_created', correlationId: 'wait_1', eventData: {} },
      { eventType: 'step_created', correlationId: 'step_1' },
      { eventType: 'lock_acquired', correlationId: 'lock_1' },
    ];
    const outcomes = await Promise.allSettled(events.map((event) => write(runId, event)));

    expect(outcomes).toMatchObject(events.map(() => ({ reason: { status: 400 } })));

    const { data } = await world.events.list({ runId });

    expect(data).toHaveLength(1);
  });
});
