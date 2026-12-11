---
title: Release status
description: What is in the npm release, Upwind 0.4.0, and what is on `main` waiting for the next one — area by area — with how versions work before 1.0, how a release is made and verified, and how to try `main` today.
---

Upwind is developed in the open on `main`, and `main` has moved well past the last npm release. This page tells you, area by area, what you get from `npm install` today and what is only in the repository, so you can tell whether a page, a README section or an agent's suggestion applies to the version you installed.

Throughout this documentation, anything that is on `main` but not in the npm release is marked :badge[Next release]{tone="next"}: a whole page in its header and in the sidebar, one section at the end of its heading, one flag or option in a sentence beside it.

## The current release

| Package                  | npm version | Published  |
| ------------------------ | ----------- | ---------- |
| `upwind`                 | `0.4.0`     | 2026-10-16 |
| `create-upwind`          | `0.4.0`     | 2026-10-16 |
| `@stayingupwind/adapter` | `0.4.0`     | 2026-10-16 |
| `@stayingupwind/runtime` | `0.4.0`     | 2026-10-16 |
| `@stayingupwind/core`    | `0.4.0`     | 2026-10-16 |
| `@stayingupwind/sdk`     | `0.4.0`     | 2026-10-16 |
| `@stayingupwind/auth`    | `0.4.0`     | 2026-10-16 |

:::caution[Two known problems in 0.4.0, both fixed on `main`]
- **A project created today cannot build.** It installs Next.js 16.5, which the 0.4.0 adapter cannot build. Pin `next` to `16.4.5`: [Next.js 16.5 and the 0.4.0 adapter](#nextjs-165-and-the-040-adapter).
- **`upwind dev` stops at start.** Change the `dev` script so that it loads the adapter first: [`upwind dev` stops at start in 0.4.0](#upwind-dev-stops-at-start-in-040).

The [quick start](/docs/get-started/quick-start) and [Add Upwind to an existing app](/docs/get-started/existing-app) include both fixes.
:::

Five more packages live in the repository and are **not published**: `@stayingupwind/cache`, `@stayingupwind/deploy`, `@stayingupwind/edge`, `@stayingupwind/host` and `@stayingupwind/local`. Their manifests say `private`, and a release leaves them out until each is ready to be published for the first time. The CLI on `main` bundles what it needs of them, so `upwind preview` and `upwind deploy` will not ask you to install them. See [Packages](/docs/reference/packages) for what each one does.

The version in the repository's `package.json` files also reads `0.4.0`. It moves when a release is cut, not when a feature lands, so it does not tell you whether `main` is ahead of npm. It is.

## Check what you have

Ask the CLI:

::pm{type="exec" cmd="upwind --version"}

It prints the bare version, `0.4.0`. A running dev server says the same in the `upwind` field of `/__upwind`, beside the Next.js version:

```console
$ curl -s localhost:3000/__upwind
{
  "upwind": "0.4.0",
  "next": "16.4.5",
  ...
}
```

`upwind --help` lists the commands your version has. On 0.4.0 that is two: `upwind dev [directory]` and `upwind build [directory]`.

:::prompt{title="Check this project against Upwind's release status" description="An agent reads the installed versions and tells you what in the project, or in a plan, needs an unreleased Upwind."}
This Next.js project uses Upwind. Find out which Upwind features it can use with what it has installed.

1. Read the installed versions of `upwind`, `@stayingupwind/adapter`, and, if present, `@stayingupwind/sdk` and `@stayingupwind/auth`, from their `package.json` under `node_modules` (not the ranges in the project's package.json). Also run `upwind --version` with this project's package manager (for example `pnpm exec upwind --version` or `npx upwind --version`).
2. Report whether these packages are all on the same version. If they are not, say which differ.
3. Search the project for anything that needs a newer Upwind than the one installed: scripts in package.json that run `upwind preview`, `upwind deploy`, `upwind deployments`, `upwind rollback`, `upwind destroy`, `upwind start` or `upwind build --target=node`; imports of `@stayingupwind/sdk/workflow`, `/service`, `/logs`, `/errors` or `/websocket`, or of `upwind/websocket-dev` or `@stayingupwind/adapter/project-config`; a `deploy` section in `upwind.config.ts`, `upwind.jsonc` or `upwind.json`; `app/**/route.rs`, `app/**/route.go` or `proxy.go` files.
4. For each finding, say what it is, where it is, and that it needs the next Upwind release.

Do not install, upgrade or remove anything, and do not change any file. Report the versions and the list of findings.
:::

## What is in 0.4.0 and what is next

Each table below is one area. **0.4.0** is what npm serves today. **Next release** is what `main` has; it ships with the next version, whatever number that turns out to be.

### Commands

| Command              | 0.4.0                       | Next release                                                                                            |
| -------------------- | --------------------------- | ------------------------------------------------------------------------------------------------------- |
| `upwind dev`         | Yes                         | Yes                                                                                                     |
| `upwind build`       | Yes, for Cloudflare Workers | Yes, plus `--target=node` for a native Node.js artifact                                                 |
| `upwind preview`     | No                          | Serves the build on this machine as a deployment serves it — [Preview](/docs/deploy/preview)            |
| `upwind deploy`      | No                          | Deploys the build to a Cloudflare account of your own — [Deploy to Cloudflare](/docs/deploy/cloudflare) |
| `upwind deployments` | No                          | Lists the deployments `upwind deploy` made — [Deployments](/docs/deploy/deployments)                    |
| `upwind rollback`    | No                          | Makes an earlier deployment live again                                                                  |
| `upwind destroy`     | No                          | Deletes everything a deploy made, and with `--include-storage` its storage                              |
| `upwind start`       | No                          | Serves a `--target=node` artifact with Node.js — [Node.js](/docs/deploy/node)                           |

On 0.4.0, any other command name fails with:

```text nocopy
upwind: unknown command `preview`; the commands are `dev` and `build`
```

### Flags and defaults

| Flag or default                                                                                  | 0.4.0                             | Next release                                                                                     |
| ------------------------------------------------------------------------------------------------ | --------------------------------- | ------------------------------------------------------------------------------------------------ |
| `-p`, `--port` (`dev`)                                                                           | Yes. Default `$PORT`, else `3000` | The same, and also on `preview` and `start`                                                      |
| `-H`, `--hostname` (`dev`)                                                                       | Yes. **Default: every interface** | Yes. **Default: `127.0.0.1`**. Also on `start` (default `$UPWIND_NODE_HOSTNAME`, else `0.0.0.0`) |
| `--remote-ai` (`dev`)                                                                            | Yes                               | Yes                                                                                              |
| `-v`, `--version`, `-h`, `--help`, `--`                                                          | Yes                               | Yes                                                                                              |
| `--target` (`build`)                                                                             | No                                | `cloudflare` (default) or `node`                                                                 |
| `--check`, `--crons` (`preview`)                                                                 | No                                | Yes                                                                                              |
| `--env-file`                                                                                     | No                                | On `deploy`, `preview`, `start` and `rollback`; may repeat                                       |
| `--origin`, `--cache-dir`, `--keepAliveTimeout` (`start`)                                        | No                                | Yes                                                                                              |
| `--dry-run`, `--build-only`, `--prebuilt`, `--keep`, `--message`, `--reset-cache-key` (`deploy`) | No                                | Yes. `--keep` defaults to `5`                                                                    |
| `--to` (`rollback`)                                                                              | No                                | Yes. Default: the deployment before the live one                                                 |
| `--yes`, `--include-storage` (`destroy`)                                                         | No                                | Yes                                                                                              |

The change of `upwind dev`'s default address is the one to notice. On 0.4.0, `upwind dev` listens on every interface, so other machines on your network can reach the dev server; pass `-H 127.0.0.1` to keep it to yours. From the next release it listens on the loopback unless you pass `--hostname`. See [The dev server](/docs/develop/dev-server).

### `create-upwind`

| What it writes                     | 0.4.0                                                                                                                                   | Next release                                                                                |
| ---------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------- |
| Scripts                            | `dev` (`upwind dev`) and `build` (`upwind build`)                                                                                       | Also `preview` (`upwind preview`)                                                           |
| `next`                             | `^16.4.2` — which a fresh install now resolves to 16.5, which the 0.4.0 adapter cannot build ([below](#nextjs-165-and-the-040-adapter)) | `^16.5.1`                                                                                   |
| `typescript`                       | `^5.9.3`                                                                                                                                | `^6.0.3`                                                                                    |
| `@types/node`                      | `^24.13.4`                                                                                                                              | `^24.19.2`                                                                                  |
| `upwind`, `@stayingupwind/adapter` | `^0.4.0`: its own version                                                                                                               | Its own version                                                                             |
| `AGENTS.md`                        | Next.js's agent-rules block                                                                                                             | Also Next.js 16.5's upgrade block, when the installed Next.js writes one                    |
| Next steps on Windows              | `cd` the directory                                                                                                                      | PowerShell's `Set-Location -LiteralPath`, so a directory name with special characters works |

The options are the same in both: `--skip-install`, `--no-git`, `--no-agents-md`, `--use-npm`, `--use-pnpm`, `--use-yarn`, `--use-bun`, `-v`, `-h` and `--`. See [create-upwind](/docs/reference/create-upwind).

### Building and serving

| Feature                                                          | 0.4.0                              | Next release                                                                                                  |
| ---------------------------------------------------------------- | ---------------------------------- | ------------------------------------------------------------------------------------------------------------- |
| App Router, Pages Router, Partial Prerendering, Cache Components | Yes                                | Yes                                                                                                           |
| `proxy.ts` and `middleware.ts`                                   | Yes                                | Yes                                                                                                           |
| Routes with `runtime = 'edge'`                                   | Yes                                | Yes                                                                                                           |
| WebAssembly, `next/og`                                           | Yes                                | Yes                                                                                                           |
| Static export (`output: 'export'`)                               | Yes                                | Yes                                                                                                           |
| Your own `cacheHandler` / `cacheHandlers`                        | Bundled into the Function          | The same                                                                                                      |
| `instrumentation.ts`                                             | Yes                                | Yes                                                                                                           |
| Splitting the app into several Functions (`functions.split`)     | Yes                                | Yes                                                                                                           |
| The runtime cache named by `upwind build`                        | No: the bundle names no cache host | `upwind build` names Upwind's runtime cache to the adapter, so the bundle keeps a cache wherever one is bound |
| Webpack builds with server-rendered routes                       | Refused: only Turbopack builds     | Experimental, on Workers, for the Node.js route runtime                                                       |
| Rust Route Handlers (`app/**/route.rs`)                          | No                                 | Yes — [Rust Route Handlers](/docs/develop/rust)                                                               |
| Go Route Handlers (`app/**/route.go`)                            | No                                 | Experimental — [Go Route Handlers](/docs/develop/go)                                                          |
| Go Proxy (`proxy.go`)                                            | No                                 | Experimental — [Go Proxy](/docs/develop/go-proxy)                                                             |
| WebSocket Route Handlers                                         | No                                 | Yes — [WebSockets](/docs/develop/websockets)                                                                  |
| Route gates                                                      | No                                 | Yes — [Route gates](/docs/develop/route-gates)                                                                |
| Functions that load a native Node.js addon                       | No                                 | Run in a Node.js container, on a host that supports bundle versions 11 and 12                                 |
| A native Node.js artifact (`--target=node`)                      | No                                 | Yes — [Node.js](/docs/deploy/node)                                                                            |

### Storage and the SDK

| Feature                                                            | 0.4.0                                            | Next release                                                                                            |
| ------------------------------------------------------------------ | ------------------------------------------------ | ------------------------------------------------------------------------------------------------------- |
| D1, KV and R2 through `@stayingupwind/sdk` (`/db`, `/kv`, `/blob`) | Yes, local under `upwind dev` and `upwind build` | Yes                                                                                                     |
| Workers AI (`@stayingupwind/sdk/ai`, `--remote-ai`)                | Yes                                              | Yes                                                                                                     |
| Durable Objects (`@stayingupwind/sdk/durable-object`)              | Yes, local                                       | Yes, and Durable Objects backed by a container                                                          |
| Containers                                                         | No                                               | Yes, run locally with Docker — [Containers](/docs/storage/containers)                                   |
| The Workflow SDK (`"use workflow"`)                                | Yes, with a World the host names                 | Yes                                                                                                     |
| Cloudflare Workflows (`@stayingupwind/sdk/workflow`)               | No                                               | Yes, also locally — [Workflows](/docs/storage/workflows)                                                |
| Service bindings (`@stayingupwind/sdk/service`)                    | No                                               | Yes — [Services](/docs/storage/services)                                                                |
| `@stayingupwind/sdk/logs`, `@stayingupwind/sdk/errors`             | No                                               | `setLogContext`, `captureException` and `setErrorFilter` — [Observability](/docs/develop/observability) |
| `@stayingupwind/sdk/websocket`                                     | No                                               | `handleNodeWebSocket`, with `ws` as an optional peer (`>=8.22.0 <9`)                                    |
| Cron jobs declared beside `next.config`                            | Yes: validated and recorded in the bundle        | Yes, and fired by `upwind preview --crons` and by `upwind deploy`'s deployments                         |
| `@stayingupwind/auth`                                              | Yes                                              | Yes                                                                                                     |

The SDK's entry points in 0.4.0 are `@stayingupwind/sdk`, `/db`, `/kv`, `/blob`, `/ai` and `/durable-object`. An import of any other path fails to resolve until the next release.

:::caution[Development sign-in in `@stayingupwind/auth` 0.4.0]
With no OAuth credentials configured, `@stayingupwind/auth` signs you in against a stand-in provider served by your own app. In 0.4.0 it does so whenever `NODE_ENV` is not `production`, and `upwind dev` 0.4.0 listens on every interface — so anyone who can reach your machine can sign in to your dev server as anyone. Run `upwind dev -H 127.0.0.1` while you use auth on 0.4.0. From the next release, the stand-in answers only under `upwind dev` on a loopback address with `NODE_ENV` set to `development`. See [Authentication](/docs/storage/auth).
:::

### Configuration files

| Feature                                                                       | 0.4.0 | Next release                                                                                                                 |
| ----------------------------------------------------------------------------- | ----- | ---------------------------------------------------------------------------------------------------------------------------- |
| `upwind.config.ts`, `upwind.jsonc`, `upwind.json`, `crons` from `vercel.json` | Yes   | Yes                                                                                                                          |
| `crons` and `functions.split`                                                 | Yes   | Yes                                                                                                                          |
| A `deploy` section (`upwind deploy`'s settings)                               | No    | Yes — [Configuration](/docs/reference/configuration)                                                                         |
| `rootRewriteHint` and `documentRewriteHint`                                   | No    | Yes — [Configuration](/docs/reference/configuration#rootrewritehint)                                                         |
| `@stayingupwind/adapter/project-config` (a reader for these files)            | No    | `findProjectConfigFile` and `readProjectConfigFile`, with type declarations. Neither release declares an `UpwindConfig` type |

### Coding agents

| Behavior                                          | 0.4.0                                                                | Next release                                                                                         |
| ------------------------------------------------- | -------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------- |
| `upwind dev` keeps Next.js's rules in `AGENTS.md` | When a coding agent runs it, and the block is missing or out of date | As `next dev` does on the installed Next.js: on 16.5 every run, and removed with `agentRules: false` |
| Next.js 16.5's upgrade block                      | Not written by `upwind dev`                                          | Written, or removed with `experimental.agentUpgrade: false`                                          |

See [Coding agents](/docs/get-started/agents#agentsmd-in-your-project) for what each Next.js version does.

### Requirements and limits

| Requirement                                   | 0.4.0                                                                                                                                              | Next release                                                                  |
| --------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------- |
| Next.js (peer range)                          | `>=16.2.0 <17`                                                                                                                                     | `>=16.2.0 <17`                                                                |
| Next.js that builds                           | **16.2 to 16.4.** 16.5 fails with a patch error                                                                                                    | 16.2 to 16.5; the repository builds against 16.5.1                            |
| Node.js (`engines`)                           | `>=24` for every package that declares one (`@stayingupwind/sdk` and `@stayingupwind/core` declare none). Nothing refuses an older one at run time | `>=24.10` for `upwind`; `>=24` for the others that declare one                |
| Oldest Next.js without known security issues  | `16.4.1` ([advisory](https://nextjs.org/blog/nextjs-security-update-october-14-2026))                                                              | `16.4.5` ([advisory](https://nextjs.org/blog/november-2026-security-release)) |
| `better-auth` (peer of `@stayingupwind/auth`) | `>=1.7.0 <2`                                                                                                                                       | `>=1.7.0 <2`                                                                  |

The security floor is not a requirement. A build or dev run on an older Next.js still works, and warns, naming the release with the fixes and the advisory. The newer floor in the next release means an app on 16.4.1 to 16.4.4 starts seeing that warning once it upgrades Upwind.

### Next.js 16.5 and the 0.4.0 adapter

**The 0.4.0 adapter cannot build Next.js 16.5**, although its peer range, `>=16.2.0 <17`, lets npm install it without a warning. Next.js 16.5 changed a file the adapter rewrites — how a manifest is evaluated in `next/dist/server/load-manifest.external.js` — and the adapter refuses to build what it cannot rewrite exactly:

```text nocopy
PatchError: @stayingupwind/adapter: load-manifest could not patch /home/you/app/node_modules/next/dist/server/load-manifest.external.js: expected the manifest evaluation 1 time(s), found 0; this Next.js version is not supported
```

The patches run only in a build, so on its own this does not stop `upwind dev` — which has [a problem of its own in 0.4.0](#upwind-dev-stops-at-start-in-040). The next release builds Next.js 16.5.

This catches new projects too. `create-upwind` 0.4.0 writes `"next": "^16.4.2"`, and a caret range allows every later 16.x, so a project created today installs Next.js 16.5 and its first `upwind build` fails. Until the next release, pin `next` to a 16.4 release in `package.json`:

```json title="package.json"
{
  "dependencies": {
    "next": "16.4.5"
  }
}
```

Then install again with your package manager. 16.4.5 is the 16.4 release with the newest security fixes Upwind knows of. An exact version, rather than a range, keeps a later install from moving it.

### `upwind dev` stops at start in 0.4.0

**`upwind dev` 0.4.0 stops right after its banner, in every project**, with:

```text nocopy
upwind: upwind: failed to bridge Next cache module file:///home/you/app/node_modules/@stayingupwind/adapter/dist/index.js: resource-cache-bridge: Next revalidateTag provider was not found
```

The dev server installs a module hook that finds Next.js's cache modules by what is written in them, and rewrites them so that `"use cache"` and `revalidateTag` reach your local storage. The adapter's own published bundle carries the same marks — it contains the code that recognises them — and the dev server loads the adapter after the hook is in place, so the hook takes the adapter for a Next.js module and fails on it. Nothing about your app causes it, and no Next.js version avoids it. `main` fixes it by looking only at Next.js's own files ([`next-module.ts`](https://github.com/arkorlab/upwind/blob/main/packages/upwind/src/resources/next-module.ts)).

Until the next release, load the adapter **before** the dev server installs its hook. A module Node.js has already loaded is not loaded again, so the hook never sees it. Change the `dev` script:

```json title="package.json"
{
  "scripts": {
    "dev": "node --import @stayingupwind/adapter node_modules/upwind/dist/cli.js dev"
  }
}
```

It runs the same `upwind dev`, with the same flags (`pnpm dev -p 4000`), and works the same on macOS, Linux and Windows. `NODE_OPTIONS="--import @stayingupwind/adapter" upwind dev` does the same for one run from a POSIX shell. Both need a `node_modules` install, so neither works under Yarn Plug'n'Play.

Put the script back to `upwind dev` when you upgrade to the next release.

`upwind build` meets the same hook only when it runs local Durable Objects for prerendering. With `UPWIND_DURABLE_OBJECTS` set, it prints `upwind: could not prepare a local Durable Object; other local resources remain available:` and the message above, and `durableObject()` answers `undefined` while pages prerender; the rest of the build is unaffected. The same preload fixes it: `NODE_OPTIONS="--import @stayingupwind/adapter"` in the build's environment. See [Durable Objects](/docs/storage/durable-objects#for-upwind-dev-and-upwind-build).

:::note[Why not plain `next dev`?]
`next dev` starts, and the app renders. But nothing publishes the project's local storage to it, so every `@stayingupwind/sdk` import throws `` `db` found no storage published in this run ``, and there is no `/__upwind`. Use it only for an app that reads no storage.
:::

### For hosts

A host that builds bundles with its own adapter, or serves them, also sees these differences:

| Feature                                   | 0.4.0                                                                                                                                                                                       | Next release                                                                                                                                                                                                                                        |
| ----------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Bundle versions                           | `1` to `6`                                                                                                                                                                                  | Also `7`/`8` (containers), `9`/`10` (Cloudflare Workflows), `11`/`12` (native Functions), `13`/`14` (Go Proxy)                                                                                                                                      |
| `createAdapter` options                   | `durableObjects`, `cacheHostModule`, `unshippedOutputs`, `hostConfigFiles`, `instrumentationModules`, `clientInstrumentationSource`, `workflowWorldModule`, `sourceMaps`, `functions.split` | Also `target`, `cloudflareWorkflows`, `edgeInstrumentationModules`, `classInstrumentationModules`, `unshippedPrerenderBodies` and `functions.splitRouting`                                                                                          |
| `@stayingupwind/runtime` entry points     | `./bundle-blobs`, `./cache-host`, `./function`                                                                                                                                              | Also `./native`, `./node-bindings`, `./node-container`, `./node-environment`, `./node-rewrite-fetch`, `./node-http-bridge` and `./node-resources`                                                                                                   |
| A prerender's `bypassFor` on Next.js 16.5 | Not built: 0.4.0 cannot build 16.5                                                                                                                                                          | The adapter declares `supportsPrerenderMethodBypass`, and leaves out the `POST` condition Next.js then writes on an App Router page's prerender in place of the `next-action` header and multipart conditions. No new condition type reaches a host |

The bundle's own version is what a host reads to know the shape it is serving; see [Build output](/docs/concepts/build-output) and [Protocol](/docs/reference/protocol).

## Versioning

**Every package carries the same version.** The version of every published package moves in lockstep, in one pull request, and is released from one tag. There is no `@stayingupwind/sdk` 0.5 beside an `upwind` 0.4: there is one Upwind release, and each package is that release's copy.

**Install them from the same release.** The packages speak to each other through formats that change between releases — the deployment bundle, the storage `upwind dev` publishes for the SDK, the runtime cache's contracts — and a mismatch is not always caught at build time. Where it is, the message says so:

- The SDK refuses storage published by a different release:

  ```text nocopy
  @stayingupwind/sdk reads version 1 of a project's published storage, and this run published version 2 — the usual reason is `upwind` and `@stayingupwind/sdk` from different releases, so install both from the same one
  ```

  Version `1` is what every release so far publishes and reads, so today this appears only when something else wrote the storage.

- From the next release, `upwind build` warns when the adapter is not its own version, because the runtime cache it names is built for its own:

  ```text nocopy
  upwind: @stayingupwind/adapter 0.4.0 is installed, and this is upwind 0.5.0, so the Functions are built without the runtime cache's host — install the same version of both
  ```

  The version numbers here are an example.

`create-upwind` writes `upwind` and `@stayingupwind/adapter` with caret ranges of its own version, `^0.4.0`. Before 1.0, npm reads `^0.4.0` as `>=0.4.0 <0.5.0`, so an install never moves a project to the next minor version on its own; you upgrade on purpose. When you do, upgrade every `upwind` and `@stayingupwind/*` package in the project together:

::pm{type="install" pkg="upwind@latest @stayingupwind/adapter@latest" dev}

Add `@stayingupwind/sdk@latest` and `@stayingupwind/auth@latest` to the same command if the project uses them.

### Before 1.0

Upwind is before 1.0, and the project says plainly what that means:

- **Breaking changes are allowed in any release**, including to the deployment bundle. The bundle carries a version of its own and is expected to change shape before it settles.
- **No release keeps a compatibility layer for the minor version before it.** What one release writes — a bundle, a configuration file, published storage — is not promised to be read by the next.
- **Read the release notes before you upgrade**, upgrade every Upwind package together, and build again after upgrading.

If you need 1.0 guarantees — a stable bundle format, a deprecation period — Upwind is not there yet. [What is Upwind](/docs/get-started/what-is-upwind) says who it is for today.

## How a release is made

Releases are made by maintainers, and every step is in the repository: [`CONTRIBUTING.md`](https://github.com/arkorlab/upwind/blob/main/CONTRIBUTING.md) describes it, and [`.github/workflows/publish.yaml`](https://github.com/arkorlab/upwind/blob/main/.github/workflows/publish.yaml) does it.

:::steps
1. **The version is bumped in a pull request.** Every package moves to the new version together, and the change is reviewed and merged to `main` like any other. A tag is never where a change is made.

2. **A maintainer pushes a signed tag** named `v` and the version, from `main`:

   ```sh
   git tag -s v0.4.0 -m v0.4.0
   git push origin v0.4.0
   ```

3. **The workflow verifies the tag.** It refuses a tag that is not signed by a key in [`.github/release-signers.asc`](https://github.com/arkorlab/upwind/blob/main/.github/release-signers.asc), that does not stand on `main`, or that names a version the packages do not. It also refuses a tag whose packages include a name npm has never seen, because publishing a new name needs a one-time procedure that `CONTRIBUTING.md` describes.

4. **It runs every check again** on the tagged commit: the build, `typecheck`, `lint`, `format`, `knip`, the patch, deploy-test, Durable Object, AI, agent-rules and vocabulary checks, and the tests.

5. **It publishes through npm's trusted publishing**, with no long-lived npm token. The publishing job runs in a `release` environment that a maintainer approves. Each package is published with `--provenance`: a signed statement, recorded by npm, of the source commit and the workflow that built it. A version with a hyphen (a prerelease) goes to the `next` dist-tag, so `npm install` does not pick it by default; any other goes to `latest`.

6. **It reads the provenance back.** After publishing, the workflow asks the registry for each version's provenance attestation, and fails if any version has none.

7. **It drafts a GitHub Release** with the release notes, the tarballs npm is serving — each checked against the digest npm published beside it — and a software bill of materials in CycloneDX 1.7 and SPDX 2.3, from `pnpm sbom --prod`. A maintainer publishes the draft.
:::

A dry run of the whole workflow can be started by hand, so a maintainer can rehearse a release without publishing anything.

## Verify what you installed

Because every version is published with provenance, you can check that what you installed was built from this repository by its release workflow:

- **On npm.** Each package's page on npmjs.com shows a provenance section, linking the source commit and the workflow run — for example [`upwind`](https://www.npmjs.com/package/upwind).
- **With npm itself.** In a project installed with npm, `npm audit signatures` verifies the registry signatures and provenance attestations of what is installed:

  ```sh
  npm audit signatures
  ```

- **Against the GitHub Release.** The release for a tag attaches the same tarballs and both SBOMs, so you can compare a tarball's digest, or audit the dependency closure, without installing anything.

## Try `main` before the release

You can run an unreleased feature against your own app before it ships, from a checkout of the repository. There is no package to install for it: nothing on `main` is on npm, and npm's only dist-tag for `upwind` is `latest`, at `0.4.0` — no prerelease is published. What follows is how the repository's own tooling runs a checkout against an app.

:::caution
This runs code that has not been released. Use it on a copy of your app or a branch, not on anything you deploy. A bundle a checkout writes may carry a bundle version that no host serves yet.
:::

:::steps
1. **Set up the repository** as [Contributing](/docs/resources/contributing) describes: Node.js 26 (the repository names `26.15.0`), and pnpm through Corepack.

   ```sh
   npm install -g corepack@latest
   corepack enable
   git clone https://github.com/arkorlab/upwind.git
   cd upwind
   pnpm install
   ```

2. **Build every package.** This writes each package's `dist`, including the CLI at `packages/upwind/dist/cli.js` and the adapter at `packages/adapter/dist/index.js`:

   ```sh
   pnpm build
   ```

3. **Let the environment name the adapter.** `upwind` names an adapter through `NEXT_ADAPTER_PATH`, and an `adapterPath` set in `next.config` outranks it. If your `next.config` names the installed `@stayingupwind/adapter`, let the variable win while you try `main`:

   ```ts title="next.config.ts"
   import { createRequire } from 'node:module';

   import type { NextConfig } from 'next';

   const config: NextConfig = {
     adapterPath:
       process.env.NEXT_ADAPTER_PATH ||
       createRequire(import.meta.url).resolve('@stayingupwind/adapter'),
   };

   export default config;
   ```

   The repository's [Rust example](/docs/resources/examples#next-rust) does the same, so it can be built against any adapter.

4. **Run the checkout's CLI in your app's directory**, with the checkout's adapter named:

   ```sh
   cd ~/my-app
   NEXT_ADAPTER_PATH=~/upwind/packages/adapter/dist/index.js node ~/upwind/packages/upwind/dist/cli.js dev
   ```

   The same works for `build`, and for the commands only `main` has, such as `preview`.
:::

What this does not give you: the SDK and auth your app imports are still the ones in its `node_modules`, so a new SDK entry point such as `@stayingupwind/sdk/workflow` will not resolve. The storage format the SDK reads has not changed since 0.4.0, so `db`, `kv()` and `blob()` keep working.

:::prompt{title="Run this app against Upwind's main branch" description="An agent builds a checkout of Upwind and runs this app's dev server and build with it, without changing the app's dependencies."}
I want to try this Next.js app against the unreleased `main` branch of Upwind (https://github.com/arkorlab/upwind), without changing the app's dependencies.

1. Clone https://github.com/arkorlab/upwind.git into a directory outside this project. It needs Node.js 26 (the repository names 26.15.0) and pnpm through Corepack: run `npm install -g corepack@latest` and `corepack enable` if `pnpm` is not available, then `pnpm install` and `pnpm build` in the checkout. Stop and tell me if the Node.js version on this machine is older than 24.10.
2. In this project's next.config, if `adapterPath` names `@stayingupwind/adapter` directly, change it to `process.env.NEXT_ADAPTER_PATH || <what it was>` so the environment can name a different adapter. Change nothing else in the project.
3. From this project's directory, run `NEXT_ADAPTER_PATH=<checkout>/packages/adapter/dist/index.js node <checkout>/packages/upwind/dist/cli.js dev`. Wait until `http://localhost:3000/__upwind/health` answers 200 (or the port the output names), fetch `/__upwind`, and request the home page. Then stop the server.
4. Run the build the same way, with `build` instead of `dev`, and confirm `.arkor/bundle.json` was written.

Do not install, upgrade or remove any of this project's packages, and do not commit anything. Report the version `/__upwind` showed, every line of output starting with `upwind:` or `@stayingupwind/adapter:`, whether each step worked, and the one change you made to next.config.
:::

## Report a problem with a release

If something in 0.4.0 does not work, or a feature this documentation describes does not behave as it says, [open an issue](https://github.com/arkorlab/upwind/issues/new). Say which version you installed, which Next.js, and what your app does. A build the project has never seen is the most useful thing you can send. Security problems go to `security@arkor.ai`, not to an issue — see [Contributing](/docs/resources/contributing#report-a-security-issue).

## Related

::::cards
:::card{title="Packages" href="/docs/reference/packages"}
Every package, what it is for, and which are published.
:::

:::card{title="CLI reference" href="/docs/reference/cli"}
Every command and flag, marked by release.
:::

:::card{title="Contributing" href="/docs/resources/contributing"}
Set up the repository, run the checks, send a change.
:::

:::card{title="Troubleshooting" href="/docs/resources/troubleshooting"}
What a message means and what to do about it.
:::
::::
