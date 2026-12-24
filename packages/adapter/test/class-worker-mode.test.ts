/* eslint-disable unicorn/no-keyword-prefix -- Exercises the public registration field. */
import { mkdtemp, realpath, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';

import { convertV4MiniflareOptions, Log, LogLevel, Miniflare } from 'miniflare';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

import { bundleCloudflareWorkflows } from '../src/cloudflare-workflows.ts';
import { bundleDurableObjects } from '../src/durable-objects.ts';
import { FUNCTION_COMPATIBILITY_DATE, FUNCTION_COMPATIBILITY_FLAGS } from '../src/function.ts';

// It bundles a Worker for each test and starts workerd for them all, which a loaded machine can
// take longer than the default to have ready.
vi.setConfig({ hookTimeout: 60_000 });

/**
 * `NODE_ENV` in the environment of a class Worker itself (`modeStatement`, `durable-objects.ts`), in
 * workerd: there before the class module, and a host's module ahead of it, are evaluated, for code
 * that reads it in another way than the expressions the bundle replaces.
 */

const OBJECT = { name: 'COUNTERS', module: 'counter.ts', className: 'Counter' };
const WORKFLOW = { name: 'JOBS', module: 'job.ts', className: 'Job' };
const HOST = 'host.mjs';

/** Notes, as its module is evaluated, what the environment holds by then. */
const NOTE = 'const { NODE_ENV } = process.env;\n(globalThis.found ??= []).push(NODE_ENV);\n';
const FILES: Readonly<Record<string, string>> = {
  [OBJECT.module]: `import { DurableObject } from 'cloudflare:workers';\n${NOTE}export class Counter extends DurableObject {}\n`,
  [WORKFLOW.module]: `import { WorkflowEntrypoint } from 'cloudflare:workers';\n${NOTE}export class Job extends WorkflowEntrypoint {}\n`,
  [HOST]: NOTE,
};

/** A class Worker answers no request of its own: a module that imports it does. */
const PROBE = "import './class.mjs';\nexport default { fetch: () => Response.json(found) };\n";

/** One Worker for each: the class it is built from, and how, and what the deployment gives it. */
const WORKERS = [
  { worker: 'an object', mode: undefined, given: {}, found: 'production' },
  { worker: 'an object in development', mode: 'development', given: {}, found: 'development' },
  {
    worker: 'an object given an empty value',
    mode: undefined,
    given: { NODE_ENV: '' },
    found: 'production',
  },
  {
    worker: 'an object given a value of its own',
    mode: undefined,
    given: { NODE_ENV: 'staging' },
    found: 'staging',
  },
  { worker: 'a workflow', mode: undefined, given: {}, found: 'production' },
] as const;

describe('the mode in the environment of a class Worker', () => {
  let projectDir: string;
  let runtime: Miniflare | undefined;

  beforeAll(async () => {
    const template = path.join(tmpdir(), 'upwind-class-mode-');
    projectDir = await realpath(await mkdtemp(template));
    for (const [name, source] of Object.entries(FILES)) {
      await writeFile(path.join(projectDir, name), source);
    }
    const workers = await Promise.all(
      WORKERS.map(async ({ worker, mode, given }) => {
        const options = {
          hostModules: [path.join(projectDir, HOST)],
          ...(mode !== undefined && { mode }),
        };
        const [bundled] =
          worker === 'a workflow'
            ? await bundleCloudflareWorkflows(projectDir, [WORKFLOW], options)
            : await bundleDurableObjects(projectDir, [OBJECT], options);
        return {
          name: worker.replaceAll(' ', '-'),
          compatibilityDate: FUNCTION_COMPATIBILITY_DATE,
          compatibilityFlags: [...FUNCTION_COMPATIBILITY_FLAGS],
          modulesRoot: '/bundle',
          modules: [
            { type: 'ESModule' as const, path: '/bundle/probe.mjs', contents: PROBE },
            { type: 'ESModule' as const, path: '/bundle/class.mjs', contents: bundled!.source },
          ],
          bindings: given,
        };
      }),
    );
    runtime = new Miniflare(
      convertV4MiniflareOptions({
        workers,
        cf: false,
        telemetry: { enabled: false },
        log: new Log(LogLevel.NONE),
      }),
    );
    await runtime.ready;
  });

  afterAll(async () => {
    await runtime?.dispose();
    await rm(projectDir, { force: true, recursive: true });
  });

  it.each(WORKERS)('is $found in $worker', async ({ worker, found }) => {
    const probe = await runtime!.getWorker(worker.replaceAll(' ', '-'));
    const response = await probe.fetch('https://class.test/');

    // The host's module first, then the class module.
    await expect(response.json()).resolves.toStrictEqual([found, found]);
  });
});
