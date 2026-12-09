---
title: Static export
sidebar: Static export
description: "Build an app with `output: 'export'` through Upwind — what the bundle contains, how each file is named and cached, what is not supported, and how to deploy it."
---

A Next.js static export (`output: 'export'`) renders every page at build time and writes plain files: HTML, the RSC payloads the client router fetches, `_next/static`, and `public/`. Upwind builds it into the same `.arkor/` bundle as any other app, with the server parts empty. Every page is served from storage by the edge, and a small Function answers only what is not a file. This page covers how to build one, what the bundle holds, and the limits.

## Before you begin

- **An app whose pages can all be rendered at build time.** No page may need a request: no `cookies()`, no `headers()`, no dynamic route without `generateStaticParams`. Next.js's own [static export guide](https://nextjs.org/docs/app/guides/static-exports) lists what it refuses.
- **Upwind installed** as for any app: `upwind` and `@stayingupwind/adapter`, with `adapterPath` set in `next.config` or a `build` script that runs `upwind build`.

:::prompt{title="Turn this app into a static export built by Upwind" description="Paste into a coding agent in your Upwind project. It sets output: 'export', builds, and checks the bundle. Stops if a page cannot be exported."}
Make this Next.js app a static export built by Upwind, and check the result.

1. In `next.config.*`, add `output: 'export'` to the config object. Keep `adapterPath` and every other setting as it is. If the app uses `rewrites`, tell me, because a static export does not follow them.
2. Run the project's `build` script with the package manager this project already uses. If `next build` refuses a page (for example one that reads `cookies()` or `headers()`, a dynamic route without `generateStaticParams`, or a Server Action), stop and list each page and the reason; do not rewrite pages without asking me.
3. When it succeeds, confirm that `out/index.html` exists and that `.arkor/bundle.json` exists. In `.arkor/bundle.json`, count the entries of `staticFiles` and confirm the root path `/` is among them. Report whether `trailingSlash` is set, and the paths at which two nested pages are served.

Do not change pages, components or routes. Report the change to `next.config.*` and the results of each check.
:::

## Build it

```ts title="next.config.ts" {7}
import { createRequire } from 'node:module';
import type { NextConfig } from 'next';

const require = createRequire(import.meta.url);

const config: NextConfig = {
  output: 'export',
  adapterPath: require.resolve('@stayingupwind/adapter'),
};

export default config;
```

::pm{type="run" script="build"}

`next build` writes `out/` as it always does for an export, then hands the adapter that directory and nothing else. The adapter writes `.arkor/`, as for any build.

Static exports build with either bundler. In 0.4.0, a static export is the one kind of build that may use webpack (`next build --webpack`), because it carries no built server code.

## What the bundle contains

Next.js hands the adapter **static files only**: no pages to render, no prerenders, no Route Handlers, no middleware. So the bundle is the usual one with the server parts empty:

| Part                                      | In a static export                                                                            |
| ----------------------------------------- | --------------------------------------------------------------------------------------------- |
| Static files                              | Every file of `out/`, each a blob named by its content hash, served from storage by the edge. |
| Prerenders, entrypoints, middleware       | None.                                                                                         |
| The `app` Function                        | Still built, but it runs none of your code (below).                                           |
| Traced data files, `cacheHandler` modules | None: nothing would read them.                                                                |
| `functions.split`                         | Not applied: the Function holds no routes to split.                                           |
| Cron jobs                                 | The configuration file is still read and checked.                                             |

### Where each file is served

Next.js names an exported file by its path in `out/` without `.html`. What a visitor types depends on `trailingSlash`, which decides which file Next.js wrote:

| `out/`                                               | `trailingSlash: false` (default) | `trailingSlash: true` |
| ---------------------------------------------------- | -------------------------------- | --------------------- |
| `out/index.html`                                     | `/`                              | `/`                   |
| `out/about.html`                                     | `/about`                         | —                     |
| `out/about/index.html`                               | —                                | `/about/`             |
| `out/blog/index.html` from `app/blog/index/page.tsx` | `/blog/index`                    | —                     |
| `out/_next/static/…`, `public/` files                | their own path                   | their own path        |

- **The root document** is `out/index.html` either way, served at `/`, or at the spelling of your `basePath` that the other one redirects to.
- **Without `trailingSlash`, a nested `index.html` is not a directory index.** It is a route whose last segment is literally `index`, and it is kept that way.
- **Everything that is not HTML** — `_next/static`, the RSC payloads, `public/` files — keeps its name.

### Which files are cached forever

From Next.js 16.4, an export's content-addressed files (under `_next/static/immutable/`) carry their content hash, as any build's do, and are marked `immutable`. Before 16.4, a static export carries no content hash, so the adapter reads the `cache-control` rule Next.js emits for its own `_next/static` (the directories whose file names carry a content hash or the build id) instead, and marks a file `immutable` only where that rule makes it long-lived, public and unconditional for every request. Either way, `_next/static/<buildId>/` is not marked, since two builds can share a build id. Everything else is served `must-revalidate`, so a new deploy is seen at once.

### What the Function does

The Function is still built and deployed, and runs **none of your application's code**: no page, no Route Handler, no Turbopack runtime. It carries the error documents and the routing tables. The edge serves every file from storage, and sends the Function only what is not a file:

- **A miss**, answered with your not-found page and status `404`.
- **A redirect from `next.config`**, answered as Next.js's router would.
- **Trailing-slash normalization**, such as `/about/` → `/about` without `trailingSlash`.

### Check the bundle

Each entry of `staticFiles` in `.arkor/bundle.json` is one served file: the `pathname` a visitor asks for, the `blob` that holds its bytes, and whether it is `immutable`. List them with `jq`:

```console
$ jq -r '.staticFiles[] | "\(.pathname)\t\(.immutable)"' .arkor/bundle.json
/404	false
…
/_next/static/immutable/chunks/0cz1d0mv5g_q7.js	true
…
/_next/static/v7mTtoYUs8L92TYRBXc4D/_buildManifest.js	false
…
/about	false
/about.txt	false
…
/	false
/index.txt	false
/robots.txt	false
```

`.arkor/bundle.json` has no prerenders and no entrypoints for an export. Every file's bytes are under `.arkor/blobs/`, named by their SHA-256. [Build output](/docs/concepts/build-output) describes the rest of the manifest.

## What is not supported

Everything Next.js refuses in a static export stays refused; see Next.js's guide. On top of that, under Upwind:

- **Rewrites are not followed.** A rewrite's destination is a file the Function does not carry. Next.js does not support rewrites in an export either.
- **No `cacheHandler` or `cacheHandlers` run.** A static export has no Function code to run them, so none is bundled.
- **No request-time rendering or storage.** None of your code runs on a request, so `@stayingupwind/sdk` storage can be read only at build time, while pages prerender.
- **No route splitting**, since there are no routes in the Function.

## Deploy it

A static export is deployed like any bundle:

| Where                                                     | How                                                                                                                                                      |
| --------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Cloudflare, with Upwind :badge[Next release]{tone="next"} | `upwind deploy`. The edge serves the files from storage; the Function answers misses and redirects. See [Deploy to Cloudflare](/docs/deploy/cloudflare). |
| A local preview :badge[Next release]{tone="next"}         | `upwind preview`, after `upwind build`. See [Preview](/docs/deploy/preview).                                                                             |
| A Node.js server :badge[Next release]{tone="next"}        | `upwind build --target=node` builds exported apps too; `upwind start` serves them. See [Deploy on Node.js](/docs/deploy/node).                           |
| Another host that reads `.arkor/`                         | Upload the bundle as for any app. See [Other hosts](/docs/deploy/other-hosts).                                                                           |
| Any static file host                                      | Upload `out/` itself. This is Next.js's own output and needs no Upwind, but then nothing answers redirects or normalizes trailing slashes.               |

In 0.4.0, `upwind build` writes the bundle and the CLI deploys nothing; use a host that reads `.arkor/`, or serve `out/`.

## Troubleshooting

:::details[`next build` refuses a page]
The page needs a request. Remove `cookies()`, `headers()` and `searchParams` reads from it, give dynamic routes a `generateStaticParams`, or keep the app as a normal build.
:::

:::details[A URL works with a trailing slash but not without (or the reverse)]
`trailingSlash` decides which file is written and which spelling is the page. Pick one setting and link to that spelling; the Function redirects the other.
:::

:::details[A rewrite in `next.config` does nothing]
Rewrites are not followed in a static export. Use a redirect, or keep the app as a normal build.
:::

## Related

::::cards
:::card{title="Build output" href="/docs/concepts/build-output"}
What `.arkor/` holds, and how static files are named by content.
:::

:::card{title="Caching" href="/docs/concepts/caching"}
How the edge decides what is cached and for how long.
:::

:::card{title="Next.js support" href="/docs/concepts/nextjs-support"}
What Upwind serves, static and dynamic.
:::

:::card{title="Deploy to Cloudflare" href="/docs/deploy/cloudflare" badge="Next release"}
Put the export on your own account.
:::
::::
