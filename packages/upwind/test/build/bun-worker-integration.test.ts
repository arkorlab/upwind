import { execFile } from 'node:child_process';
import { mkdtemp, readdir, rm, writeFile } from 'node:fs/promises';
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
  env: { ...process.env, ${PRERENDER_WORKER_ENV}: '' },
});
const [value] = await once(worker, 'message');
const exit = once(worker, 'exit');
worker.postMessage([2, false]);
const [code] = await exit;
console.log(value, code);
`;

const worker = `
import { parentPort } from 'node:worker_threads';
const kv = globalThis[Symbol.for('upwind.resources')].resources.UPWIND_KV.binding;
await kv.put('test', 'ready');
parentPort.postMessage(await kv.get('test'));
`;

describe.skipIf(process.env['UPWIND_BUN_INTEGRATION'] !== '1')('prerendering under Bun', () => {
  it('publishes KV before Bun evaluates the worker and releases the storage claim on pool shutdown', async () => {
    const cwd = await mkdtemp(path.join(tmpdir(), 'upwind bun worker '));
    try {
      await writeFile(path.join(cwd, 'pool.mjs'), pool);
      await writeFile(path.join(cwd, 'worker.mjs'), worker);
      const { stdout } = await promisify(execFile)(
        'bun',
        ['--preload', fileURLToPath(localResourcesEntry()), 'pool.mjs'],
        {
          cwd,
          env: { ...process.env, [PROJECT_DIR_ENV]: cwd, UPWIND_BUILD_TARGET: 'cloudflare' },
          timeout: 30_000,
        },
      );

      expect(stdout.trim()).toBe('ready 0');
      await expect(readdir(path.join(cwd, '.upwind', 'owners'))).resolves.toStrictEqual([]);
    } finally {
      await rm(cwd, { recursive: true, force: true });
    }
  }, 40_000);
});
