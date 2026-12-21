/* eslint-disable unicorn/no-keyword-prefix -- `className` is the field Miniflare names a Durable Object's class by. */
import { mkdtemp, readdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';

import { DURABLE_OBJECT_EXPORT } from '@stayingupwind/core/bundle';
import { convertV4MiniflareOptions, Miniflare } from 'miniflare';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

/**
 * What an owner Worker's SQLite objects do under workerd on this machine, kept on disk: the part
 * of #741's state-survival question a local run can answer, and the part it cannot.
 *
 * It can show that an owner apart from the application keeps its objects while the application is
 * updated, rolled back, taken away and put back — and through a restart, from a file on disk.
 *
 * It cannot show what an account does when an owner is deleted. Here an object's storage is a
 * file under the owner Worker's and the class's names, so an owner taken away and put back under
 * the same name has its objects still. On an account the namespace goes with the Worker, and one
 * made again under the name is another namespace, empty: that case is `owned-object-lifecycle`'s.
 */

const COMPATIBILITY_DATE = '2026-12-01';
const KEY = 'room';

/** An owner: one class, counting how often each of its objects is reached, in SQLite. */
function owner(
  project: string,
  input: { readonly code?: string; readonly className?: string } = {},
) {
  const className = input.className ?? DURABLE_OBJECT_EXPORT;
  return {
    name: `${project}-do-owner`,
    modules: true,
    compatibilityDate: COMPATIBILITY_DATE,
    durableObjects: { SELF: { className, useSQLite: true } },
    script: `
      import { DurableObject } from 'cloudflare:workers';
      export class ${className} extends DurableObject {
        constructor(ctx, env) {
          super(ctx, env);
          ctx.storage.sql.exec('CREATE TABLE IF NOT EXISTS reached (id INTEGER PRIMARY KEY, n INTEGER NOT NULL)');
        }
        fetch() {
          const row = this.ctx.storage.sql
            .exec('INSERT INTO reached (id, n) VALUES (1, 1) ON CONFLICT(id) DO UPDATE SET n = n + 1 RETURNING n')
            .one();
          return Response.json({ n: row.n, code: ${JSON.stringify(input.code ?? 'code-1')} });
        }
      }
      export default { fetch: () => new Response(null, { status: 404 }) };
    `,
  };
}

/** A deployment's Function, bound to the owner's class by the owner's name. */
function app(project: string, revision: string, className = DURABLE_OBJECT_EXPORT) {
  return {
    name: `${project}-app`,
    modules: true,
    compatibilityDate: COMPATIBILITY_DATE,
    durableObjects: { COUNTERS: { className, scriptName: `${project}-do-owner` } },
    script: `
      export default {
        async fetch(request, env) {
          const stub = env.COUNTERS.get(env.COUNTERS.idFromName(${JSON.stringify(KEY)}));
          const answer = await (await stub.fetch('https://owner.invalid/')).json();
          return Response.json({ revision: ${JSON.stringify(revision)}, ...answer });
        },
      };
    `,
  };
}

/** A Worker that is neither: a configuration has to name one. */
const other = {
  name: 'other',
  modules: true,
  compatibilityDate: COMPATIBILITY_DATE,
  script: 'export default { fetch: () => new Response(null, { status: 404 }) };',
};

interface Reached {
  readonly revision: string;
  readonly n: number;
  readonly code: string;
}

describe("an owner's SQLite objects on this machine", () => {
  type LocalWorker = typeof other | ReturnType<typeof app> | ReturnType<typeof owner>;

  let directory: string;
  let running: Miniflare | undefined;

  beforeEach(async () => {
    directory = await mkdtemp(path.join(tmpdir(), 'upwind-owned-object-'));
  });

  afterEach(async () => {
    await running?.dispose();
    running = undefined;
    await rm(directory, { force: true, recursive: true });
  });

  // `resourcePersistencePath` is what Miniflare 5 keeps objects under. The `durableObjectsPersist`
  // of Miniflare 4 is no longer read: given it alone, nothing is written to the directory.
  function optionsOf(workers: readonly LocalWorker[]): ConstructorParameters<typeof Miniflare>[0] {
    return convertV4MiniflareOptions({ resourcePersistencePath: directory, workers: [...workers] });
  }

  async function start(workers: readonly LocalWorker[]): Promise<void> {
    await running?.dispose();
    running = new Miniflare(optionsOf(workers));
  }

  async function reach(project: string): Promise<Reached> {
    const worker = await running?.getWorker(`${project}-app`);
    const response = await worker?.fetch('https://app.invalid/');
    return (await response?.json()) as Reached;
  }

  /** How many objects a namespace keeps on disk: a SQLite file each, under the namespace's name. */
  async function objectFiles(namespace: string): Promise<number> {
    const files = await readdir(path.join(directory, 'do', namespace));
    return files.filter((file) => file.endsWith('.sqlite') && file !== 'metadata.sqlite').length;
  }

  it('are kept through an update of the application, a rollback of it, its removal and a restart', async () => {
    await start([owner('shop'), app('shop', 'v1')]);
    const first = await reach('shop');
    await running?.setOptions(optionsOf([owner('shop'), app('shop', 'v2')]));
    const updated = await reach('shop');
    await running?.setOptions(optionsOf([owner('shop'), app('shop', 'v1')]));
    const rolledBack = await reach('shop');
    // The application gone, as a destroy leaves the owner; then all of it started again.
    await running?.setOptions(optionsOf([owner('shop')]));
    await start([owner('shop'), app('shop', 'v3')]);
    const restarted = await reach('shop');
    await running?.dispose();
    running = undefined;

    expect([first, updated, rolledBack, restarted]).toStrictEqual([
      { revision: 'v1', n: 1, code: 'code-1' },
      { revision: 'v2', n: 2, code: 'code-1' },
      { revision: 'v1', n: 3, code: 'code-1' },
      { revision: 'v3', n: 4, code: 'code-1' },
    ]);
    await expect(objectFiles(`shop-do-owner-${DURABLE_OBJECT_EXPORT}`)).resolves.toBe(1);
  });

  it("are reached by an older application through the owner's newer class code", async () => {
    await start([owner('shop'), app('shop', 'v1')]);
    await reach('shop');
    await running?.setOptions(optionsOf([owner('shop', { code: 'code-2' }), app('shop', 'v2')]));
    const updated = await reach('shop');
    // A rollback uploads nothing of the owner: the older Function meets the newer class.
    await running?.setOptions(optionsOf([owner('shop', { code: 'code-2' }), app('shop', 'v1')]));

    await expect(reach('shop')).resolves.toStrictEqual({ revision: 'v1', n: 3, code: 'code-2' });
    expect(updated).toStrictEqual({ revision: 'v2', n: 2, code: 'code-2' });
  });

  it('are another project’s under the same binding and class, each in a namespace of its own', async () => {
    await start([owner('shop'), app('shop', 'v1'), owner('blog'), app('blog', 'v1')]);
    await reach('shop');
    await reach('shop');
    const blog = await reach('blog');
    await running?.dispose();
    running = undefined;

    expect(blog.n).toBe(1);
    await expect(objectFiles(`shop-do-owner-${DURABLE_OBJECT_EXPORT}`)).resolves.toBe(1);
    await expect(objectFiles(`blog-do-owner-${DURABLE_OBJECT_EXPORT}`)).resolves.toBe(1);
  });

  it('are left behind by a class of another name, which is why the export an owner binds is fixed', async () => {
    await start([owner('shop'), app('shop', 'v1')]);
    await reach('shop');
    await reach('shop');
    await start([owner('shop', { className: 'Renamed' }), app('shop', 'v2', 'Renamed')]);
    const renamed = await reach('shop');
    await running?.dispose();
    running = undefined;

    expect(renamed.n).toBe(1);
    // The first class's object is on disk still, under a name nothing binds any more.
    await expect(objectFiles(`shop-do-owner-${DURABLE_OBJECT_EXPORT}`)).resolves.toBe(1);
    await expect(objectFiles('shop-do-owner-Renamed')).resolves.toBe(1);
  });

  // Where this machine and an account part ways: the file is still there under the name.
  it('outlive an owner taken away and put back under its name, as they would not on an account', async () => {
    await start([owner('shop'), app('shop', 'v1')]);
    await reach('shop');
    await running?.setOptions(optionsOf([other]));
    await running?.setOptions(optionsOf([owner('shop'), app('shop', 'v2')]));

    await expect(reach('shop')).resolves.toStrictEqual({ revision: 'v2', n: 2, code: 'code-1' });
  });
});
