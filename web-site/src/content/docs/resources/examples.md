---
title: Examples
description: Four apps to read and run — Cache Components with a check that the cache works, this website, a color palette drawn by Rust and identicons drawn by Go — with what each one shows and how to start it.
---

These are real apps, in the Upwind repository, to read and to run. Start with Cache Components: it needs no account and no other toolchain, and it checks its own result.

| App                                                                                                    | What it shows                                                                                                    |
| ------------------------------------------------------------------------------------------------------ | ---------------------------------------------------------------------------------------------------------------- |
| [`next-cache-components`](https://github.com/arkorlab/upwind/tree/main/examples/next-cache-components) | Cache Components, with a script that checks the cache holds and is invalidated                                   |
| [`web-site`](https://github.com/arkorlab/upwind/tree/main/web-site)                                    | [upwind.surf](https://upwind.surf), these docs included: two languages, a Markdown pipeline, an Open Graph image |
| [`next-rust`](https://github.com/arkorlab/upwind/tree/main/examples/next-rust)                         | A color palette drawn by a Rust Route Handler                                                                    |
| [`next-go`](https://github.com/arkorlab/upwind/tree/main/examples/next-go)                             | Identicons drawn by a Go Route Handler, languages chosen by a Go Proxy                                           |

To start an app of your own instead, see the [Quick start](/docs/get-started/quick-start).

## Before you begin

Clone the repository once:

```sh
git clone https://github.com/arkorlab/upwind.git
cd upwind
```

You need Node.js 24.10 or later and pnpm 12; with Corepack enabled, `pnpm` is the version each app names. Each app has its own lockfile and is installed from its own directory. Two of them need another toolchain:

| App         | Also needs                                                                                        |
| ----------- | ------------------------------------------------------------------------------------------------- |
| `next-rust` | rustup, Rust `1.100.1` with the `wasm32-unknown-unknown` target, and `wasm-bindgen-cli` `0.2.130` |
| `next-go`   | Go 1.24 or later                                                                                  |

:::prompt{title="Run the Cache Components example" description="An agent clones the repository, builds the example, serves it on the Workers runtime on your machine, and checks that the cache holds and is invalidated."}
Run the `next-cache-components` example from the Upwind repository (https://github.com/arkorlab/upwind) on this machine. It needs no Cloudflare account.

1. Clone https://github.com/arkorlab/upwind.git into a new directory, unless I point you to a checkout.
2. Check that Node.js is 24.10 or later, and that pnpm 12 is available (`corepack enable` if `pnpm` is missing). If either is not there and cannot be installed without system changes, stop and tell me.
3. In `examples/next-cache-components`, run `pnpm install --frozen-lockfile`, then `pnpm build`.
4. Run `pnpm preview` in the background, and wait until http://localhost:3000/ answers 200. Then run `pnpm verify`.
5. Stop the preview.

Do not change any file in the repository, do not commit, and do not deploy. Show me the lines `pnpm verify` printed, and say in a sentence what each one means.
:::

## `next-cache-components`

**Cache Components, and proof that the cache works.** A page with `cacheComponents` on shows an id made inside a `"use cache"` function and one made for each request. `pnpm verify` loads the page and reads the ids: the cached one has to stay until its tag is revalidated, and only then change. It needs no account.

```sh
cd examples/next-cache-components
pnpm install --frozen-lockfile
pnpm build
pnpm preview   # then, in another terminal: pnpm verify
```

[Cache Components on Workers](/docs/deploy/cache-components) explains the result, and how to check your own app.

## This website

[upwind.surf](https://upwind.surf) — the home page and every page of these docs — is an Upwind app in [`web-site/`](https://github.com/arkorlab/upwind/tree/main/web-site). It was written by `create-upwind`, and it is built by `upwind build` and served from the bundle that build writes.

It depends on the packages on npm, as your app would:

```json title="web-site/package.json"
{
  "scripts": {
    "dev": "upwind dev",
    "build": "upwind build"
  },
  "devDependencies": {
    "@stayingupwind/adapter": "^0.11.0",
    "upwind": "^0.11.0"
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
| Open Graph images                     | `src/app/[locale]/opengraph-image.tsx` for the site, and `src/app/[locale]/community/opengraph-image.tsx` for one page, whose pictures the build fetches           |

To run it, from the checkout:

```sh
cd web-site
pnpm install
pnpm dev
```

The same commit deploys to Arkor, which serves the build in `.arkor/`, and to Vercel, which runs its own `next build`: [Deploy on Vercel](/docs/deploy/vercel) shows how one config serves both.

[Contributing](/docs/resources/contributing#write-documentation) covers changing these docs.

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

Its [README](https://github.com/arkorlab/upwind/tree/main/examples/next-rust#deploy-on-arkor) has the steps to deploy it on Arkor, which has the Rust toolchain.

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

Its [README](https://github.com/arkorlab/upwind/tree/main/examples/next-go#deploy-on-arkor) has the steps to deploy it on Arkor.

## Fixtures

[`fixtures/`](https://github.com/arkorlab/upwind/tree/main/fixtures) is where to see the smallest app that uses a feature. Every day, the repository's tests build them with the oldest and the newest Next.js in the supported range, and with the newest canary. Among them:

| Fixture                                                                                                      | What it uses                                                                                                                  |
| ------------------------------------------------------------------------------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------- |
| [`next-websocket`](https://github.com/arkorlab/upwind/tree/main/fixtures/next-websocket)                     | WebSocket Route Handlers                                                                                                      |
| [`next-workflow`](https://github.com/arkorlab/upwind/tree/main/fixtures/next-workflow)                       | The Workflow SDK: steps, retries, sleeps, hooks, a webhook and a stream, and routes that start, read, resume and cancel a run |
| [`next-prerender-on-demand`](https://github.com/arkorlab/upwind/tree/main/fixtures/next-prerender-on-demand) | A page and Route Handlers with Cache Components, prerendered by the first request for a new parameter                         |
| [`next-native`](https://github.com/arkorlab/upwind/tree/main/fixtures/next-native)                           | `upwind build --target=node`, started with plain Node.js and with `upwind start`                                              |
| [`durable-objects`](https://github.com/arkorlab/upwind/tree/main/fixtures/durable-objects)                   | A Durable Object class with SQLite storage and RPC                                                                            |

They have no `dev` script: `pnpm check:matrix`, from the repository root, runs them. See [Contributing](/docs/resources/contributing).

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
