/* eslint-disable unicorn/no-keyword-prefix -- Matches the registration and Miniflare className fields. */
import { mkdtemp, readFile, realpath, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import {
  convertV4MiniflareOptions,
  Log,
  LogLevel,
  Miniflare,
  type V4ModuleDefinition,
  type V4WorkerOptionsShape,
} from 'miniflare';
import { describe, expect, it, onTestFinished } from 'vitest';

import { bundleCloudflareWorkflows } from '../src/cloudflare-workflows.ts';
import { bundleDurableObjects } from '../src/durable-objects.ts';
import { FUNCTION_COMPATIBILITY_DATE, FUNCTION_COMPATIBILITY_FLAGS } from '../src/function.ts';
import { bundleRuntimeModule } from '../src/runtime-bundle.ts';

/**
 * `NODE_ENV` in the `process.env` of each Worker that carries the project's code: there by the time
 * any of that code is evaluated, for a package that reads it once then and not as the expression a
 * bundler replaces (Better Auth's `isProduction` is one), and whatever a binding of the name says.
 */

/** Read by a name no bundler knows: as the module is evaluated, and as a request is answered. */
const READS = [
  "const name = globalThis.asked ?? 'NODE_ENV';",
  'const evaluated = process.env[name] ?? null;',
  'const answer = () => Response.json({ evaluated, requested: process.env[name] ?? null });',
].join('\n');

/** As the adapter writes `app.cjs`: the project's modules are evaluated as an entry is first loaded. */
const APP = `module.exports = { entries: { '/_middleware': () => {\n${READS}\nreturn { handler: answer };\n} } };\n`;
const COUNTER = `import { DurableObject } from 'cloudflare:workers';\n${READS}\nexport class Counter extends DurableObject { fetch() { return answer(); } }\n`;
const JOB = `import { WorkflowEntrypoint } from 'cloudflare:workers';\n${READS}\nexport class Job extends WorkflowEntrypoint { static answer = answer; }\n`;

const BINDINGS = [
  ['no binding of the name', {}],
  ['a binding that says something else', { NODE_ENV: 'staging' }],
] as const;

async function directory(files: Readonly<Record<string, string>>): Promise<string> {
  const prefix = path.join(tmpdir(), 'upwind-environment-');
  const made = await realpath(await mkdtemp(prefix));
  onTestFinished(async () => {
    await rm(made, { force: true, recursive: true });
  });
  for (const [name, source] of Object.entries(files)) {
    await writeFile(path.join(made, name), source);
  }
  return made;
}

/** The modules under workerd, as a deployment runs them, stopped when the test is over. */
function running(
  modules: V4ModuleDefinition[],
  options: Pick<V4WorkerOptionsShape, 'bindings' | 'durableObjects'>,
) {
  const runtime = new Miniflare(
    convertV4MiniflareOptions({
      name: 'environment',
      compatibilityDate: FUNCTION_COMPATIBILITY_DATE,
      compatibilityFlags: [...FUNCTION_COMPATIBILITY_FLAGS],
      modulesRoot: '/bundle',
      modules,
      ...options,
      cf: false,
      telemetry: { enabled: false },
      log: new Log(LogLevel.NONE),
    }),
  );
  onTestFinished(async () => {
    await runtime.dispose();
  });
  return runtime;
}

describe('the environment of a Function', () => {
  it.each(BINDINGS)('is a production one, with %s', async (_name, bindings) => {
    const dir = await directory({});
    const outFile = path.join(dir, 'index.mjs');
    await bundleRuntimeModule({
      entry: fileURLToPath(import.meta.resolve('@stayingupwind/runtime/function')),
      outFile,
      moduleName: 'index.mjs',
      kind: 'middleware',
      name: 'middleware',
      workflowSdk: false,
      modules: { app: 'app.cjs', edge: 'edge.cjs' },
      edge: false,
      cacheHostModule: undefined,
    });
    const runtime = running(
      [
        {
          type: 'ESModule',
          path: '/bundle/index.mjs',
          contents: await readFile(outFile, 'utf8'),
        },
        { type: 'CommonJS', path: '/bundle/app.cjs', contents: APP },
        // Every Function has one: this carries no WebAssembly for it to publish.
        { type: 'ESModule', path: '/bundle/wasm.mjs', contents: '' },
        {
          type: 'Text',
          path: '/bundle/runtime.json',
          contents: JSON.stringify({ config: { basePath: '' } }),
        },
      ],
      { bindings },
    );
    const response = await runtime.dispatchFetch('https://internal.test/', {
      headers: {
        'x-arkor-middleware': '1',
        'x-forwarded-host': 'site.test',
        'x-forwarded-proto': 'https',
      },
    });

    await expect(response.json()).resolves.toStrictEqual({
      evaluated: 'production',
      requested: 'production',
    });
  });
});

describe.each(['production', 'development'] as const)(
  'the environment of a class Worker built for %s',
  (mode) => {
    it.each(BINDINGS)('says so to a Durable Object, with %s', async (_name, bindings) => {
      const projectDir = await directory({ 'counter.ts': COUNTER });
      const [object] = await bundleDurableObjects(
        projectDir,
        [{ name: 'COUNTERS', module: 'counter.ts', className: 'Counter' }],
        { mode },
      );
      const runtime = running(
        [
          {
            type: 'ESModule',
            path: '/bundle/durable-object.mjs',
            contents: object?.source ?? '',
          },
        ],
        {
          bindings,
          durableObjects: { COUNTERS: { className: 'UpwindDurableObject', useSQLite: true } },
        },
      );
      const namespace = await runtime.getDurableObjectNamespace('COUNTERS');
      const response = await namespace
        .get(namespace.idFromName('first'))
        .fetch('https://object.test/');

      await expect(response.json()).resolves.toStrictEqual({ evaluated: mode, requested: mode });
    });

    it.each(BINDINGS)('says so to a Workflow, with %s', async (_name, bindings) => {
      const projectDir = await directory({ 'job.ts': JOB });
      const [workflow] = await bundleCloudflareWorkflows(
        projectDir,
        [{ name: 'JOBS', module: 'job.ts', className: 'Job' }],
        { mode },
      );
      // The class Worker exports no handler of its own: a module that imports it answers instead.
      const runtime = running(
        [
          {
            type: 'ESModule',
            path: '/bundle/probe.mjs',
            contents:
              "import { UpwindCloudflareWorkflow } from './cloudflare-workflow.mjs';\nexport default { fetch: () => UpwindCloudflareWorkflow.answer() };\n",
          },
          {
            type: 'ESModule',
            path: '/bundle/cloudflare-workflow.mjs',
            contents: workflow?.source ?? '',
          },
        ],
        { bindings },
      );
      const response = await runtime.dispatchFetch('https://workflow.test/');

      await expect(response.json()).resolves.toStrictEqual({ evaluated: mode, requested: mode });
    });
  },
);
