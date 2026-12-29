---
title: Packages
description: Every package in the Upwind repository — what it is, whether it is on npm, its entry points, who installs it, what it depends on, and how versions move.
---

The repository's `packages/` directory holds fourteen packages. Seven are published to npm; seven are private and are left out of releases until they are first published. An app lists at most four of them in its `package.json`; the others come with those. This page lists them all.

## At a glance

| Package                    | On npm | You install it            | What it is                                                                        |
| -------------------------- | ------ | ------------------------- | --------------------------------------------------------------------------------- |
| `upwind`                   | yes    | yes, as a dev dependency  | The CLI: `upwind dev`, `upwind build`, `start`, `preview`, `deploy` and the rest  |
| `@stayingupwind/adapter`   | yes    | yes, as a dev dependency  | The Next.js deployment adapter that writes the bundle and its Functions           |
| `@stayingupwind/sdk`       | yes    | when you use storage      | What app code reads its storage, AI and services through                          |
| `@stayingupwind/auth`      | yes    | when you add sign-in      | Better Auth, mounted and configured for you                                       |
| `create-upwind`            | yes    | no, you run it            | `pnpm create upwind`: a new app wired to Upwind                                   |
| `@stayingupwind/runtime`   | yes    | no, the adapter brings it | The code inside every Function: routing, middleware, PPR resume                   |
| `@stayingupwind/core`      | yes    | no, the others bring it   | The shared contracts: bundle, manifest, request classification, protocol          |
| `@stayingupwind/cache`     | no     | —                         | The runtime cache: its authority, gateways and the Functions' client              |
| `@stayingupwind/deploy`    | no     | —                         | What a deploy assembles from a build                                              |
| `@stayingupwind/edge`      | no     | —                         | The edge Worker in front of a deployment                                          |
| `@stayingupwind/host`      | no     | —                         | What the edge, the cache and deploys share                                        |
| `@stayingupwind/local`     | no     | —                         | A build served on one machine as it is deployed, under Miniflare                  |
| `@stayingupwind/telemetry` | no     | —                         | The anonymous usage data `upwind` and `create-upwind` send                        |
| `@stayingupwind/workflow`  | no     | —                         | :badge[Next release]{tone="next"} The World a deployment runs the Workflow SDK on |

A new app made with `create-upwind` already has `upwind` and `@stayingupwind/adapter`. To add them to an existing app:

::pm{type="install" pkg="upwind @stayingupwind/adapter" dev}

## Versions

Every package is at **0.9.0**. Versions move in lockstep: one pull request bumps every package to the same version, and one signed tag, `v` and that version, on `main` releases them all, published through npm's trusted publishing with provenance. Install `upwind`, `@stayingupwind/adapter`, `@stayingupwind/sdk` and `@stayingupwind/auth` from the same release. When the adapter installed is not `upwind`'s own version, `upwind build` warns and builds the Functions without the runtime cache's host (see [Adapter reference](/docs/reference/adapter#the-default-export)).

A private package is left out of a release until it is ready to be published for the first time.

All packages are licensed MIT OR Apache-2.0.

## Published packages

### `upwind`

The CLI. See [CLI reference](/docs/reference/cli).

| Field             | Value                                                                                                                                      |
| ----------------- | ------------------------------------------------------------------------------------------------------------------------------------------ |
| Binary            | `upwind` → `dist/cli.js`                                                                                                                   |
| Exports           | `./websocket-dev`, `./package.json`                                                                                                        |
| Commands          | `dev`, `build`, `start`, `preview`, `inspect`, `deploy`, `deployments`, `rollback`, `destroy`, `try`, `migrate` (or `init`), `telemetry`   |
| Dependencies      | `@stayingupwind/core`, `@cloudflare/workers-auth`, `jsonc-parser`, `miniflare`, `rolldown`, `smol-toml`, `tldts`, `wrangler`, `ws`, `yaml` |
| Peer dependencies | `next >=16.2.0 <17`                                                                                                                        |
| Node.js           | `>=24.10`                                                                                                                                  |

`./websocket-dev` is the development preload that lets a plain `next dev` serve WebSocket Route Handlers; `upwind dev` does it by itself.

### `@stayingupwind/adapter`

The [Next.js deployment adapter](/docs/reference/adapter). `upwind build` names it for Next.js; a host names it in `next.config` or `NEXT_ADAPTER_PATH`.

| Field             | Value                                                                                                                                                              |
| ----------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Exports           | `.` (`dist/index.js`), `./project-config`, both with declarations                                                                                                  |
| Dependencies      | `@jridgewell/sourcemap-codec`, `@jridgewell/trace-mapping`, `@stayingupwind/core`, `@stayingupwind/runtime`, `jsonc-parser`, `oxc-parser`, `rolldown`, `smol-toml` |
| Peer dependencies | `next >=16.2.0 <17`; builds 16.2 to 16.5                                                                                                                           |
| Node.js           | `>=24`                                                                                                                                                             |

### `@stayingupwind/sdk`

How app code reaches what its deployment published. See [SDK reference](/docs/reference/sdk).

| Field             | Value                                                                                                                     |
| ----------------- | ------------------------------------------------------------------------------------------------------------------------- |
| Exports           | `.`, `./db`, `./kv`, `./blob`, `./durable-object`, `./ai`, `./workflow`, `./service`, `./logs`, `./errors`, `./websocket` |
| Dependencies      | `@cloudflare/workers-types`, `@types/node`                                                                                |
| Peer dependencies | `ws >=8.23.4 <9` :badge[Next release]{tone="next"} (`>=8.22.0 <9` in 0.9.0), optional, for `./websocket`                  |

Compiled JavaScript with type declarations; `sideEffects: false`.

### `@stayingupwind/auth`

Better Auth with Upwind's defaults. See [Auth reference](/docs/reference/auth).

| Field             | Value                                                                                                    |
| ----------------- | -------------------------------------------------------------------------------------------------------- |
| Exports           | `.`, `./next`, `./client`                                                                                |
| Dependencies      | `@stayingupwind/sdk` (same version)                                                                      |
| Peer dependencies | `better-auth >=1.7.16 <2` :badge[Next release]{tone="next"} (`>=1.7.0 <2` in 0.9.0), `next >=16.2.0 <17` |
| Node.js           | `>=24`                                                                                                   |

### `create-upwind`

The project generator. See [create-upwind](/docs/reference/create-upwind).

| Field        | Value                           |
| ------------ | ------------------------------- |
| Binary       | `create-upwind` → `dist/cli.js` |
| Exports      | none                            |
| Dependencies | none                            |
| Files        | `dist`, `src`, `templates`      |
| Node.js      | `>=24`                          |

Run it through your package manager:

::pm{type="create" pkg="upwind" args="my-app"}

### `@stayingupwind/runtime`

The Function that serves a deployment bundle: routing (with `@next/routing`), middleware and PPR resume over the entrypoints `next build` produced. The adapter bundles it into each Function; app code does not import it.

| Field        | Value                                                                                                                                                                                                                                                                                                     |
| ------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Exports      | `./bundle-blobs`, `./cache-host`, `./database-pools`, `./function`, and, for the Node.js target, `./native`, `./node-bindings`, `./node-container`, `./node-environment`, `./node-image-source-fetch` :badge[Next release]{tone="next"}, `./node-rewrite-fetch`, `./node-http-bridge`, `./node-resources` |
| Dependencies | `@next/routing` 16.5.3, `@stayingupwind/core`                                                                                                                                                                                                                                                             |
| Node.js      | `>=24`                                                                                                                                                                                                                                                                                                    |

Published as TypeScript source (`src/`), for a bundler to compile. A host reads two subpaths for the cache module it hands the adapter (`cacheHostModule`): `./cache-host` for what `createCacheHost` returns, and `./bundle-blobs` for the optional `createBundleBlobReader`, which serves blobs a build did not ship in its Functions. `./native` is the Node.js transport over real `IncomingMessage` and `ServerResponse` objects; the adapter selects it when it builds for Node.js.

### `@stayingupwind/core`

The contracts the other packages share. Published as TypeScript source, with `sideEffects: false` and no dependencies.

| Subpath            | What it holds                                                                                                      |
| ------------------ | ------------------------------------------------------------------------------------------------------------------ |
| `./artifact`       | Artifact references and content addresses (SHA-256)                                                                |
| `./assets`         | Which static files may be cached as immutable; `Cache-Control` parsing                                             |
| `./bundle`         | The deployment bundle schema and `BUNDLE_VERSION`                                                                  |
| `./cache`          | The cache vocabulary a runtime speaks: entries, tags, freshness                                                    |
| `./cron`           | Cron expressions, their next run, and the project's cron job schema                                                |
| `./deployment`     | Deployment fingerprints and the build id read from a shell                                                         |
| `./images`         | Image optimization: request classes, allowed sources, formats, headers                                             |
| `./manifest`       | The project manifest the edge serves by: routes, files, header rules                                               |
| `./next`           | Next.js facts: the security floor, and the cache and WebSocket bridges                                             |
| `./paas`           | The [edge ↔ Function protocol](/docs/reference/protocol): headers, middleware results, auth and dev variable names |
| `./request`        | Request classification, content negotiation, CSP nonces                                                            |
| `./schema`         | A validator with zod 4's API, as much of it as the schemas use                                                     |
| `./util`           | Bytes, bounded bodies, ids, CRC-32, deadlines                                                                      |
| `./paas/go-proxy`  | The Go proxy's binding, `UPWIND_GO_PROXY`, and which Function hosts it                                             |
| `./paas/python`    | The Python Functions' binding, `UPWIND_PYTHON`, and the headers a request for one carries                          |
| `./source-archive` | Original sources kept beside a compact source map                                                                  |
| `./embedded-wasm`  | :badge[Next release]{tone="next"} What stands in for WebAssembly taken out of a package's code                     |

## Private packages

These are in the repository and not on npm. They reach you only inside `upwind`, and `@stayingupwind/telemetry` inside `create-upwind` as well. The build of `upwind` bundles `@stayingupwind/local` (for `upwind preview`), `@stayingupwind/deploy` and `@stayingupwind/host` (for `upwind deploy`) and `@stayingupwind/telemetry` into `dist/`, and writes the Workers `upwind deploy` and `upwind preview` run, made from `@stayingupwind/cache`, `@stayingupwind/edge`, `@stayingupwind/local` and `@stayingupwind/workflow`, into `dist/shipped/`.

| Package                    | What it is                                                                                                                                                                                                                                                                     | Depends on                                                                                                |
| -------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | --------------------------------------------------------------------------------------------------------- |
| `@stayingupwind/cache`     | A deployment's runtime cache: the authority that keeps each scope, the gateways and control entrypoint in front of it, and the client the Functions reach it with                                                                                                              | `core`, `host`, `runtime`, `hono`, `zod`; peer `adapter`                                                  |
| `@stayingupwind/deploy`    | What deploying a build assembles from it: the edge's manifest, the stored shells, the delivery plan, the seeded cache, each Function's bindings, and the pointer                                                                                                               | `core`, `host`                                                                                            |
| `@stayingupwind/edge`      | The edge in front of a deployment: shell-first documents and their continuation, files and images, prefetch segments, middleware, cache reads, and the pointer                                                                                                                 | `core`, `host`                                                                                            |
| `@stayingupwind/host`      | What the edge, the cache and deploys share: the delivery policy, the pointer, the cache's contracts, and where objects are kept                                                                                                                                                | `core`, `zod`                                                                                             |
| `@stayingupwind/local`     | A build served on one machine as it is served deployed: the edge, the cache, the prefetch Worker and the Functions under Miniflare                                                                                                                                             | `adapter`, `cache`, `core`, `deploy`, `edge`, `host`, `miniflare`, `rolldown`, `tldts`; Node.js `>=24.10` |
| `@stayingupwind/telemetry` | The anonymous usage data the two CLIs send: what it holds, how it is sent, and the settings that turn it off (see [`upwind telemetry`](/docs/reference/cli#upwind-telemetry))                                                                                                  | none; Node.js `>=24`                                                                                      |
| `@stayingupwind/workflow`  | :badge[Next release]{tone="next"} The World a deployment runs the [Workflow SDK](/docs/storage/workflow-sdk) on: the Worker that keeps a project's runs in Durable Objects, the one that hands their messages to each deployment, and the client the Functions reach them with | `core`                                                                                                    |

## How they fit together

| Step                  | Packages at work                                                                                                          |
| --------------------- | ------------------------------------------------------------------------------------------------------------------------- |
| You develop           | `upwind dev` runs your Next.js; `@stayingupwind/sdk` and `@stayingupwind/auth` in your code                               |
| You build             | `upwind build` runs `next build` with `@stayingupwind/adapter`, which bundles `@stayingupwind/runtime` into each Function |
| You preview or deploy | `upwind` serves or uploads the bundle with the edge, cache and deploy code bundled from the private packages              |
| A host serves         | Its edge and the Functions speak the protocol in `@stayingupwind/core`                                                    |

## Related

::::cards
:::card{title="Release status" href="/docs/resources/release-status"}
What is in the current release, how versions work, and how a release is made.
:::

:::card{title="Contributing" href="/docs/resources/contributing"}
How the repository is laid out and released.
:::

:::card{title="How it works" href="/docs/concepts/how-it-works"}
The architecture these packages make up.
:::
::::
