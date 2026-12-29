---
title: Build output
description: Every file the adapter writes under `.arkor/` — `bundle.json` field by field, the content-addressed blobs, the Functions and `dependencies.json` — and how to inspect them.
---

When `next build` finishes, the adapter writes one directory, `.arkor/`, next to `.next/`. That directory is the whole deployment: a host uploads it and serves it, and needs nothing else from your project. This page describes every file in it and every field of `bundle.json`, for application developers who want to know what their build produced, and for host implementers who read it.

The schema behind everything here is [`packages/core/src/bundle/schema.ts`](https://github.com/arkorlab/upwind/blob/main/packages/core/src/bundle/schema.ts). The adapter validates the bundle against it before writing, so a `bundle.json` that exists is one that passed.

## The directory

```text title=".arkor/"
.arkor/
├── bundle.json        # the manifest: versions, config, routing, entrypoints, prerenders, static files, Functions
├── dependencies.json  # what each Function bundles, patches and imports, for review
└── blobs/
    ├── 3f9a…e1c0      # every file bundle.json names, under the SHA-256 of its bytes
    └── …
```

- **`.arkor/` belongs to the adapter.** It is emptied when the adapter starts writing, at the end of `next build`. Do not keep anything of your own in it.
- **A build that fails before the adapter runs leaves the previous `.arkor/` as it was**, `bundle.json` included: a type error or a failed prerender stops `next build` before it calls the adapter. Judge a build by its exit status, not by whether `bundle.json` exists.
- **It is always at the project root**, beside `next.config`, whatever `distDir` is set to. A `distDir` outside the project works too: the Function carries that build's files under `.upwind-build/`. Only a `distDir` that is the project directory itself, or an ancestor of it, or that is in `public/`, fails the build.
- **A build that fails in the adapter can leave a partial directory**, with `blobs/` and a `work/` directory but no `bundle.json`. The adapter removes `work/` only when it finishes. Treat a directory without `bundle.json` as no build at all.
- **Add it to `.gitignore`.** `create-upwind` already does, along with `.upwind/`. A build is reproducible from source; the directory is an artefact to upload or keep in CI, not to commit. `.arkor/` and `.upwind/` each hold a `.gitignore` of their own that leaves out all they hold, so neither shows up in Git where your own file names neither. With 0.9.0, [a missing line changes what Tailwind CSS builds](/docs/resources/troubleshooting#the-stylesheet-has-classes-that-nothing-uses).

## Versioning: `v`

`bundle.json` starts with a version number, `v`. A reader must refuse a version it does not know. Each version exists because a reader that ignored the new part would serve the app wrongly, not just less well: for example, a reader that knew nothing of splitting would take the first Function for the whole app and answer every other route with not-found.

| `v`        | Split across Functions | What it adds                                                              |
| ---------- | ---------------------- | ------------------------------------------------------------------------- |
| `1`        | No                     | The original bundle                                                       |
| `2`        | Yes                    | Routes split across app Functions (`functions.split`)                     |
| `3`        | No                     | Header `$` references filled in one pass (`routerReferences: "one-pass"`) |
| `4`        | Yes                    | `3`, split                                                                |
| `5`        | No                     | Durable Object classes the host registered                                |
| `6`        | Yes                    | `5`, split                                                                |
| `7`, `8`   | No, yes                | Durable Objects with Containers                                           |
| `9`, `10`  | No, yes                | Cloudflare Workflows classes                                              |
| `11`, `12` | No, yes                | Native Functions (`runtime: "node-container"`)                            |
| `13`, `14` | No, yes                | Go Proxy                                                                  |

Even versions are split bundles, and only split bundles use them. Versions `3` to `14` carry `routerReferences`, and no other version does. The adapter writes `3` (or `4` when split), or the later version that adds what the build carries: `5` or `6` when the host registered Durable Objects, for example. Versions `1` and `2` are still accepted by the schema, for bundles an older adapter wrote.

## `bundle.json`, field by field

`bundle.json` is pretty-printed JSON. Its top-level fields:

| Field                | Type            | What it is                                                                                                                                                                                   |
| -------------------- | --------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `v`                  | number          | The bundle version (above)                                                                                                                                                                   |
| `deploymentId`       | string          | `dpl_` followed by 21 Base58 characters. Taken from `NEXT_DEPLOYMENT_ID` when set; generated otherwise                                                                                       |
| `nextVersion`        | string          | The Next.js version that built the app                                                                                                                                                       |
| `resourceChanges`    | `1`             | The Functions support observed D1 changes and trusted background regeneration                                                                                                                |
| `aiInference`        | `1`             | The runtime can publish inference-only Workers AI bindings. A host must require it before publishing an AI-enabled deployment                                                                |
| `routerReferences`   | `"one-pass"`    | How the Functions fill a header's `$` references (with `@next/routing` 16.4 or later), so the edge fills them the same way                                                                   |
| `routesAsWritten`    | `1`             | The Functions find a page by the one path a URL writes, and match routes and matchers with case. So does the edge :badge[Next release]{tone="next"}                                          |
| `routeBodyPrivacy`   | `1` or `2`      | `1`: the runtime records privacy vetoes on route bodies; `2`: also targeted no-transform prohibitions                                                                                        |
| `staticPagesPrivacy` | `1`, `2` or `3` | Which proofs of static Pages Router output the runtime supports                                                                                                                              |
| `buildId`            | string          | Next.js's build id                                                                                                                                                                           |
| `projectDir`         | string          | The project directory relative to the repository root (`apps/site`), or `""` at the root                                                                                                     |
| `generatedAt`        | string          | ISO 8601 time the bundle was written                                                                                                                                                         |
| `config`             | object          | The parts of `next.config` the runtime and edge need (below)                                                                                                                                 |
| `routing`            | object          | Next.js's route table (below)                                                                                                                                                                |
| `bypassToken`        | string          | The value a `__prerender_bypass` cookie carries in Draft Mode; such a request is rendered, never answered from the build or the cache                                                        |
| `entrypoints`        | array           | Every route that runs code (below)                                                                                                                                                           |
| `sourcePages`        | array           | `{ id, sourcePage }` for each entrypoint: the file in your source tree it came from, route groups and parallel slots included. For tools; left out of the Function's copy                    |
| `crons`              | array           | `{ path, schedule }` for each cron job declared in `upwind.config.ts`, `upwind.jsonc`, `upwind.json` or `vercel.json`. At most 100; the same path on the same schedule twice fails the build |
| `durableObjects`     | array           | The Durable Object classes the host registered: `{ name, module, className, definitionRevision?, container? }`                                                                               |
| `middleware`         | object          | `{ matchers }` when the app has a `proxy.ts` or `middleware.ts`: the rules the edge runs the middleware for                                                                                  |
| `workflow`           | object          | `{ route, sdk }` when the app uses the Workflow SDK: the flow route the host delivers the queue to, and the SDK version                                                                      |
| `prerenders`         | array           | Every prerendered output (below)                                                                                                                                                             |
| `staticFiles`        | array           | Every file the edge serves as it is (below)                                                                                                                                                  |
| `sourceMaps`         | array           | `{ kind, name, blob, sources? }` for each source map, when the host asked for them; `sources` is the original source text, as a blob. Nothing serves these                                   |
| `functions`          | object          | The Functions to upload (below)                                                                                                                                                              |

A bundle can also carry `rootRewriteHint`, `documentRewriteHint` or `documentRewriteHints` ([rewrite hints](/docs/develop/configuration#documentrewritehints) a project declares), `gates` (route gates), `cloudflareWorkflows`, and `middleware.runtime: "go"`. See [Route gates](/docs/develop/route-gates) and [Go Proxy](/docs/develop/go-proxy).

:::note
`bypassToken` lets a request skip every prerender and cached page. Upload `bundle.json` to your host, not to a public bucket.
:::

### `config`

The resolved values of `next.config` that something at request time reads. Fields not listed are not carried, so nothing can come to depend on them by accident.

| Field                                                                                                        | What reads it                                                                                                                                                                                                                                                                                 |
| ------------------------------------------------------------------------------------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `basePath`, `trailingSlash`, `skipTrailingSlashRedirect`, `skipProxyUrlNormalize`, `poweredByHeader`, `i18n` | The runtime routes with them; the edge uses `basePath` and `i18n` to decide whether it can serve a dynamic shell                                                                                                                                                                              |
| `assetPrefix`                                                                                                | The edge, to find files under the prefix                                                                                                                                                                                                                                                      |
| `htmlLimitedBots`                                                                                            | The edge and runtime, to recognize the crawlers that need the page's metadata in its `<head>`                                                                                                                                                                                                 |
| `htmlLimitedBotPrerenders`                                                                                   | The edge and runtime. `true` when the build leaves those crawlers to the prerendered page, as a Next.js 16.5 build with `cacheComponents` does: they are then given a full render only where the stored page lacks its metadata ([Requests](/docs/concepts/requests#the-order-of-decisions))  |
| `images`                                                                                                     | The edge: what `/_next/image` enforces — `sizes`, `formats`, `qualities`, `minimumCacheTTL`, `remotePatterns`, `localPatterns`, `domains`, `dangerouslyAllowSVG`, `contentSecurityPolicy` and so on. Present only when the default image loader is in use and `images.unoptimized` is not set |
| `cacheComponents`, `partialPrefetching`, `expireTime`, `cacheLife`                                           | Recorded, as resolved; what a named cache lifetime means                                                                                                                                                                                                                                      |
| `proxyClientMaxBodySize`                                                                                     | The largest request body the middleware buffers                                                                                                                                                                                                                                               |

### `routing`

The route table `next build` hands the adapter, so the runtime resolves a URL as Next.js would. Each phase is an array of rules:

| Phase                | When it runs                                                                        |
| -------------------- | ----------------------------------------------------------------------------------- |
| `beforeMiddleware`   | First: headers and redirects from `next.config`, trailing-slash and locale handling |
| `middlewareMatchers` | Which paths run the middleware                                                      |
| `beforeFiles`        | `rewrites.beforeFiles`                                                              |
| `afterFiles`         | `rewrites.afterFiles`, after the filesystem is checked                              |
| `dynamicRoutes`      | Dynamic pages and routes, as regular expressions                                    |
| `onMatch`            | Headers added once a route matched, such as `cache-control` on `/_next/static`      |
| `fallback`           | `rewrites.fallback`                                                                 |

A rule is `{ source?, sourceRegex, destination?, headers?, has?, missing?, status?, priority?, added? }`. `status` is between 200 and 599. `has` and `missing` are conditions on headers, cookies, the query or the host. The bundle keeps every field as Next.js wrote it, and `added` is its own. So the pattern in a condition's `value` is written without its ends (`beta`, not `^beta$`), and what serves the bundle holds it against the whole value, as Next.js's own server does: see [Conditions](/docs/concepts/requests#headers-redirects-and-rewrites). :badge[Next release]{tone="next"} A bundle from 0.10.0 or 0.11.0 has that pattern closed at both ends (`^beta$`), except in `middlewareMatchers`.

`added` is on a rewrite whose `destination` has parameters in its query that Next.js put there by itself: `/blog/:path*` to `/post` is written as `/post?path=$1`. It names each of them, with the text between two of its values, here `{ path: '/' }`, so that a page can be given the values as a list, and none where the request has none. See [Headers, redirects and rewrites](/docs/concepts/requests#headers-redirects-and-rewrites). :badge[Next release]{tone="next"} A bundle from 0.11.0 or earlier has no `added`.

`shouldNormalizeNextData` says whether `/_next/data/…` URLs are normalized. `rsc` names the headers and suffixes of React Server Components requests: `header`, `varyHeader`, `prefetchHeader`, `didPostponeHeader`, `contentTypeHeader`, `suffix`, `prefetchSuffix`, `prefetchSegmentHeader`, `prefetchSegmentSuffix` and `prefetchSegmentDirSuffix`.

A bundle carries at most **5,000 routing rules** across all phases and the middleware's matchers. The edge walks them on every request.

From Next.js 16.4 the table may be collapsed (`experimental.collapseAdapterRoutes`): one entry stands for a page and its `.rsc` and segment forms. The bundle keeps it as Next.js wrote it.

### `entrypoints`

Every route that runs code — a page, a route handler, a Pages Router page or API route.

| Field            | Values                                        | What it is                                                                                                                                                                                                 |
| ---------------- | --------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `id`             | string                                        | The key the runtime requires the route's module by (`/[locale]`, `/api/auth/[...all]`)                                                                                                                     |
| `kind`           | `app-page`, `app-route`, `pages`, `pages-api` | The router and the kind of output                                                                                                                                                                          |
| `pathname`       | string                                        | The route's pathname                                                                                                                                                                                       |
| `runtime`        | `edge`, `go`, `python`                        | `edge` for routes on `export const runtime = 'edge'`, `go` for a [Go route](/docs/develop/go), `python` for a [Python Function](/docs/develop/runtimes#python-functions). Absent means the Node.js runtime |
| `sourceLanguage` | `rust`                                        | A [Rust Route Handler](/docs/develop/rust)                                                                                                                                                                 |
| `function`       | `app-2`, `app-3`, …                           | In a split bundle, the Function the route's code is in. Absent means `app`                                                                                                                                 |

### `prerenders`

Every output `next build` prerendered: a whole page, a Partial Prerendering shell, an RSC payload, a prefetch segment, a Pages Router `_next/data` file.

| Field                             | What it is                                                                                                                                                                                                                                                                                                                                                                                                          |
| --------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `id`, `pathname`                  | The output's id, and the URL it answers                                                                                                                                                                                                                                                                                                                                                                             |
| `route`                           | The source route it belongs to (`/[locale]` for `/en`), under the `basePath`                                                                                                                                                                                                                                                                                                                                        |
| `parentOutputId`, `groupId`       | The output it is a form of, and the group of outputs rendered together                                                                                                                                                                                                                                                                                                                                              |
| `routeType`                       | `route`, `fallback`, `shell` or `page`                                                                                                                                                                                                                                                                                                                                                                              |
| `response`                        | `empty`, `initial` or `complete`: how much of the response the body is                                                                                                                                                                                                                                                                                                                                              |
| `compute`                         | `blocking`, `resuming`, `static` or `dynamic`: what a request still has to compute                                                                                                                                                                                                                                                                                                                                  |
| `renderingMode`                   | `STATIC` or `PARTIALLY_STATIC`                                                                                                                                                                                                                                                                                                                                                                                      |
| `htmlSize`                        | Bytes of HTML                                                                                                                                                                                                                                                                                                                                                                                                       |
| `segmentPath`                     | For a prefetch segment, the `next-router-segment-prefetch` value it answers                                                                                                                                                                                                                                                                                                                                         |
| `body`                            | The bytes, as a blob reference                                                                                                                                                                                                                                                                                                                                                                                      |
| `postponed`                       | The state a resume needs to finish a Partial Prerendering shell, as a blob reference                                                                                                                                                                                                                                                                                                                                |
| `initialStatus`, `initialHeaders` | The status and headers the build gave the response                                                                                                                                                                                                                                                                                                                                                                  |
| `initialRevalidate`               | Seconds until stale, or `false` for no time-based revalidation (on-demand invalidation still applies)                                                                                                                                                                                                                                                                                                               |
| `initialExpiration`               | Seconds after which it may no longer be served stale                                                                                                                                                                                                                                                                                                                                                                |
| `allowQuery`                      | The query names an entry varies on, a route's parameters among them (`nxtPslug`): the ones a shell is completed with. Not part of a cache key                                                                                                                                                                                                                                                                       |
| `allowHeader`                     | The request headers a regeneration may see. Never part of a cache key                                                                                                                                                                                                                                                                                                                                               |
| `bypassFor`                       | Conditions on the request's headers, checked by the edge and the runtime on every request for the page; any one holding, the page is rendered instead. Two conditions of Next.js 16.5 are not here: the `POST` method, which the adapter leaves out, and the `htmlLimitedBots` user agents, which Next.js leaves out where `htmlLimitedBotPrerenders` is set ([Next.js support](/docs/concepts/nextjs-support#165)) |
| `parentFallbackMode`              | The route's `fallback` mode; `false` admits no parameters beyond the prerendered ones                                                                                                                                                                                                                                                                                                                               |
| `partialFallback`                 | `true` for a shell to complete for the parameters a request asks for. With `cacheComponents` and `partialPrefetching` on, the runtime completes it behind the response and keeps it in the runtime cache; not on a catch-all route                                                                                                                                                                                  |
| `pprChain`                        | The headers of a request that resumes the shell. Recorded, not acted on                                                                                                                                                                                                                                                                                                                                             |
| `ensureStatic`                    | `navigation` for a route whose every navigation is static (Next.js 16.4)                                                                                                                                                                                                                                                                                                                                            |

A shell's `body` and `postponed` come from the same build, which is what makes serving one with the other correct. [How a request is served](/docs/concepts/requests#partial-prerendering) shows how the two are used.

### `staticFiles`

Every file the edge serves as it is: `/_next/static/…`, the files in `public/`, and the small files Next.js emits (such as the error documents, and `favicon.ico` when the app has one).

| Field       | What it is                                                                                                    |
| ----------- | ------------------------------------------------------------------------------------------------------------- |
| `pathname`  | The URL, URL-encoded, under the `basePath`                                                                    |
| `blob`      | The bytes, as a blob reference                                                                                |
| `immutable` | `true` when Next.js named the file by its content, so it can be cached forever and shared between deployments |

A file in `public/` whose own name starts with a dot, such as `public/.env` or `public/.DS_Store`, is not one of them. `next start` answers an error for such a file, so a deployment does not serve it either, and the build says which ones it found. The name of a directory does not matter: `public/.well-known/security.txt` is served. Version 0.9.0 serves every file in `public/`.

The output named `/index` (the Pages Router's home page) is offered under `/` as well. The edge serves every static file from storage. The `app` Function also carries `/404` and `/500`, to answer its own misses, and any other file outside `/_next/` of at most 256 KiB, because a middleware rewrite can land on one. A larger file that a rewrite of `next.config` may lead to is not in the Function, which reads it from storage when a request asks for it, up to 32 MiB.

### `functions`

| Field                            | When                                                                                               | What it is                                                                                                                                                                                                                                                                                                                                                 |
| -------------------------------- | -------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `app`                            | Always                                                                                             | The app Function                                                                                                                                                                                                                                                                                                                                           |
| `middleware`                     | With `proxy.ts` or `middleware.ts`                                                                 | The middleware alone                                                                                                                                                                                                                                                                                                                                       |
| `split`                          | In a split bundle                                                                                  | `app-2`, `app-3`, …: the further app Functions. At most 32 app Functions in all                                                                                                                                                                                                                                                                            |
| `workflow`                       | With `workflow`                                                                                    | The Function that runs the app's workflows                                                                                                                                                                                                                                                                                                                 |
| `durableObjects`                 | With `durableObjects`                                                                              | One Function per registered class, keyed by its binding name                                                                                                                                                                                                                                                                                               |
| `goProxy`, `cloudflareWorkflows` | With a [Go Proxy](/docs/develop/go-proxy) whose matcher has conditions; with `cloudflareWorkflows` | The Go Proxy guest; Cloudflare Workflows classes                                                                                                                                                                                                                                                                                                           |
| `python`                         | With [Python Functions](/docs/develop/runtimes#python-functions)                                   | `{ artifact, version, dependencies?, server, entries }`: a `tar.gz` of the project for the host's container, not a Worker. `version` is `3.12`, `3.13` or `3.14`, or `3.15` :badge[Next release]{tone="next"}; `dependencies` is the manifest to install from; `server` is the file that starts the server; `entries` maps each pathname to its `.py` file |

[Functions](#functions) below describes what each one holds.

## Blobs

Every file the bundle names — a static file, a prerendered body, a Function module, a source map — is written once to `.arkor/blobs/`, under the lowercase hex SHA-256 of its bytes, with no extension. `bundle.json` points at it with a **blob reference**:

```json nocopy
{
  "sha256": "3f9a…e1c0",
  "byteLength": 1532,
  "contentType": "text/html; charset=utf-8"
}
```

Why content addressing:

- **The same bytes are stored once.** A shell several routes share, or a chunk that did not change, is one blob.
- **Uploads are incremental.** A host stores a blob it does not already have; between two deployments only the changed files move.
- **A name never lies.** A blob's name is a checksum of its contents, so a host can verify every byte and cache any blob forever.
- **Two bundles can be compared** by their references alone.

The content type lives in the reference, not in the blob, because two files with the same bytes — two empty ones, say — need not be the same kind of file. The schema refuses a bundle in which one SHA-256 is given two different byte lengths.

The adapter takes the content type from the file name. A metadata file the build prerendered from a route, such as `/robots.txt`, keeps the type that route answered with.

| Extension                                         | `contentType`                                                      |
| ------------------------------------------------- | ------------------------------------------------------------------ |
| `.html`                                           | `text/html; charset=utf-8`                                         |
| `.rsc`                                            | `text/x-component`                                                 |
| `.js`, `.mjs`, `.cjs`                             | `text/javascript; charset=utf-8`                                   |
| `.css`                                            | `text/css; charset=utf-8`                                          |
| `.json`, `.map`                                   | `application/json`                                                 |
| `.txt`                                            | `text/plain; charset=utf-8`                                        |
| `.xml`                                            | `application/xml`                                                  |
| `.svg`                                            | `image/svg+xml`                                                    |
| `.png`, `.jpg`, `.jpeg`, `.gif`, `.webp`, `.avif` | `image/png`, `image/jpeg`, `image/gif`, `image/webp`, `image/avif` |
| `.ico`                                            | `image/x-icon`                                                     |
| `.woff`, `.woff2`, `.ttf`, `.otf`                 | `font/woff`, `font/woff2`, `font/ttf`, `font/otf`                  |
| `.wasm`                                           | `application/wasm`                                                 |
| `.webmanifest`                                    | `application/manifest+json`                                        |
| `.pdf`, `.mp4`, `.webm`, `.mp3`                   | `application/pdf`, `video/mp4`, `video/webm`, `audio/mpeg`         |
| anything else                                     | `application/octet-stream`                                         |

Documents, archives, models and media have their own types too:

| Extension                        | `contentType`                                                |
| -------------------------------- | ------------------------------------------------------------ |
| `.csv`                           | `text/csv`                                                   |
| `.md`                            | `text/markdown; charset=utf-8`                               |
| `.vtt`                           | `text/vtt`                                                   |
| `.ics`, `.vcf`                   | `text/calendar`, `text/vcard`                                |
| `.rss`, `.atom`                  | `application/rss+xml`, `application/atom+xml`                |
| `.yaml`, `.yml`, `.toml`         | `application/yaml`, `application/yaml`, `application/toml`   |
| `.bmp`, `.tif`, `.tiff`, `.heic` | `image/bmp`, `image/tiff`, `image/tiff`, `image/heic`        |
| `.zip`, `.gz`, `.tar`            | `application/zip`, `application/gzip`, `application/x-tar`   |
| `.7z`, `.rar`                    | `application/x-7z-compressed`, `application/vnd.rar`         |
| `.gltf`, `.glb`, `.usdz`         | `model/gltf+json`, `model/gltf-binary`, `model/vnd.usdz+zip` |
| `.mov`, `.mkv`, `.avi`           | `video/quicktime`, `video/matroska`, `video/x-msvideo`       |
| `.mpg`, `.mpeg`, `.ogv`          | `video/mpeg`, `video/mpeg`, `video/ogg`                      |
| `.wav`, `.flac`, `.m4a`, `.aac`  | `audio/wav`, `audio/flac`, `audio/mp4`, `audio/aac`          |
| `.ogg`, `.opus`                  | `audio/ogg`                                                  |

When the build split the app, blobs nothing in the bundle names are removed before the build ends. They are also removed when the build left bodies out of a Function or built a native Function.

## Functions

A Function in `bundle.json` is everything a host needs to upload one Worker:

```json nocopy
{
  "mainModule": "index.mjs",
  "modules": [
    {
      "name": "index.mjs",
      "type": "esm",
      "blob": {
        "sha256": "…",
        "byteLength": 812345,
        "contentType": "text/javascript; charset=utf-8"
      }
    },
    {
      "name": "app.cjs",
      "type": "commonjs",
      "blob": {
        "sha256": "…",
        "byteLength": 9876543,
        "contentType": "text/javascript; charset=utf-8"
      }
    },
    {
      "name": "runtime.json",
      "type": "text",
      "blob": { "sha256": "…", "byteLength": 45678, "contentType": "application/json" }
    }
  ],
  "compatibilityDate": "2026-09-15",
  "compatibilityFlags": ["nodejs_compat", "global_fetch_strictly_public"]
}
```

| Field                | What it is                                                                                                                                                                                                                                                                                                                    |
| -------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `mainModule`         | The entry module, `index.mjs` for every app and middleware Function                                                                                                                                                                                                                                                           |
| `modules`            | `{ name, type, blob }` for each module. `type` is `esm`, `commonjs`, `text`, `json`, `wasm` or `data`                                                                                                                                                                                                                         |
| `compatibilityDate`  | A `YYYY-MM-DD` date. The adapter pins `2026-09-15`. The schema refuses one before `2024-09-23`                                                                                                                                                                                                                                |
| `compatibilityFlags` | `nodejs_compat` and `global_fetch_strictly_public`, and `fetch_redirect_error` and `enable_request_signal` :badge[Next release]{tone="next"}. The schema holds them to an allowlist of safe flags. Go Proxy adds `request_signal_passthrough`; in 0.11.0 and earlier, only Go routes and Go Proxy add `enable_request_signal` |

The modules of an app Function:

| Module                           | Type          | What it is                                                                                                                                 |
| -------------------------------- | ------------- | ------------------------------------------------------------------------------------------------------------------------------------------ |
| `index.mjs`                      | `esm`         | `@stayingupwind/runtime`, with the host's cache module bundled in                                                                          |
| `app.cjs`                        | `commonjs`    | Your server code and Next.js's, one CommonJS module, bundled by Rolldown with the patches applied. `app-2.cjs` and so on in a split bundle |
| `edge.cjs`                       | `commonjs`    | The routes on the edge runtime, evaluated on their first request. Only when there are any                                                  |
| `runtime.json`                   | `text`        | The bundle as the runtime reads it: without `sourcePages`, `gates` and the other fields only a host reads, and with the prerenders packed  |
| `.next/…`                        | `text`        | Next.js's manifests, `BUILD_ID`, and each route's client reference manifest, under their `.next/…` names                                   |
| `blobs/<sha256>`                 | `data`        | The prerendered bodies the Function answers itself                                                                                         |
| `wasm.mjs`, `wasm/<sha256>.wasm` | `esm`, `wasm` | WebAssembly modules, compiled once when uploaded                                                                                           |
| Linked packages                  | `esm`         | Packages the build leaves to the runtime as ES modules                                                                                     |
| Traced files                     | `data`        | Files your code reads at run time, as Next.js traced them                                                                                  |

The `middleware` Function has the same entry and runtime, carries your middleware, and carries no manifests and only the head of the runtime manifest. Each `durableObjects` Function is your class, built from your source, with `durable-object.mjs` as its `mainModule`.

A Function may weigh at most **64 MiB uncompressed**. An app past that is [split across several](/docs/develop/large-apps) :badge[Next release]{tone="next"}. Where no split helps, the build fails and [says which routes do not fit](/docs/develop/large-apps#when-an-app-cannot-be-split). A Function that is built and comes out past the limit fails it too, with its five largest modules:

```txt
@stayingupwind/adapter: the <function> server bundle is <size> MiB, over the 64.0 MiB limit; its largest modules are <module> (<size> MiB), …
```

The gzip size is recorded in `dependencies.json` but no longer limited.

### Native Functions

Versions `11` and `12` allow a Function of another shape, run as a Node.js container instead of a Worker:

| Field        | What it is                                                                |
| ------------ | ------------------------------------------------------------------------- |
| `runtime`    | `"node-container"`                                                        |
| `artifact`   | A blob reference to a `tar.gz` (`application/gzip`) of at most 256 MiB    |
| `entrypoint` | A portable path inside the artifact                                       |
| `abi`        | `{ nodeVersion, nodeAbi, platform: "linux", arch: "x64", libc: "glibc" }` |

Unpack this artifact, and the one of Python Functions, with a tar that reads pax headers, as GNU tar, BusyBox and Docker's `ADD` do: a file whose path is too long for a USTAR header has it in one. :badge[Next release]{tone="next"}

A bundle with native Functions cannot also carry Durable Objects, Cloudflare Workflows or the Workflow SDK.

## `dependencies.json`

What each Function is made of, for review. It is keyed by Function: `app`, `app-2`…, `middleware`, and the other Functions the build made. A split build adds `plan`: the routes in each Function and, for a split by size, what each was expected to weigh and the sizes to aim for (`budget`), as they were before Upwind [raised them](/docs/develop/large-apps#what-each-function-aims-for) for routes that share a lot of code. `asOne` is what the one Function weighed that the split was planned from: without the Go and Rust routes, which have Functions of their own, and without any page bodies left out before that :badge[Next release]{tone="next"}.

| Field                                | What it is                                                                                                                                                                                                                                                           |
| ------------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `modules`                            | `{ name, type, bytes }` for each module of the Function                                                                                                                                                                                                              |
| `size`                               | `{ bytes, gzipBytes }`. `bytes` is what the 64 MiB limit measures                                                                                                                                                                                                    |
| `buildOutput`                        | `{ file, bytes }` for each file bundled from `.next/`                                                                                                                                                                                                                |
| `packages`                           | For each package bundled from `node_modules`, `{ files, bytes }`                                                                                                                                                                                                     |
| `other`                              | Other bundled files: the generated entry, the stubs                                                                                                                                                                                                                  |
| `externals`                          | Specifiers left to the Function's own resolver: Node.js built-ins                                                                                                                                                                                                    |
| `stubs`                              | Specifiers resolved to an empty module (`require-in-the-middle`, for example)                                                                                                                                                                                        |
| `patches`                            | `{ patch, file, edits, notes }` for each rewrite of Next.js's code                                                                                                                                                                                                   |
| `dynamicRequires`                    | `require` or `import()` calls the bundler could not follow. An unguarded one fails the build, except the few the adapter knows to be safe, such as the Turbopack runtime's own loads. :badge[Next release]{tone="next"} One in a package is among `warnings` instead |
| `guardedRequires`                    | Of those, the loads inside a `try` whose `catch` handles the failure. Recorded, not refused                                                                                                                                                                          |
| `wasmModules`, `compiledWasmModules` | WebAssembly the bundle imported, and the global or module name it is published under. Also what packages carry in their code                                                                                                                                         |
| `unresolved`                         | Specifiers no module was found for, among packages the runtime imports lazily. Recorded, not refused. :badge[Next release]{tone="next"} Any package's, unless the Function imports it as it starts                                                                   |
| `warnings`                           | :badge[Next release]{tone="next"} What a route fails on if it gets there: `{ package, what, at, entries, instead }` for each. The build prints the same [as it ends](/docs/develop/npm-packages#a-build-that-goes-on)                                                |
| `edge`                               | The same record for the Function's edge bundle                                                                                                                                                                                                                       |
| `linked`                             | The same record for the packages linked as ES modules                                                                                                                                                                                                                |

When a build grows, `dependencies.json` is where you find out what is heavy. A build that is too large stops before it writes `dependencies.json`, which is why the error names what is large itself.

## Limits

| Limit                                                         | Value   | Where it is checked |
| ------------------------------------------------------------- | ------- | ------------------- |
| Function size, uncompressed                                   | 64 MiB  | The build fails     |
| App Functions in one bundle                                   | 32      | The schema          |
| Routing rules, all phases plus middleware matchers            | 5,000   | The schema          |
| Image patterns (`remotePatterns`, `localPatterns`, `domains`) | 200     | The schema          |
| Cron jobs per project                                         | 100     | The schema          |
| Durable Object classes                                        | 10      | The schema          |
| Native Function artifact                                      | 256 MiB | The schema          |

## A static export

With `output: 'export'`, Next.js hands the adapter only `out/`: no pages, routes, prerenders or middleware. The bundle has the same shape, with the server parts empty:

- **Where each file is served.** The adapter maps `out/` to URLs the way `trailingSlash` says: with it, `out/about/index.html` is `/about/`; without it, `out/about.html` is `/about`. `out/index.html` is the site's root either way. Everything that is not HTML keeps its name.
- **Which files are immutable.** An export gets no content hashes from Next.js, so the adapter reads the `cache-control` rule the build wrote for `/_next/static` in `routing.onMatch`. Only a long-lived, public rule that applies to every request makes a file `immutable`.
- **The Function is still built.** It runs none of your code. It carries the error documents and the routing tables, and answers what is not a file: a miss, a redirect from `next.config`, the trailing-slash normalization. Rewrites are not followed, as under Next.js itself.
- **Your own cache handlers are not bundled**, since nothing would run them.

See [Static export](/docs/develop/static-export).

## Native Node.js output

`upwind build --target=node` writes a different directory, `.arkor/node/`, for a plain Node.js server. `.arkor/` itself is emptied and holds nothing else.

```text title=".arkor/node/"
.arkor/node/
├── manifest.json      # { format: "upwind-node", v: 1, deploymentId, buildId, nextVersion, generatedAt, projectDir, distDir, imageCacheBytes? }
├── runtime.json       # the routing, entrypoints, prerenders and static files
├── server.mjs         # the server: node server.mjs
├── function.mjs       # the shared runtime, built for Node.js
├── cache-worker.mjs   # the cache's writer
├── app.cjs            # your routes
├── edge.cjs           # edge-runtime routes, when there are any
├── blobs/             # prerenders and static files, by SHA-256
└── …                  # the traced source files, and sharp for /_next/image
```

`manifest.json` has its own `format`, so a Workers uploader cannot mistake it for a bundle. The directory can be moved and started with `node server.mjs`. See [Node.js](/docs/deploy/node).

## Inspect a build

Everything is JSON, so `jq` answers most questions. Run these from the project root after a build.

```sh
# The versions and the deployment id
jq '{v, nextVersion, deploymentId, buildId}' .arkor/bundle.json

# Every route that runs code, and its runtime
jq -r '.entrypoints[] | "\(.kind)\t\(.runtime // "nodejs")\t\(.pathname)"' .arkor/bundle.json

# Every prerender: what it is, and how long it stays fresh
jq -r '.prerenders[] | "\(.pathname)\t\(.routeType // "-")\t\(.compute // "-")\t\(.initialRevalidate)"' .arkor/bundle.json

# How many static files can be cached forever
jq '[.staticFiles[] | select(.immutable)] | length' .arkor/bundle.json

# Which Functions the build made
jq '.functions | keys' .arkor/bundle.json

# The ten largest modules of the app Function
jq -r '.functions.app.modules[] | "\(.blob.byteLength)\t\(.type)\t\(.name)"' .arkor/bundle.json | sort -rn | head

# The size of each Function
jq 'to_entries[] | select(.value.size) | {(.key): .value.size}' .arkor/dependencies.json

# The ten heaviest packages in the app Function
jq -r '.app.packages | to_entries | sort_by(-.value.bytes) | .[:10][] | "\(.value.bytes)\t\(.key)"' .arkor/dependencies.json

# Every rewrite of Next.js's code
jq '.app.patches[] | {patch, file, edits}' .arkor/dependencies.json

# Cron jobs the host will schedule
jq '.crons // []' .arkor/bundle.json
```

To see a file the bundle names, find its blob and read it:

```sh
sha=$(jq -r '.staticFiles[] | select(.pathname == "/404") | .blob.sha256' .arkor/bundle.json)
file .arkor/blobs/$sha
```

To compare two builds, keep a copy of `bundle.json` and diff the parts you care about: `diff <(jq -S .prerenders old.json) <(jq -S .prerenders .arkor/bundle.json)`. Blob references change only when bytes do.

:::prompt{title="Inspect this project's Upwind build" description="Paste into a coding agent in an Upwind project to get a report on what the build produced."}
Build this project and report what the Upwind adapter produced. Change no files.

1. Run the project's `build` script with the package manager it already uses. It runs `upwind build` (or `next build` with the adapter named in `next.config`). If the build fails, stop and report the error message in full.
2. Confirm that `.arkor/bundle.json` exists. If `.arkor/` has a `work/` directory and no `bundle.json`, the build did not finish: report that.
3. With `jq`, report from `.arkor/bundle.json`: `v`, `nextVersion`, `deploymentId`; the number of `entrypoints` by `kind` and which ones have `runtime` set; the number of `prerenders` and how many have `routeType` `shell`; the number of `staticFiles` and how many are `immutable`; the keys of `functions`; and `crons` if present.
4. From `.arkor/dependencies.json`, report each Function's `size.bytes` and `size.gzipBytes`, the ten heaviest entries of `app.packages` by `bytes`, and any `warnings`, `dynamicRequires` or `guardedRequires`.
5. List every warning the build printed that starts with `@stayingupwind/adapter:` or `upwind:`.

Do not edit any source file, `next.config`, or anything under `.arkor/`. Summarise the findings in a short table, and point out anything that looks large or unexpected.
:::

## Related

::::cards
:::card{title="How it works" href="/docs/concepts/how-it-works"}
Where the bundle comes from, and what serves it.
:::

:::card{title="How a request is served" href="/docs/concepts/requests"}
How the edge and the Functions use `routing`, `prerenders` and `staticFiles`.
:::

:::card{title="Large apps" href="/docs/develop/large-apps"}
What to do when a Function is too large, and how a split works.
:::

:::card{title="Adapter reference" href="/docs/reference/adapter"}
Every option a host passes to `createAdapter`.
:::
::::
