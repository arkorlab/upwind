import { execFile } from 'node:child_process';
import { mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';

import { describe, expect, it } from 'vitest';

import {
  localResourcesEntry,
  PRERENDER_WORKER_ENV,
  PROJECT_DIR_ENV,
} from '../../src/resources/entry-path.ts';

const pool = `
import { rejects, throws } from 'node:assert/strict';
import { once } from 'node:events';
import threads from 'node:worker_threads';
import { existsSync } from 'node:fs';
const worker = new threads.Worker('./worker.mjs', {
  env: { ...process.env, ${PRERENDER_WORKER_ENV}: '', TEST_POOL: process.argv[2] },
  preload: process.argv[2] === 'startup' ? ['./stall.mjs'] : [],
});
if (process.argv[2] === 'jest') {
  // A custom adapter can ask Jest to serve two jobs at once. A second
  // thread cannot wait for END, since both jobs must finish before END.
  throws(() => new threads.Worker('./export.mjs', {
    env: { ...process.env, ${PRERENDER_WORKER_ENV}: '' },
  }), /requires a single prerender worker/);
}
const [value] = await once(worker, 'message');
const exit = once(worker, 'exit');
// Next 16.4 forces termination 500ms after END. Next 16.5 exits on END.
const jest = process.argv[2] !== 'next';
worker.postMessage(jest ? [2, false] : [2]);
if (jest) setTimeout(() => worker.terminate(), 500).unref();
// Next 16.4 starts the final static export without awaiting the first pool.
if (jest) {
  const next = new threads.Worker('./export.mjs', {
    env: { ...process.env, ${PRERENDER_WORKER_ENV}: '' },
  });
  if (process.argv[2] !== 'jest') {
    // Neither interrupted startup nor the fallback exit hook authorized a handoff.
    await rejects(once(next, 'message'), /could not confirm.*storage/);
    await exit;
    throws(() => new threads.Worker('./export.mjs', {
      env: { ...process.env, ${PRERENDER_WORKER_ENV}: '' },
    }), /could not confirm.*storage/);
  } else {
    const [result] = await once(next, 'message');
    await exit;
    const ownsStorage = existsSync('.upwind/owners/' + process.pid);
    const stopped = once(next, 'exit');
    next.postMessage([2, false]);
    await stopped;
    if (result !== 'ready' || !ownsStorage) throw new Error('Overlapping storage owners');
  }
}
await exit;
console.log(value);
`;

const exporter = `
import { parentPort } from 'node:worker_threads';
import { existsSync } from 'node:fs';
const kv = globalThis[Symbol.for('upwind.resources')].resources.UPWIND_KV.binding;
parentPort.postMessage(existsSync('stopped') ? await kv.get('test') : 'overlap');
`;

// Hold startup after workerd has opened storage, before the app can run.
const stall = `
import { parentPort } from 'node:worker_threads';
import { writeFileSync } from 'node:fs';
const { Miniflare } = await import(${JSON.stringify(import.meta.resolve('miniflare'))});
const get = Miniflare.prototype.getKVNamespace;
const dispose = Miniflare.prototype.dispose;
Miniflare.prototype.getKVNamespace = async function (...args) {
  const kv = await get.apply(this, args);
  await kv.put('test', 'ready');
  parentPort.postMessage(await kv.get('test'));
  await new Promise(() => {});
};
Miniflare.prototype.dispose = async function (...args) {
  await dispose.apply(this, args);
  writeFileSync('stopped', 'yes');
};
`;

const worker = `
import { parentPort } from 'node:worker_threads';
import { writeFileSync } from 'node:fs';
const { Miniflare } = await import(${JSON.stringify(import.meta.resolve('miniflare'))});
const dispose = Miniflare.prototype.dispose;
Miniflare.prototype.dispose = async function (...args) {
  if (process.env.TEST_POOL === 'timeout') {
    process.once('exit', () => writeFileSync('stopped', 'exit'));
    await new Promise(() => {});
  }
  await Bun.sleep(800);
  await dispose.apply(this, args);
  writeFileSync('stopped', 'yes');
};
parentPort.once('message', ([kind, flag]) => {
  if (kind === 2 && flag === undefined) process.exit(0);
});
const kv = globalThis[Symbol.for('upwind.resources')].resources.UPWIND_KV.binding;
await kv.put('test', 'ready');
parentPort.postMessage(await kv.get('test'));
`;

describe.skipIf(process.env['UPWIND_BUN_INTEGRATION'] !== '1')('prerendering under Bun', () => {
  it.each(['jest', 'next', 'timeout', 'startup'])(
    'releases the claim and only hands off storage after confirmed shutdown (%s)',
    async (kind) => {
      const cwd = await mkdtemp(path.join(tmpdir(), 'upwind bun worker '));
      try {
        await writeFile(path.join(cwd, 'pool.mjs'), pool);
        await writeFile(path.join(cwd, 'worker.mjs'), worker);
        await writeFile(path.join(cwd, 'export.mjs'), exporter);
        await writeFile(path.join(cwd, 'stall.mjs'), stall);
        const { stdout } = await promisify(execFile)(
          'bun',
          ['--preload', fileURLToPath(localResourcesEntry()), 'pool.mjs', kind],
          {
            cwd,
            env: { ...process.env, [PROJECT_DIR_ENV]: cwd, UPWIND_BUILD_TARGET: 'cloudflare' },
            timeout: 30_000,
          },
        );

        expect(stdout.trim()).toBe('ready');
        await expect(readFile(path.join(cwd, 'stopped'), 'utf8')).resolves.toBe(
          kind === 'timeout' ? 'exit' : 'yes',
        );
        await expect(readdir(path.join(cwd, '.upwind', 'owners'))).resolves.toStrictEqual([]);
      } finally {
        await rm(cwd, { recursive: true, force: true });
      }
    },
    40_000,
  );
});
