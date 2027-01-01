---
title: Adapter reference
description: '`@stayingupwind/adapter` in full: its exports, every option of `createAdapter`, what it reads from Next.js and what it reaches into, the build-time audits and their limits, and the environment variables it reads.'
sidebar: Adapter
---

`@stayingupwind/adapter` is a [Next.js deployment adapter](https://nextjs.org/docs/app/api-reference/adapters). `next build` calls it with a description of the application, and it writes a deployment bundle under `.arkor/`: `bundle.json`, the content-addressed blobs it names, and the Functions that run your code under `@stayingupwind/runtime`. A build needs no credentials and makes no service calls; uploading the bundle is the host's job. This page is for hosts, for tool authors and for anyone debugging a build. To deploy an app, start at [How it works](/docs/concepts/how-it-works).

::pm{type="install" pkg="@stayingupwind/adapter" dev}

## Naming the adapter

`upwind build` and `upwind deploy` name the adapter for you through `NEXT_ADAPTER_PATH`. To run `next build` yourself, name it in `next.config` or in the environment:

```ts title="next.config.ts"
import { createRequire } from 'node:module';

import type { NextConfig } from 'next';

const config: NextConfig = {
  adapterPath: createRequire(import.meta.url).resolve('@stayingupwind/adapter'),
};

export default config;
```

```sh
NEXT_ADAPTER_PATH=$(node -e "console.log(require.resolve('@stayingupwind/adapter'))") next build
```

Both name a module whose default export is a `NextAdapter`. A host that needs options writes a two-line module of its own and names that instead:

```ts title="host-adapter.mjs"
import { createAdapter } from '@stayingupwind/adapter';

export default createAdapter({
  cacheHostModule: '/srv/host/cache-host.mjs',
  sourceMaps: 'project',
});
```

## Package

| Entry point                             | What it is                                                                                                                                          | Types              |
| --------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------ |
| `@stayingupwind/adapter`                | The adapter and its helpers (`./dist/index.js`)                                                                                                     | standalone `.d.ts` |
| `@stayingupwind/adapter/project-config` | `findProjectConfigFile`, `readProjectConfigFile`; see [Configuration reference](/docs/reference/configuration#reading-the-file-from-your-own-tools) | standalone `.d.ts` |

| Field           | Value                                                                                                                                                              |
| --------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Peer dependency | `next >=16.2.0 <17`                                                                                                                                                |
| Node.js         | `>=24`                                                                                                                                                             |
| Dependencies    | `@jridgewell/sourcemap-codec`, `@jridgewell/trace-mapping`, `@stayingupwind/core`, `@stayingupwind/runtime`, `jsonc-parser`, `oxc-parser`, `rolldown`, `smol-toml` |

The main entry ships standalone declarations beside `dist/index.js`, as `./project-config` does: `createAdapter`, `AdapterOptions`, `UpwindConfig`, `DeployConfig` and the rest of what it exports. Both entries are found through the `types` condition of `exports`, so `moduleResolution` `bundler`, `node16` and `nodenext` see the declarations and `node10` does not.

## Exports

| Export                                                                                   | Kind            | Description                                                                                                                                           |
| ---------------------------------------------------------------------------------------- | --------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------- |
| `default`                                                                                | `NextAdapter`   | The adapter with no host options of its own, configured from the environment (see [The default export](#the-default-export)).                         |
| `createAdapter(options?)`                                                                | function        | An adapter configured by a host. See [createAdapter(options)](#createadapteroptions).                                                                 |
| `AdapterOptions`                                                                         | type            | The options of `createAdapter`                                                                                                                        |
| `UpwindPlugin`                                                                           | type            | A plugin that can edit the Next.js config                                                                                                             |
| `UpwindPluginContext`                                                                    | type            | The phase, Next.js version, project directory and target passed to a plugin                                                                           |
| `OUT_DIR_NAME`                                                                           | `'.arkor'`      | The output directory under the project                                                                                                                |
| `BUNDLE_FILE`                                                                            | `'bundle.json'` | The bundle's file name in `OUT_DIR_NAME`                                                                                                              |
| `bundleDurableObjects(projectDir, declarations, options?)`                               | function        | Bundles Durable Object classes for local tools; returns `BundledDurableObject[]` (`declaration`, `source`, `inputs`, `wasmModules`, `trace`, `map?`)  |
| `BundledDurableObject`                                                                   | type            | One bundled class                                                                                                                                     |
| `UpwindConfig`                                                                           | type            | The input shape of `upwind.config.ts`                                                                                                                 |
| `DeployConfig`                                                                           | type            | The validated `deploy` key                                                                                                                            |
| `readProjectConfig(projectDir, hostConfigFiles?)`                                        | function        | Reads and validates the project's configuration file, as the build does                                                                               |
| `RuntimeTarget`                                                                          | type            | `'cloudflare' \| 'node'`                                                                                                                              |
| `bundleCloudflareWorkflows(projectDir, declarations, options?)`                          | function        | Bundles Workflow classes for local tools; returns their source and watched inputs                                                                     |
| `buildCloudflareWorkflowFunctions({ projectDir, outDir, declarations, sourceMaps?, … })` | function        | Writes Workflow Functions' blobs under `outDir/blobs` and returns `functions`, `declarations`, `sourceMaps` and `dependencies`, with no Next.js build |
| `BundledCloudflareWorkflow`                                                              | type            | One bundled Workflow class                                                                                                                            |

The `options` of both bundle helpers are `{ outDir?, sourceMaps?, mode?: 'development' | 'production', onSourceFile?(file) }`, and `hostModules?`: the same absolute paths as `classInstrumentationModules`, which `buildCloudflareWorkflowFunctions` also takes. The adapter's `name`, as Next.js prints it, is `upwind`.

## The default export

The default export is `createAdapter(environmentOptions())`: the options below, read from the environment when the adapter module is loaded.

| Variable                                     | Option it sets                                                                                                                                                                                                                                                                                                                                                                     |
| -------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `UPWIND_BUILD_SPLIT_ROUTING=1`               | `functions.splitRouting: true`                                                                                                                                                                                                                                                                                                                                                     |
| `UPWIND_BUILD_SPLIT_BY_SIZE=1`               | With the variable above: `functions.split: { maxMiB: 40, maxCodeMiB: 20, projects: 'over-limit' }`. Where `UPWIND_FUNCTION_LIMIT_BYTES` names a size, `limitBytes` is that size and `maxMiB` is no more than it.                                                                                                                                                                   |
| `UPWIND_BUILD_NODE_CONTAINERS=0`             | `functions.nodeContainers: false`                                                                                                                                                                                                                                                                                                                                                  |
| `UPWIND_CACHE_HOST_MODULE` (non-empty)       | `cacheHostModule`. The three below are read only when this is set, except the last with both split variables above.                                                                                                                                                                                                                                                                |
| `UPWIND_UNSHIPPED_OUTPUTS=prefetch-segments` | `unshippedOutputs: 'prefetch-segments'`                                                                                                                                                                                                                                                                                                                                            |
| `UPWIND_UNSHIPPED_PRERENDER_BODIES`          | unset, empty or `auto`: `{ minBytes: 16 KiB, maxBytes: 32 MiB, when: 'over-limit' }`. `large`: `{ minBytes: 1 MiB, maxBytes: 32 MiB }`, in every build. `none`: not set. Anything else throws `@stayingupwind/adapter: UPWIND_UNSHIPPED_PRERENDER_BODIES must be auto, large or none, not "<value>"`.                                                                              |
| `UPWIND_FUNCTION_LIMIT_BYTES`                | 1 to 67108864 bytes. With `auto`: `unshippedPrerenderBodies.limitBytes`; `large` and `none` only have it checked. With both split variables above, whichever of those is set: `functions.split.limitBytes`. Unset or empty: not set. Anything else throws `@stayingupwind/adapter: UPWIND_FUNCTION_LIMIT_BYTES must be a whole number of bytes from 1 to 67108864, not "<value>"`. |
| `UPWIND_WORKFLOW_WORLD_MODULE` (non-empty)   | `workflowWorldModule`                                                                                                                                                                                                                                                                                                                                                              |

When `upwind build` names the adapter itself for the Cloudflare target (you did not set `NEXT_ADAPTER_PATH`), it sets `UPWIND_BUILD_SPLIT_ROUTING=1`. It also sets `UPWIND_BUILD_NODE_CONTAINERS=0`, unless that variable or `UPWIND_CACHE_HOST_MODULE` is set already, as neither `upwind deploy` nor a preview starts a Node.js Container. It leaves an existing `UPWIND_CACHE_HOST_MODULE` in place. Otherwise, if the adapter and `upwind` versions match, it sets `UPWIND_CACHE_HOST_MODULE` to Upwind's cache host and `UPWIND_BUILD_SPLIT_BY_SIZE=1`. If `UPWIND_CACHE_HOST_MODULE` is unset and the versions differ, it warns `upwind: @stayingupwind/adapter <version> is installed, and this is upwind <version>, so the Functions are built without the runtime cache's host — install the same version of both`. `upwind deploy` always names the cache host and sets `UPWIND_UNSHIPPED_OUTPUTS=prefetch-segments`. It sets both split variables, and `UPWIND_BUILD_NODE_CONTAINERS` as `upwind build` does, whenever the adapter is the project's own `@stayingupwind/adapter`, also where `NEXT_ADAPTER_PATH` names that one. A build that neither sets `UPWIND_BUILD_SPLIT_BY_SIZE` for is given it empty, so that no build inherits another's. `upwind deploy` sets `UPWIND_WORKFLOW_WORLD_MODULE` to [Upwind's World](/docs/storage/workflows#the-world-is-the-hosts). `upwind build` does so only when it selects Upwind's cache host and no World is set. Durable Objects, Cloudflare Workflows, route gates and the target come from their own variables, listed under [Environment variables](#environment-variables).

## createAdapter(options)

```ts
function createAdapter(options?: AdapterOptions): NextAdapter;
```

Every option is optional. With none, the bundle has no cache: every cache read is a miss, so it serves what the build produced and revalidates nothing.

| Option                        | Type                                                                                                          | Default                                    | Description                                                                                                                                                                                          |
| ----------------------------- | ------------------------------------------------------------------------------------------------------------- | ------------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `target`                      | `'cloudflare' \| 'node'`                                                                                      | `UPWIND_BUILD_TARGET`, else `'cloudflare'` | The runtime built for. `'node'` writes a [Node.js server](#the-nodejs-target) instead of Functions.                                                                                                  |
| `plugins`                     | `readonly UpwindPlugin[]`                                                                                     | `[]`                                       | Plugins to run in order each time Next.js loads the config.                                                                                                                                          |
| `durableObjects`              | `DurableObjectDeclaration[]`                                                                                  | `UPWIND_DURABLE_OBJECTS`                   | Host-registered Durable Object classes, each built into a Function of its own. [Details](#durable-objects).                                                                                          |
| `cloudflareWorkflows`         | `CloudflareWorkflowDeclaration[]`                                                                             | `UPWIND_CLOUDFLARE_WORKFLOWS`              | Host-registered Cloudflare Workflow classes. [Details](#cloudflare-workflows).                                                                                                                       |
| `cacheHostModule`             | `string` (absolute path)                                                                                      | none                                       | The module `arkor:cache-host` resolves to, bundled into the app Function's runtime. The cache reads and writes through it.                                                                           |
| `unshippedOutputs`            | `'none' \| 'prefetch-segments'`                                                                               | `'none'`                                   | `'prefetch-segments'` records every prefetch segment but ships no body for it, for a host that serves them itself.                                                                                   |
| `unshippedPrerenderBodies`    | `{ minBytes: number; maxBytes: number; when?: 'always' \| 'over-limit'; limitBytes?: number }`                | unset                                      | Leaves completed Node.js App Router HTML and whole RSC bodies within the inclusive byte range out of the Function.                                                                                   |
| `hostConfigFiles`             | `string[]`                                                                                                    | `[]`                                       | Extra configuration file names, read after `upwind.*` and before `vercel.json`.                                                                                                                      |
| `instrumentationModules`      | `string[]` (absolute paths)                                                                                   | `[]`                                       | Host instrumentation hooks, run before the project's in both Functions.                                                                                                                              |
| `edgeInstrumentationModules`  | `string[]` (absolute paths)                                                                                   | `[]`                                       | Edge-safe host hooks for edge-runtime code. Not inherited from `instrumentationModules`.                                                                                                             |
| `classInstrumentationModules` | `string[]` (absolute paths)                                                                                   | `[]`                                       | Host modules evaluated before the class in every Durable Object and Workflow Worker. [Details](#instrumentation).                                                                                    |
| `clientInstrumentationSource` | `string` (source text)                                                                                        | none                                       | A browser module run before React hydrates. Production builds only. Needs Next.js 16.3.                                                                                                              |
| `workflowWorldModule`         | `string` (absolute path)                                                                                      | none                                       | Exports `createWorld()`, the World the Workflow SDK keeps its runs in. A project that names another in `WORKFLOW_TARGET_WORLD` stops the build.                                                      |
| `sourceMaps`                  | `boolean \| 'project'`                                                                                        | `false`                                    | Carry source maps as blobs nothing serves. `'project'` keeps each Function's map to the project's own files.                                                                                         |
| `functions.split`             | `{ maxMiB: number; maxCodeMiB: number; projects?: 'all' \| 'opted-in' \| 'over-limit'; limitBytes?: number }` | none                                       | When the app's routes are split across Functions, and into what sizes. [Details](#splitting-across-functions). Upwind 0.11.0 adds `'over-limit'` for `projects` and the optional `limitBytes` field. |
| `functions.splitRouting`      | `boolean`                                                                                                     | `false`                                    | Places a mixed app's Rust and Go routes in Functions of their own.                                                                                                                                   |
| `functions.nodeContainers`    | `boolean`                                                                                                     | `true`                                     | Whether the host runs a Function that loads a native addon in a Node.js Container. With `false`, an addon a route cannot do without stops the build, which names what to use in its place.           |

### Errors when the adapter is created

These are thrown by `createAdapter` itself, before any build output is written.

| Message                                                                                                                           | Cause                                     |
| --------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------- |
| `@stayingupwind/adapter: target must be cloudflare or node`                                                                       | Another `target`                          |
| `@stayingupwind/adapter: UPWIND_BUILD_TARGET must be cloudflare or node`                                                          | Another value in the variable             |
| `@stayingupwind/adapter: target <a> conflicts with UPWIND_BUILD_TARGET=<b>`                                                       | The option and the variable disagree      |
| `@stayingupwind/adapter: the node target uses its persistent local cache; remove cacheHostModule or select the cloudflare target` | `cacheHostModule` with the Node.js target |
| `@stayingupwind/adapter: functions.split.maxMiB must be more than 0 and at most 64, got <n>`                                      | `maxMiB` out of range                     |
| `@stayingupwind/adapter: functions.split.maxCodeMiB must be more than 0, got <n>`                                                 | `maxCodeMiB` not positive                 |
| `@stayingupwind/adapter: functions.split.projects must be 'all', 'opted-in' or 'over-limit', got <value>`                         | Another `projects`                        |
| `@stayingupwind/adapter: functions.split.limitBytes must be a positive integer of at most 67108864, got <value>`                  | A bad `limitBytes`                        |
| `@stayingupwind/adapter: unshippedPrerenderBodies requires positive integer minBytes <= maxBytes`                                 | A bad range                               |
| `@stayingupwind/adapter: unshippedPrerenderBodies.when must be 'always' or 'over-limit', got <value>`                             | Another `when`                            |
| `@stayingupwind/adapter: unshippedPrerenderBodies.limitBytes must be a positive integer of at most 67108864, got <value>`         | A bad `limitBytes`                        |
| `@stayingupwind/adapter: unshippedPrerenderBodies.limitBytes requires when: 'over-limit'`                                         | `limitBytes` without that `when`          |
| `@stayingupwind/adapter: functions.split.maxMiB must be more than 0 and at most <n> (the host's limitBytes), got <n>`             | `maxMiB` past `limitBytes`                |
| `@stayingupwind/adapter: unshippedPrerenderBodies requires a nonempty cacheHostModule exporting createBundleBlobReader`           | No `cacheHostModule`                      |
| `@stayingupwind/adapter: edgeInstrumentationModules must be absolute module paths`                                                | A relative path                           |
| `@stayingupwind/adapter: classInstrumentationModules must be absolute module paths`                                               | A relative path                           |

### plugins

Plugins passed to `createAdapter` run each time Next.js loads the config. In production builds, they run before any plugins in [`upwind.config.ts`](/docs/reference/configuration#plugins). This example disables the `X-Powered-By` header for production builds.

```ts title="host-adapter.ts"
import { createAdapter, type UpwindPlugin } from '@stayingupwind/adapter';

const headers = {
  name: 'headers',
  modifyConfig(config, { phase }) {
    if (phase === 'phase-production-build') config.poweredByHeader = false;
  },
} satisfies UpwindPlugin;

export default createAdapter({ plugins: [headers] });
```

Give each plugin a nonblank `name`. The `modifyConfig` hook is optional. Upwind runs the hooks in registration order, awaiting each one. Edit the normalized config in place. Each hook sees the same object and its return value is ignored. If a hook throws or rejects, Upwind names the plugin and stops there.

The read-only `context` gives you Next.js's `phase` and `nextVersion`, the absolute `projectDir` and the selected `target` (`cloudflare` or `node`). Upwind then checks the edited config and applies its own settings. When `upwind dev` supplies `UPWIND_DEV_ADDRESS`, the adapter reserves `/__upwind` ahead of plugin rewrites. Plain `next dev` leaves the rewrites alone when that variable is unset. Plugins stay out of the deployed Functions.

Set `distDir`, `basePath` and `adapterPath` in `next.config`. By the time hooks run, Next.js has checked the output directory, derived the development and asset paths and loaded the adapter. These settings and the derived `distDirRoot` are read-only. Changing them in a hook fails the config load.

Next.js supplies `projectDir` from 16.3 onward. On 16.2 the adapter uses the directory recorded by `next build`, and `upwind dev` sets `UPWIND_PROJECT_DIR` to the app's absolute path during startup. If you start the 16.2 dev server another way, set that variable to the app's absolute path or unset it and start in the app directory. Without an absolute path, the adapter falls back to the working directory.

### target

`'node'` builds a self-contained Node.js server in `.arkor/node/` instead of Functions; see [The Node.js target](#the-nodejs-target). When both the option and `UPWIND_BUILD_TARGET` are set they must agree. `upwind build --target=node` sets the variable.

### cacheHostModule and the unshipped options

`cacheHostModule` is bundled into the app Function's runtime and minified with it: its functions and classes keep their names, but variables and parameters are renamed. A module that reads its own parameter names through `Function.prototype.toString()` breaks. The middleware Function is built without it.

`unshippedOutputs: 'prefetch-segments'` and `unshippedPrerenderBodies` both require the host module to export `createBundleBlobReader` (from `@stayingupwind/runtime/bundle-blobs`). The Function reads a body it was not given through that reader.

- **Prefetch segments.** Partial Prefetching writes one output per prefetchable segment; on one measured build they were 37% of the Function. With `'prefetch-segments'` they are recorded in the bundle (`segmentPath`, `parentOutputId`) but not shipped. A host that exports no reader answers such a prefetch `404`, and the client navigates without it.
- **Prerender bodies.** The range applies to each body on its own. Small bodies, reusable or postponed shells, error documents, Pages Router and edge-runtime outputs always ship. `when: 'always'`, the default, leaves the whole range out of every build. `when: 'over-limit'` first lays the Functions out with every body, and only if an app Function is over the 64 MiB limit lays them out again without the largest bodies in the range, as many as bring every Function within it. The rest of the range ships — except in a build split into as many app Functions as a bundle may have, 32, which leaves the whole range out: laid out again, its routes could be put together differently and past the limit. A build that the whole range does not bring within the limit fails with the size audit's message, unless its routes can be split: with `functions.split.projects: 'over-limit'` they are. A split that brings every Function under the limit keeps the bodies. One that does not is laid out again without them, in the same way. A Function that needs an unshipped body waits for the reader and fails if the bytes are missing or the wrong length. The build checks that the export exists, without running the module.
- **A host's own limit.** A host that takes a Function only at less than 64 MiB names that size in `limitBytes`, with `when: 'over-limit'`. All three sizes are in bytes: `minBytes` and `maxBytes` of a body, `limitBytes` of a Function. Bodies are then left out of a build that is over the host's limit, until every app Function fits it. The size audit stays at 64 MiB, so `limitBytes` never fails a build: a Function the range cannot bring within it is built without the bodies that help, with a warning, and the host decides. `functions.split.maxMiB` must not be more than `limitBytes`. The default export takes it from `UPWIND_FUNCTION_LIMIT_BYTES` ([The default export](#the-default-export)).

### Instrumentation

| Option                        | Where it runs                                       | Order and isolation                                                                                                                                                                                                                                                                         |
| ----------------------------- | --------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `instrumentationModules`      | Both Functions, Node.js runtime                     | The host's `register` and `onRequestError` run first, inside a `try`; then the project's `instrumentation` file.                                                                                                                                                                            |
| `edgeInstrumentationModules`  | Edge-runtime code, with the `edge-light` condition  | Host hooks first; a host failure is logged and isolated. Must bundle into one module; extra emitted assets are refused.                                                                                                                                                                     |
| `classInstrumentationModules` | Every Durable Object and Cloudflare Workflow Worker | Evaluated in order before the class module; each `register(info)` is then called synchronously, once per isolate. A `register` that throws is logged and the class is still defined. Not inherited from `instrumentationModules`.                                                           |
| `clientInstrumentationSource` | The browser, before hydration                       | Written under `.arkor/` and appended to Next.js's `instrumentationClientInject` (16.3+). On 16.2 the build throws: ``@stayingupwind/adapter: this Next.js has no `instrumentationClientInject`, which arrived in 16.3; a host that needs `clientInstrumentationSource` needs that release`` |

A class Worker carries the class's code alone, so `classInstrumentationModules` is a contract of its own rather than a Next.js hook. A module may export:

```ts
export function register(info: { kind: string; name: string; env: unknown }): void;
```

`kind` is `'durable-object'` or `'cloudflare-workflow'`, `name` is the registration's `name`, and `env` is the Worker's environment as `cloudflare:workers` exports it — the bindings the class's own `env` holds. Nothing else is passed; a module that needs more imports `cloudflare:workers` itself. `register` runs as the Worker's modules are evaluated, after every host module has been evaluated and before the class module's top level, outside any request: a Worker can do no I/O there, so a host keeps what it is handed for later. A returned promise is not awaited, and a module that throws while it is evaluated is not caught. The modules are bundled, recorded in `dependencies.json` and audited as the class's own files are. Left out or empty, every class Worker is byte for byte what it was.

### sourceMaps

`true` or `'project'` turns on `productionBrowserSourceMaps` and `experimental.serverSourceMaps`, builds the Functions with maps, and **moves every `.map` out of the static files**, so they travel as blobs the host stores and nothing serves. Maps are kept through your own `compiler.runAfterProductionCompile`. Index maps are flattened. With `'project'`, a Function's map covers only the project's own files; a browser map is kept whole.

## What the adapter changes in your config

`modifyConfig` runs for every phase.

| Phase                         | Change                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| ----------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| development server            | Two `beforeFiles` rewrites reserve `/__upwind` for the address in `UPWIND_DEV_ADDRESS`. Without the variable (plain `next dev`), nothing changes.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| production build              | `supportsImmutableAssets = true` (content-addressed `/_next/static/immutable/*`; 16.3+)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| production build (Cloudflare) | `experimental.cpus = 1` and `experimental.memoryBasedWorkersCount = false` when `UPWIND_LOCAL_RESOURCES=1` and you did not choose `cpus`. On Bun, always both with local storage, and no message. Prints once: ``@stayingupwind/adapter: this build has the project's local storage in it, so its pages are rendered in one process. Set `experimental.cpus` yourself to decide otherwise — a page that reads storage while it prerenders then fails in every process but one.``                                                                                                                                                                       |
| production build (Cloudflare) | The Workflow SDK's own Worlds (`@workflow/world-local`, `@workflow/world-vercel`) are aliased to modules that refuse, unless you aliased them                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| production build              | Source maps and client instrumentation, as above                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| production build              | Turbopack's client polyfills are replaced with a `URL.canParse` fallback, when Next.js's default browser targets are in use and you set no Browserslist or alias of your own                                                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| production build (Cloudflare) | A custom Webpack server `output.chunkFilename` must be a relative `.js` path under `server/chunks`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| production build (Cloudflare) | :badge[Next release]{tone="next"} `bottleneck` and `p-queue` are added to `serverExternalPackages`, each unless you list it there or in `transpilePackages`, for [queues of jobs](/docs/develop/npm-packages#queues-of-jobs)                                                                                                                                                                                                                                                                                                                                                                                                                           |
| production build (Cloudflare) | `postgres` and `@modelcontextprotocol/server` are added to `serverExternalPackages`, each unless you list it there or in `transpilePackages`. The Function's bundler then resolves [PostgreSQL clients](/docs/storage/external-databases) and the MCP SDK's schema validator to their Workers builds. `@neondatabase/serverless`, `ioredis`, `mariadb`, `mysql2`, `nodemailer`, `redis`, `@redis/client`, `sequelize` and `undici` are added in the same way, for [their clients](/docs/storage/external-databases#what-works). The adapter also adds `bluebird`, `es6-promise` and `rsvp` so promise callbacks run in the request that scheduled them |
| production build              | Refuses a `distDir` in `public/` before the build writes to it (not for a static export)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| production build on Bun       | `experimental.workerThreads = true`, and `experimental.useTypeScriptCli = false` when the project's TypeScript has the compiler API (`typescript/lib/typescript.js`)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| both phases                   | Rust routes are configured                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             |

## What the adapter writes

| Path                                                                    | What it is                                                                                                                                                                                                                                                                   |
| ----------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `.arkor/bundle.json`                                                    | The deployment bundle. See [Build output](/docs/concepts/build-output).                                                                                                                                                                                                      |
| `.arkor/blobs/<sha256>`                                                 | Every file the bundle names, by content hash                                                                                                                                                                                                                                 |
| Functions: `app`, `middleware`, `workflow`                              | The app Function (`app.cjs`, `index.mjs`, `edge.cjs` where needed, `wasm.mjs` and `wasm/<sha256>.wasm` where needed). The middleware Function when the app has middleware. The workflow Function for a Workflow SDK build.                                                   |
| `app-2`, `app-3`, …                                                     | The app Functions after the first, in a split build (`functions.split`)                                                                                                                                                                                                      |
| `functions.durableObjects[name]`, `functions.cloudflareWorkflows[name]` | Host-registered classes, each a Function of its own                                                                                                                                                                                                                          |
| `functions.goProxy`                                                     | The [Go Proxy](/docs/develop/go-proxy)'s own Function, when its matcher has conditions                                                                                                                                                                                       |
| `functions.python`                                                      | [Python Functions](/docs/develop/runtimes#python-functions): a `tar.gz` of the project and the server that runs them, for the host's container                                                                                                                               |
| `.arkor/dependencies.json`                                              | Per Function: files and bytes from the build and each package, built-ins left external, stubs, patches applied with edit counts, dynamic loads and `guardedRequires`, WebAssembly, and sizes before and after gzip. Also `warnings`: what Workers cannot run of the packages |
| `.arkor/node/`                                                          | The Node.js server, with the `node` target                                                                                                                                                                                                                                   |

Every Function is uploaded with compatibility date `2026-09-15` and flags `nodejs_compat` and `global_fetch_strictly_public`, so a `fetch()` to the app's own hostname goes out the front door. A Function with Go routes also has `enable_request_signal`, and one in a build with a Go Proxy has that and `request_signal_passthrough`. When `NEXT_DEPLOYMENT_ID` is unset the build generates one and warns: `@stayingupwind/adapter: NEXT_DEPLOYMENT_ID is not set; using <id>. Assets will not carry a deployment id.` A value that is not a `dpl_…` id fails the build. The last line of a build is `@stayingupwind/adapter: wrote .arkor/bundle.json (<n> prerenders, <n> static files, <n> blobs)`.

## What the adapter reads from Next.js

The adapter uses the stable Adapter API (`modifyConfig`, `onBuildComplete`). It also answers `getCapabilities`, which Next.js 16.5 asks once before it writes the outputs (an earlier Next.js never asks), with `supportsPrerenderMethodBypass: true` and, where the edge and the runtime can judge the crawlers `htmlLimitedBots` names themselves, `supportsHtmlLimitedBotPrerenders: true`.

- **`supportsPrerenderMethodBypass`.** Next.js bypasses an App Router page's prerender on `{ type: 'method', value: 'POST' }` instead of on the Server Action header and multipart body. The adapter leaves that method condition out of the bundle, because a prerender is only ever served to `GET` and `HEAD`, and refuses a build whose `bypassFor` names `GET` or `HEAD`.
- **`supportsHtmlLimitedBotPrerenders`.** Next.js leaves the user-agent condition out of each partially prerendered page's `bypassFor`, and the bundle says so (`config.htmlLimitedBotPrerenders`). It is declared only with `cacheComponents` on, and only for Next.js's own list or one of yours of at most 4,096 bytes that the edge can run. See [Crawlers](/docs/concepts/requests#crawlers). If Next.js writes the condition all the same, the build warns, and the earlier behaviour stays:

  ```txt
  @stayingupwind/adapter: Next.js <version> was told this deployment serves the agents htmlLimitedBots names a prerender (supportsHtmlLimitedBotPrerenders), and still bypasses <pathname> for them. Such a visitor is passed on from every partially prerendered page instead, as the build's routes say.
  ```

From the build context it reads:

| Context field                                                                                                                                                         | Where it goes                                                   | Used by                                                                                                                                   |
| --------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------- |
| `nextVersion`, `buildId`                                                                                                                                              | `nextVersion`, `buildId`                                        | deployment summary; `buildId` on a resume                                                                                                 |
| `projectDir`, `repoRoot`                                                                                                                                              | `projectDir` (relative)                                         | recorded                                                                                                                                  |
| `distDir`                                                                                                                                                             | —                                                               | the adapter: manifests, chunks, the hook, `images-manifest.json`. An outside `distDir` is mounted under `.upwind-build/` in the Function. |
| `config.output`                                                                                                                                                       | —                                                               | `'export'` builds a bundle with no server code                                                                                            |
| `config.basePath`, `trailingSlash`, `skipTrailingSlashRedirect`, `skipProxyUrlNormalize`, `poweredByHeader`, `i18n`                                                   | `config.*`                                                      | runtime routing; which shells the edge may serve                                                                                          |
| `config.images` (from `images-manifest.json`, default loader only)                                                                                                    | `config.images`                                                 | what the edge's `/_next/image` enforces                                                                                                   |
| `routing.*`                                                                                                                                                           | `routing.*` ([`routing`](/docs/concepts/build-output#routing))  | runtime (`@next/routing`); dynamic matchers, header rules                                                                                 |
| `outputs.appPages`, `appRoutes`, `pages`, `pagesApi`                                                                                                                  | `entrypoints[]`; modules into the app Function; `sourcePages[]` | which module answers a route                                                                                                              |
| `outputs.*[].edgeRuntime`, `wasmAssets`                                                                                                                               | —                                                               | the edge bundle `edge.cjs` and WebAssembly modules                                                                                        |
| `outputs.middleware` (`filePath`, `assets`, `runtime`, `config.matchers`)                                                                                             | `middleware.matchers[]`; the module into both Functions         | when the edge runs the middleware                                                                                                         |
| `outputs.prerenders[]`: `id`, `pathname`, `route`, `routeType`, `response`, `compute`, `fallback.*`, `parentFallbackMode`, `config.allowHeader`, `config.bypassToken` | the same names; bodies and postponed state as blobs             | which shell answers a route; resume; draft mode; the lifetime a host seeds                                                                |
| `outputs.prerenders[]`: `config.bypassFor`                                                                                                                            | `bypassFor`, without a condition on the method                  | edge and runtime: a request any condition holds for is rendered rather than answered from the prerender                                   |
| `outputs.prerenders[]`: `parentOutputId`, `groupId`, `htmlSize`, `pprChain`, `config.renderingMode`, `allowQuery`, `partialFallback`                                  | the same names                                                  | recorded                                                                                                                                  |
| `config.cacheComponents`, `partialPrefetching`, `expireTime`, `cacheLife`                                                                                             | `config.*`                                                      | recorded                                                                                                                                  |
| `config.cacheHandler`, `cacheHandlers`                                                                                                                                | —                                                               | bundled into the Function and loaded by a patch                                                                                           |
| `config.htmlLimitedBots`                                                                                                                                              | `config.htmlLimitedBots`                                        | edge and runtime: which crawlers need the page's metadata in its `<head>`                                                                 |
| `outputs.staticFiles[]` and files in `public/` whose own names do not start with a dot                                                                                | `staticFiles[]`                                                 | served from storage by the edge                                                                                                           |
| `UPWIND_ROUTE_GATES` (environment)                                                                                                                                    | `gates`                                                         | the host; see [Route gates](#route-gates)                                                                                                 |
| `rootRewriteHint`, `documentRewriteHint`, `documentRewriteHints` ([project config](/docs/develop/configuration#documentrewritehints))                                 | the same names                                                  | the edge: which page to read ahead of a middleware's rewrite                                                                              |
| `api/**/*.py`                                                                                                                                                         | `entrypoints[]`, `functions.python`                             | the host's container; see [Python Functions](/docs/develop/runtimes#python-functions)                                                     |

Fields neither read nor recorded are not in the bundle. Next.js 16.4 collapses the route table by default (`experimental.collapseAdapterRoutes`); the bundle carries it as written, and `@stayingupwind/core` expands it where a page has to be named (`pageRoutes`). Bundles declare `aiInference: 1`, `routeBodyPrivacy: 2` and `staticPagesPrivacy: 3`.

## What the adapter reaches into

Beyond the API, the Function build depends on these parts of Next.js's output and package. Each is one module under `src/patches/`, checked against every Next.js in the supported range, and recorded in `dependencies.json`.

| Target                                                                         | What happens                                                                                                                              |
| ------------------------------------------------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------- |
| `[turbopack]_runtime.js` (server and SSR)                                      | Chunk loads by computed path become static requires; `RUNTIME_ROOT` and `ABSOLUTE_ROOT` are fixed (`turbopack-runtime`, `turbopack-root`) |
| `instrumentation-globals.external.js`                                          | The computed require of the hook becomes the hook's file, or an empty module                                                              |
| `load-manifest.external.js`                                                    | Manifests evaluated at build time are read as JSON                                                                                        |
| The Turbopack WebAssembly loader (16.2: the runtime; 16.3+: a server chunk)    | Reads a published `WebAssembly.Module` instead of a file (`wasm-loader`, `runtime-wasm-loader`)                                           |
| `app-render/cache-signal.js` and its copies in `next-server/*.runtime.prod.js` | Pending tasks go through a generation guard (`cache-signal-timers`)                                                                       |
| `use-cache/use-cache-wrapper.js` and copies                                    | `skipCrossRequestDedupe` reads `true` (`use-cache-cross-request`)                                                                         |
| `next/dist/compiled/@vercel/og`                                                | Its native import becomes the edge build, with fonts and WebAssembly as modules (`vercel-og`)                                             |
| `next-server/app-page*.runtime.prod.js`, `fast-set-immediate.external.js`      | A prerender's timers and immediates go through the runtime's task scheduler (`task-timers`, `fast-immediates`)                            |
| `require-in-the-middle`, `import-in-the-middle`                                | Resolved to an empty module                                                                                                               |
| `critters`, `next/dist/compiled/ws`                                            | Resolved to a module that throws                                                                                                          |
| `next/dist/compiled/jsonwebtoken`, `fast-jwt` (no Pages Router route)          | Resolved to a module that throws                                                                                                          |
| `next/dist/compiled/raw-body`                                                  | Resolved to the adapter's own copy, which takes no body under a `sizeLimit` that starts with no digit                                     |
| `app-page-turbo*.runtime.prod.js` in the middleware Function                   | Resolved to the React the runtime vendors                                                                                                 |
| `@opentelemetry/api` and the copies compiled into chunks                       | One copy: the app's own, else Next.js's (`otel-chunks.ts`)                                                                                |
| `patch-error-inspect.js`                                                       | Its `source-map` require is made lazy                                                                                                     |
| The `AsyncLocalStorage` banner                                                 | `globalThis.AsyncLocalStorage ??= require('node:async_hooks').AsyncLocalStorage` runs before any module of `app.cjs` and `edge.cjs`       |
| `path.resolve` of a relative path                                              | Starts from `process.cwd()`, where `workerd` starts from `/` (`working-directory.ts`)                                                     |
| `.next/server/edge/chunks/**`                                                  | Evaluated in `assets` order by a thunk in `edge.cjs`                                                                                      |
| `*.json` under `.next/`, `BUILD_ID`, route manifests                           | Shipped as text modules under their `.next/...` names                                                                                     |
| `cloudflare:node` `handleAsNodeRequest`                                        | Not a patch: the runtime's Node.js request bridge                                                                                         |
| Node.js built-ins                                                              | Left to the runtime. The [audits](#build-time-audits) look for one outside the known list                                                 |

**Bundling.** Rolldown builds `app.cjs` (CommonJS, patches applied as files load), `index.mjs` (the runtime, `workerd` and `worker` conditions) and `edge.cjs`. All three are minified in whitespace and syntax. Variables and parameters are renamed only in the runtime and in Next.js's, React's and `react-dom`'s own modules; no other package's code is renamed, and no function or class is renamed anywhere. In 0.10.0, an import Rolldown cannot resolve fails the build unless it sits inside a `try`. In 0.11.0, it does so only where every request would meet it. With Next.js 16.4's `experimental.turbopackModuleFragments`, setters of `const` exports are rewritten into the `TypeError` they would throw.

## Build-time audits

Each Function is audited before the bundle is written. A failure ends the build.

| Audit               | Fails on                                                                                                                                                                                                                       | Message                                                                                                                                                                                                                                                                                                            |
| ------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `auditFunction`     | A module-loader hook, a chunk loader that resolves paths, a missing module required at startup, or a problem in Next.js itself                                                                                                 | `@stayingupwind/adapter: the <kind> Function would not run:` and one line per problem, such as `a module-loader hook survived bundling (…)`                                                                                                                                                                        |
| `auditFunctionSize` | A server bundle over 64 MiB, uncompressed                                                                                                                                                                                      | `@stayingupwind/adapter: the <kind> server bundle is <size>, over the 64 MiB limit; its largest modules are …` (the five heaviest, and the five heaviest files and packages in its code). When the host supports splitting, the message also lists the routes in that Function and the largest files they need     |
| `auditPlan`         | Where the host splits: a route, the Pages Router as a whole, or what every Function carries, that is over 64 MiB by itself; or routes that do not fit in 32 Functions. Settled by building the smallest Function that shows it | `@stayingupwind/adapter: <route> does not fit in a Worker. …`, `<n> of the <n> routes do not fit in a Worker. …`, `no split of the routes brings this application within the 64.0 MiB limit: …` or `the routes of this application do not fit in 32 Workers of 64.0 MiB, …`, each with the largest routes or files |
| `auditModuleNames`  | A module named as the directory of another: a package left out of the server chunks and imported as both `pkg/core` and `pkg/core/deep`                                                                                        | `@stayingupwind/adapter: the <kind> Function carries a module named <a> and another under it, <a>/<b>; workerd cannot mount a module as the directory of another`                                                                                                                                                  |
| Name clash          | A file the app reads under a name the Function uses for its own module                                                                                                                                                         | `@stayingupwind/adapter: the application reads <names>, which the <kind> Function carries a module of its own under; rename the file`                                                                                                                                                                              |

For Workers, `auditFunction` warns when only part of a package needs `node:vm`, an unsupported built-in or a module the bundler could not locate. The build lists the warnings by package at the end and under `warnings` in [`dependencies.json`](/docs/concepts/build-output#dependenciesjson). See [What the build tells you](/docs/develop/npm-packages#what-the-build-tells-you).

Native addons are audited too. Where the app imports a package that is nothing without its addon, in a route that runs for each request, the build ends with `@stayingupwind/adapter: the app Function loads native Node.js addons, which Workers cannot run:` and a line for each package that says what to use instead. That is with [`functions.nodeContainers`](#createadapteroptions) set to `false`, as `upwind build` sets it. Without it, such a Function is built [for a Node.js Container](/docs/storage/containers#native-nodejs-addons-in-a-container).

**Their limits.**

- The 64 MiB limit is the only size limit. Cloudflare removed the 3 MB and 10 MB compressed limits on 2026-09-04, so gzip figures in `dependencies.json` are informational. A bundle well inside the limit can still start slowly; the audit does not measure start-up time.
- A guarded load (a `require` or `import()` inside a `try` whose `catch` is plain code) passes. It fails at run time into its own `catch`, as it does under Node.js with the module missing.
- The audits read the bundle, not what runs. They do not prove that code reached through `eval`, a dynamic `import()` of a URL, or a native addon actually works. A Node.js `.node` addon kept in a server entry cannot load in Workers. Through 0.10.0, a failed dependency audit also names the server entries whose traces include native addons, as context only.
- A cache handler's own `node:fs` reads at run time are not traced and not carried.

## The Node.js target

With `target: 'node'` (or `upwind build --target=node`), the build writes `.arkor/node/`: `server.mjs`, a `manifest.json` (`format: 'upwind-node'`, `v: 1`), the routing and runtime code, the build outputs and traced Node.js dependencies. Run it with `upwind start` or `node .arkor/node/server.mjs`.

- The directory can move, on the same OS and architecture as its native addons. Env files are not copied.
- One process, a persistent local cache under the server's cache directory. Node's loader and native addons are kept; no Workers stubs or size limits apply.
- **Not emulated:** Durable Objects, Containers, Cloudflare Workflows, storage bindings, route gates, scheduled jobs, edge CSP nonces, Go routes, Go Proxy and Python Functions. A build that needs them fails with a diagnostic.
- Host instrumentation and a host Workflow World are not supported. `cacheHostModule` is refused. Split budgets do not apply.

## The edge runtime, WebAssembly and the Workflow SDK

| Feature                                                                                                                                       | How it is built                                                                                                                                             | Limits                                                                                                                                                                                                                                                             |
| --------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `runtime = 'edge'`, `middleware.ts`                                                                                                           | A second bundle, `edge.cjs`, with `NEXT_RUNTIME` pinned to `edge`; each entry evaluated on first use                                                        | No shell resume; no ISR (no response cache runs); Next.js refuses it with `cacheComponents`. The build warns: `@stayingupwind/adapter: on the deprecated edge runtime: <ids>. …`                                                                                   |
| WebAssembly                                                                                                                                   | Each `.wasm` is a `CompiledWasm` module, `wasm/<sha256>.wasm`; `wasm.mjs` publishes it as `wasm_<hash>` (edge) and `__arkorWasm_<sha256>` (Node.js runtime) | Cloudflare forbids compiling WebAssembly at run time. The adapter also extracts WebAssembly embedded in a package's code and ships it as a compiled module. When a package reads a `.wasm` file, the adapter ships the original file alongside the compiled module |
| Workflow SDK (`workflow` 5+)                                                                                                                  | A third Function serving `/.well-known/workflow/v1/flow`, on QuickJS (`WORKFLOW_VM=quickjs` unless you set it)                                              | The build requires `workflow` 5 or later. The host supplies the [World](/docs/storage/workflows#the-world-is-the-hosts) (`workflowWorldModule`) and `VERCEL_URL`. Without a World the build warns.                                                                 |
| Webpack (`next build --webpack`)                                                                                                              | Supported for Node.js-runtime SSR and PPR pages, static exports and the Workflow SDK                                                                        | Experimental, on Cloudflare Workers                                                                                                                                                                                                                                |
| Python Functions (`api/**/*.py`)                                                                                                              | Not bundled: a `tar.gz` with the server that runs them on CPython, and one entrypoint per file                                                              | Experimental. Only a host that runs containers can serve them; `upwind deploy` and `upwind preview` refuse the bundle. See [Runtimes](/docs/develop/runtimes#python-functions)                                                                                     |
| PostgreSQL clients at module scope (`postgres` 3.x, `pg`'s `Pool`)                                                                            | The Function's bundler hands the app the driver with its clients served one per request, on Workers' sockets                                                | See [PostgreSQL](/docs/storage/external-databases#postgresql)                                                                                                                                                                                                      |
| Clients of `postgres` 4, `@neondatabase/serverless`, `mysql2`, `mariadb`, `mongodb`, `redis` 4.1+, `ioredis` and `nodemailer` at module scope | The Function's bundler adapts each driver so every request gets its own clients and pools                                                                   | See [What works](/docs/storage/external-databases#what-works)                                                                                                                                                                                                      |
| Queues of `p-queue` and Bottleneck at module scope                                                                                            | :badge[Next release]{tone="next"} The Function's bundler hands the app each with its queues served one per request                                          | See [Queues of jobs](/docs/develop/npm-packages#queues-of-jobs)                                                                                                                                                                                                    |
| `knex` at module scope                                                                                                                        | Each request gets its own connection pool                                                                                                                   | List `knex` in [`serverExternalPackages`](/docs/develop/npm-packages#packages-to-name-in-nextconfig)                                                                                                                                                               |
| Requests made with `node:http` and `node:https`                                                                                               | The Function supplies the socket a client waits for before sending a request, the signal to start a file upload, all response headers and a list of cookies | See [Runtimes](/docs/develop/runtimes#what-the-runtime-provides)                                                                                                                                                                                                   |
| MCP Route Handlers (`@next/mcp`)                                                                                                              | The MCP SDK's Workers validator in place of the one that generates code                                                                                     |                                                                                                                                                                                                                                                                    |

## Splitting across Functions

Only for a host that asks (`functions.split`) and can route between Functions. The app is built as one Function first and weighed. One that is not to be split stays that Function, as a version 3 bundle. Otherwise its routes are planned into as few Functions as fit `maxMiB` and `maxCodeMiB`, grouping routes that share code; the Pages Router stays whole. The first Function, with the most documents, is `app`; the others are `app-2`, `app-3`, … (at most 32), and the bundle is version 4. (Versions 1 and 2 are the same two shapes from before one-pass header references; the adapter writes 3 and 4. Durable Objects raise it to 5 and 6, Containers to 7 and 8, Cloudflare Workflows to 9 and 10, app Functions that need a native Node.js runtime 11 and 12, and a Go route proxy 13 and 14.)

[Large apps](/docs/develop/large-apps) explains the split from the project's side.

| Rule                        | Detail                                                                                                                                                                                                                                                                                                                                                                                    |
| --------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `projects: 'all'` (default) | Splits every app past either budget.                                                                                                                                                                                                                                                                                                                                                      |
| `projects: 'opted-in'`      | Splits an app past either budget only where its config sets `functions.split`.                                                                                                                                                                                                                                                                                                            |
| `projects: 'over-limit'`    | What `upwind deploy` uses. An app whose config does not set `functions.split` is split only where one Function would be over the limit, with every body of `unshippedPrerenderBodies` left out as well. The budgets are then what its Functions aim for. Where what most routes share would leave less than half of one for the rest, it is raised, `maxMiB` to at most 95% of the limit. |
| `limitBytes`                | The most the host takes a Function at, in bytes, where that is less than 64 MiB. `maxMiB` may not exceed it, and with `projects: 'over-limit'` it is what an app has to be over to be split, where its config does not set `functions.split`. Where `unshippedPrerenderBodies.limitBytes` is set too, the smaller of the two is the limit of both. Like that one, it never fails a build. |
| Project config              | `functions.split: false` turns the split off. An object can only tighten the budgets. With `projects: 'over-limit'` it replaces them, up to the limit. See [Configuration reference](/docs/reference/configuration#functionssplit).                                                                                                                                                       |
| A host with no budgets      | A project asking for a split gets a warning: `@stayingupwind/adapter: <file> asks for functions.split, but this host has no size-based split budgets`                                                                                                                                                                                                                                     |
| Routing                     | The host picks the Function with `functionFor`. A Function that does not hold the route answers `421`; see [Edge ↔ Function protocol](/docs/reference/protocol#misdirected-requests).                                                                                                                                                                                                     |

## Host registrations

### Durable Objects

`durableObjects: [{ name, module, className, definitionRevision?, container? }]`. When the option is absent, the declarations are read from `UPWIND_DURABLE_OBJECTS`, a JSON array of the same shape.

| Field                | Type and rule                                                                                                                                                                  |
| -------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `name`               | Binding name: at most 64 characters, `^[A-Za-z_]\w*$`, not `ARKOR_RESOURCES`, `ARKOR_RESOURCE_CHANGES` or `__proto__`; unique                                                  |
| `module`             | Project-relative path, 1–1024 characters: no leading `/`, no `\`, `:` or control characters, no empty, `.` or `..` segment. Must resolve inside the project, through symlinks. |
| `className`          | A named export, at most 128 characters, `^[A-Za-z_$][\w$]*$`, not `default`                                                                                                    |
| `definitionRevision` | Positive integer, copied into the bundle unchanged                                                                                                                             |
| `container`          | `{ image: { dockerfile, buildContext? } \| { reference }, instanceType: 'lite' \| 'basic' \| 'standard-1' … 'standard-4', maxInstances: positive integer }`                    |

At most 10. Invalid declarations fail the build with `@stayingupwind/adapter: invalid Durable Object declarations` (followed by `in UPWIND_DURABLE_OBJECTS` when they came from there), and a module that is not there with `@stayingupwind/adapter: <name>: the Durable Object module <module> does not exist or cannot be resolved`. Each becomes `functions.durableObjects[name]`, exporting the class as `UpwindDurableObject`, bundled apart from every Next.js Function (`server-only` is an empty module there). Bundle version 5 (6 when split); with a container, 7 (8 when split). The host provisions the SQLite namespace and binds it to the app Functions; `durableObject(name)` in the [SDK](/docs/reference/sdk) returns it. See [Durable Objects](/docs/storage/durable-objects) and [Containers](/docs/storage/containers).

### Cloudflare Workflows

`cloudflareWorkflows: [{ name, module, className, definitionRevision? }]`, with the same field rules (no `container`, no limit of 10; names unique: `Cloudflare Workflow binding names must be unique`). The class should extend `WorkflowEntrypoint`. Each becomes `functions.cloudflareWorkflows[name]`, main module `cloudflare-workflow.mjs`, exporting `UpwindCloudflareWorkflow`. Bundle version 9 (10 when split). Read from `UPWIND_CLOUDFLARE_WORKFLOWS` when the option is absent. Invalid declarations fail the build with `@stayingupwind/adapter: invalid Cloudflare Workflow declarations`. See [Workflows](/docs/storage/workflows).

### Route gates

`UPWIND_ROUTE_GATES` is a JSON object from a route (an entrypoint's `pathname` under the `basePath`, such as `/posts/[slug]`) to a gate name (a lowercase letter, then lowercase letters, digits and hyphens). Unset, blank or `{}` declares none. The bundle carries it as `gates`.

The build fails for a route it does not have, a route shipped as a file, any route in a build with `i18n` or a middleware, a route a `next.config` rewrite may reach, or one the image optimizer may fetch. The host's edge asks the gate before serving any request of the route; the full contract is under [Route gates](/docs/develop/route-gates) and [Edge ↔ Function protocol](/docs/reference/protocol#route-gate-headers).

## Next.js versions

| Item                                | Value                                      |
| ----------------------------------- | ------------------------------------------ |
| Peer range (`SUPPORTED_NEXT_RANGE`) | `>=16.2.0 <17`                             |
| Builds                              | 16.2 to 16.5                               |
| Security floor (warning only)       | `16.5.2` (`16.6.0-canary.21` for canaries) |

A patch that no longer finds its target fails the build with a `PatchError` — `@stayingupwind/adapter: <patch> could not patch <file>: <what it expected and found>; this Next.js version is not supported` — rather than shipping a Function that would not run. `pnpm check:patches` (with `--range` or `--canary`) and `pnpm check:matrix` hold the range to real Next.js releases in the repository.

16.2 is the floor because that is where the Adapter API became stable. A build against a Next.js below the security floor ends with a warning naming the newer release. A static export gets one too, about the client code it carries. See [Security releases](/docs/concepts/nextjs-support#security-releases). Routing is Upwind's own, so routing advisories are fixed in the runtime: for [GHSA-492v-c6pp-mqqv](https://github.com/vercel/next.js/security/advisories/GHSA-492v-c6pp-mqqv), the runtime strips client-sent `nxtP…` and `nxtI…` query keys before routing, and for [GHSA-v3w4-h9c5-whmh](https://github.com/vercel/next.js/security/advisories/GHSA-v3w4-h9c5-whmh), a middleware matcher's `has` and `missing` conditions judge every value of a repeated query key.

What a 16.2 build lacks, and what the adapter does instead:

| Missing in 16.2              | What happens                                                                  |
| ---------------------------- | ----------------------------------------------------------------------------- |
| `routing.middlewareMatchers` | Filled from the middleware output's `config.matchers`                         |
| `outputs.prerenders[].route` | Resolved through the parent entrypoint; a prerender with none fails the build |
| Prerender classification     | Read off the outputs; the build warns once                                    |
| `supportsImmutableAssets`    | No `/_next/static/immutable/*`. The one thing a 16.2 deployment does without. |
| `config.partialPrefetching`  | Recorded as absent                                                            |

## Not supported

- A cache handler that reads files through `node:fs` at run time, or that is an ES module with top-level `await`.
- Revalidation of an edge-runtime route.
- `partialFallback` (recorded only).
- `experimental.runtimeServerDeploymentId`.

## Next.js experimental settings it touches

| Setting                                        | What the adapter does                                                                                      |
| ---------------------------------------------- | ---------------------------------------------------------------------------------------------------------- |
| `experimental.cpus`                            | Set to `1` for a build with local storage, unless you chose a value. On Bun, set to `1` whatever you chose |
| `experimental.memoryBasedWorkersCount`         | Set to `false` for a build with local storage on Bun                                                       |
| `experimental.workerThreads`                   | Set to `true` on Bun                                                                                       |
| `experimental.useTypeScriptCli`                | Set to `false` on Bun, when the project's TypeScript has the compiler API                                  |
| `experimental.serverSourceMaps`                | Set to `true` with `sourceMaps`                                                                            |
| `experimental.collapseAdapterRoutes` (16.4)    | Read as written; the bundle carries the collapsed table                                                    |
| `experimental.turbopackModuleFragments` (16.4) | `const` export setters are rewritten so Rolldown can bundle them                                           |
| `experimental.runtimeServerDeploymentId`       | Not supported                                                                                              |
| `experimental.adapterPath` (before 16.2)       | Not supported: the adapter needs the stable `adapterPath`                                                  |

## Environment variables

| Variable                            | When it is read                        | Effect                                                                      |
| ----------------------------------- | -------------------------------------- | --------------------------------------------------------------------------- |
| `NEXT_ADAPTER_PATH`                 | by Next.js                             | Names the adapter module                                                    |
| `NEXT_DEPLOYMENT_ID`                | build                                  | The bundle's deployment id (`dpl_…`); generated with a warning when unset   |
| `UPWIND_DEV_ADDRESS`                | `next dev` config                      | Where `/__upwind` is reserved to; set by `upwind dev`                       |
| `UPWIND_LOCAL_RESOURCES`            | build config                           | `1` renders in one process; set by `upwind build` when the SDK is reachable |
| `CIRCLE_NODE_TOTAL`                 | build config                           | Used for Next.js's default CPU count when deciding whether you chose `cpus` |
| `UPWIND_DURABLE_OBJECTS`            | build, when `durableObjects` is absent | Durable Object declarations, as JSON                                        |
| `UPWIND_BUILD_TARGET`               | adapter creation                       | `cloudflare` or `node`                                                      |
| `UPWIND_BUILD_SPLIT_ROUTING`        | adapter creation                       | `1` sets `functions.splitRouting`                                           |
| `UPWIND_BUILD_SPLIT_BY_SIZE`        | adapter creation                       | `1`, with the variable above, sets `functions.split`                        |
| `UPWIND_BUILD_NODE_CONTAINERS`      | adapter creation                       | `0` sets `functions.nodeContainers` to `false`                              |
| `UPWIND_CACHE_HOST_MODULE`          | adapter creation                       | `cacheHostModule` of the default export                                     |
| `UPWIND_UNSHIPPED_OUTPUTS`          | adapter creation                       | `prefetch-segments`                                                         |
| `UPWIND_UNSHIPPED_PRERENDER_BODIES` | adapter creation                       | `auto`, `large` or `none`                                                   |
| `UPWIND_FUNCTION_LIMIT_BYTES`       | adapter creation                       | `limitBytes`, in bytes, with `auto`                                         |
| `UPWIND_WORKFLOW_WORLD_MODULE`      | adapter creation                       | `workflowWorldModule` of the default export                                 |
| `UPWIND_CLOUDFLARE_WORKFLOWS`       | build                                  | Cloudflare Workflow declarations, as JSON                                   |
| `UPWIND_ROUTE_GATES`                | build                                  | Route gates, as JSON                                                        |
| `CARGO_HOME`, `TURBOPACK_GO`        | build, Rust and Go routes              | Where Cargo's home is; which Go toolchain to run                            |

`UPWIND_LOCAL_RESOURCES_SAID` and `UPWIND_BUILD_CACHE_HOST_MODULE` are internal. See [Environment variables reference](/docs/reference/environment-variables).

## Related

::::cards
:::card{title="Build output" href="/docs/concepts/build-output"}
What is in a bundle, and how a host reads it.
:::

:::card{title="Edge ↔ Function protocol" href="/docs/reference/protocol"}
The headers and requests between a host's edge and these Functions.
:::

:::card{title="Next.js support" href="/docs/concepts/nextjs-support"}
Which Next.js features work, and on which releases.
:::

:::card{title="Packages" href="/docs/reference/packages"}
Every Upwind package and how they fit together.
:::
::::
