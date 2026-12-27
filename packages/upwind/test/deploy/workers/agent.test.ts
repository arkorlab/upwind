import { createHash } from 'node:crypto';

import { createId } from '@stayingupwind/core/util';
import { seedScopeOf } from '@stayingupwind/deploy/cache-seed';
import { bundleObjectKey } from '@stayingupwind/host/storage';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import {
  AGENT_HEADER,
  AGENT_PATHS,
  AGENT_RETIRES,
  AGENT_SEEDS,
} from '../../../src/deploy/workers/protocol.ts';
import { AGENT_BINDINGS_HEADER, AGENT_KEY, type RunningStack, runStack } from './stack.ts';

function sha256(text: string): string {
  return createHash('sha256').update(text).digest('hex');
}

/** Where a build's bundle is written, and read. */
function bundlePath(deploymentId: string): string {
  return `${AGENT_PATHS.blob}${encodeURIComponent(bundleObjectKey('shop', deploymentId))}`;
}

/** The scope of a deployment's runtime cache, as a deploy seeds it. */
function scopeOf(deploymentId: string): { readonly scope: ReturnType<typeof seedScopeOf> } {
  return {
    scope: seedScopeOf({
      deploymentId,
      projectId: 'shop',
      environment: 'production',
      buildId: 'build',
      owner: 'account-1',
    }),
  };
}

describe('the deploy agent', () => {
  let stack: RunningStack;
  let unkeyed: RunningStack;

  const ask = async (
    path: string,
    init: RequestInit & {
      readonly key?: string;
      readonly on?: string;
      /** The deployments the run named to the agent as it uploaded it, by their binding. */
      readonly named?: Readonly<Record<string, string>>;
    } = {},
  ): Promise<Response> => {
    const { key = AGENT_KEY, on = 'agent', named, ...rest } = init;
    return fetch(new URL(path, await stack.url(on)), {
      ...rest,
      headers: {
        ...(rest.headers as Record<string, string>),
        ...(named !== undefined && { [AGENT_BINDINGS_HEADER]: JSON.stringify(named) }),
        authorization: `Bearer ${key}`,
      },
    });
  };

  /** What the cache authority is asked through the agent, and what the agent answered. */
  const post = async (
    path: string,
    body: unknown,
    named?: Readonly<Record<string, string>>,
  ): Promise<{ readonly status: number; readonly said: string }> => {
    const answer = await ask(path, {
      method: 'POST',
      body: JSON.stringify(body),
      ...(named !== undefined && { named }),
    });
    return { status: answer.status, said: await answer.text() };
  };

  beforeAll(async () => {
    stack = await runStack();
    unkeyed = await runStack({ agentKey: '' });
  }, 60_000);

  afterAll(async () => {
    await stack.dispose();
    await unkeyed.dispose();
  });

  it('answers nothing without a key of its own, and nobody without the key it holds', async () => {
    const without = await fetch(new URL(AGENT_PATHS.health, await unkeyed.url('agent')), {
      headers: { authorization: `Bearer ${AGENT_KEY}` },
    });

    expect(without.status).toBe(503);
    expect((await ask(AGENT_PATHS.health, { key: 'x'.repeat(48) })).status).toBe(401);
    expect((await ask(AGENT_PATHS.health, { key: '' })).status).toBe(401);
    expect((await ask(AGENT_PATHS.health)).status).toBe(204);
  });

  it('stores an artifact under its own digest, and nothing else under it', async () => {
    const text = 'a shell';
    const artifact = `art:${sha256(text)}`;
    const key = `${AGENT_PATHS.kv}${encodeURIComponent(artifact)}`;

    expect((await ask(key, { method: 'PUT', body: text })).status).toBe(204);
    await expect((await ask(key)).text()).resolves.toBe(text);
    expect((await ask(key, { method: 'PUT', body: text })).status).toBe(204);
    expect(
      (await ask(`${AGENT_PATHS.kv}art:${sha256('other')}`, { method: 'PUT', body: text })).status,
    ).toBe(422);
  });

  it('refuses what no deployment writes: a pointer, a policy, a key of no kind', async () => {
    const policy = `${AGENT_PATHS.kv}${encodeURIComponent('policy:custom')}`;

    // A deployment's pointer carries its policy; one in the namespace is what the edge would read.
    expect((await ask(policy, { method: 'PUT', body: '{"a":1}' })).status).toBe(403);
    expect((await ask(`${AGENT_PATHS.kv}pointer`, { method: 'PUT', body: '{}' })).status).toBe(403);
    expect((await ask(`${AGENT_PATHS.blob}anything`, { method: 'PUT', body: '' })).status).toBe(
      403,
    );
  });

  it('stores a blob under its digest, and says which of a list it does not hold', async () => {
    const text = 'a file';
    const held = `blobs/${sha256(text)}`;
    const absent = `blobs/${sha256('absent')}`;

    expect(
      (
        await ask(`${AGENT_PATHS.blob}${encodeURIComponent(held)}`, {
          method: 'PUT',
          body: text,
          headers: { 'content-type': 'text/plain' },
        })
      ).status,
    ).toBe(204);
    expect(
      (await ask(`${AGENT_PATHS.blob}${encodeURIComponent(absent)}`, { method: 'PUT', body: text }))
        .status,
    ).toBe(422);

    const missing = await ask(AGENT_PATHS.missing, {
      method: 'POST',
      body: JSON.stringify({ keys: [held, absent] }),
    });

    await expect(missing.json()).resolves.toStrictEqual({ missing: [absent] });
  });

  it('says why it failed', async () => {
    const answer = await ask(AGENT_PATHS.seedScope, { method: 'POST', body: 'not JSON' });

    expect(answer.status).toBe(500);
    expect(answer.headers.has(AGENT_HEADER)).toBe(true);
    await expect(answer.text()).resolves.toMatch(/JSON/u);
  });

  it.each([
    ['one taken', AGENT_PATHS.health, {}, 204],
    ['a refusal of the key', AGENT_PATHS.health, { key: 'x'.repeat(48) }, 401],
    ['a read of nothing', `${AGENT_PATHS.blob}blobs%2F${'0'.repeat(64)}`, {}, 404],
    ['a route it does not have', '/v1/none', {}, 404],
  ])('marks every answer as its own: %s', async (_, path, init, status) => {
    const answered = await ask(path, init);

    expect(answered.status).toBe(status);
    expect(answered.headers.has(AGENT_HEADER)).toBe(true);
  });

  it('stages the deployments its run named, and no other', async () => {
    const staged = createId('dpl');
    const live = createId('dpl');
    const run = { [AGENT_SEEDS]: staged };

    // The run that deployed the live one named it, and no run after that does.
    await expect(
      post(AGENT_PATHS.seedScope, scopeOf(live), { [AGENT_SEEDS]: live }),
    ).resolves.toMatchObject({ status: 200 });

    await expect(post(AGENT_PATHS.seedScope, scopeOf(staged), run)).resolves.toMatchObject({
      status: 200,
      said: expect.stringContaining('"kind":"seeded"') as string,
    });
    await expect(
      post(AGENT_PATHS.seedEntries, { scopeId: staged, batchIndex: 0, entries: [] }, run),
    ).resolves.toMatchObject({ status: 200 });

    const refused = { status: 403, said: `${live} is not a deployment this run stages` };

    await expect(post(AGENT_PATHS.seedScope, scopeOf(live), run)).resolves.toStrictEqual(refused);
    await expect(
      post(AGENT_PATHS.seedEntries, { scopeId: live, batchIndex: 0, entries: [] }, run),
    ).resolves.toStrictEqual(refused);
    expect((await ask(bundlePath(live), { method: 'PUT', body: '{}', named: run })).status).toBe(
      403,
    );
    expect((await ask(bundlePath(live))).status).toBe(404);
    expect((await ask(bundlePath(staged), { method: 'PUT', body: '{}', named: run })).status).toBe(
      204,
    );
  });

  it('retires the scopes of the deployments its run may delete, and no other', async () => {
    const live = createId('dpl');
    const doomed = createId('dpl');
    const staged = createId('dpl');
    const run = { [AGENT_SEEDS]: staged, [AGENT_RETIRES]: doomed };
    for (const deploymentId of [live, doomed, staged]) {
      await post(AGENT_PATHS.seedScope, scopeOf(deploymentId), { [AGENT_SEEDS]: deploymentId });
    }
    const retire = (scopeId: string) =>
      post(AGENT_PATHS.retireScope, { scopeId, reason: 'a test' }, run);

    for (const deploymentId of [live, staged]) {
      await expect(retire(deploymentId)).resolves.toStrictEqual({
        status: 403,
        said: `${deploymentId} is not a deployment this run may delete`,
      });
      // The scope answers still: one retired refuses a seed.
      await expect(
        post(AGENT_PATHS.seedScope, scopeOf(deploymentId), { [AGENT_SEEDS]: deploymentId }),
      ).resolves.toMatchObject({ said: expect.stringContaining('already-seeded') as string });
    }

    await expect(retire(doomed)).resolves.toMatchObject({
      status: 200,
      said: expect.stringContaining('"kind":"retired"') as string,
    });
  });

  it('stages and retires nothing for a run that named nothing', async () => {
    const deploymentId = createId('dpl');

    for (const named of [{}, { [AGENT_SEEDS]: '', [AGENT_RETIRES]: '' }]) {
      await expect(
        post(AGENT_PATHS.seedScope, scopeOf(deploymentId), named),
      ).resolves.toMatchObject({ status: 403 });
      await expect(
        post(AGENT_PATHS.retireScope, { scopeId: deploymentId, reason: 'a test' }, named),
      ).resolves.toMatchObject({ status: 403 });
    }
  });

  it('reads the deployments its run named out of every binding they took', async () => {
    const [first, second, third] = [createId('dpl'), createId('dpl'), createId('dpl')];
    const named = {
      [AGENT_SEEDS]: `${createId('dpl')},${first}`,
      [`${AGENT_SEEDS}_2`]: second,
      // Past one that is not there: no part of the list.
      [`${AGENT_SEEDS}_4`]: third,
    };

    await expect(post(AGENT_PATHS.seedScope, scopeOf(first), named)).resolves.toMatchObject({
      status: 200,
    });
    await expect(post(AGENT_PATHS.seedScope, scopeOf(second), named)).resolves.toMatchObject({
      status: 200,
    });
    await expect(post(AGENT_PATHS.seedScope, scopeOf(third), named)).resolves.toMatchObject({
      status: 403,
    });
  });

  it('writes a build once, and deletes only for a project being destroyed', async () => {
    const deploymentId = createId('dpl');
    const bundle = bundlePath(deploymentId);
    const named = { [AGENT_SEEDS]: deploymentId };

    const raced = await Promise.all(
      ['{"v":1}', '{"v":2}'].map(
        async (body) => (await ask(bundle, { method: 'PUT', body, named })).status,
      ),
    );

    // Of two writes of other bytes at once, one lands, and the other is refused.
    expect(raced.toSorted((a, b) => a - b)).toStrictEqual([204, 409]);

    const kept = await (await ask(bundle)).text();

    expect((await ask(bundle, { method: 'PUT', body: kept, named })).status).toBe(204);
    expect((await ask(AGENT_PATHS.purge, { method: 'POST' })).status).toBe(403);

    const purged = await ask(AGENT_PATHS.purge, { method: 'POST', on: 'agent-destroying' });

    await expect(purged.json()).resolves.toMatchObject({ more: false });
    expect((await ask(bundle)).status).toBe(404);
  });
});
