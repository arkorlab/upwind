---
title: Examples
description: The example apps in the Upwind repository — identicons drawn by Go, a palette drawn by Rust, Cache Components with a check of the cache, and this website — what each one shows, how to run it, and the test fixtures behind every supported Next.js release.
---

The Upwind repository holds three kinds of real application: three **examples** written to be read and run, **this website**, which is an ordinary Upwind app, and the **fixtures** the test suite builds against every supported Next.js release. This page says what each one shows, how to run it, and which to read when you want to see a feature in a working app.

| Where                                                                                                           | What it is                                                                                         |
| --------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------- |
| [`examples/next-go`](https://github.com/arkorlab/upwind/tree/main/examples/next-go)                             | Identicons drawn by a Go Route Handler, languages chosen by a Go Proxy                             |
| [`examples/next-rust`](https://github.com/arkorlab/upwind/tree/main/examples/next-rust)                         | A color palette drawn by a Rust Route Handler, built with the adapter in your checkout             |
| [`examples/next-cache-components`](https://github.com/arkorlab/upwind/tree/main/examples/next-cache-components) | Cache Components, with a script that checks the cache holds and is invalidated, on the npm release |
| [`web-site`](https://github.com/arkorlab/upwind/tree/main/web-site)                                             | www.stayingupwind.com, these docs included, on the npm release                                     |
| [`fixtures/`](https://github.com/arkorlab/upwind/tree/main/fixtures)                                            | One small app per feature or patch, for the test matrix, built with the checkout                   |

To start an app of your own instead, see the [Quick start](/docs/get-started/quick-start).

## Before you begin

All of these live in one repository. Clone it once:

```sh
git clone https://github.com/arkorlab/upwind.git
cd upwind
```

Each example is **its own project**, outside the repository's pnpm workspace, with its own lockfile and its own `pnpm-workspace.yaml`. You install it from its own directory, and installing one never touches the rest of the repository. What each needs on top of that:

| App                     | Node.js        | pnpm                                 | Also                                                                                                                                                  |
| ----------------------- | -------------- | ------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------- |
| `next-go`               | 24 or later    | `12.18.0`                            | Go 1.24 or later                                                                                                                                      |
| `next-rust`             | 24 or later    | `12.18.0`                            | rustup, Rust `1.100.1` with the `wasm32-unknown-unknown` target, `wasm-bindgen-cli` `0.2.130`; and the repository's own install, to build the adapter |
| `next-cache-components` | 24.10 or later | `12.18.0`                            | —                                                                                                                                                     |
| `web-site`              | 24.10 or later | 12, the version the repository names | —                                                                                                                                                     |

All three examples name `pnpm@12.18.0` in `packageManager`, so with Corepack enabled `pnpm` is that version inside their directories.

:::prompt{title="Run one of Upwind's example apps" description="An agent clones the repository, installs one example with its toolchain, runs it, and checks that its handler answers."}
Run the `next-go` example from the Upwind repository (https://github.com/arkorlab/upwind) on this machine. If I asked for `next-rust` instead, follow the same plan with the differences below.

1. Clone https://github.com/arkorlab/upwind.git into a new directory, unless a checkout already exists that I point you to.
2. Check the toolchain: Node.js 24 or later, and pnpm 12.18.0 (enable Corepack with `corepack enable` if `pnpm` is missing; the example's `packageManager` field names the version). For `next-go`, Go 1.24 or later (`go version`). For `next-rust`, rustup: run `rustup toolchain install 1.100.1 --profile minimal --target wasm32-unknown-unknown`, `rustup override set 1.100.1 --path examples/next-rust` and `cargo +1.100.1 install --locked --version 0.2.130 wasm-bindgen-cli` from the repository root. If a tool is missing and cannot be installed without system changes, stop and tell me what is missing.
3. For `next-rust` only: from the repository root, run `pnpm install --frozen-lockfile` and `pnpm --filter @stayingupwind/adapter build`.
4. In `examples/next-go` (or `examples/next-rust`), run `pnpm install --frozen-lockfile`, then `pnpm dev` in the background.
5. Wait until http://localhost:3000/ answers, then check the handler: for `next-go`, `curl --get --data-urlencode 'seed=東京' --dump-header - --output /tmp/icon.png http://localhost:3000/api/identicon` must answer 200 with `Content-Type: image/png` and an `X-Go-Version` header; for `next-rust`, `curl --get --data-urlencode 'color=#f76a41' --dump-header - --output /tmp/palette.svg http://localhost:3000/api/palette` must answer 200 with an `X-Rust-Arch` header.
6. Run `pnpm test` in the example, then stop the dev server.

Do not change any file in the repository, do not commit, and do not deploy. Report the toolchain versions you used, each command's result, and the response headers from step 5.
:::

## `next-go`

**Identicons with Go and Next.js.** Enter a word, such as `東京`, and a Go Route Handler hashes it and draws a symmetric PNG with Go's standard library. A Go Proxy picks English or Japanese for the home page from your saved choice or your browser's languages. The page shows the Go version and compilation target the handler reports, the round trip and the PNG's size, and offers the PNG to download.

Go Route Handlers and the Go Proxy are experimental features of **Next.js 16.5** (`experimental.goRoutes`). Next.js runs them natively in development and under `next start`. Upwind's part is the build for Cloudflare Workers: the adapter compiles the Go code to WebAssembly (`GOOS=js GOARCH=wasm`) and runs the Proxy in a Worker of its own. See [Go Route Handlers](/docs/develop/go) and [Go Proxy](/docs/develop/go-proxy).

### What is in it

| File                              | What it does                                                                                                                                                                                                      |
| --------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `app/api/identicon/route.go`      | `GET` handler. Reads `seed`, trims it, and draws a 5×5 symmetric identicon as a PNG. Sets `X-Go-Version` and `X-Go-Target` from the Go runtime                                                                    |
| `app/api/identicon/route_test.go` | Go tests for the handler                                                                                                                                                                                          |
| `proxy.go`                        | The Go Proxy. On `/`, reads the `locale` cookie or `Accept-Language`, and for Japanese redirects to `/ja` with `307`, keeping the query string. `/en` saves English in the cookie and redirects to `/` with `308` |
| `proxy_test.go`                   | Go tests for the Proxy                                                                                                                                                                                            |
| `app/(english)/`, `app/ja/`       | The two prerendered pages                                                                                                                                                                                         |
| `app/language/[locale]/route.ts`  | Saves the language you switch to                                                                                                                                                                                  |
| `tests/locale-routing.test.mjs`   | Node.js tests for the language routing                                                                                                                                                                            |
| `next.config.mjs`                 | `experimental: { goRoutes: true }` and `turbopack: { root: import.meta.dirname }`. Names no adapter                                                                                                               |
| `go.mod`                          | `replace nextjs.org/go => ./node_modules/next/go`: the Go package Next.js ships, read from the install                                                                                                            |
| `pnpm-workspace.yaml`             | `nodeLinker: hoisted`, so `node_modules/next/go` is at the path `go.mod` names on every platform                                                                                                                  |

The handler's rules: the seed is trimmed and must be 1 to 64 Unicode code points. An empty or longer seed answers `400` with `{"error":"invalid_seed"}`. Every answer carries `Cache-Control: no-store`.

### Run it

```sh
cd examples/next-go
pnpm install --frozen-lockfile
pnpm dev
```

Open `http://localhost:3000`. The English page is at `/` and the Japanese page at `/ja`. Submitting a word puts it in the address, as in `/ja?seed=東京`, so a shared link opens on its icon.

The example's scripts are Next.js's own — `next dev`, `next build`, `next start` — because what it demonstrates locally is Next.js's Go support. Under `next dev`, `X-Go-Target` shows your machine's target; deployed on Workers it is `js/wasm`.

Try the Proxy with a request that prefers Japanese. It answers `307` to `/ja`, with the same query string:

```sh
curl -I -H 'Accept-Language: ja-JP, en;q=0.5' 'http://localhost:3000/?seed=go'
```

Call the handler directly to save the PNG and see its headers:

```sh
curl --get --data-urlencode 'seed=東京' \
  --dump-header - --output icon.png http://localhost:3000/api/identicon
```

`pnpm test` runs `go test ./...` and the Node.js tests. `pnpm build` and `pnpm start` run Next.js's own production server.

### Deploy it

The README deploys it on Arkor, which supplies the Upwind adapter during the build: import `arkorlab/upwind`, choose the `main` branch, set **Root directory** to `examples/next-go`, and use the Next.js preset with the committed lockfile.

## `next-rust`

**A color palette from a Rust Route Handler.** Enter a color such as `#f76a41`. A Rust Route Handler parses it, mixes two shades and two tints, and draws five labeled swatches as an SVG, which the page shows and offers to download. Its `X-Rust-Arch` header comes from the compiled Rust code.

Rust Route Handlers are Upwind's own: the adapter recognizes `app/**/route.rs`, compiles it to WebAssembly with `wasm-bindgen`, and serves it from the Worker. This example builds against the adapter in your checkout rather than one from npm. See [Rust Route Handlers](/docs/develop/rust).

### What is in it

| File                                       | What it does                                                                                                                              |
| ------------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------- |
| `app/api/palette/route.rs`                 | The handler. Parses `color` into an `Rgb` and answers an SVG of five swatches                                                             |
| `app/api/palette/Cargo.toml`, `Cargo.lock` | The crate: a `cdylib` with `route.rs` as its library, pinned `wasm-bindgen`, `js-sys` and `web-sys`, and a size-optimized release profile |
| `proxy.ts`                                 | A Next.js Proxy that picks the language at the English home page                                                                          |
| `app/(english)/`, `app/ja/`                | The two prerendered pages                                                                                                                 |
| `app/language/[locale]/route.ts`           | Saves the language you switch to                                                                                                          |
| `tests/locale-routing.test.mjs`            | Node.js tests for the language routing                                                                                                    |
| `tests/worker.mjs`                         | Serves the production bundle in local workerd and checks the palette and both pages                                                       |
| `next.config.mjs`                          | `adapterPath: process.env.NEXT_ADAPTER_PATH \|\| <checkout>/packages/adapter/dist/index.js`, and the Turbopack root                       |

The handler accepts three or six hexadecimal digits, in either case, with or without a leading `#`. A missing or invalid color answers `400` with one of: "The color query parameter is required.", "A color needs three or six hexadecimal digits.", or "Use hexadecimal digits 0-9, A-F or a-f." `X-Rust-Arch` is `wasm32`.

### Run it

From the root of the checkout, install the toolchain, build the adapter, then install and run the example:

```sh
rustup toolchain install 1.100.1 --profile minimal --target wasm32-unknown-unknown
rustup override set 1.100.1 --path examples/next-rust
cargo +1.100.1 install --locked --version 0.2.130 wasm-bindgen-cli
pnpm install --frozen-lockfile
pnpm --filter @stayingupwind/adapter build
cd examples/next-rust
pnpm install --frozen-lockfile
pnpm dev
```

The root `pnpm install` and the adapter build are there because `next.config.mjs` names `packages/adapter/dist/index.js` — the adapter as it is in your checkout. Set `NEXT_ADAPTER_PATH` to name another; the variable comes first.

Open `http://localhost:3000`, or ask for the image directly:

```sh
curl --get --data-urlencode 'color=#f76a41' --dump-header - \
  --output palette.svg http://localhost:3000/api/palette
```

`pnpm test` runs the crate's tests (`cargo test --locked`) and the Node.js tests. To check the production bundle the way Workers serve it:

```sh
pnpm build
node tests/worker.mjs
```

`tests/worker.mjs` starts the bundle in `.arkor/` on a local stack, requests `/api/palette?color=%23abc` and the pages as a browser would, and checks the answers.

### Deploy it

The README deploys it on Arkor: import `arkorlab/upwind`, choose the Next.js preset and the `main` branch, and set the root directory to `examples/next-rust`. Arkor supplies the Rust toolchain and the adapter.

## `next-cache-components`

**Cache Components, and proof that the cache works.** A page with `cacheComponents` on shows an id made inside a `"use cache"` function and one made for each request. `pnpm verify` loads the page and reads the ids: the cached one has to stay until its tag is revalidated, and only then change. It uses the npm release of Upwind and needs no account.

```sh
cd examples/next-cache-components
pnpm install --frozen-lockfile
pnpm build
pnpm preview   # then, in another terminal: pnpm verify
```

[Cache Components on Workers](/docs/deploy/cache-components) explains what the result shows and what it does not.

## This website

[www.stayingupwind.com](https://www.stayingupwind.com) — the home page and every page of these docs — is an Upwind app in [`web-site/`](https://github.com/arkorlab/upwind/tree/main/web-site). It was written by `create-upwind`, and it is built by `upwind build` and served from the bundle that build writes.

It is the example to read for an app on the **npm release**. Unlike the rest of the repository, it depends on the published packages, not the code beside it:

```json title="web-site/package.json"
{
  "scripts": {
    "dev": "upwind dev",
    "build": "upwind build"
  },
  "devDependencies": {
    "@stayingupwind/adapter": "^0.8.0",
    "upwind": "^0.8.0"
  }
}
```

The excerpt leaves out the other dependencies. What it shows:

| What                                  | Where                                                                                                                                                              |
| ------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Naming the adapter, and not on Vercel | `next.config.ts`: `adapterPath` from `createRequire(import.meta.url).resolve('@stayingupwind/adapter')`, left out when `VERCEL` or `NEXT_ADAPTER_PATH` is set      |
| Locale routing on the edge runtime    | `src/middleware.ts`: language negotiation, redirects and the language cookie, on Next.js's Edge middleware convention                                              |
| Two prerendered languages             | `src/app/[locale]/`, with `generateStaticParams`; a whole-document 404 from `experimental.globalNotFound`                                                          |
| Markdown compiled at build time       | `scripts/docs/`: a Turbopack loader turns each page under `src/content/docs/` into a module, highlighted by Shiki, so no parser or highlighter ships to a Function |
| Route Handlers that serve text        | `src/app/docs/[...path]/route.ts` (each page's `.md`), `src/app/llms.txt/`, `src/app/llms-full.txt/`, `src/app/docs/search-index.json/`                            |
| An Open Graph image                   | `src/app/[locale]/opengraph-image.tsx`                                                                                                                             |

To run it, from the checkout:

```sh
cd web-site
pnpm install
pnpm dev
```

It deploys in two places from the same commit. Arkor builds `main` with root directory `web-site`, `pnpm install --frozen-lockfile` and `pnpm build`, and serves `.arkor/` — settings on Arkor's side, which the site's README records; nothing in the repository deploys it. Vercel builds it too, with its own `next build`; [Deploy on Vercel](/docs/deploy/vercel) explains how one config serves both.

[Contributing](/docs/resources/contributing#write-documentation) covers changing these docs.

## Fixtures

[`fixtures/`](https://github.com/arkorlab/upwind/tree/main/fixtures) holds small applications the repository's test matrix builds and serves. **They are not demonstrations.** Each exists because some part of the adapter needs a build that exercises it: in `fixtures/next-minimal`, every file is there because a patch under `packages/adapter/src/patches/` needs the module it pulls into the build, and its README maps file to patch.

They are still the most direct place to see the smallest app that uses a feature:

| Fixture                              | What it covers                                                                                                      |
| ------------------------------------ | ------------------------------------------------------------------------------------------------------------------- |
| `next-minimal`                       | An app on the Node.js runtime, reaching every patch to Next.js's output                                             |
| `next-edge`                          | A route with `runtime = 'edge'` and the deprecated `middleware.js`, each importing the same `.wasm`                 |
| `next-edge-instrumentation`          | Host instrumentation composed with the project's own `instrumentation.js`, across Edge and Node.js Functions        |
| `next-edge-instrumentation-baseline` | The same app with Edge host instrumentation left off, as a baseline                                                 |
| `next-edge-instrumentation-no-own`   | The same app with no project hook                                                                                   |
| `next-external-output`               | A `distDir` outside the project, in an npm workspace                                                                |
| `next-large-prerender-bodies`        | 60 pages of 1 MiB each, kept out of the Function so it stays under the size limit                                   |
| `next-use-cache-concurrency`         | Two requests reading one `"use cache"` entry at once, in one isolate                                                |
| `next-prerender-on-demand`           | A page and Route Handlers with Cache Components, prerendered by the first request for a new parameter               |
| `next-parity`                        | One app under each mix of `basePath`, `trailingSlash` and `i18n`, its deployments compared with `next start`        |
| `next-local`                         | An app served on a local stack as it is deployed, and probed                                                        |
| `next-workflow`                      | The Workflow SDK: a workflow with steps and a sleep, started from a Route Handler                                   |
| `next-workflow-run`                  | The Workflow SDK: a workflow with a step, a sleep and a hook, run to its end with the World its `adapter.mjs` names |
| `durable-objects`                    | A Durable Object class with SQLite storage and RPC, which `pnpm check:durable-objects` runs without a Next.js build |
| `next-websocket`                     | WebSocket Route Handlers                                                                                            |
| `next-rust-routes`                   | Rust Route Handlers                                                                                                 |
| `next-go-routes`                     | Go Route Handlers                                                                                                   |
| `next-go-proxy`                      | A Go Proxy                                                                                                          |
| `next-webpack`                       | A `next build --webpack`                                                                                            |
| `next-native`                        | `upwind build --target=node`, started with plain Node.js and with `upwind start`                                    |
| `next-twoslash`                      | Twoslash, which runs TypeScript inside a Function, against Next.js's own expectations                               |

Like the examples, the fixtures sit outside the pnpm workspace: a workspace package would be pinned to the one Next.js the workspace uses, and the matrix exists to build each fixture with every Next.js in the supported range. `pnpm check:matrix`, from the repository root, runs it. Most fixtures name a Next.js the matrix replaces, and none has a `dev` script; they are run by `tools/next-matrix` and CI's own checks, not by hand.

## Related

::::cards
:::card{title="Quick start" href="/docs/get-started/quick-start"}
Make an Upwind app of your own in a minute.
:::

:::card{title="Rust Route Handlers" href="/docs/develop/rust"}
Write a Route Handler in Rust and serve it from Workers.
:::

:::card{title="Go Route Handlers" href="/docs/develop/go"}
Next.js's Go handlers, compiled to WebAssembly for Workers.
:::

:::card{title="Contributing" href="/docs/resources/contributing"}
Set up the repository and run the matrix yourself.
:::
::::
