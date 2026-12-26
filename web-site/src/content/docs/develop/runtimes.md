---
title: Runtimes and compatibility
sidebar: Runtimes
description: What your server code runs on once built — Cloudflare Workers with `nodejs_compat` — what it can import, how the edge runtime and WebAssembly are handled, and the audits that fail a build before a deploy would.
---

Your app's server code does not run on Node.js once it is deployed to Cloudflare. It runs in a **Function**: a Cloudflare Worker built by the adapter from your `next build` output, on Cloudflare's `workerd` runtime with Node.js compatibility turned on. Most Next.js apps never notice. This page says what the Function provides, what it does not, and how the build catches code that would fail there, so you find out at build time rather than from a 500.

## Before you begin

- Read [How it works](/docs/concepts/how-it-works) if you have not: it explains the `app` and `middleware` Functions this page talks about.
- Have a project that builds with `upwind build`. Every check on this page runs at the end of that build.

:::prompt{title="Check this app for runtime compatibility" description="Paste into a coding agent in your Upwind project. It builds the app, reads the adapter's audit, and reports what would not run on Cloudflare Workers."}
Check whether this Next.js app's server code can run in Upwind's Cloudflare Functions, and report what cannot.

1. Run the project's `build` script with the package manager this project already uses. If it fails with a message starting `@stayingupwind/adapter: the app Function would not run:` or `@stayingupwind/adapter: the middleware Function would not run:`, copy every listed problem into your report.
2. If the build succeeds, open `.arkor/dependencies.json` and list: each Function's uncompressed size in MiB (the limit is 64 MiB), its five largest packages, every entry in `externals`, and every entry in `dynamicRequires`.
3. Search server code (`app/`, `pages/api/`, `proxy.ts`/`middleware.ts`, `instrumentation.ts`, and what they import) for `require('vm')`, `node:vm`, `eval(`, `new Function(`, `process.dlopen`, `.node` imports and `export const runtime = 'edge'`.
4. For each problem, name the file and package responsible and suggest a fix from this page (a WebAssembly or pure-JavaScript build of the library, a guarded `try`/`catch` around an optional load, moving work out of the request path, or the Node.js target).

Do not change code, dependencies or configuration: this is a report only.
:::

## The Workers runtime

Every Function the adapter builds — `app`, `middleware`, and in a split build `app-2` and on — is uploaded with the same settings:

| Setting                        | Value        | Why                                                                                                                                                                                                                                                                                    |
| ------------------------------ | ------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Compatibility date             | `2026-09-15` | Pinned, so a deployment's behaviour does not shift when Cloudflare moves its defaults.                                                                                                                                                                                                 |
| `nodejs_compat`                | on           | Node.js built-ins (`node:buffer`, `node:crypto`, `node:stream`, `node:async_hooks`…) and `process`.                                                                                                                                                                                    |
| `global_fetch_strictly_public` | on           | A `fetch()` to your own hostname goes out the front door and reaches your app, as it does from `next start`. Without it, Next.js's own requests to itself (a Server Action forwarded to its page, the RSC payload after a redirect) would go to the zone's origin and fail with `522`. |

The flag applies to the whole zone: every `fetch()` to any hostname on your zone goes through the zone's Workers and security, never straight to its origin. A Function that serves [Go routes or a Go Proxy](/docs/develop/go) also gets `enable_request_signal`, and the Go Proxy `request_signal_passthrough`.

### What the runtime provides

- **Web APIs**: `fetch`, `Request`, `Response`, `Headers`, `URL`, streams, `crypto.subtle`, `TextEncoder`, `structuredClone`, `WebSocketPair`.
- **Node.js built-ins**, under `nodejs_compat`. Under that flag every built-in import resolves, but the ones `workerd` does not implement are stubs that throw when used. So the build holds imports to a list known to work (see [Unknown imports](#unknown-imports)).
- **`process.env`**, filled from the Function's text and secret bindings. See [Environment variables](/docs/develop/environment-variables#at-request-time-on-cloudflare).
- :badge[Next release]{tone="next"} **`util.debuglog()` as on Node.js**: a section prints only when `NODE_DEBUG` names it. `workerd` prints every section, so in 0.9.0 and earlier a package that calls it fills the log: `readable-stream` 2 and 3, which `winston` writes through, puts several lines around each line you log.
- :badge[Next release]{tone="next"} **A socket that says at once that it was destroyed**, as on Node.js. A client gives up on a server it cannot reach by destroying the socket it is opening, and `workerd` tells of that only once its own attempt to connect has ended. So in 0.9.0 and earlier a client's own timeout does not end the wait: `connectionTimeoutMillis` of `pg`, `connectTimeout` of `ioredis` and `redis`.
- **`globalThis.AsyncLocalStorage`**, set from `node:async_hooks` before any Next.js module runs, because Next.js reads it from the global and `workerd` keeps it only in the module.
- **A file system at `/bundle`**, which is also `process.cwd()`. It holds the files your server code reads through `node:fs`, as `next build` traced them (below), and nothing else. It is read-only data, not a disk.

### What it does not provide

- **No native addons.** A Worker cannot load a `.node` file through `process.dlopen`. See [Native Node.js addons](#native-nodejs-addons).
- **No code generation from strings.** `eval()` and `new Function()` are refused by Workers, and `node:vm` does not work. The build refuses `vm` in a bundle; see [The build-time audits](#the-build-time-audits). :badge[Next release]{tone="next"} A package that imports `node:vm` is built all the same, with a warning; see [`vm` and loader hooks](#vm-and-loader-hooks). The build does not refuse the other two: a package that uses one as it loads, as `firebase-admin/firestore` does, builds, and its route answers 500. An MCP server made with `@next/mcp` works: `upwind build` gives its Function the MCP SDK's Workers validator, which checks the tools' schemas without `new Function()`.
- **No compiling WebAssembly from bytes at request time.** Ship `.wasm` as an import instead. What a package carries in its own JavaScript is taken care of; see [WebAssembly](#webassembly).
- **No long-lived process.** An isolate serves many requests at once and can be discarded between them. Memory you keep in a module is per isolate, not shared. A connection belongs to the request that opened it; a [PostgreSQL client made at module scope](/docs/storage/database#postgresql) is served per request, so it works unchanged. :badge[Next release]{tone="next"} So is a [Redis client](/docs/storage/database#redis), and one of [MySQL, MongoDB, an SMTP server or, with `undici`, another HTTP server](/docs/storage/database#mysql-mongodb-and-other-servers).
- **No listening sockets.** Nothing in a Function can `listen()`.
- **No TLS connection to a server whose certificate Cloudflare cannot verify.** Cloudflare secures a connection, not the client, and checks the certificate against the public certificate authorities each time. A `ca` of your own is not used, and `rejectUnauthorized: false` does not turn the check off. See [Connecting over TLS](/docs/storage/database#connecting-over-tls).

### What libraries find on the global

Two things libraries look for on the global are answered for the request being served, since one isolate serves many requests at once:

| Global                                            | Read by                                   | Holds                                                                                                                                                            |
| ------------------------------------------------- | ----------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `Symbol.for('@vercel/request-context')`           | `track()` from `@vercel/analytics/server` | The request's headers, its URL and `waitUntil`.                                                                                                                  |
| `Symbol.for('__SENTRY_SAFE_RANDOM_ID_WRAPPER__')` | Sentry's Next.js SDK                      | A runner for its reads of random values and the clock, so a read made while Next.js prerenders runs outside the prerender (which Next.js would otherwise abort). |

## Files your server code reads

A Function's code is bundled, so `require` and `import` never touch a file system. Files your code reads as **data**, through `node:fs`, do:

```ts title="app/terms/page.tsx"
import { readFileSync } from 'node:fs';
import path from 'node:path';

export default function Terms() {
  const text = readFileSync(path.join(process.cwd(), 'content/terms.md'), 'utf8');
  return <article>{text}</article>;
}
```

`next build` traces that read and lists `content/terms.md` among the page's files. The adapter uploads it with the Function, at `/bundle/content/terms.md`, where `process.cwd()` points. A file `new URL('./data.json', import.meta.url)` refers to travels the same way.

- **Only traced files travel.** A path Next.js cannot see statically is not traced. Add it with `outputFileTracingIncludes` in `next.config`.
- **Code files never travel as data** (`.js`, `.ts`, `.mjs`, `.wasm`, `.node`, `.map` and the like). Neither do files `next build` wrote.
- **A file that clashes with a module name** fails the build: `@stayingupwind/adapter: the application reads X, which the app Function carries a module of its own under; rename the file`.

### Files a package reads

:badge[Next release]{tone="next"} Some packages read files of their own as they run: PDFKit its font metrics, `@react-pdf/renderer` its line-breaking tables, `jsdom` its default stylesheet. Your code may read one too, such as a font for an image:

```ts title="app/opengraph-image.tsx"
const inter = await readFile(
  path.join(process.cwd(), 'node_modules/@fontsource/inter/files/inter-latin-700-normal.woff'),
);
```

Such a file travels under its package's name, at `/bundle/node_modules/<name>/…`, and the package finds it there through its own `__dirname` or `import.meta.url`. There is nothing to configure. In 0.9.0 and earlier, only a package's [type declarations](#type-declarations-a-function-carries) travel, and reading another of its files fails with `no such file or directory`.

- **Traced files only**, as above. Next.js traces what a package reads when the package is [external](https://nextjs.org/docs/app/api-reference/config/next-config-js/serverExternalPackages). It leaves some out of the bundle by itself, `jsdom` and `@react-pdf/renderer` among them. Add others to `serverExternalPackages`, such as `pdfkit`; without it, `next start` fails on them as well.
- **Data only.** A package's code is bundled. Its readme, its licence and its tests stay behind, and so does everything in a package with a native addon.
- **A `.wasm` file** is carried compiled as well, so a package or a route that reads its bytes and compiles them works.
- **Within the size limit.** A file that would put the Function over [64 MiB](#size-limit) is left out, and the build says which: `the app Function has no room for node_modules/…: a request that reads one fails`.

:badge[Next release]{tone="next"} **To read the text of a PDF**, use `pdfjs-dist` or `pdf-parse` 2, and add it to `serverExternalPackages`; without it, `next start` fails on them as well. In 0.9.0 and earlier, both stop the build. Drawing a page as an image needs a canvas, which is a [native addon](#native-nodejs-addons).

### Type declarations a Function carries

Some server code runs TypeScript while it answers: Twoslash, a documentation renderer, a playground. It needs `.d.ts` files at request time. Declarations you trace with `outputFileTracingIncludes` travel too, with the traced `package.json` of each package, under the name TypeScript looks for them by from `/bundle`:

```ts title="next.config.ts"
const config: NextConfig = {
  outputFileTracingIncludes: {
    '/playground': [
      './node_modules/@types/react/**/*.d.ts',
      './node_modules/@types/react/package.json',
    ],
  },
};
```

- **pnpm's links are followed.** A package pnpm keeps in its store and links into `node_modules` is held at `node_modules/<name>`, and its dependencies where TypeScript's upward walk finds them.
- **Only what the trace lists is held.** Nothing is added that the trace did not name.
- **Not handled, by decision:** npm installs keep packages under their own path (so a nested app's own `node_modules` is not reached from `/bundle`); npm aliases and links out of the repository; a held package that imports `typescript` itself; `/// <reference types>`, which resolves from the project's type roots; relative references out of a relocated package (`../shared/types.d.ts`). The [adapter's README](https://github.com/arkorlab/upwind/blob/main/packages/adapter/README.md) lists all fifteen cases.

## The edge runtime

A route with `export const runtime = 'edge'`, and the deprecated `middleware.ts`, are built by Next.js differently from Node.js-runtime routes. The adapter puts them in a second bundle of the same Function, `edge.cjs`, with `process.env.NEXT_RUNTIME` set to `"edge"`. An entry's code is evaluated on the first request that needs it. A deployment without such routes has no `edge.cjs`.

The build names every such route:

```text nocopy
@stayingupwind/adapter: on the deprecated edge runtime: /api/og, /legacy. Their code travels in the Function's own edge bundle, and a page among them is answered in full — the edge serves no shell ahead of a route that cannot resume one.
```

What follows from Next.js's own edge templates:

- **No Partial Prerendering shell.** An edge page renders in full on every request. A prerender that is complete at build time is still served from the build.
- **No ISR.** No response cache runs, so a `revalidate` of the route segment is read by nobody, as Next.js documents for the edge runtime. A cached `fetch` in an edge route still uses the data cache.
- **Not with `cacheComponents`.** Next.js refuses the `runtime` segment config when `cacheComponents` is on.
- **`proxy.ts` and `middleware.ts` are the same handler.** Only where the code lives differs.

A read of a Node.js value off `process` in edge code (`process.version`, `process.platform`) returns `undefined`, as under Next.js's own edge sandbox, so code that branches on `process.version` takes its edge path. A computed read (`process['version']`) still sees the Function's values.

Prefer the default Node.js runtime for new routes. It runs on the same Worker, and gets shells, ISR and caching.

## WebAssembly

Import a `.wasm` file and it ships as a module of its own, compiled by Cloudflare when the Function is uploaded:

```ts title="app/api/add/route.ts"
import wasm from './add.wasm?module';

export async function GET() {
  const { exports } = await WebAssembly.instantiate(wasm);
  return Response.json({ sum: (exports.add as (a: number, b: number) => number)(2, 3) });
}
```

TypeScript does not know what a `.wasm` import is, and Next.js declares none, so `next build`'s type check refuses the import until the project declares it, once:

```ts title="wasm.d.ts"
declare module '*.wasm?module' {
  const module: WebAssembly.Module;
  export default module;
}
```

- **Compiled once, at upload.** A route awaits a `WebAssembly.Module` that already exists. Nothing is read or compiled at request time, and no request pays for WebAssembly it does not use.
- **Both forms Turbopack compiles work**: `?module`, which gives a `WebAssembly.Module`, and the plain import, which instantiates. They work on the Node.js runtime and the edge runtime alike.
- **Each module is named by its hash** (`wasm/<sha256>.wasm`), so the same file is one module however many routes import it.
- **A `.wasm` that is only traced, never read, does not travel.** `@vercel/og` puts 1.4 MiB of WebAssembly in the trace of every page that imports Next.js's metadata; it ships only where an image is drawn.

### WebAssembly inside a package's JavaScript

:badge[Next release]{tone="next"} Some packages carry their WebAssembly as text in their own JavaScript, and compile it as they run: Prisma's query compiler, Shiki, `yoga-layout`, `hash-wasm`, `libsodium-wrappers`, undici. Workers refuse to compile bytes. So the build finds each module in the bundle and uploads it compiled, and the Function hands it over when the package compiles those bytes. There is nothing to configure. In 0.9.0 and earlier, these packages fail with `Wasm code generation disallowed by embedder`.

What the build cannot see still fails: WebAssembly your code downloads, or puts together while it runs.

## Native Node.js addons

A native package that only build tooling uses (a CSS compiler, an image optimizer at build time) runs in the Node.js build process and needs nothing from Workers. A native package **retained in server code** is different: Workers cannot load a `.node` addon.

The adapter recognizes a retained native load and builds the app Function as a **Node Container** artifact instead of a Worker. Independent routes stay on Workers, and static files and prerenders are still served by the edge.

A Node Container artifact needs a host that runs Containers, and the `upwind` CLI cannot deploy one yet:

- `upwind deploy` refuses it: `Native-dependent Functions require a Container-capable host. Automatic Container image construction and deployment are not supported by this CLI yet.`
- `upwind preview` refuses it: `app requires a native Node Container, which this local stack does not run`.
- A native addon in `proxy.ts` or `middleware.ts` fails the build: `Native Node.js addons are unsupported in the middleware Function; automatic Container placement is limited to app Functions`.

The classification is strict. It recognizes direct `.node` loads, `process.dlopen` with a known file, and the `bindings` and `node-gyp-build` loaders; an unknown dynamic load is refused. The artifact targets Linux x64 with glibc, and is limited to Next.js 16.4.3 to 16.4.6 and 16.5.0 to 16.5.3, and to the exact Node.js versions 24.22.1, 24.22.3, 24.24.0, 26.13.0, 26.13.1, 26.15.0 and 26.15.1 on the build machine. The full rules are in [native-functions.md](https://github.com/arkorlab/upwind/blob/main/docs/native-functions.md).

**`sharp` in your own code is not recognized**, as it loads its addon through a `require` it makes itself. The build succeeds, and a route that imports it answers 500, with `Could not load the "sharp" module using the linuxnull-x64 runtime` in the log. :badge[Next release]{tone="next"} [`upwind preview --check`](/docs/deploy/preview#check-a-build) fails on such a Route Handler.

**For an app that depends on native addons today, use the Node.js target**: `upwind build --target=node` writes a plain Node.js server to `.arkor/node/`, and `upwind start` serves it. Native addons then need only match the server's operating system, architecture and Node.js ABI. See [Deploy on Node.js](/docs/deploy/node).

## Python Functions

A Next.js project can keep Vercel-style Python Functions beside the app (experimental). Each `.py` file under `api/` that defines a top-level `handler`, `app` or `application` answers its own path: `api/compute.py` answers `/api/compute`, and `api/v1/index.py` answers `/api/v1` and `/api/v1/index`. A file or directory whose name starts with `_` or `.` is left out, and a file that defines none of the three is a module the functions import.

```python title="api/compute.py"
from http.server import BaseHTTPRequestHandler


class handler(BaseHTTPRequestHandler):
    def do_GET(self):
        self.send_response(200)
        self.send_header('content-type', 'text/plain')
        self.end_headers()
        self.wfile.write(b'Hello from Python')
```

- **`handler`** is a `BaseHTTPRequestHandler` subclass. **`app` or `application`** is a WSGI or an ASGI application. WebSocket requests to an ASGI application are not served.
- **Python 3.12** by default, or 3.13 or 3.14: the nearest `.python-version` says which, else the nearest `requires-python`, else the nearest `Pipfile.lock`. The dependencies are those of the nearest manifest: `pyproject.toml`, `Pipfile.lock`, `Pipfile`, `requirements.txt` or one of its usual variants. Every function must agree on both.
- **`next.config`'s headers, redirects and rewrites, and the middleware**, apply to a function as to any route.
- **The build refuses** a dynamic segment (`api/users/[id].py`), `basePath`, a static export, two functions that answer one path, and a path the Next.js app answers too.

They run in a container, so the build succeeds but needs a host that runs Containers:

- `upwind deploy` refuses it: `Python Functions require a Container-capable host. Automatic Container image construction and deployment are not supported by this CLI yet.`
- `upwind preview` refuses it: `The Python Functions run in a container, which this local stack does not run`.
- `next dev` and `upwind dev` do not run them.
- The Node.js target fails the build: `Python Functions (api/compute.py) require the cloudflare target`.

What the host provides is in the [adapter's README](https://github.com/arkorlab/upwind/blob/main/packages/adapter/README.md#python-functions).

## Which route needs what

| Your route uses                              | Runs on                                                                                        |
| -------------------------------------------- | ---------------------------------------------------------------------------------------------- |
| Ordinary Node.js-runtime server code         | Workers.                                                                                       |
| `export const runtime = 'edge'`              | Workers, in `edge.cjs`, rendered in full.                                                      |
| WebAssembly                                  | Workers.                                                                                       |
| A WebSocket upgrade                          | Workers. See [WebSockets](/docs/develop/websockets).                                           |
| Rust or Go Route Handlers                    | Workers, in Functions of their own. See [Rust](/docs/develop/rust) and [Go](/docs/develop/go). |
| A Cloudflare Container from a Durable Object | Workers, reaching the container through the SDK. See [Containers](/docs/storage/containers).   |
| A native `.node` addon at request time       | The Node.js target, or a Container-capable host.                                               |
| A Python Function (`api/**/*.py`)            | A Container-capable host. See [Python Functions](#python-functions).                           |
| `node:vm`, `eval`, `new Function`            | Nowhere on Workers. Rewrite, or use the Node.js target.                                        |

## The build-time audits

After `next build`, the adapter bundles each Function and audits it. Anything that would fail the Function at startup or on a request **fails the build**, with the reason, before any upload. Every bundle of a Function (`app.cjs`, `edge.cjs`) is held to the same rules.

```text nocopy
@stayingupwind/adapter: the app Function would not run:
  - a use of node:vm survived bundling (/require\(["'`](?:node:)?vm["'`]\)/u)
  - pg-native is imported but not known to be provided by the deployment runtime
  - a load the bundler could not follow: node_modules/foo/index.js:12: require(name)
```

### Size limit

| Limit                    | Value                                                                                                    |
| ------------------------ | -------------------------------------------------------------------------------------------------------- |
| A Function, uncompressed | **64 MiB** — Cloudflare's limit on every plan.                                                           |
| Compressed size          | Informational only. Cloudflare removed its 3 MB (Free) and 10 MB (Paid) compressed limits on 2026-09-04. |

Over the limit, the build fails and names the five largest modules:

```text nocopy
@stayingupwind/adapter: the app server bundle is 71.3 MiB, over the 64.0 MiB limit; its largest modules are app.cjs (52.0 MiB), …
```

A bundle well under the limit can still be worth shrinking: every byte of code is compiled when an isolate starts, and the first request pays for it. [Large applications](/docs/develop/large-apps) covers what to do about size.

### Unknown imports

A module left external — imported at run time rather than bundled — must be one the runtime is known to provide:

- **Node.js built-ins**, with or without `node:`: `assert`, `assert/strict`, `async_hooks`, `buffer`, `child_process`, `console`, `constants`, `crypto`, `dgram`, `diagnostics_channel`, `dns`, `events`, `fs`, `fs/promises`, `http`, `http2`, `https`, `inspector`, `module`, `net`, `os`, `path`, `path/posix`, `perf_hooks`, `punycode`, `querystring`, `readline`, `sqlite`, `stream`, `stream/promises`, `stream/web`, `string_decoder`, `timers`, `timers/promises`, `tls`, `tty`, `url`, `util`, `util/types`, `worker_threads`, `zlib`.
- :badge[Next release]{tone="next"} **More Node.js built-ins**: `cluster`, `dns/promises`, `domain`, `path/win32`, `stream/consumers`, `v8`. Up to 0.9.0, a build fails on them, and so on the packages that import one: `redis` 5.9 and later, `superagent`, `formidable`, `rate-limiter-flexible` and `prom-client` among them.
- **Cloudflare modules**: `cloudflare:email`, `cloudflare:node`, `cloudflare:sockets`, `cloudflare:workers`, `cloudflare:workflows`.

:badge[Next release]{tone="next"} Every Node.js built-in but `vm`, `test` and `sea` is on the list. In 0.9.0 and earlier, `cluster`, `dns/promises`, `domain`, `inspector/promises`, `path/win32`, `readline/promises`, `repl`, `stream/consumers`, `sys`, `trace_events`, `v8` and `wasi` are not, and an app that uses `redis`, `formidable` or `superagent` fails to build over one of them. A built-in that resolves is not one that works: what `workerd` does not implement throws when it is called.

Anything else fails with `X is imported but not known to be provided by the deployment runtime`. The list is what is known to work where it is reached; a new entry is a question asked at build time rather than by a failing request.

`process` is not on the list because a Function's `app.cjs` is handed the global `process` in place of the module, and never leaves it external. A package the build leaves to the runtime as an ES module, such as one in `serverExternalPackages`, may import it.

### `vm` and loader hooks

These must not survive bundling, because each one is a Function that fails to start or to serve:

| Found                                                    | Reported as                              |
| -------------------------------------------------------- | ---------------------------------------- |
| `require("vm")`, `require("node:vm")`, `runInNewContext` | `a use of node:vm survived bundling`     |
| `require-in-the-middle`, `import-in-the-middle`          | `a module-loader hook survived bundling` |

Only code counts. A page that names one of these in its text or in an example builds. 0.5.0 and earlier refuse it.

:badge[Next release]{tone="next"} **A package may import `node:vm`.** `jsdom` does, for a page whose scripts are to be run, and never calls it to read or clean HTML. The build goes on, and names the package in a warning:

```text nocopy
@stayingupwind/adapter: jsdom imports node:vm, which runs code from text, as Cloudflare Workers do not. Whatever calls it there fails when a request reaches it; the rest works.
```

This is for packages Next.js leaves out of its bundle, as it does `jsdom`. One it bundles into your server code is refused as your own code is; add it to `serverExternalPackages`.

Loader hooks usually come from an APM or tracing SDK's Node.js auto-instrumentation. Use its manual or edge-compatible setup in `instrumentation.ts` instead; see [Logs and errors](/docs/develop/observability).

### Loads the bundler could not follow

A `require()` or `import()` of a name computed at run time cannot be bundled, so the Function would not have the module. It fails as `a load the bundler could not follow: <file>:<line>: <code>` — unless it sits inside a `try`/`catch`, the way optional dependencies are loaded, in which case the build records it and lets it through: the code already handles the module being absent.

```ts
let speedup: typeof import('fast-path') | undefined;
try {
  speedup = require('fast-path'); // optional: absent in the Function, and that is handled
} catch {}
```

:badge[Next release]{tone="next"} **A package may make such a load.** Many packages can load a module by a name from their settings, or one of several modules of which you install one, as `knex` does its database drivers. The build bundles what is installed and goes on. It names the packages that work a name out as they run:

```text nocopy
@stayingupwind/adapter: mjml-core loads modules by names it works out while running, and a Function has only the modules it was built with. Whatever needs such a load fails when a request reaches it; the rest works. .arkor/dependencies.json lists them (packageRequires).
```

In 0.9.0 and earlier, the build refuses both. It still refuses such a load in your own code.

### Where to look

`.arkor/dependencies.json` records, for each Function: its size uncompressed and gzipped, the packages and files that went into it with their bytes, its `externals`, and its `dynamicRequires` and `guardedRequires`. :badge[Next release]{tone="next"} So are the loads packages make by a name they work out (`packageRequires`), and the modules they name that are not installed (`unresolved`). It is written for review and diffs well, so a dependency that grows a Function shows up in a pull request.

## Bundlers

|                        | Bundler                                                                             |
| ---------------------- | ----------------------------------------------------------------------------------- |
| `upwind dev`           | Turbopack                                                                           |
| `upwind build`         | Turbopack                                                                           |
| `next build --webpack` | Webpack: a static export, and Node.js-runtime SSR and PPR on Workers (experimental) |

`upwind build` refuses `--webpack`. To build with webpack, keep `adapterPath` in `next.config` and run `next build --webpack` directly.

## Next.js and Node.js versions

- **Next.js 16.2 or later 16.x** (`>=16.2.0 <17`). 16.2 is where the Adapter API became stable. [Next.js support](/docs/concepts/nextjs-support) lists what is served.
- **Node.js 24 or later for the build** (the adapter declares `>=24`; the `upwind` CLI declares `>=24.10`). Node.js 26 works. The Function does not run your machine's Node.js: it runs `workerd`.
- **Bun, experimentally.** `bun --bun upwind dev` and `bun --bun upwind build` run Upwind itself on Bun instead of Node.js, and so do `--target=node` and `bun --bun upwind start`. What differs in such a build is in the [CLI's README](https://github.com/arkorlab/upwind/blob/main/packages/upwind/README.md#experimental-bun-builds). Installing packages with Bun does not need `--bun`.

## Related

::::cards
:::card{title="Large applications" href="/docs/develop/large-apps"}
What to do when a Function grows past the limit.
:::

:::card{title="Build output" href="/docs/concepts/build-output"}
The Functions, `bundle.json` and `dependencies.json`.
:::

:::card{title="Deploy on Node.js" href="/docs/deploy/node"}
A plain Node.js server, for native addons and `vm`.
:::

:::card{title="Logs and errors" href="/docs/develop/observability"}
Instrumentation, source maps and what a Function logs.
:::
::::
