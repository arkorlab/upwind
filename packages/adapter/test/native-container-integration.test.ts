import { execFile, spawn, type ChildProcess } from 'node:child_process';
import { mkdir, mkdtemp, readFile, readdir, realpath, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';

import {
  isNodeContainerFunction,
  type FunctionSpec,
  type NodeContainerFunctionSpec,
} from '@stayingupwind/core/bundle';
import { createId } from '@stayingupwind/core/util';
import { afterEach, describe, expect, it } from 'vitest';

import { appFunctionsOf, type FunctionsContext } from '../src/app-functions.ts';
import { BlobStore } from '../src/blobs.ts';
import type { BuildContext, RouteCode } from '../src/collect.ts';
import { instrumentationOf } from '../src/instrumentation.ts';
import { reviewedNodeGypBuildSource } from './fixtures/native-node-gyp-source.ts';

const execute = promisify(execFile);
const ENABLED = process.env['UPWIND_NATIVE_FUNCTION_INTEGRATION'] === '1';
const CONTROL = 'native-function-ci-control-token-0000000000000000000000';
const ADDRESS = 'http://127.0.0.1:8080';
type NativeFixtureKind = 'direct' | 'prebuild';
/** A page of the Pages Router has its closure proved; the others carry the whole server output. */
type NativeRouteKind = 'app-route' | 'pages' | 'pages-api';
/** What a page may do and no proof takes: load a module by a name it is given. */
const PAST_THE_PROOFS = 'loaded.other=(name)=>{try{return require(name)}catch{return undefined}};';
const BINARY_PATHS: Readonly<Record<NativeFixtureKind, RegExp>> = {
  direct: /\/addon\.node$/u,
  prebuild: /\/prebuilds\/linux-x64\/node\.napi\.glibc\.node$/u,
};
const NAPI_SOURCE = `
#include <stddef.h>
typedef struct napi_env__* napi_env;
typedef struct napi_value__* napi_value;
extern int napi_create_string_utf8(napi_env, const char*, size_t, napi_value*);
extern int napi_set_named_property(napi_env, napi_value, const char*, napi_value);
__attribute__((visibility("default"))) napi_value napi_register_module_v1(napi_env env, napi_value exports) {
  napi_value text;
  if (napi_create_string_utf8(env, "native-function-real", 20, &text) != 0) return NULL;
  if (napi_set_named_property(env, exports, "message", text) != 0) return NULL;
  return exports;
}
`;

function runtimeManifest(deploymentId: string, routeKind: NativeRouteKind) {
  return {
    v: 3,
    routerReferences: 'one-pass' as const,
    deploymentId,
    nextVersion: '16.4.3',
    buildId: 'native-ci',
    config: { basePath: '', trailingSlash: false, poweredByHeader: false },
    routing: {
      beforeMiddleware: [],
      middlewareMatchers: [],
      beforeFiles: [],
      afterFiles: [],
      dynamicRoutes: [],
      onMatch: [],
      fallback: [],
      shouldNormalizeNextData: false,
      rsc: {
        header: 'RSC',
        varyHeader:
          'RSC, Next-Router-State-Tree, Next-Router-Prefetch, Next-Router-Segment-Prefetch',
        prefetchHeader: 'Next-Router-Prefetch',
        didPostponeHeader: 'x-nextjs-postponed',
        contentTypeHeader: 'text/x-component',
        suffix: '.rsc',
        prefetchSegmentHeader: 'Next-Router-Segment-Prefetch',
        prefetchSegmentSuffix: '.segment.rsc',
        prefetchSegmentDirSuffix: '.segments',
      },
    },
    entrypoints: [
      { id: '/native', pathname: '/native', kind: routeKind },
      { id: '/worker', pathname: '/worker', kind: 'app-route' as const },
      { id: '/edge', pathname: '/edge', kind: 'app-route' as const, runtime: 'edge' as const },
    ],
    prerenders: [],
    staticFiles: [],
  };
}

async function contextOf(
  directory: string,
  kind: NativeFixtureKind,
  { routeKind, code }: { readonly routeKind: NativeRouteKind; readonly code: string },
): Promise<FunctionsContext> {
  const distDir = path.join(directory, '.next');
  const outDir = path.join(directory, '.arkor');
  const server = path.join(distDir, 'server');
  await mkdir(server, { recursive: true });
  await writeFile(path.join(distDir, 'required-server-files.json'), '{"version":1,"config":{}}\n');
  await writeFile(
    path.join(directory, 'package.json'),
    '{"name":"native-function-ci","version":"1.0.0"}\n',
  );
  const binary = path.join(
    server,
    kind === 'prebuild' ? 'prebuilds/linux-x64/node.napi.glibc.node' : 'addon.node',
  );
  await mkdir(path.dirname(binary), { recursive: true });
  const source = path.join(directory, 'addon.c');
  await writeFile(source, NAPI_SOURCE);
  await execute('cc', ['-shared', '-fPIC', '-o', binary, source], {
    timeout: 30_000,
    maxBuffer: 1024 * 1024,
  });
  const native = path.join(server, 'native.cjs');
  const worker = path.join(server, 'worker.cjs');
  const edgeFile = path.join(server, 'edge.js');
  const nativeLoad =
    kind === 'prebuild' ? "require('node-gyp-build')(__dirname)" : "require('./addon.node')";
  await writeFile(
    native,
    `const loaded={routeModule:{distDir:'original-build-location'},handler:async(_req,res)=>{const addon=${nativeLoad};res.setHeader('content-type','text/plain');res.setHeader('x-native-dist',loaded.routeModule.distDir);res.end(addon.message)}};${code}module.exports=Promise.resolve(loaded);\n`,
  );
  const nativeAssets: Record<string, string> = {
    '.next/server/native.cjs': native,
    [path.relative(directory, binary)]: binary,
  };
  if (kind === 'prebuild') {
    const loader = path.join(directory, 'node_modules/node-gyp-build');
    await mkdir(loader, { recursive: true });
    const metadata = path.join(loader, 'package.json');
    const runtime = path.join(loader, 'node-gyp-build.js');
    await writeFile(
      metadata,
      '{"name":"node-gyp-build","version":"4.8.4","main":"node-gyp-build.js"}\n',
    );
    await writeFile(runtime, reviewedNodeGypBuildSource());
    nativeAssets['node_modules/node-gyp-build/package.json'] = metadata;
    nativeAssets['node_modules/node-gyp-build/node-gyp-build.js'] = runtime;
  }
  await writeFile(worker, "exports.handler=async(_req,res)=>{res.end('worker-only')};\n");
  await writeFile(
    edgeFile,
    "globalThis._ENTRIES??={};globalThis._ENTRIES.edge_route={handler:async()=>new Response('edge-only')};\n",
  );
  const edge = {
    id: '/edge',
    entryKey: 'edge_route',
    handlerExport: 'handler',
    files: [edgeFile],
    wasm: [],
    inlineAssets: [],
    env: {},
  };
  const routes: RouteCode[] = [
    {
      id: '/native',
      kind: routeKind,
      module: { id: '/native', filePath: native },
      edge: undefined,
      chunks: [],
      wasm: [],
      assets: nativeAssets,
    },
    {
      id: '/worker',
      kind: 'app-route',
      module: { id: '/worker', filePath: worker },
      edge: undefined,
      chunks: [],
      wasm: [],
      assets: { '.next/server/worker.cjs': worker },
    },
    {
      id: '/edge',
      kind: 'app-route',
      module: undefined,
      edge,
      chunks: [],
      wasm: [],
      assets: { '.next/server/edge.js': edgeFile },
    },
  ];
  const blobs = new BlobStore(outDir);
  await blobs.init();
  const ownHook = path.join(server, 'instrumentation.js');
  const hostHook = path.join(directory, 'host-hook.cjs');
  await writeFile(
    ownHook,
    "exports.register=async()=>{globalThis.__upwindHookCalls.push(require('./instrumentation-dependency.cjs'))};\n",
  );
  await writeFile(
    path.join(server, 'instrumentation-dependency.cjs'),
    "module.exports='project';\n",
  );
  await writeFile(
    `${ownHook}.nft.json`,
    JSON.stringify({ version: 1, files: ['instrumentation-dependency.cjs'] }),
  );
  await writeFile(hostHook, "exports.register=async()=>{globalThis.__upwindHookCalls=['host']};\n");
  const hook = await instrumentationOf(distDir, outDir, false, {
    hosts: [hostHook],
    repoRoot: directory,
  });
  return {
    ctx: {
      projectDir: directory,
      repoRoot: directory,
      distDir,
      nextVersion: '16.4.3',
      config: { basePath: '' },
    } as unknown as BuildContext,
    outDir,
    blobs,
    cacheHostModule: undefined,
    sourceMaps: undefined,
    keptMaps: undefined,
    manifests: [],
    hook,
    edgeInstrumentation: undefined,
    cacheHandlers: undefined,
    middleware: { output: undefined, node: [], edge: [], chunks: [], wasm: [] },
    modules: routes.flatMap((route) => (route.module === undefined ? [] : [route.module])),
    routes,
    edgeEntries: [edge],
    chunks: [],
    wasm: [],
    shipped: [],
    staticBlobs: [],
    files: { app: { files: [] }, middleware: { files: [] } },
    workflowSdk: false,
    previewData: false,
  };
}

async function stop(child: ChildProcess): Promise<void> {
  if (child.exitCode !== null || child.signalCode !== null) return;
  const stopped = new Promise<void>((resolve) => {
    child.once('exit', () => {
      resolve();
    });
  });
  child.kill('SIGTERM');
  const kill = setTimeout(() => child.kill('SIGKILL'), 2000);
  try {
    await stopped;
  } finally {
    clearTimeout(kill);
  }
}

function nativeArtifact(spec: FunctionSpec | undefined): NodeContainerFunctionSpec {
  if (spec === undefined || !isNodeContainerFunction(spec))
    throw new Error('No native artifact was produced');
  return spec;
}

async function assertPrebuildArchive(kind: NativeFixtureKind): Promise<void> {
  if (kind !== 'prebuild') return;
  const originals = (await readdir('/bundle', { recursive: true })).filter((file) =>
    file.endsWith('node_modules/node-gyp-build/node-gyp-build.js'),
  );
  const original = originals[0];
  if (original === undefined || originals.length !== 1)
    throw new Error('The relocated artifact must retain one original native loader');

  await expect(readFile(path.join('/bundle', original), 'utf8')).resolves.toBe(
    reviewedNodeGypBuildSource(),
  );
}

describe.skipIf(!ENABLED)('linux native Function artifact integration', () => {
  let directory: string | undefined;
  let child: ChildProcess | undefined;

  afterEach(async () => {
    if (child !== undefined) await stop(child);
    if (directory !== undefined) await rm(directory, { recursive: true, force: true });
    // This opt-in CI job creates /bundle as an empty, dedicated extraction root.
    if (ENABLED) {
      const files = await readdir('/bundle');
      for (const file of files)
        await rm(path.join('/bundle', file), { recursive: true, force: true });
    }
  });

  it.each([
    { kind: 'direct', routeKind: 'app-route', carries: 'server', code: '' },
    { kind: 'prebuild', routeKind: 'app-route', carries: 'server', code: '' },
    { kind: 'direct', routeKind: 'pages-api', carries: 'server', code: '' },
    { kind: 'prebuild', routeKind: 'pages', carries: 'server', code: PAST_THE_PROOFS },
    { kind: 'direct', routeKind: 'pages', carries: 'proved', code: '' },
    { kind: 'prebuild', routeKind: 'pages', carries: 'proved', code: '' },
  ] as const)(
    'loads a real $kind N-API binary for a $routeKind route through a $carries Node artifact and keeps another Function on Workers',
    async ({ kind, routeKind, carries, code }) => {
      const prefix = path.join(tmpdir(), 'upwind-native-runtime-ci-');
      const temporary = await mkdtemp(prefix);
      directory = await realpath(temporary);
      const context = await contextOf(directory, kind, { routeKind, code });
      const manifest = runtimeManifest(createId('dpl'), routeKind);
      const functions = await appFunctionsOf(context, manifest, undefined);
      const primary = functions.built.find((entry) => entry.name === 'app');
      const native = functions.built.find((entry) => isNodeContainerFunction(entry.built.spec));

      const primarySpec = primary?.built.spec;

      expect({
        version: functions.runtimeManifest.v,
        worker: primarySpec?.runtime,
        nativeName: native?.name,
        edgeOnWorker:
          primarySpec !== undefined &&
          !isNodeContainerFunction(primarySpec) &&
          primarySpec.modules.some((module) => module.name === 'edge.cjs'),
      }).toStrictEqual({ version: 12, worker: undefined, nativeName: 'app-2', edgeOnWorker: true });
      expect(functions.plan).toMatchObject({ nativeFunctions: [{ name: 'app-2', carries }] });

      const node = nativeArtifact(native?.built.spec);
      const archive = path.join(directory, 'native.tar.gz');
      await writeFile(
        archive,
        await readFile(path.join(context.outDir, 'blobs', node.artifact.sha256)),
      );
      await mkdir('/bundle', { recursive: true });
      await execute('tar', ['--no-same-owner', '-xzf', archive, '-C', '/bundle'], {
        timeout: 5000,
      });
      const selected = JSON.parse(await readFile('/bundle/upwind/native.json', 'utf8')) as {
        modules: { path: string; sha256: string }[];
      };

      expect(selected.modules).toHaveLength(1);
      expect(selected.modules[0]?.path).toMatch(BINARY_PATHS[kind]);

      await assertPrebuildArchive(kind);

      const instrumentation = await execute(
        process.execPath,
        [
          '--input-type=module',
          '-e',
          "import {createRequire} from 'node:module';const require=createRequire(import.meta.url);await require('/bundle/upwind/instrumentation.cjs').register();console.log(JSON.stringify(globalThis.__upwindHookCalls));",
        ],
        { timeout: 5000, maxBuffer: 1024 },
      );

      expect(instrumentation.stdout.trim()).toBe('["host","project"]');

      child = spawn(process.execPath, ['/bundle/upwind/server.mjs'], {
        stdio: ['ignore', 'pipe', 'pipe'],
        env: {
          ...process.env,
          ARKOR_NODE_RUNTIME: JSON.stringify({
            v: 1,
            deploymentId: manifest.deploymentId,
            functionName: native?.name,
            controlToken: CONTROL,
            capabilities: { services: {} },
          }),
        },
      });

      await expect
        .poll(
          async () => {
            if (child?.exitCode !== null)
              throw new Error('The assembled Node service exited before readiness');
            try {
              return (
                await fetch(`${ADDRESS}/__upwind/ready`, {
                  headers: { 'x-upwind-control-token': CONTROL },
                  signal: AbortSignal.timeout(1000),
                })
              ).status;
            } catch {
              return 0;
            }
          },
          { timeout: 15_000, interval: 100 },
        )
        .toBe(200);

      const response = await fetch(ADDRESS, {
        headers: {
          'x-upwind-control-token': CONTROL,
          'x-upwind-request-url': 'https://native.example/native',
        },
        signal: AbortSignal.timeout(5000),
      });

      expect({
        status: response.status,
        body: await response.text(),
        dist: response.headers.get('x-native-dist'),
      }).toStrictEqual({ status: 200, body: 'native-function-real', dist: '.next' });

      const other = await fetch(ADDRESS, {
        headers: {
          'x-upwind-control-token': CONTROL,
          'x-upwind-request-url': 'https://native.example/worker',
        },
        signal: AbortSignal.timeout(5000),
      });

      expect(other.status).toBe(421);

      await other.body?.cancel();
    },
    90_000,
  );
});
