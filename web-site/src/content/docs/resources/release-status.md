---
title: Release status
description: What is in the npm release, Upwind 0.9.0, what changed from 0.8.0, what to check when you upgrade from an older one, how versions work, how a release is made and verified, and how to try `main` before the next one.
---

Upwind is developed in the open on `main`, and released to npm from it. This page tells you what `npm install` gives you today, what changed from the release before it, and how to tell which version a project has, so you can tell whether a page, a README section or an agent's suggestion applies to it.

Throughout this documentation, anything that is on `main` but not in the npm release is marked :badge[Next release]{tone="next"}: a whole page in its header and in the sidebar, one section at the end of its heading, one flag or option in a sentence beside it. What lands on `main` after 0.9.0 is marked that way until the release that ships it, and everything else this documentation describes is in 0.9.0.

## The current release

| Package                  | npm version | Published  |
| ------------------------ | ----------- | ---------- |
| `upwind`                 | `0.9.0`     | 2026-12-25 |
| `create-upwind`          | `0.9.0`     | 2026-12-25 |
| `@stayingupwind/adapter` | `0.9.0`     | 2026-12-25 |
| `@stayingupwind/runtime` | `0.9.0`     | 2026-12-25 |
| `@stayingupwind/core`    | `0.9.0`     | 2026-12-25 |
| `@stayingupwind/sdk`     | `0.9.0`     | 2026-12-25 |
| `@stayingupwind/auth`    | `0.9.0`     | 2026-12-25 |

Six more packages live in the repository and are **not published**: `@stayingupwind/cache`, `@stayingupwind/deploy`, `@stayingupwind/edge`, `@stayingupwind/host`, `@stayingupwind/local` and `@stayingupwind/telemetry`. Their manifests say `private`, and a release leaves them out until each is ready to be published for the first time. The `upwind` CLI bundles what it needs of them, so `upwind preview` and `upwind deploy` will not ask you to install them. See [Packages](/docs/reference/packages) for what each one does.

The version in the repository's `package.json` files reads `0.9.0`. It moves when a release is cut, not when a feature lands, so on `main` it does not tell you whether `main` is ahead of npm.

## Check what you have

Ask the CLI:

::pm{type="exec" cmd="upwind --version"}

It prints the bare version, `0.9.0`. A running dev server says the same in the `upwind` field of `/__upwind`, beside the Next.js version:

```console
$ curl -s localhost:3000/__upwind
{
  "upwind": "0.9.0",
  "next": "16.5.3",
  ...
}
```

`upwind --help` lists the commands your version has.

:::prompt{title="Check this project against Upwind's release status" description="An agent reads the installed versions and tells you what in the project, or in a plan, needs a newer Upwind than it has."}
This Next.js project uses Upwind. Find out which Upwind features it can use with what it has installed.

1. Read the installed versions of `upwind`, `@stayingupwind/adapter`, and, if present, `@stayingupwind/sdk` and `@stayingupwind/auth`, from their `package.json` under `node_modules` (not the ranges in the project's package.json). Also run `upwind --version` with this project's package manager (for example `pnpm exec upwind --version` or `npx upwind --version`).
2. Report whether these packages are all on the same version. If they are not, say which differ.
3. Compare the installed version with `npm view upwind version`. If it is older, read "What changed from 0.8.0" and "Upgrading from an earlier release" in https://upwind.surf/docs/resources/release-status.md, for every release after the installed one.
4. Search the project for what those releases added or changed: `package.json` scripts and CI steps that run `upwind`, the Node.js version the project asks for, imports from `@stayingupwind/*`, `next.config`, and `upwind.config.ts`, `upwind.jsonc` or `upwind.json`.
5. For each finding, say what it is, where it is, and which version of Upwind it needs, or has to change for.

Do not install, upgrade or remove anything, and do not change any file. Report the versions and the list of findings.
:::

## What changes after 0.9.0 :badge[Next release]{tone="next"}

What is on `main` and comes with the release after 0.9.0. Bundles and manifests gain fields, and the manifest of an app with `i18n` has a new schema version. Deployments made with an earlier release go on being served, and `upwind rollback` and `upwind destroy` know them.

### Read this before you upgrade past 0.9.0

- **`@stayingupwind/auth` needs a signing key of your own.** Outside development, signing in and reading a session fail with an error that says what to set where `AUTH_SECRET` is missing, empty or Better Auth's public default. Set it before you deploy; the build does not need it — [Authentication](/docs/storage/auth).
- **People signed in to a deployment sign in once more.** The session cookies of a deployment are now `Secure` and named `__Secure-…`.
- **`@stayingupwind/auth` needs `better-auth` 1.7.16 or later**, the first release with its fixes of November 3, 2026. The WebSocket entry of `@stayingupwind/sdk` needs `ws` 8.23.4 or later.
- **A path is matched as it is written.** A page answers its own path alone, and dynamic routes and a middleware's matchers are matched with case. A link in another case, or with escapes its path does not need, is a `404` where it is one under `next start`.
- **A `has` or `missing` value is matched whole**, as in Next.js: `value: 'beta'` does not hold for `beta-2`. Write `beta.*` where the start of a value is meant.
- **A file in `public/` whose own name starts with a dot is not served**, such as `public/.env`, as under `next start`. The build names the ones it finds — [Static files](/docs/concepts/build-output#staticfiles).
- **A project belongs to the package that deployed it last.** The names of two packages can come to one project name, as `@acme/web` and `@other/web` do. `upwind deploy`, `rollback` and `destroy` then stop before they change anything, unless the configuration sets `deploy.name` — [Deploy to Cloudflare](/docs/deploy/cloudflare).
- **On Node.js, images of an AVIF source need `sharp` 0.35.4 or later.** With an older one such an image is served as its source is, and the build names the version to install — [Deploy on Node.js](/docs/deploy/node).
- **A `--target=node` build refuses classes** registered through `UPWIND_DURABLE_OBJECTS` or `UPWIND_CLOUDFLARE_WORKFLOWS`, which that server cannot run.
- **A host updates before the apps on it.** Every Function has the compatibility flags `fetch_redirect_error` and `enable_request_signal`. A host with an older `@stayingupwind/core` refuses such a bundle. An older edge cannot read the manifest of an app with `i18n`, and then serves none of its files under `/_next/static/`. A host that runs `workerd` itself needs 1.20261201.1 or later — [Other hosts](/docs/deploy/other-hosts).

### Also after 0.9.0

| Area                | What changes                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| ------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Routing             | A redirect of `next.config` is answered before the middleware runs, and only for the path the client asked for. A rewrite reaches a page or a file with or without a slash at its end. App Router pages and Route Handlers answer beside `i18n`, and a visitor of the root is sent to their locale before anything else is asked. `/404` and `/500` answer with their own status, and a prerendered App Router page answers `405` to a `POST` that is no Server Action. `experimental.caseSensitiveRoutes` is honoured. What the edge fetches from your own zone goes through the zone's Workers and security — [Requests](/docs/concepts/requests#basepath-trailingslash-and-i18n) |
| Headers             | Every header of a `headers()` rule goes out on a page opened in a browser too. After a rewrite, a page carries the headers for the path asked for alone. A file you compressed yourself is sent with the `Content-Encoding` its rule names. A header value outside ASCII arrives as the app wrote it                                                                                                                                                                                                                                                                                                                                                                                |
| `deploy.cspNonce`   | Every page Next.js renders carries the nonce: pages rendered for the request, the 404 and the 500 page, Pages Router pages and a page a rewrite leads to — [Deploy to Cloudflare](/docs/deploy/cloudflare)                                                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| The visitor         | `x-forwarded-for` holds the visitor's address under `upwind dev`, `upwind preview` and on Node.js too, and `x-forwarded-proto` says `http` for one who came over plain HTTP — [The visitor's address](/docs/concepts/requests#the-visitors-address)                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| Partial Prefetching | Clients that leave while a page is being rendered no longer make the next ones slower                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| Caching             | Pages with long tags, such as a path in Japanese, are cached and invalidated like any other. A profile without `expire` goes on serving stale. A deployment's cache takes 250,000 entries and 100 GiB, and a full one makes room instead of refusing — [Caching](/docs/concepts/caching)                                                                                                                                                                                                                                                                                                                                                                                            |
| Images              | An absolute URL of your own site is optimized where `remotePatterns` allows its host. Remote sources are asked for with the headers `next start` sends, `s-maxage` is read, and an animated PNG keeps its animation                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| Node.js server      | An invalidated page is not served again for up to 10 seconds. More than 256 requests at a time are served, a route may take longer than 30 seconds to its first byte, and response headers may exceed 16 KiB. A clean stop exits `0` — [Deploy on Node.js](/docs/deploy/node)                                                                                                                                                                                                                                                                                                                                                                                                       |
| Functions           | `fetch(url, { redirect: 'error' })` works. `request.signal` aborts when the client leaves before the answer. A `205` is sent, and `formData()` gives an empty `File` for a file input left empty. Packages that carry WebAssembly in their own code, such as shiki, work as they are, and more of Node.js's built-in modules load. What packages write with `util.debuglog` stays out of the logs until `NODE_DEBUG` names them — [Runtimes](/docs/develop/runtimes)                                                                                                                                                                                                                |
| Databases           | The clients of MySQL, MongoDB and Redis, `postgres` 4 and Prisma 7 work at module scope: each request has connections of its own. `postgres` 4 also connects with encryption — [PostgreSQL, MySQL, MongoDB and Redis](/docs/storage/external-databases)                                                                                                                                                                                                                                                                                                                                                                                                                             |
| Stores you have     | `deploy.bindings` takes a KV namespace, an R2 bucket or a D1 database that is already on your account, with its data, and `@stayingupwind/sdk` finds it by name — [Stores you already have](/docs/deploy/cloudflare#stores-you-already-have)                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| Clients of services | `nodemailer`, `axios`, `got` and the clients of Stripe, OpenAI, Google and AWS run as on Node.js, over `node:http` and `node:tls` — [Runtimes](/docs/develop/runtimes#what-the-runtime-provides)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| Auth                | It works under `basePath`, with `trailingSlash` and with `cacheComponents`. The route answers `PUT`, `PATCH` and `DELETE`, and `github: {}` declares a provider                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| Workflows           | The Workflow SDK 5.12 and later, `workflows.experimentalRoutePrefix` and `next build --webpack` work — [Workflows](/docs/storage/workflows)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| Rust, Go, Python    | A panic in a Rust route, or `sys.exit()` in a Python Function, fails its own request alone. A Go Proxy judges conditions on `User-Agent` and `Accept`. Python 3.15 works, and an upload that breaks off is never taken for a whole one                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| Building            | A `deploymentId` of your own does not fail the build, a Pages Router app may use a native addon, and a refusal names the file, line or package it is about. On Vercel, `upwind build` runs on Node.js 22 too                                                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| Deploying           | A deploy and a rollback read all of a project's deployments, and a deploy sends again what a broken connection cuts off. A cron step over one value, `0/5`, runs every 5 minutes, and a job that answers 400 or more is a failed cron event                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| `upwind preview`    | `--check` judges projects with `i18n` or conditional header rules, and fails a redirect that leads round for ever — [Preview](/docs/deploy/preview)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |

## What changed from 0.8.0

0.9.0 follows 0.8.1, a patch release, and this section covers both. 0.9.0 keeps 0.8.0's bundle versions and manifest schema versions. Upgrade every Upwind package together, as [Versioning](#versioning) says, and build again. [Every change since 0.8.0](https://github.com/arkorlab/upwind/compare/v0.8.0...v0.9.0) is on GitHub.

### Read this before you upgrade to 0.9.0

- **`upwind` stops on a Node.js older than 24.10.** From 0.8.1, it names the Node.js it needs before it reads the project, and gives the same run with a Node.js npx brings for it. From 0.9.0, the adapter too names the Node.js it needs, under a plain `next build`. A Vercel project on Node.js 22 needs `"engines": { "node": "24.x" }` in `package.json` — [Node.js is too old](/docs/resources/troubleshooting#nodejs-is-too-old).
- **`upwind inspect` and `upwind preview --check` fail where they used to pass.** From 0.9.0, `inspect` exits `1` when an answer is a 5xx or a page that did not finish, and `--check` fails on a Route Handler that Workers cannot load. A script that reads either exit code sees it — [`upwind inspect`](/docs/reference/cli#upwind-inspect), [Check a build](/docs/deploy/preview#check-a-build).
- **Scripts that read `upwind migrate --json`.** From 0.8.1, the `next` list of a migration that worked ends with `upwind preview --check`, and `upwind deploy --dry-run` is under `deployPlan.command`, since that command can read your Cloudflare credentials — [`upwind migrate`](/docs/reference/cli#upwind-migrate).
- **A Next.js version it cannot tell stops `upwind migrate`.** From 0.8.1 it reads the version from the lockfile before an install. Where it finds none it stops with `next-unknown` and changes nothing, and `blockers` lists every reason it stopped.

### Also in 0.8.1 and 0.9.0

| Area                     | What changed                                                                                                                                                                                                                                                                                                                                                 |
| ------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `upwind try`             | New in 0.9.0. `npx upwind@latest try` sets Upwind up on a temporary copy of your app, builds it, asks what the build lists, and says whether it works. It leaves the app as it is and needs no account — [Try it on a copy first](/docs/get-started/existing-app#try-it-on-a-copy-first)                                                                     |
| Coding agents            | From 0.9.0, the `upwind` package carries the Agent Skill of its own version — [The Agent Skill](/docs/get-started/agents#the-agent-skill)                                                                                                                                                                                                                    |
| Building                 | From 0.9.0, Upwind's own part of `next build` takes about a third less time on a small app, and up to 64% less on a larger one ([measurements](https://github.com/arkorlab/upwind/pull/857)). Both releases recognize more ways to load a native file                                                                                                        |
| `upwind preview --check` | From 0.8.1 it asks as one visitor, up to eight pages or files at a time. From 0.9.0 it names the pages and handlers it did not ask, as `notAsked` in `--json`, and stops after a failed build rather than report on the build before it — [Check a build](/docs/deploy/preview#check-a-build)                                                                |
| `upwind preview`         | From 0.9.0, a Function can open TCP connections in a preview, so a driver reaches a database of your own. `upwind dev`, `preview`, `start` and `try` stop once the `npx` or `pnpm exec` that started them is gone, except on Windows                                                                                                                         |
| `upwind inspect`         | From 0.8.1 the navigation arrives with `sec-fetch-mode: navigate`, so a page served from its stored shell is reported as `shell`. From 0.9.0 each answer in `--json` has an `outcome`                                                                                                                                                                        |
| `upwind migrate`         | From 0.8.1 it finds the apps of a workspace up to four levels down, and the `adapterPath` line it adds names the adapter only while `VERCEL` is unset. From 0.9.0 it adds the line to an empty `{}`, names the scripts that still run OpenNext, and says how to give a cron route its `CRON_SECRET`                                                          |
| Deploying                | From 0.8.1, a first deploy reads, uploads and seeds the cache again while new Workers and stores become available, and from 0.9.0 it gives a new cache up to two minutes to answer. From 0.9.0, a build's files are stored eight at a time                                                                                                                   |
| Rendering                | 0.8.1 fixes a 500 on paths that were not prerendered at build time: Cache Components pages on Next.js 16.2, and some Route Handlers on 16.5 and later. It also has requests wait for an asynchronous `register` in `instrumentation.ts` on 16.2. 0.9.0 fixes a 500 on a Cache Components page asked for by its own route pattern, such as `/products/[slug]` |
| Caching                  | From 0.8.1, after `revalidateTag(tag, { expire: -1 })` the edge that learned of it no longer serves one more stale answer                                                                                                                                                                                                                                    |
| Cookies                  | From 0.9.0, a route's own cookies go out after the middleware's, as Next.js sends them. Where both set a cookie of the same name, the browser keeps the route's                                                                                                                                                                                              |
| Static files             | From 0.8.1, a request for `/icon@2x.png` finds `public/icon@2x.png` where the browser leaves the `@` unescaped                                                                                                                                                                                                                                               |
| Databases                | From 0.9.0, an app that uses postgres.js 4.2 or later builds — [PostgreSQL](/docs/storage/external-databases#postgresql)                                                                                                                                                                                                                                     |
| Auth                     | From 0.9.0, an `auth.ts` that belongs to another library, such as Auth.js, is left alone — [Auth](/docs/reference/auth)                                                                                                                                                                                                                                      |
| Configuration            | From 0.9.0, the build warns when `upwind.json` has no `crons` key and `vercel.json` has cron jobs — [Configuration](/docs/reference/configuration)                                                                                                                                                                                                           |
| Telemetry                | From 0.8.1, `upwind migrate` and `upwind inspect` report what they did, and so does `upwind try`, in counts and fixed words. [`docs/telemetry.md`](https://github.com/arkorlab/upwind/blob/main/docs/telemetry.md) lists every value                                                                                                                         |

## Upgrading from an earlier release

Upgrade every Upwind package together, as [Versioning](#versioning) says, and build again. Read the part for the version you have, and every part above it. The [release notes](https://github.com/arkorlab/upwind/releases) have each release's whole list of changes.

### From 0.7.0

- **Without `CLOUDFLARE_API_TOKEN`, a command can reach your account.** `upwind deploy`, `deployments`, `rollback` and `destroy` use a login of `cf` or Wrangler where they find one, and say so. `upwind deploy --dry-run` reads the account with it too, and changes nothing. A token that is set comes first — [Use a cf or Wrangler login](/docs/deploy/cloudflare#use-a-cf-or-wrangler-login).
- **`deploy.bindings` fails a `--target=node` build.** It was ignored, and the code that read a binding found nothing at run time — [Deploy on Node.js](/docs/deploy/node).
- **A package imported by two paths can fail the build.** One the build leaves out of the server chunks cannot be imported both as `pkg/core` and as `pkg/core/deep`, because `workerd` cannot serve the result. The build names the two modules — [Troubleshooting](/docs/resources/troubleshooting#other-build-errors).

### From 0.6.0

- **`upwind` and `create-upwind` send anonymous usage data.** It is which commands run, how long they take, whether they succeed, and on what kind of machine and project; never your code, or anything that names you or your project. The first run that would send any says so. Turn it off with `upwind telemetry disable`, `UPWIND_TELEMETRY_DISABLED=1` or `DO_NOT_TRACK=1` — [`upwind telemetry`](/docs/reference/cli#upwind-telemetry).
- **A `distDir` that is `public/`, or inside it, fails the build.** Everything in `public/` is served, so with a Next.js before 16.5.2, an earlier release published the build's server code and keys with it. If you deployed such a build, treat those keys as public: move `distDir` out of `public/`, delete the old build there, do not carry its `cache` directory over, change `NEXT_SERVER_ACTIONS_ENCRYPTION_KEY` if you set it, build again, and remove the old deployment.
- **`"use cache: remote"` serves a stale entry until its `expire`.** On Next.js 16.4 and later, the first request after `revalidate` gets the stored value at once, and the function runs behind the response — [`"use cache"`](/docs/concepts/caching#use-cache).

### From 0.5.0

- **An external rewrite sends the target's own headers where your app and the target both name one**, as `next start` does. If a rewritten page relied on your app's `Content-Security-Policy` or `X-Frame-Options`, fetch the target in a Route Handler and set the headers there — [Headers on an external rewrite](/docs/concepts/requests#headers-on-an-external-rewrite).

### From 0.4.0

- **`upwind dev` listens on `127.0.0.1`.** It listened on every interface. Pass `--hostname` to reach it from another machine — [The dev server](/docs/develop/dev-server).
- **Take the two workarounds out.** 0.4.0 could not build Next.js 16.5, so `next` may be pinned to a 16.4 release: give it a range again, such as `^16.5.3`. Its `upwind dev` could stop right after the banner, so the `dev` script may be `node --import @stayingupwind/adapter node_modules/upwind/dist/cli.js dev`, or `NODE_OPTIONS` may name the adapter: set the script back to `upwind dev`, and drop the variable.

## Versioning

**Every package carries the same version.** The version of every published package moves in lockstep, in one pull request, and is released from one tag. There is one Upwind release, and each package is that release's copy.

**Install them from the same release.** The packages speak to each other through formats that change between releases — the deployment bundle, the storage `upwind dev` publishes for the SDK, the runtime cache's contracts — and a mismatch is not always caught at build time. Where it is, the message says so:

- The SDK refuses storage published by a different release:

  ```text nocopy
  @stayingupwind/sdk reads version 1 of a project's published storage, and this run published version 2 — the usual reason is `upwind` and `@stayingupwind/sdk` from different releases, so install both from the same one
  ```

- `upwind build` warns when the adapter is not its own version, because the runtime cache it names is built for its own:

  ```text nocopy
  upwind: @stayingupwind/adapter 0.8.1 is installed, and this is upwind 0.9.0, so the Functions are built without the runtime cache's host — install the same version of both
  ```

`create-upwind` writes `upwind` and `@stayingupwind/adapter` with caret ranges of its own version, `^0.9.0`. Before 1.0, npm reads `^0.9.0` as `>=0.9.0 <0.10.0`, so an install never moves a project to the next minor version on its own; you upgrade on purpose. When you do, upgrade every `upwind` and `@stayingupwind/*` package in the project together:

::pm{type="install" pkg="upwind@latest @stayingupwind/adapter@latest" dev}

Add `@stayingupwind/sdk@latest` and `@stayingupwind/auth@latest` to the same command if the project uses them.

### Before 1.0

Until 1.0, a minor release may change how something works, and the bundle in `.arkor/` changes shape with it. You decide when to take one, since npm keeps a project on its minor version:

- **Read what changed first.** This page and the [release notes](https://github.com/arkorlab/upwind/releases) open with what to check before you upgrade.
- **Upgrade every Upwind package together, and build again.** A build is served by the release that wrote it.
- **Try it before it is live.** `upwind preview --check` serves the new build on your machine, and `upwind rollback` puts the earlier deployment back.

## How a release is made

Releases are made by maintainers, and every step is in the repository: [`CONTRIBUTING.md`](https://github.com/arkorlab/upwind/blob/main/CONTRIBUTING.md) describes it, and [`.github/workflows/publish.yaml`](https://github.com/arkorlab/upwind/blob/main/.github/workflows/publish.yaml) does it.

:::steps
1. **The version is bumped in a pull request.** Every package moves to the new version together, and the change is reviewed and merged to `main` like any other. A tag is never where a change is made.

2. **A maintainer pushes a signed tag** named `v` and the version, from `main`:

   ```sh
   git -c gpg.format=openpgp tag -s v0.9.0 -m v0.9.0
   git push origin v0.9.0
   ```

3. **The workflow verifies the tag.** It checks the signature against the [OpenPGP keys](https://github.com/arkorlab/upwind/blob/main/.github/release-signers.asc) approved on `main`. The tag must point to a commit on `main` and name the version every package carries. The workflow also refuses a tag whose packages include a name npm has never seen, because publishing a new name needs a one-time procedure that `CONTRIBUTING.md` describes, and a tag that already has a GitHub Release, published or a draft.

4. **It runs every check a pull request has to pass** on the tagged commit, by the same workflow, [`.github/workflows/ci.yaml`](https://github.com/arkorlab/upwind/blob/main/.github/workflows/ci.yaml). Only `pnpm audit` is held to less there: advisories rated high or worse stop a release.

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

You can run an unreleased feature against your own app before it ships, from a checkout of the repository. There is no package to install for it: what lands on `main` after a release reaches npm only with the next one, and npm's only dist-tag for `upwind` is `latest` — no prerelease is published. What follows is how the repository's own tooling runs a checkout against an app.

:::caution
This runs code that has not been released. Use it on a copy of your app or a branch, not on anything you deploy. A bundle a checkout writes may carry a bundle version that no host serves yet.
:::

:::steps
1. **Set up the repository** as [Contributing](/docs/resources/contributing) describes: Node.js 26 (the repository names `26.15.1`), and pnpm through Corepack.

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

   The same works for `build`, `preview` and the other commands.
:::

What this does not give you: the SDK and auth your app imports are still the ones in its `node_modules`, so a new SDK entry point such as `@stayingupwind/sdk/workflow` will not resolve. `db`, `kv()` and `blob()` keep working: the storage format has not changed.

:::prompt{title="Run this app against Upwind's main branch" description="An agent builds a checkout of Upwind and runs this app's dev server and build with it, without changing the app's dependencies."}
I want to try this Next.js app against the unreleased `main` branch of Upwind (https://github.com/arkorlab/upwind), without changing the app's dependencies.

1. Clone https://github.com/arkorlab/upwind.git into a directory outside this project. It needs Node.js 26 (the repository names 26.15.1) and pnpm through Corepack: run `npm install -g corepack@latest` and `corepack enable` if `pnpm` is not available, then `pnpm install` and `pnpm build` in the checkout. Stop and tell me if the Node.js version on this machine is older than 24.10.
2. In this project's next.config, if `adapterPath` names `@stayingupwind/adapter` directly, change it to `process.env.NEXT_ADAPTER_PATH || <what it was>` so the environment can name a different adapter. Change nothing else in the project.
3. From this project's directory, run `NEXT_ADAPTER_PATH=<checkout>/packages/adapter/dist/index.js node <checkout>/packages/upwind/dist/cli.js dev`. Wait until `http://localhost:3000/__upwind/health` answers 200 (or the port the output names), fetch `/__upwind`, and request the home page. Then stop the server.
4. Run the build the same way, with `build` instead of `dev`, and confirm `.arkor/bundle.json` was written.

Do not install, upgrade or remove any of this project's packages, and do not commit anything. Report the version `/__upwind` showed, every line of output starting with `upwind:` or `@stayingupwind/adapter:`, whether each step worked, and the one change you made to next.config.
:::

## Report a problem with a release

If something in a release does not work, or a feature this documentation describes does not behave as it says, [open an issue](https://github.com/arkorlab/upwind/issues/new). Say which version you installed, which Next.js, and what your app does. A build the project has never seen is the most useful thing you can send. Report security problems as [`SECURITY.md`](https://github.com/arkorlab/upwind/blob/main/SECURITY.md) describes, not in an issue.

## Related

::::cards
:::card{title="Packages" href="/docs/reference/packages"}
Every package, what it is for, and which are published.
:::

:::card{title="CLI reference" href="/docs/reference/cli"}
Every command and flag.
:::

:::card{title="Contributing" href="/docs/resources/contributing"}
Set up the repository, run the checks, send a change.
:::

:::card{title="Troubleshooting" href="/docs/resources/troubleshooting"}
What a message means and what to do about it.
:::
::::
