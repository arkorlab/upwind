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

1. Run the project's `build` script with the package manager this project already uses. If it fails with a message starting `@stayingupwind/adapter: the app Function would not run:` or `@stayingupwind/adapter: the middleware Function would not run:`, copy every listed problem into your report. Do the same for `@stayingupwind/adapter: the app Function loads native Node.js addons, which Workers cannot run:`.
2. If the build succeeds, copy each line of its output that names a package under `Workers cannot run these parts of the packages this application uses`, if it printed that. Then open `.arkor/dependencies.json` and list: each Function's uncompressed size in MiB (the limit is 64 MiB), its five largest packages, and the entries of `warnings`, or, where the build is by Upwind 0.9.0 and has none, of `externals` and `dynamicRequires`.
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
| `fetch_redirect_error`         | on           | :badge[Next release]{tone="next"} `fetch(url, { redirect: 'error' })` fails when the server redirects, as on Node.js. Without it, that `fetch()` always throws, before anything is sent.                                                                                               |
| `enable_request_signal`        | on           | :badge[Next release]{tone="next"} `request.signal` aborts when the client leaves before your answer, as from `next start`. In 0.10.0 and earlier, only with [Go](/docs/develop/go).                                                                                                    |

`global_fetch_strictly_public` applies to the whole zone: every `fetch()` to any hostname on your zone goes through the zone's Workers and security, never straight to its origin. The edge has it too, for what it [fetches itself](/docs/concepts/requests#fetching-from-your-own-zone). In a build with a [Go Proxy](/docs/develop/go-proxy), the Functions also get `request_signal_passthrough`.

### What the runtime provides

- **Web APIs**: `fetch`, `Request`, `Response`, `Headers`, `URL`, streams, `crypto.subtle`, `TextEncoder`, `structuredClone`, `WebSocketPair`.
- **Forms read as on Node.js.** :badge[Next release]{tone="next"} `formData()` gives an empty `File` for a file input left empty. In 0.10.0 and earlier, it gives an empty string.
- **Node.js built-ins**, under `nodejs_compat`. Under that flag every built-in import resolves, but the ones `workerd` does not implement are stubs that throw when used. So the build compares imports with a list known to work (see [Unknown imports](#unknown-imports)).
- **Requests to other servers**, with `fetch`, or with `node:http` and `node:https`, as many packages make them. :badge[Next release]{tone="next"} Redirects, timeouts, uploads, compressed answers and cookies are as on Node.js, so the clients of Stripe, OpenAI, Google and AWS, and `axios`, `node-fetch`, `undici` and `got` 14 and later, run as they are. So does `ws`, for a connection to another server's WebSocket.
- **Connections over TCP**, with `node:net` and `node:tls`. :badge[Next release]{tone="next"} The [drivers of PostgreSQL, MySQL, MongoDB and Redis](/docs/storage/external-databases) work as on Node.js, `nodemailer` sends mail over ports 465 and 587, and [`ssh2`](#ssh-connections-with-ssh2) connects over SSH. Cloudflare blocks port 25. With 0.9.0, send mail with `nodemailer@9` over port 465.
- **`process.env`**, filled from the Function's text and secret bindings. See [Environment variables](/docs/develop/environment-variables#at-request-time-on-cloudflare).
- **`globalThis.AsyncLocalStorage`**, set from `node:async_hooks` before any Next.js module runs, because Next.js reads it from the global and `workerd` keeps it only in the module.
- **A file system at `/bundle`**, which is also `process.cwd()`. It holds the files your server code reads through `node:fs`, as `next build` traced them (below), and nothing else. It is read-only data, not a disk. :badge[Next release]{tone="next"} `path.resolve` takes a relative path from there, as `node:fs` does.
- **Strict code where a module says so.** :badge[Next release]{tone="next"} A CommonJS module that opens with `"use strict"` runs as strict code, as under `next start`. In 0.9.0, Next.js's own modules and the packages the build leaves out of the server chunks run as sloppy code: a write to a frozen object is ignored, and an assignment to an undeclared name makes a global. An ES module bundled with them still does.

### What it does not provide

- **No native addons.** A Worker cannot load a `.node` file through `process.dlopen`. See [Native Node.js addons](#native-nodejs-addons).
- **No code generation from strings.** `eval()` and `new Function()` are refused by Workers, and `node:vm` does not work. A package that uses one of the first two as it loads, as `firebase-admin/firestore` does, builds, and its route answers 500. [npm packages](/docs/develop/npm-packages#code-made-from-strings) says what to use for `ajv`, `handlebars` and others. For `vm`, see [The build-time audits](#the-build-time-audits). An MCP server made with `@next/mcp` works: `upwind build` gives its Function the MCP SDK's Workers validator, which checks the tools' schemas without `new Function()`.
- **No compiling WebAssembly from bytes at request time.** Ship `.wasm` as an import instead; see [WebAssembly](#webassembly). Prisma 7 has [a setting](/docs/storage/database#prisma) that does so. :badge[Next release]{tone="next"} [Packages with their own WebAssembly](#packages-with-their-own-webassembly) work as they are.
- **No long-lived process.** An isolate serves many requests at once and can be discarded between them. Memory you keep in a module is per isolate, not shared. A connection belongs to the request that opened it; a [PostgreSQL client made at module scope](/docs/storage/external-databases) is served per request, so it works unchanged. :badge[Next release]{tone="next"} So are [those of MySQL, MongoDB and Redis](/docs/storage/external-databases#what-works).
- **No listening sockets.** `listen()` reports no error in a Function, but no connection reaches the server.

### Time limits and regions

Next.js leaves the route segment config `maxDuration` and `preferredRegion` to the platform. Upwind applies neither, on Cloudflare or on Node.js:

- **A request has no time limit.** It may last as long as its client stays connected. What Cloudflare limits is its CPU time, and waiting for a database, a model or another server uses none: 30 seconds a request on Workers Paid, 10 milliseconds on Workers Free. These are [Cloudflare's defaults](https://developers.cloudflare.com/workers/platform/limits/#cpu-time); `upwind deploy` sets no limit of its own.
- **Work after the response has 30 seconds.** That is how long Cloudflare lets `after()` and `waitUntil` go on once the response is sent, or the client has gone.
- **A Function runs near each visitor**, not in a region. Cloudflare can place a whole Worker near a region, but not one of its routes, and `upwind deploy` asks for no placement.

On the [Node.js target](/docs/deploy/node), a request may last as long as it takes and the server runs where you start it, as with `next start`. To stop slow work on either, give it a limit in the route itself, such as `fetch(url, { signal: AbortSignal.timeout(5000) })`.

:badge[Next release]{tone="next"} The build names the routes that set one of the two:

```text nocopy
@stayingupwind/adapter: `maxDuration` is not applied: on Cloudflare a request may last as long as its client waits, and its CPU time is what is limited. Set for /api/chat, /reports/[id].
```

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
- **Code files never travel as data** (`.js`, `.ts`, `.mjs`, `.wasm`, `.node`, `.map` and the like), nor do files `next build` wrote.
- :badge[Next release]{tone="next"} **The files a package reads travel with it,** its WebAssembly too: see [npm packages](/docs/develop/npm-packages#files-a-package-reads). With 0.9.0, no file inside a package does.
- **A file that clashes with a module name** fails the build: `@stayingupwind/adapter: the application reads X, which the app Function carries a module of its own under; rename the file`.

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
- **A package's `.d.mts` and `.d.cts` files are held only if something may read them.** :badge[Next release]{tone="next"} Next.js also lists them for routes that never open one, and for a Node.js route that imports a `.wasm` file, or one written in Rust, it lists those of every installed package. They are held when one of your patterns reaches them, or when your server code names a declaration file, such as `index.d.cts`. Version 0.9.0 holds them all, and an npm alias among them (`"zod-v3": "npm:zod@^3"`) fails the build.
- **Not handled, by decision:** npm installs keep packages under their own path (so a nested app's own `node_modules` is not reached from `/bundle`); npm aliases installed with pnpm, and links out of the repository; a held package that imports `typescript` itself; `/// <reference types>`, which resolves from the project's type roots; relative references out of a relocated package (`../shared/types.d.ts`). The [adapter's README](https://github.com/arkorlab/upwind/blob/main/packages/adapter/README.md) lists all sixteen cases.

## The edge runtime

A route with `export const runtime = 'edge'`, and the deprecated `middleware.ts`, are built by Next.js differently from Node.js-runtime routes. The adapter puts them in a second bundle of the same Function, `edge.cjs`, with `process.env.NEXT_RUNTIME` set to `"edge"`. An entry's code is evaluated on the first request that needs it. A deployment without such routes has no `edge.cjs`.

The build names every such route:

```text nocopy
@stayingupwind/adapter: on the deprecated edge runtime: /api/og, /legacy. Their code travels in the Function's own edge bundle, and a page among them is answered in full — the edge serves no shell ahead of a route that cannot resume one.
```

A [Node build](/docs/deploy/node) names them too, and runs them from the server's own `edge.cjs`. :badge[Next release]{tone="next"}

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

Do not ship `.wasm` bytes as data and call `WebAssembly.compile()` on them: Workers refuse to compile WebAssembly that was not uploaded as a module.

### Packages with their own WebAssembly :badge[Next release]{tone="next"}

Packages such as Prisma 7, shiki, hash-wasm, xxhash-wasm, yoga-layout and libsodium-wrappers carry WebAssembly in their JavaScript and compile it as they run. They work on Upwind as they are, with nothing to set up. The build takes the WebAssembly out of the package's code and ships it like an imported `.wasm`: compiled once, at upload, for the Node.js runtime and the edge runtime alike.

With 0.9.0, add [one line to Prisma 7's schema](/docs/storage/database#prisma), and give shiki its [JavaScript engine](https://shiki.style/guide/regex-engines#javascript-regexp-engine).

## Native Node.js addons

A native package that only build tooling uses (a CSS compiler, an image optimizer at build time) runs in the Node.js build process and needs nothing from Workers. In a route that runs for each request it is different: Workers cannot load a `.node` file. You have two ways:

- **Use what runs on Workers in its place.** [npm packages](/docs/develop/npm-packages#native-addons) has one for `bcrypt`, `argon2`, `better-sqlite3`, `sharp` and others.
- **Build for Node.js.** `upwind build --target=node` writes a plain Node.js server to `.arkor/node/`, and `upwind start` serves it. The addons then need only match the server's operating system, architecture and Node.js ABI. See [Deploy on Node.js](/docs/deploy/node).

:badge[Next release]{tone="next"} `upwind build` stops where a route cannot work without its addon, and names the package, the route and what to use instead. A package that has JavaScript to go on with, such as `ws`, `msgpackr` or [`ssh2`](#ssh-connections-with-ssh2), runs on that.

With 0.9.0 such a build fails, or is refused by what would run it: by `upwind deploy` with `Native-dependent Functions require a Container-capable host. Automatic Container image construction and deployment are not supported by this CLI yet.`, and by `upwind preview` with `app requires a native Node Container, which this local stack does not run`. It does not notice `sharp`, and a route that imports it answers 500, with `Could not load the "sharp" module using the linuxnull-x64 runtime` in the log. [`upwind preview --check`](/docs/deploy/preview#check-a-build) finds such a Route Handler, and fails.

### On a host that runs Containers

The adapter can build the app Function with the addon as a **Node Container** artifact, for a host that runs Containers. Independent routes stay on Workers, and static files and prerenders are still served by the edge. An addon in `proxy.ts` or `middleware.ts` cannot go into one.

:badge[Next release]{tone="next"} A refused load is named by its file, its line and the call, with the reason after them: `@stayingupwind/adapter: a native addon is loaded in a way this build cannot follow, at <file>:<line>: <call>: <reason>`. In 0.10.0 and earlier, the message is the reason alone.

:badge[Next release]{tone="next"} A project with only the Pages Router builds as one with an `app/` directory does. In 0.10.0 and earlier, the build refuses nearly every such project over the code of its pages and API routes, with a message that mostly ends in `refusing native publication`.

The artifact targets Linux x64 with glibc, and is limited to Next.js 16.4.3 to 16.4.6 and 16.5.0 to 16.5.3, and to the exact Node.js versions 24.22.1, 24.22.3, 24.24.0, 26.13.0, 26.13.1, 26.15.0 and 26.15.1 on the build machine. The full rules are in [native-functions.md](https://github.com/arkorlab/upwind/blob/main/docs/native-functions.md).

### SSH connections with `ssh2` :badge[Next release]{tone="next"}

[`ssh2`](https://github.com/mscdex/ssh2) runs on Workers as it is, and so do packages that connect through it, such as `ssh2-sftp-client` and `node-ssh`. Its two native addons only make it faster, and the build leaves them out, whether or not your package manager compiled them.

- **Open a connection in the request that uses it.** It closes with that request, so a client kept at module scope fails in the next one: `No response from server`, and `Not connected` from then on.
- **The server needs a public address.** Cloudflare [refuses private ones, and its own](https://developers.cloudflare.com/workers/runtime-apis/tcp-sockets/#troubleshooting). For a server on a private network, [build for Node.js](/docs/deploy/node) and run the app where it can reach that network.
- **Not available:** ssh2's `Server`, which no connection reaches, though its `listen()` reports no error; a running SSH agent (`agent`); and ChaCha20-Poly1305 and ML-KEM, which ssh2 does not find on Workers. A connection agrees on another cipher and key exchange, and fails where the server allows no other: `Handshake failed: no matching C->S cipher`, or `no matching key exchange algorithm`.
- **Releases:** `ssh2` 1.x and 2.x.
- **`ssh2` is added to `serverExternalPackages`** by the build. Do not list it in `transpilePackages`. List it in `serverExternalPackages` yourself for `next dev` and the Node.js target, as Next.js cannot build a compiled addon into its output.
- **With `next build --webpack`, your project needs the same version of `ssh2` as the package that uses it**, such as `node-ssh`. Next.js bundles any other copy, and the build stops at `cpufeatures.node` or `cpu-features`. Find the version with `npm ls ssh2` or `pnpm why ssh2`, and add that one to your own dependencies. pnpm always needs this. npm does only where your project has another version of `ssh2`. Turbopack never does.

With 0.10.0, the build stops at the addons of `ssh2`: [build for Node.js](/docs/deploy/node).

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

- **`handler`** is a `BaseHTTPRequestHandler` subclass. **`app` or `application`** is a WSGI or an ASGI application. WebSocket requests to an ASGI application are not served. :badge[Next release]{tone="next"} A WSGI application does not see a request header with an underscore in its name: `X_User` would read as `X-User`, so it is left out, as gunicorn and Django's own server do.
- **Python 3.12** by default, or 3.13 or 3.14: the nearest `.python-version` says which, else the nearest `requires-python`, else the nearest `Pipfile.lock`. A project can ask for 3.15 too; a range takes it only if it allows none of the others. :badge[Next release]{tone="next"} The dependencies are those of the nearest manifest: `pyproject.toml`, `Pipfile.lock`, `Pipfile`, `requirements.txt` or one of its usual variants. Every function must agree on both.
- **`next.config`'s headers, redirects and rewrites, and the middleware**, apply to a function as to any route.
- **A function that fails or exits**, with `sys.exit()` too, answers 500 with its traceback in the log, and the other functions go on. :badge[Next release]{tone="next"}
- **An upload that was cut off** never looks complete: reading it raises `ConnectionResetError`, and an ASGI application receives `http.disconnect`. :badge[Next release]{tone="next"}
- **[The visitor's address](/docs/concepts/requests#the-visitors-address)** is `REMOTE_ADDR` in a WSGI application, `client` in an ASGI application's scope and `client_address` in a `handler`, the last two with port 0. Where it is not known, they are `''`, `None` and `('', 0)`. :badge[Next release]{tone="next"} In 0.10.0 and earlier they hold an internal address, the same for every visitor.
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

After `next build`, the adapter bundles each Function and audits it, before anything is uploaded. What would keep the Function from running **stops the build**, with the reason. :badge[Next release]{tone="next"} Where only a part of a package cannot run, the build goes on, and says so:

| Found in a Function                                                                          | 0.9.0                                         | :badge[Next release]{tone="next"} |
| -------------------------------------------------------------------------------------------- | --------------------------------------------- | --------------------------------- |
| [More than 64 MiB](#size-limit)                                                              | Stops                                         | Stops                             |
| [A module-loader hook](#vm-and-loader-hooks)                                                 | Stops                                         | Stops                             |
| [A native addon](#native-nodejs-addons) that a route cannot work without                     | Stops, or builds what `upwind deploy` refuses | Stops, and says what to use       |
| [`node:vm`](#vm-and-loader-hooks) in a package                                               | Stops                                         | Goes on, and names the package    |
| [A built-in not known to work](#unknown-imports) in a package                                | Stops                                         | Goes on, and names the package    |
| [A module loaded by a name worked out as the code runs](#loads-the-bundler-could-not-follow) | Stops                                         | Goes on, and names the package    |

A build that stops says why:

```text nocopy
@stayingupwind/adapter: the app Function would not run:
  - a module-loader hook survived bundling (/require\(["'`](?:require|import)-in-the-middle/u)
```

:badge[Next release]{tone="next"} A build that goes on names what Workers cannot run. Most packages that have such a part work without it, as `jsdom` does without the scripts of a page:

```text nocopy
@stayingupwind/adapter: Workers cannot run these parts of the packages this application uses. A route that needs one fails there, and nothing else does:
  - jsdom: node:vm
  - knex: modules loaded by a name worked out at run time
.arkor/dependencies.json says where each one is, under `warnings`.
```

Every bundle of a Function (`app.cjs`, `edge.cjs`) is held to the same rules.

### Size limit

| Limit                    | Value                                                                                                                                                |
| ------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------- |
| A Function, uncompressed | **64 MiB** — Cloudflare's limit on every plan. An app past it [is split across several](/docs/develop/large-apps) :badge[Next release]{tone="next"}. |
| Compressed size          | Informational only. Cloudflare removed its 3 MB (Free) and 10 MB (Paid) compressed limits on 2026-09-04.                                             |

Where no split brings the app within the limit, the build fails and [names the routes that do not fit](/docs/develop/large-apps#when-an-app-cannot-be-split) :badge[Next release]{tone="next"}. Without a split, as in 0.10.0 and earlier, it names the five largest modules:

```text nocopy
@stayingupwind/adapter: the app server bundle is 71.3 MiB, over the 64.0 MiB limit; its largest modules are app.cjs (52.0 MiB), …
```

A bundle well under the limit can still be worth shrinking: every byte of code is compiled when an isolate starts, and the first request pays for it. [Large applications](/docs/develop/large-apps) covers what to do about size.

### Unknown imports

A module left external — imported at run time rather than bundled — must be one the runtime is known to provide:

- **Node.js built-ins**, with or without `node:`: `assert`, `assert/strict`, `async_hooks`, `buffer`, `child_process`, `console`, `constants`, `crypto`, `dgram`, `diagnostics_channel`, `dns`, `events`, `fs`, `fs/promises`, `http`, `http2`, `https`, `inspector`, `module`, `net`, `os`, `path`, `path/posix`, `perf_hooks`, `punycode`, `querystring`, `readline`, `sqlite`, `stream`, `stream/promises`, `stream/web`, `string_decoder`, `timers`, `timers/promises`, `tls`, `tty`, `url`, `util`, `util/types`, `worker_threads`, `zlib`.
- :badge[Next release]{tone="next"} **More Node.js built-ins**: `cluster`, `dns/promises`, `domain`, `path/win32`, `stream/consumers`, `v8`. Up to 0.9.0, a build fails on them, and so on the packages that import one: `redis` 5.9 and later, `superagent`, `formidable`, `rate-limiter-flexible` and `prom-client` among them.
- **Cloudflare modules**: `cloudflare:email`, `cloudflare:node`, `cloudflare:sockets`, `cloudflare:workers`, `cloudflare:workflows`. Import one with `import()` inside a function, as [this example](/docs/deploy/cloudflare#read-a-binding-in-your-code) does: `next build` loads each route on Node.js, which has none of them.

With 0.9.0, anything else fails the build with `X is imported but not known to be provided by the deployment runtime`. :badge[Next release]{tone="next"} The build goes on, and names the package that asks for a built-in outside the list. It stops only where the Function could not start: at an import of a package nobody installed, or of `node:ffi`, `node:quic`, `node:sea`, `node:test/reporters` or `node:vfs`, which Workers do not have at all.

Both messages name what asks for the module: a package, or a file of yours such as `lib/sandbox.js`. A webpack build may name the chunk instead. :badge[Next release]{tone="next"}

`process` is not on the list because a Function's `app.cjs` is handed the global `process` in place of the module, and never leaves it external. A package the build leaves to the runtime as an ES module, such as one in `serverExternalPackages`, may import it.

### `vm` and loader hooks

- **`node:vm`** throws on Workers when it is called. With 0.9.0, a package that uses it (`require("vm")`, `runInNewContext`) fails the build, with `a use of node:vm survived bundling`. :badge[Next release]{tone="next"} The build goes on, and names the package.
- **Module-loader hooks** (`require-in-the-middle`, `import-in-the-middle`) fail the build, with `a module-loader hook survived bundling`: no Function starts with one.

Only code counts. A page that names one of these in its text or in an example builds.

Loader hooks usually come from an APM or tracing SDK's Node.js auto-instrumentation. Use its manual or edge-compatible setup in `instrumentation.ts` instead; see [Logs and errors](/docs/develop/observability).

### Loads the bundler could not follow

A Function carries the modules the bundler finds, so a `require()` or `import()` of a name worked out as the code runs has none to load.

- :badge[Next release]{tone="next"} **More of them are followed**: a name put together around a fixed path (``require(`./locale/${name}.js`)``), one a package keeps in a variable, and a loader it makes with `createRequire`. Where one is left, the build goes on, and names the package.
- **With 0.9.0**, the build fails with `a load the bundler could not follow: <file>:<line>: <code>`.
- **Inside a `try`/`catch`**, the way optional dependencies are loaded, it is recorded and let through: the code already handles the module being absent.

```ts
let speedup: typeof import('fast-path') | undefined;
try {
  speedup = require('fast-path'); // optional: absent in the Function, and that is handled
} catch {}
```

### Where to look

`.arkor/dependencies.json` records, for each Function: its size uncompressed and gzipped, the packages and files that went into it with their bytes, its `externals`, and its `dynamicRequires` and `guardedRequires`. :badge[Next release]{tone="next"} `warnings` has each part Workers cannot run, by package, with the file and the line. It is written for review and diffs well, so a dependency that grows a Function shows up in a pull request.

## Bundlers

|                        | Bundler                                                                             |
| ---------------------- | ----------------------------------------------------------------------------------- |
| `upwind dev`           | Turbopack                                                                           |
| `upwind build`         | Turbopack                                                                           |
| `next build --webpack` | Webpack: a static export, and Node.js-runtime SSR and PPR on Workers (experimental) |

`upwind build` refuses `--webpack`. To build with webpack, keep `adapterPath` in `next.config` and run `next build --webpack` directly. :badge[Next release]{tone="next"} `upwind build --webpack` and `upwind deploy --webpack` pass the flag on; see [Webpack](/docs/get-started/existing-app#webpack).

## Next.js and Node.js versions

- **Next.js 16.2 or later 16.x** (`>=16.2.0 <17`). 16.2 is where the Adapter API became stable. [Next.js support](/docs/concepts/nextjs-support) lists what is served.
- **Node.js 24 or later for the build** (the adapter declares `>=24`; the `upwind` CLI declares `>=24.10`). Node.js 26 works. The Function does not run your machine's Node.js: it runs `workerd`.
- **Bun, experimentally.** `bun --bun upwind dev` and `bun --bun upwind build` run Upwind itself on Bun instead of Node.js, and so do `--target=node` and `bun --bun upwind start`. What differs in such a build is in the [CLI's README](https://github.com/arkorlab/upwind/blob/main/packages/upwind/README.md#experimental-bun-builds). Installing packages with Bun does not need `--bun`.

## Related

::::cards
:::card{title="npm packages" href="/docs/develop/npm-packages"}
The packages checked on Workers, and what to use for a native addon.
:::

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
