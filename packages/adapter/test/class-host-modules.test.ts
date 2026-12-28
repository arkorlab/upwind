/* eslint-disable unicorn/no-keyword-prefix -- Exercises the public registration field and option. */
import { mkdtemp, readFile, realpath, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';

import type { WorkerFunctionSpec } from '@stayingupwind/core/bundle';
import { compareCodeUnits } from '@stayingupwind/core/util';
import { convertV4MiniflareOptions, Log, LogLevel, Miniflare } from 'miniflare';
import { describe, expect, it, onTestFinished, vi } from 'vitest';

import { BlobStore } from '../src/blobs.ts';
import { bundleCloudflareWorkflows } from '../src/cloudflare-workflows.ts';
import { bundleDurableObjects } from '../src/durable-objects.ts';
import { FUNCTION_COMPATIBILITY_DATE, FUNCTION_COMPATIBILITY_FLAGS } from '../src/function.ts';
import { createAdapter } from '../src/index.ts';
import { workerClassParts } from '../src/worker-class-functions.ts';

/**
 * The host's modules in a class Worker (`classInstrumentationModules`, `class-instrumentation.ts`):
 * nothing of them where none is named, and where some are, each evaluated in order ahead of the
 * class module, with `register` handed the class's kind, its name and the Worker's `env`.
 */

const OBJECT = { name: 'COUNTERS', module: 'counter.ts', className: 'Counter' };
const WORKFLOW = { name: 'JOBS', module: 'job.ts', className: 'Job' };

const COUNTER_SOURCE =
  "import { DurableObject } from 'cloudflare:workers';\nexport class Counter extends DurableObject { fetch() { return new Response('counted'); } }\n";
const JOB_SOURCE =
  "import { WorkflowEntrypoint } from 'cloudflare:workers';\nexport class Job extends WorkflowEntrypoint { async run(event) { return event.payload; } }\n";

/**
 * Both classes as the adapter builds them, byte for byte: the Worker's environment
 * (`production-environment.test.ts`), the class and nothing else. What a build that names no host
 * module must produce.
 */
const UNCHANGED_OBJECT =
  'import{DurableObject}from"cloudflare:workers";Reflect.set(process.env,`NODE_ENV`,`production`);var Counter=class extends DurableObject{fetch(){return new Response(`counted`)}},_upwind_durable_object_COUNTERS_default={};export{Counter as UpwindDurableObject,_upwind_durable_object_COUNTERS_default as default};';
const UNCHANGED_WORKFLOW =
  'import{WorkflowEntrypoint}from"cloudflare:workers";Reflect.set(process.env,`NODE_ENV`,`production`);var Job=class extends WorkflowEntrypoint{async run(event){return event.payload}},_upwind_durable_object_JOBS_default={};export{Job as UpwindCloudflareWorkflow,_upwind_durable_object_JOBS_default as default};';

/** Each pushes onto `globalThis.calls` what it was told, or that it was evaluated. */
const HOSTS: Readonly<Record<string, string>> = {
  'recording.mjs': [
    'export function register(info) {',
    '  (globalThis.calls ??= []).push({',
    "    host: 'recording',",
    '    kind: info.kind,',
    '    name: info.name,',
    '    token: info.env.TOKEN,',
    '    keys: Object.keys(info),',
    '    frozen: Object.isFrozen(info),',
    '  });',
    '}',
    '',
  ].join('\n'),
  'throwing.mjs': [
    'export function register() {',
    "  (globalThis.calls ??= []).push({ host: 'throwing' });",
    "  throw new Error('the host failed on purpose');",
    '}',
    '',
  ].join('\n'),
  // No `register`: evaluated with the others, and then passed over.
  'inert.mjs': "(globalThis.calls ??= []).push({ host: 'inert' });\nexport const version = 1;\n",
  'last.mjs': [
    'export function register(info) {',
    "  (globalThis.calls ??= []).push({ host: 'last', kind: info.kind, name: info.name });",
    '}',
    '',
  ].join('\n'),
};

async function directory(prefix: string): Promise<string> {
  const template = path.join(tmpdir(), prefix);
  const made = await realpath(await mkdtemp(template));
  onTestFinished(async () => {
    await rm(made, { force: true, recursive: true });
  });
  return made;
}

/** A project with one class of each kind, and the host's modules in a directory of their own. */
async function fixture(classes: Readonly<Record<string, string>> = {}): Promise<{
  readonly projectDir: string;
  readonly hosts: (...names: string[]) => string[];
}> {
  const projectDir = await directory('upwind-class-hosts-');
  const hostDir = await directory('upwind-class-hosts-host-');
  const files = { 'counter.ts': COUNTER_SOURCE, 'job.ts': JOB_SOURCE, ...classes };
  for (const [name, source] of Object.entries(files)) {
    await writeFile(path.join(projectDir, name), source);
  }
  for (const [name, source] of Object.entries(HOSTS)) {
    await writeFile(path.join(hostDir, name), source);
  }
  return {
    projectDir,
    hosts: (...names) => names.map((name) => path.join(hostDir, name)),
  };
}

/** The class Worker's main module, as the build stored it. */
async function mainModule(outDir: string, spec: WorkerFunctionSpec | undefined): Promise<string> {
  const module = spec?.modules.find((each) => each.name === spec.mainModule);
  if (module === undefined) throw new Error('the class Function has no main module');
  return readFile(path.join(outDir, 'blobs', module.blob.sha256), 'utf8');
}

describe('a class Worker with no host module', () => {
  it('is the class and its environment alone, with the option absent or empty', async () => {
    const { projectDir } = await fixture();
    for (const options of [undefined, {}, { hostModules: undefined }, { hostModules: [] }]) {
      const [object] = await bundleDurableObjects(projectDir, [OBJECT], options);
      const [workflow] = await bundleCloudflareWorkflows(projectDir, [WORKFLOW], options);

      expect(object?.source).toBe(UNCHANGED_OBJECT);
      expect(workflow?.source).toBe(UNCHANGED_WORKFLOW);
    }
    // And all the rest of what a bundle answers: its map, its inputs, its record.
    const absent = await bundleDurableObjects(projectDir, [OBJECT], { sourceMaps: true });
    const empty = await bundleDurableObjects(projectDir, [OBJECT], {
      sourceMaps: true,
      hostModules: [],
    });

    expect(empty).toStrictEqual(absent);
  });
});

describe('a class Worker with host modules', () => {
  it('imports them in the order given, ahead of the class module', async () => {
    const { projectDir, hosts } = await fixture();
    const watched: string[] = [];
    const [object] = await bundleDurableObjects(projectDir, [OBJECT], {
      hostModules: hosts('last.mjs', 'recording.mjs'),
      onSourceFile: (file) => {
        watched.push(file);
      },
    });
    // Each host module, in the order given, then the prelude's call of each, then the class.
    const order = [
      'host:`last`',
      'host:`recording`',
      'Object.freeze({kind:`durable-object`,name:`COUNTERS`,env})',
      'var Counter=class',
    ].map((text) => object?.source.indexOf(text) ?? -1);

    expect(order.every((index) => index >= 0)).toBe(true);
    expect(order).toStrictEqual(order.toSorted((left, right) => left - right));

    // Read like any other input of the bundle: watched, and in its record.
    const files = [path.join(projectDir, 'counter.ts'), ...hosts('last.mjs', 'recording.mjs')];

    expect(object?.inputs).toStrictEqual(files.toSorted(compareCodeUnits));
    expect(watched).toStrictEqual(expect.arrayContaining(files));
    expect(
      object?.trace.inputs.map((input) => input.file).toSorted(compareCodeUnits),
    ).toStrictEqual(files.toSorted(compareCodeUnits));
    expect(object?.trace.externals).toStrictEqual(['cloudflare:workers']);
  });

  it('names a path given twice once, at its first place', async () => {
    const { projectDir, hosts } = await fixture();
    const [once] = await bundleDurableObjects(projectDir, [OBJECT], {
      hostModules: hosts('last.mjs', 'recording.mjs'),
    });
    const [repeated] = await bundleDurableObjects(projectDir, [OBJECT], {
      hostModules: hosts('last.mjs', 'recording.mjs', 'last.mjs'),
    });

    expect(repeated?.source).toBe(once?.source);
  });

  it('refuses a path that is not absolute', async () => {
    const { projectDir } = await fixture();

    await expect(
      bundleDurableObjects(projectDir, [OBJECT], { hostModules: ['host.mjs'] }),
    ).rejects.toThrow('@stayingupwind/adapter: hostModules must be absolute module paths');
    expect(() => createAdapter({ classInstrumentationModules: ['./host.mjs'] })).toThrow(
      '@stayingupwind/adapter: classInstrumentationModules must be absolute module paths',
    );
    expect(() =>
      createAdapter({ classInstrumentationModules: [42] as unknown as readonly string[] }),
    ).toThrow('classInstrumentationModules must be absolute module paths');
    expect(() =>
      createAdapter({ classInstrumentationModules: '/host.mjs' as unknown as readonly string[] }),
    ).toThrow('classInstrumentationModules must be absolute module paths');
    expect(createAdapter({ classInstrumentationModules: ['/host.mjs'] }).name).toBe('upwind');
  });

  it('says a host module may be what imports what cannot be resolved', async () => {
    const { projectDir } = await fixture();
    const broken = path.join(projectDir, '..', `${path.basename(projectDir)}-broken.mjs`);
    await writeFile(broken, "import 'no-such-host-package';\nexport function register() {}\n");
    onTestFinished(async () => {
      await rm(broken, { force: true });
    });

    await expect(
      bundleDurableObjects(projectDir, [OBJECT], { hostModules: [broken] }),
    ).rejects.toThrow(
      'COUNTERS: the Durable Object module counter.ts, or a host module ahead of it, imports what cannot be resolved',
    );
  });
});

describe('a class Worker with host modules, under workerd', () => {
  it('registers each host with its env before the class is defined, through a register that throws', async () => {
    const { projectDir, hosts } = await fixture({
      // What the host's modules had done by the time the class module's own top level ran.
      'counter.ts': [
        "import { DurableObject } from 'cloudflare:workers';",
        'const before = JSON.stringify(globalThis.calls ?? []);',
        'export class Counter extends DurableObject {',
        '  fetch() { return Response.json({ before: JSON.parse(before), calls: globalThis.calls }); }',
        '}',
        '',
      ].join('\n'),
    });
    const outDir = path.join(projectDir, '.arkor');
    const blobs = new BlobStore(outDir);
    await blobs.init();
    // From the adapter's own option, as a build threads it to both kinds of class.
    const parts = await workerClassParts({
      projectDir,
      outDir,
      blobs,
      split: false,
      distDir: path.join(projectDir, '.next'),
      options: {
        durableObjects: [OBJECT],
        cloudflareWorkflows: [WORKFLOW],
        classInstrumentationModules: hosts(
          'recording.mjs',
          'throwing.mjs',
          'inert.mjs',
          'last.mjs',
        ),
      },
    });
    // The host's files are in the class Function's record, beside the class's own.
    const named = hosts('recording.mjs', 'throwing.mjs', 'inert.mjs', 'last.mjs').map((file) =>
      path.relative(projectDir, file).split(path.sep).join('/'),
    );
    const recorded = (kind: string): string[] | undefined =>
      parts.dependencies[kind]?.other.map((each) => each.file).toSorted(compareCodeUnits);

    expect(recorded('durable-object/COUNTERS')).toStrictEqual(
      ['counter.ts', ...named].toSorted(compareCodeUnits),
    );
    expect(recorded('cloudflare-workflow/JOBS')).toStrictEqual(
      ['job.ts', ...named].toSorted(compareCodeUnits),
    );

    const logged: string[] = [];
    const runtime = new Miniflare(
      convertV4MiniflareOptions({
        name: 'class-hosts',
        compatibilityDate: FUNCTION_COMPATIBILITY_DATE,
        compatibilityFlags: [...FUNCTION_COMPATIBILITY_FLAGS],
        modulesRoot: '/bundle',
        modules: [
          {
            type: 'ESModule',
            path: '/bundle/durable-object.mjs',
            contents: await mainModule(outDir, parts.functions.durableObjects?.['COUNTERS']),
          },
        ],
        bindings: { TOKEN: 'from-env' },
        durableObjects: { COUNTERS: { className: 'UpwindDurableObject', useSQLite: true } },
        cf: false,
        telemetry: { enabled: false },
        log: new Log(LogLevel.NONE),
        handleStructuredLogs: (entry) => {
          logged.push(entry.message);
        },
      }),
    );
    onTestFinished(async () => {
      await runtime.dispose();
    });
    const namespace = await runtime.getDurableObjectNamespace('COUNTERS');
    const response = await namespace
      .get(namespace.idFromName('first'))
      .fetch('https://object.test/');
    const expected = [
      { host: 'inert' },
      {
        host: 'recording',
        kind: 'durable-object',
        name: 'COUNTERS',
        token: 'from-env',
        keys: ['kind', 'name', 'env'],
        frozen: true,
      },
      { host: 'throwing' },
      { host: 'last', kind: 'durable-object', name: 'COUNTERS' },
    ];

    await expect(response.json()).resolves.toStrictEqual({ before: expected, calls: expected });

    await vi.waitFor(() => {
      expect(
        logged.some((message) =>
          message.includes("upwind: a host's class instrumentation failed to register"),
        ),
      ).toBe(true);
    });
  });

  it('tells a Workflow class’s hosts that it is one', async () => {
    const { projectDir, hosts } = await fixture();
    const [workflow] = await bundleCloudflareWorkflows(projectDir, [WORKFLOW], {
      hostModules: hosts('last.mjs'),
    });
    // The class Worker exports no handler of its own: a module that imports it answers instead.
    const runtime = new Miniflare(
      convertV4MiniflareOptions({
        name: 'workflow-hosts',
        compatibilityDate: FUNCTION_COMPATIBILITY_DATE,
        compatibilityFlags: [...FUNCTION_COMPATIBILITY_FLAGS],
        modulesRoot: '/bundle',
        modules: [
          {
            type: 'ESModule',
            path: '/bundle/probe.mjs',
            contents:
              "import { UpwindCloudflareWorkflow } from './cloudflare-workflow.mjs';\nexport default { fetch() { return Response.json({ calls: globalThis.calls, defined: typeof UpwindCloudflareWorkflow }); } };\n",
          },
          {
            type: 'ESModule',
            path: '/bundle/cloudflare-workflow.mjs',
            contents: workflow?.source ?? '',
          },
        ],
        cf: false,
        telemetry: { enabled: false },
        log: new Log(LogLevel.NONE),
      }),
    );
    onTestFinished(async () => {
      await runtime.dispose();
    });
    await runtime.ready;
    const response = await runtime.dispatchFetch('https://workflow.test/', {
      signal: AbortSignal.timeout(5000),
    });

    await expect(response.json()).resolves.toStrictEqual({
      calls: [{ host: 'last', kind: 'cloudflare-workflow', name: 'JOBS' }],
      defined: 'function',
    });
  });
});
