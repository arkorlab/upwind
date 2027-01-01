/* eslint-disable unicorn/no-keyword-prefix, unicorn/prefer-dispose -- Miniflare exposes className and dispose(), not async disposal. */
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

const require = createRequire(fileURLToPath(new URL('../../../package.json', import.meta.url)));
const { convertV4MiniflareOptions, Miniflare } = require('miniflare');

const ownerScript = `
import { DurableObject } from 'cloudflare:workers';
export class Counter extends DurableObject {
  async fetch() {
    const cursor = this.ctx.storage.sql.exec(
      'INSERT INTO counts (id, n) VALUES (1, 1) ON CONFLICT(id) DO UPDATE SET n = n + 1 RETURNING n'
    );
    return Response.json({ id: this.ctx.id.toString(), n: cursor.one().n });
  }
  constructor(ctx, env) {
    super(ctx, env);
    this.ctx.storage.sql.exec('CREATE TABLE IF NOT EXISTS counts (id INTEGER PRIMARY KEY, n INTEGER NOT NULL)');
  }
}
export default { fetch: () => new Response('owner is not an app', {status: 404}) };
`;

function app(project, revision) {
  return {
    compatibilityDate: '2026-12-01',
    durableObjects: { COUNTER: { className: 'Counter', scriptName: `${project}-owner` } },
    modules: true,
    name: `${project}-app`,
    script: `
      export default {
        async fetch(request, env) {
          const key = new URL(request.url).pathname.slice(1);
          const stub = env.COUNTER.get(env.COUNTER.idFromName(key));
          const body = await (await stub.fetch('https://owner.invalid')).json();
          return Response.json({ revision: ${JSON.stringify(revision)}, ...body });
        },
      };
    `,
  };
}

function owner(project) {
  return {
    compatibilityDate: '2026-12-01',
    durableObjects: { COUNTER: { className: 'Counter', useSQLite: true } },
    modules: true,
    name: `${project}-owner`,
    script: ownerScript,
  };
}

test('same SQLite owner survives app update, rollback and removal/recreation', async (t) => {
  const storage = await mkdtemp(path.join(tmpdir(), 'upwind-retained-owner-'));
  t.after(() => rm(storage, { force: true, recursive: true }));
  const options = (a) => {
    return convertV4MiniflareOptions({
      durableObjectsPersist: storage,
      workers: [
        owner('project-a'),
        ...(a ? [app('project-a', a)] : []),
        owner('project-b'),
        app('project-b', 'v1'),
      ],
    });
  };
  const mf = new Miniflare(options('v1'));
  // Dispose before removing persisted data, even on a failing assertion.
  try {
    async function hit(project, key) {
      const worker = await mf.getWorker(`${project}-app`);
      const response = await worker.fetch(`https://app.invalid/${key}`);
      assert.equal(response.status, 200);
      return response.json();
    }
    const first = await hit('project-a', 'room');
    const other = await hit('project-b', 'room');
    assert.equal(first.n, 1);
    assert.equal(other.n, 1);
    assert.notEqual(first.id, other.id);
    await mf.setOptions(options('v2'));
    assert.deepEqual(await hit('project-a', 'room'), { id: first.id, n: 2, revision: 'v2' });
    await mf.setOptions(options('v1'));
    assert.deepEqual(await hit('project-a', 'room'), { id: first.id, n: 3, revision: 'v1' });
    await mf.setOptions(options());
    await assert.rejects(async () => {
      const missing = await mf.getWorker('project-a-app');
      const result = await missing.fetch('https://app.invalid/room');
      if (!result.ok) throw new Error(`app unavailable: ${result.status}`);
    }, /not found|no worker|unknown worker|unavailable|does not exist/i);
    assert.deepEqual(await hit('project-b', 'room'), { id: other.id, n: 2, revision: 'v1' });
    await mf.setOptions(options('recreated'));
    assert.deepEqual(await hit('project-a', 'room'), { id: first.id, n: 4, revision: 'recreated' });
    assert.deepEqual(await hit('project-b', 'room'), { id: other.id, n: 3, revision: 'v1' });
    const another = await hit('project-a', 'another-room');
    assert.equal(another.n, 1);
  } finally {
    await mf.dispose();
  }
});
