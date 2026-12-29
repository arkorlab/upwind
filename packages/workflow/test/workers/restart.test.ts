import { abortAllDurableObjects } from 'cloudflare:test';
import { describe, expect, it } from 'vitest';

import { dateOf, HOUR_MS } from '../../src/time.ts';
import {
  bytes,
  createRun,
  deployed,
  eventually,
  queueTurn,
  unique,
  world,
  write,
} from './helpers.ts';

/**
 * Every object of the World let go of what it holds in memory, and cut off from whoever was calling
 * it: what a deploy that brings a newer World does, and Cloudflare now and then by itself.
 */
describe('a run whose object is restarted', () => {
  it('is there as it was, and goes on to its end', async () => {
    const deployment = await deployed();
    const runId = await createRun(deployment);
    const token = unique('order');
    await write(runId, { eventType: 'run_started' });
    await write(runId, {
      eventType: 'step_created',
      correlationId: 'step_1',
      eventData: { stepName: 'add', input: bytes('[1]') },
    });
    await write(runId, { eventType: 'step_started', correlationId: 'step_1' });
    await write(runId, {
      eventType: 'hook_created',
      correlationId: 'hook_1',
      eventData: { token },
    });
    await write(runId, {
      eventType: 'wait_created',
      correlationId: 'wait_1',
      eventData: { resumeAt: dateOf(Date.now() + HOUR_MS) },
    });
    await world.streams.write(runId, 'out', 'a');
    const queued = await queueTurn(runId, { idempotencyKey: 'wait_1', delaySeconds: 1 });
    await abortAllDurableObjects();

    await expect(world.runs.get(runId)).resolves.toMatchObject({ status: 'running' });
    await expect(world.steps.get(runId, 'step_1')).resolves.toMatchObject({
      attempt: 1,
      input: bytes('[1]'),
    });
    await expect(world.hooks.getByToken(token)).resolves.toMatchObject({ runId });
    await expect(queueTurn(runId, { idempotencyKey: 'wait_1' })).resolves.toBe(queued);

    const { event } = await write(runId, {
      eventType: 'step_completed',
      correlationId: 'step_1',
      eventData: { result: bytes('1') },
    });

    expect(event?.eventId).toBe('evnt_00000000000000000000000007');

    await world.streams.write(runId, 'out', 'b');
    await world.streams.close(runId, 'out');

    await expect(new Response(await world.streams.get(runId, 'out')).text()).resolves.toBe('ab');

    // The alarm set before the restart is what brings its message on.
    await eventually(() => {
      expect(deployment.deliveries).toMatchObject([{ attempt: 1, messageId: queued }]);
    });
  });

  it('answers a call that was cut off, made again by the client', async () => {
    const runId = await createRun(await deployed());
    const ended = world.runs.waitForTerminalStatus?.(runId, { timeoutMs: 20_000 });
    // Asked for once the call above has reached the object, which the next one has to queue behind.
    await write(runId, { eventType: 'run_started' });
    await abortAllDurableObjects();
    await write(runId, { eventType: 'run_completed', eventData: { output: bytes('1') } });

    await expect(ended).resolves.toMatchObject({ status: 'completed', output: bytes('1') });
  });

  it('leaves whoever reads a stream of it to read on from where that broke off', async () => {
    const runId = await createRun(await deployed());
    await world.streams.write(runId, 'out', 'a');
    const reader = (await world.streams.get(runId, 'out')).getReader();

    await expect(reader.read()).resolves.toMatchObject({ value: bytes('a') });

    const next = reader.read();
    await abortAllDurableObjects();

    // Not the stream's end: the SDK's reader asks for the rest, by the number of what it has.
    await expect(next).rejects.toThrow('disconnected prematurely');

    await world.streams.write(runId, 'out', 'b');
    await world.streams.close(runId, 'out');

    await expect(new Response(await world.streams.get(runId, 'out', 1)).text()).resolves.toBe('b');
  });
});
