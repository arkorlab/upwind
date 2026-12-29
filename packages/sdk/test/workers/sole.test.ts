import { env } from 'cloudflare:workers';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import ai from '../../src/ai.ts';
import bucket from '../../src/blob.ts';
import db from '../../src/db.ts';
import namespace from '../../src/durable-object.ts';
import store from '../../src/kv.ts';
import jobs from '../../src/workflow.ts';

/**
 * Each default export over the binding workerd gives for it. The storage is workerd's own objects,
 * whose methods throw on another receiver; Workers AI and a Workflow are answered by another Worker,
 * and any name asked of such a binding is a method over there.
 */

const KEY = Symbol.for('upwind.resources');
const KINDS = {
  DB: 'd1',
  STORE: 'kv_namespace',
  BUCKET: 'r2_bucket',
  COUNTERS: 'durable_object_namespace',
  AI: 'ai',
  JOBS: 'workflow',
};

interface Counter {
  readonly add: (amount: number) => Promise<number>;
}

describe('the default export for the one binding of a kind', () => {
  beforeAll(() => {
    Object.defineProperty(globalThis, KEY, {
      configurable: true,
      value: {
        version: 1,
        resources: Object.fromEntries(
          Object.entries(KINDS).map(([name, type]) => [name, { type, binding: env[name] }]),
        ),
      },
    });
  });

  afterAll(() => {
    Reflect.deleteProperty(globalThis, KEY);
  });

  it('queries a D1 database', async () => {
    await expect(db.prepare('select ? as n').bind(3).first()).resolves.toStrictEqual({ n: 3 });
    await expect(db.withSession().prepare('select 4 as n').first('n')).resolves.toBe(4);
  });

  it('reads and writes a KV namespace', async () => {
    await store.put('greeting', 'hello');

    await expect(store.get('greeting')).resolves.toBe('hello');
  });

  it('reads and writes an R2 bucket', async () => {
    await bucket.put('greeting.txt', 'hello');
    const stored = await bucket.get('greeting.txt');

    await expect(stored?.text()).resolves.toBe('hello');
  });

  it('calls a method of a Durable Object', async () => {
    const home = namespace.getByName('home') as unknown as Counter;

    await expect(home.add(2)).resolves.toBe(2);
    await expect(home.add(3)).resolves.toBe(5);
  });

  it('runs inference that another Worker answers', async () => {
    const inputs = { prompt: 'hello' };

    await expect(ai.run('@cf/example/model', inputs)).resolves.toStrictEqual({
      args: ['@cf/example/model', inputs],
    });
  });

  it('starts and reads a Workflow that another Worker answers for', async () => {
    const run = await jobs.create({ params: { order: 8 } });

    expect(run.id).toBe('made');
    await expect(run.status()).resolves.toStrictEqual({ status: 'running' });
    await expect(jobs.get('known')).resolves.toMatchObject({ id: 'known' });
  });
});
