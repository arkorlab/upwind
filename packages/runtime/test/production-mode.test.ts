import { fileURLToPath } from 'node:url';

import { convertV4MiniflareOptions, Log, LogLevel, Miniflare } from 'miniflare';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

import { bundleInlineWorker } from './inline-worker.ts';

// The time each test had where this suite ran before: it starts workerd and Miniflare, which a
// loaded machine can take longer than the default to have ready.
vi.setConfig({ testTimeout: 60_000 });

/**
 * `NODE_ENV` as an application finds it in the environment itself (`production-mode.ts`), in
 * workerd: bundled with the replacement every Function is bundled with, which answers for the one
 * expression, and read in the ways that expression is not.
 */

const ENVIRONMENT_SOURCE = fileURLToPath(new URL('../src/environment.ts', import.meta.url));

/** What stands for the application is evaluated after the environment, and before any request. */
const WORKER = `
import ${JSON.stringify(ENVIRONMENT_SOURCE)};

const read = () => {
  const { NODE_ENV: destructured } = process.env;
  const name = ['NODE', 'ENV'].join('_');
  return {
    destructured,
    named: process.env[name],
    copied: { ...process.env }[name],
    listed: Object.keys(process.env).includes(name),
  };
};
const evaluated = read();

export default {
  fetch: () => Response.json({ evaluated, requested: read(), written: process.env.NODE_ENV }),
};
`;

/** The Workers of this suite, by what each deployment gives for `NODE_ENV`. */
const DEPLOYMENTS = [
  { worker: 'unnamed', given: 'no value', bindings: {}, mode: 'production' },
  { worker: 'empty', given: 'an empty value', bindings: { NODE_ENV: '' }, mode: 'production' },
  {
    worker: 'named',
    given: 'a value of its own',
    bindings: { NODE_ENV: 'staging' },
    mode: 'staging',
  },
] as const;

describe('the mode in the environment of a Function', () => {
  let runtime: Miniflare | undefined;

  beforeAll(async () => {
    const output = await bundleInlineWorker({
      stdin: {
        contents: WORKER,
        sourcefile: 'production-mode-worker.mjs',
        resolveDir: import.meta.dirname,
      },
      bundle: true,
      write: false,
      format: 'esm',
      platform: 'browser',
      target: 'es2024',
      external: ['node:*', 'cloudflare:*'],
      define: {
        'process.env.NODE_ENV': '"production"',
        __ARKOR_FUNCTION_KIND__: '"app"',
        __ARKOR_WORKFLOW_SDK__: 'false',
      },
    });
    const contents = output.outputFiles[0]!.text;
    runtime = new Miniflare({
      ...convertV4MiniflareOptions({
        workers: DEPLOYMENTS.map(({ worker, bindings }) => {
          return {
            name: worker,
            modulesRoot: `/${worker}`,
            modules: [{ type: 'ESModule' as const, path: `/${worker}/index.mjs`, contents }],
            compatibilityDate: '2026-09-15',
            compatibilityFlags: ['nodejs_compat'],
            bindings,
          };
        }),
      }),
      log: new Log(LogLevel.NONE),
    });
    await runtime.ready;
  });

  afterAll(async () => {
    await runtime?.dispose();
  });

  it.each(DEPLOYMENTS)(
    'is $mode, however it is read, in a deployment that gives $given',
    async ({ worker, mode }) => {
      const response = await (await runtime!.getWorker(worker)).fetch('https://app.test/');
      const found = { destructured: mode, named: mode, copied: mode, listed: true };

      await expect(response.json()).resolves.toStrictEqual({
        evaluated: found,
        requested: found,
        written: 'production',
      });
    },
  );
});
