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
import { once } from 'node:events';
import threads from 'node:worker_threads';
const worker = new threads.Worker('./worker.mjs', {
  env: { ...process.env, ${PRERENDER_WORKER_ENV}: '', TEST_POOL: process.argv[2] },
});
const [value] = await once(worker, 'message');
const exit = once(worker, 'exit');
// Next 16.4 forces termination 500ms after END. Next 16.5 exits on END.
const jest = process.argv[2] !== 'next';
worker.postMessage(jest ? [2, false] : [2]);
if (jest) setTimeout(() => worker.terminate(), 500).unref();
await exit;
console.log(value);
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
  it.each(['jest', 'next', 'timeout'])(
    'publishes KV and releases the claim on slow worker shutdown (%s)',
    async (kind) => {
      const cwd = await mkdtemp(path.join(tmpdir(), 'upwind bun worker '));
      try {
        await writeFile(path.join(cwd, 'pool.mjs'), pool);
        await writeFile(path.join(cwd, 'worker.mjs'), worker);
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
