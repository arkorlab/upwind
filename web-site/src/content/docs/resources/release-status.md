---
title: Release status
description: What is in the npm release, Upwind 0.8.0, what changed from 0.7.0, 0.6.0 and 0.5.0, what changed from 0.4.0 area by area, how versions work before 1.0, how a release is made and verified, and how to try `main` before the next one.
---

Upwind is developed in the open on `main`, and released to npm from it. This page tells you what `npm install` gives you today, what changed from the release before it, and how to tell which version a project has, so you can tell whether a page, a README section or an agent's suggestion applies to it.

Throughout this documentation, anything that is on `main` but not in the npm release is marked :badge[Next release]{tone="next"}: a whole page in its header and in the sidebar, one section at the end of its heading, one flag or option in a sentence beside it. What lands on `main` after 0.8.0 is marked that way until the release that ships it, and everything else this documentation describes is in 0.8.0.

## The current release

| Package                  | npm version | Published  |
| ------------------------ | ----------- | ---------- |
| `upwind`                 | `0.8.0`     | 2026-12-24 |
| `create-upwind`          | `0.8.0`     | 2026-12-24 |
| `@stayingupwind/adapter` | `0.8.0`     | 2026-12-24 |
| `@stayingupwind/runtime` | `0.8.0`     | 2026-12-24 |
| `@stayingupwind/core`    | `0.8.0`     | 2026-12-24 |
| `@stayingupwind/sdk`     | `0.8.0`     | 2026-12-24 |
| `@stayingupwind/auth`    | `0.8.0`     | 2026-12-24 |

Six more packages live in the repository and are **not published**: `@stayingupwind/cache`, `@stayingupwind/deploy`, `@stayingupwind/edge`, `@stayingupwind/host`, `@stayingupwind/local` and `@stayingupwind/telemetry`. Their manifests say `private`, and a release leaves them out until each is ready to be published for the first time. The `upwind` CLI bundles what it needs of them, so `upwind preview` and `upwind deploy` will not ask you to install them. See [Packages](/docs/reference/packages) for what each one does.

The version in the repository's `package.json` files reads `0.8.0`. It moves when a release is cut, not when a feature lands, so on `main` it does not tell you whether `main` is ahead of npm.

## Check what you have

Ask the CLI:

::pm{type="exec" cmd="upwind --version"}

It prints the bare version, `0.8.0`. A running dev server says the same in the `upwind` field of `/__upwind`, beside the Next.js version:

```console
$ curl -s localhost:3000/__upwind
{
  "upwind": "0.8.0",
  "next": "16.5.3",
  ...
}
```

`upwind --help` lists the commands your version has: eleven on 0.7.0 and 0.8.0, eight on 0.5.0 and 0.6.0, and on 0.4.0 only two, `upwind dev [directory]` and `upwind build [directory]`.

:::prompt{title="Check this project against Upwind's release status" description="An agent reads the installed versions and tells you what in the project, or in a plan, needs a newer Upwind than it has."}
This Next.js project uses Upwind. Find out which Upwind features it can use with what it has installed.

1. Read the installed versions of `upwind`, `@stayingupwind/adapter`, and, if present, `@stayingupwind/sdk` and `@stayingupwind/auth`, from their `package.json` under `node_modules` (not the ranges in the project's package.json). Also run `upwind --version` with this project's package manager (for example `pnpm exec upwind --version` or `npx upwind --version`).
2. Report whether these packages are all on the same version. If they are not, say which differ.
3. If the installed version is older than 0.5.0, search the project for anything that needs 0.5.0: scripts in package.json that run `upwind preview`, `upwind deploy`, `upwind deployments`, `upwind rollback`, `upwind destroy`, `upwind start` or `upwind build --target=node`; imports of `@stayingupwind/sdk/workflow`, `/service`, `/logs`, `/errors` or `/websocket`, or of `upwind/websocket-dev` or `@stayingupwind/adapter/project-config`; a `deploy` section in `upwind.config.ts`, `upwind.jsonc` or `upwind.json`; `app/**/route.rs`, `app/**/route.go` or `proxy.go` files.
   If it is older than 0.6.0, also search for what 0.6.0 added: an import of `setErrorFilter` from `@stayingupwind/sdk/errors`, or `captureException` called with a second argument or from server code. And look for rewrites to another origin, in `next.config`, `proxy.ts` or `middleware.ts`: from 0.6.0 such a page keeps the target's own headers where the app names the same ones, so say which rewritten pages rely on the app's own `Content-Security-Policy` or `X-Frame-Options`.
   If it is older than 0.7.0, also search for what 0.7.0 added: scripts or CI steps that run `upwind migrate`, `upwind init`, `upwind inspect` or `upwind telemetry`, or pass `--json` to any `upwind` command; `deploy.bindings`, an entry of `deploy.checks` written as an object, or `documentRewriteHints` in `upwind.config.ts`, `upwind.jsonc` or `upwind.json`. And check two things that change on 0.7.0: whether `distDir` in `next.config` is `public` or inside it, which 0.7.0 refuses to build, and whether the installed `next` is older than 16.5.2, which 0.7.0 warns about.
   If it is older than 0.8.0, also search for what 0.8.0 added or changed: a TypeScript import from `@stayingupwind/adapter`, such as `import type { UpwindConfig }`, which has no declarations before it; `CLOUDFLARE_AUTH_PROFILE`, or a deploy script that sets no `CLOUDFLARE_API_TOKEN` and relies on a `cf` or Wrangler login; and `deploy.bindings` in a project built with `upwind build --target=node`, which 0.8.0 refuses.
4. For each finding, say what it is, where it is, and whether it needs Upwind 0.5.0, 0.6.0, 0.7.0 or 0.8.0.

Do not install, upgrade or remove anything, and do not change any file. Report the versions and the list of findings.
:::

## What changes after 0.8.1 :badge[Next release]{tone="next"}

What is on `main` and comes with the release after 0.8.1. Bundles and manifests gain fields. Deployments made with an earlier release go on being served, and `upwind rollback` and `upwind destroy` know them.

### Read this before you upgrade past 0.8.1

- **`@stayingupwind/auth` needs a signing key of your own.** Outside development, signing in and reading a session fail with an error that says what to set where `AUTH_SECRET` is missing, empty or Better Auth's public default. Set it before you deploy; the build does not need it — [Authentication](/docs/storage/auth).
- **People signed in to a deployment sign in once more.** The session cookies of a deployment are now `Secure` and named `__Secure-…`.
- **`@stayingupwind/auth` needs `better-auth` 1.7.16 or later**, the first release with its fixes of November 3, 2026.
- **A path is matched as it is written.** A page answers its own path alone, and dynamic routes and a middleware's matchers are matched with case. A link in another case, or with escapes its path does not need, is a `404` where it is one under `next start`.
- **A `has` or `missing` value is matched whole**, as in Next.js: `value: 'beta'` does not hold for `beta-2`. Write `beta.*` where the start of a value is meant.
- **On Node.js, images of an AVIF source need `sharp` 0.35.4 or later.** With an older one such an image is served as its source is, and the build names the version to install — [Deploy on Node.js](/docs/deploy/node).
- **A `--target=node` build refuses classes** registered through `UPWIND_DURABLE_OBJECTS` or `UPWIND_CLOUDFLARE_WORKFLOWS`, which that server cannot run.
- **A host updates before the apps on it.** Every Function has the compatibility flags `fetch_redirect_error` and `enable_request_signal`. A host with an older `@stayingupwind/core` refuses such a bundle, and one that runs `workerd` itself needs 1.20261201.1 or later — [Other hosts](/docs/deploy/other-hosts).

### Also after 0.8.1

| Area                | What changes                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| ------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Routing             | A redirect of `next.config` is answered before the middleware runs, and only for the path the client asked for. A rewrite reaches a page or a file with or without a slash at its end. App Router pages and Route Handlers answer beside `i18n`, and a visitor of the root is sent to their locale before anything else is asked. `/404` and `/500` answer with their own status, and a prerendered App Router page answers `405` to a `POST` that is no Server Action. `experimental.caseSensitiveRoutes` is honoured — [Requests](/docs/concepts/requests#basepath-trailingslash-and-i18n) |
| Headers             | Every header of a `headers()` rule goes out on a page opened in a browser too. After a rewrite, a page carries the headers for the path asked for alone. A file you compressed yourself is sent with the `Content-Encoding` its rule names. A header value outside ASCII arrives as the app wrote it                                                                                                                                                                                                                                                                                         |
| `deploy.cspNonce`   | Every page Next.js renders carries the nonce: pages rendered for the request, the 404 and the 500 page, Pages Router pages and a page a rewrite leads to — [Deploy to Cloudflare](/docs/deploy/cloudflare)                                                                                                                                                                                                                                                                                                                                                                                   |
| The visitor         | `x-forwarded-for` holds the visitor's address under `upwind dev`, `upwind preview` and on Node.js too, and `x-forwarded-proto` says `http` for one who came over plain HTTP — [The visitor's address](/docs/concepts/requests#the-visitors-address)                                                                                                                                                                                                                                                                                                                                          |
| Partial Prefetching | Clients that leave while a page is being rendered no longer make the next ones slower                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| Caching             | Pages with long tags, such as a path in Japanese, are cached and invalidated like any other. A profile without `expire` goes on serving stale. A deployment's cache takes 250,000 entries and 100 GiB — [Caching](/docs/concepts/caching)                                                                                                                                                                                                                                                                                                                                                    |
| Images              | An absolute URL of your own site is optimized where `remotePatterns` allows its host. Remote sources are asked for with the headers `next start` sends, `s-maxage` is read, and an animated PNG keeps its animation                                                                                                                                                                                                                                                                                                                                                                          |
| Node.js server      | An invalidated page is not served again for up to 10 seconds. More than 256 requests at a time are served, a route may take longer than 30 seconds to its first byte, and response headers may exceed 16 KiB. A clean stop exits `0` — [Deploy on Node.js](/docs/deploy/node)                                                                                                                                                                                                                                                                                                                |
| Functions           | `fetch(url, { redirect: 'error' })` works. `request.signal` aborts when the client leaves before the answer. A `205` is sent, and `formData()` gives an empty `File` for a file input left empty                                                                                                                                                                                                                                                                                                                                                                                             |
| Auth                | It works under `basePath`, with `trailingSlash` and with `cacheComponents`. The route answers `PUT`, `PATCH` and `DELETE`, and `github: {}` declares a provider                                                                                                                                                                                                                                                                                                                                                                                                                              |
| Workflows           | The Workflow SDK 5.12 and later, `workflows.experimentalRoutePrefix` and `next build --webpack` work — [Workflows](/docs/storage/workflows)                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| Rust, Go, Python    | A panic in a Rust route, or `sys.exit()` in a Python Function, fails its own request alone. A Go Proxy judges conditions on `User-Agent` and `Accept`. Python 3.15 works, and an upload that breaks off is never taken for a whole one                                                                                                                                                                                                                                                                                                                                                       |
| Building            | A `deploymentId` of your own does not fail the build, `postgres` 4.2 and later builds, a Pages Router app may use a native addon, and a refusal names the file, line or package it is about                                                                                                                                                                                                                                                                                                                                                                                                  |
| Deploying           | A deploy and a rollback read all of a project's deployments. A cron step over one value, `0/5`, runs every 5 minutes, and a job that answers 400 or more is a failed cron event                                                                                                                                                                                                                                                                                                                                                                                                              |
| `upwind preview`    | The app may open TCP connections. `--check` judges projects with `i18n` or conditional header rules, and fails a redirect that leads round for ever — [Preview](/docs/deploy/preview)                                                                                                                                                                                                                                                                                                                                                                                                        |

## What changed from 0.7.0

0.8.0 keeps 0.7.0's bundle versions and manifest schema versions. Upgrade every Upwind package together, as [Versioning](#versioning) says, and build again. [Every change since 0.7.0](https://github.com/arkorlab/upwind/compare/v0.7.0...v0.8.0) is on GitHub.

### Read this before you upgrade to 0.8.0

- **Without `CLOUDFLARE_API_TOKEN`, a command can now reach your account.** `upwind deploy`, `deployments`, `rollback` and `destroy` use a login of `cf` or Wrangler where they find one, and say so. Up to 0.7.0 they stopped. `upwind deploy --dry-run` reads the account with it too, and changes nothing. A token that is set still comes first — [Use a cf or Wrangler login](/docs/deploy/cloudflare#use-a-cf-or-wrangler-login).
- **`deploy.bindings` fails a `--target=node` build.** It was ignored, and the code that read a binding found nothing at run time — [Deploy on Node.js](/docs/deploy/node).
- **Some packages imported by two paths now fail the build.** A package the build leaves out of the server chunks cannot be imported both as `pkg/core` and as `pkg/core/deep`, because `workerd` cannot serve the result. The build names the two modules — [Troubleshooting](/docs/resources/troubleshooting).

### Also in 0.8.0

| Area             | What changed                                                                                                                                                                                                                                                                                |
| ---------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Building         | Upwind's own part of `next build` does less work: it parses only the modules that could load a native file, and keeps two of its answers in `.next/cache/upwind` between builds. The [pull request](https://github.com/arkorlab/upwind/pull/801) has measurements, taken before the release |
| Deploying        | The five Workers that every deployment shares are uploaded minified, with their names kept: 1.51 MB in place of 2.75 MB. `upwind deploy --dry-run` previews [Durable Objects of your own](/docs/storage/durable-objects#where-they-run); a deploy still refuses them                        |
| Types            | `@stayingupwind/adapter` declares its main entry, so `satisfies UpwindConfig` checks `upwind.config.ts` — [Check the file with TypeScript](/docs/develop/configuration#check-the-file-with-typescript)                                                                                      |
| Caching          | After `revalidateTag(tag, 'max')`, the edge that served the request starts the regeneration on the next request for the page. Up to 0.7.0 it could take about two seconds to hear of the invalidation                                                                                       |
| Static files     | 34 more extensions are served with their own type, `.csv`, `.md`, `.vtt` and `.zip` among them — [Blobs](/docs/concepts/build-output#blobs)                                                                                                                                                 |
| Packages         | An app that imports a package both whole and by a subpath, such as `shiki` and `shiki/core`, no longer fails each server-rendered request on Cloudflare. A package left to the runtime as an ES module may import `node:process` — [Runtimes](/docs/develop/runtimes)                       |
| `upwind migrate` | Reads `pnpm-workspace.yaml` as pnpm does, and says so when the file cannot be read                                                                                                                                                                                                          |
| `upwind dev`     | A changed lockfile rebuilds local Workflows and Durable Objects in a pnpm workspace whose root has no `package.json` too                                                                                                                                                                    |
| `upwind preview` | Holds a request that arrives before the build is deployed. It answered such a request with 404                                                                                                                                                                                              |
| `create-upwind`  | Ctrl-C at the question cancels, and writes nothing — [create-upwind](/docs/reference/create-upwind)                                                                                                                                                                                         |
| Windows          | The two faults that stopped a build on 0.7.0 are fixed — [Does it work on Windows?](/docs/resources/common-questions#does-it-work-on-windows)                                                                                                                                               |
| For hosts        | A Function tells the edge what a request invalidated with a window, in `x-arkor-windowed-tags` and `x-arkor-windowed-revision`. An edge that does not know them behaves as before — [Protocol](/docs/reference/protocol)                                                                    |

## What changed from 0.6.0

0.7.0 keeps 0.6.0's bundle versions and manifest schema versions. Upgrade every Upwind package together, as [Versioning](#versioning) says, and build again. The [release notes](https://github.com/arkorlab/upwind/releases/tag/v0.7.0) list every pull request.

### Read this before you upgrade to 0.7.0

- **`upwind` and `create-upwind` send anonymous usage data, on by default.** It is which commands run, how long they take, whether they succeed, and on what kind of machine and project; never your code, or anything that names you or your project. The first run that would send any says so. Turn it off with `upwind telemetry disable`, `UPWIND_TELEMETRY_DISABLED=1` or `DO_NOT_TRACK=1` — [`upwind telemetry`](/docs/reference/cli#upwind-telemetry).
- **A `distDir` that is `public/`, or inside it, fails the build.** Everything in `public/` is served, so with a Next.js before 16.5.2, an earlier release published the build's server code and keys with it. If you deployed such a build, treat those keys as public: move `distDir` out of `public/`, delete the old build there, do not carry its `cache` directory over, change `NEXT_SERVER_ACTIONS_ENCRYPTION_KEY` if you set it, build again, and remove the old deployment.
- **A Next.js older than 16.5.2 now brings the security warning.** The floor was 16.4.5, so an app on 16.4.5 to 16.5.1 starts seeing it. It still builds. The [advisory](https://nextjs.org/blog/december-2026-security-release) says what is fixed.
- **`"use cache: remote"` serves a stale entry until its `expire`.** Up to 0.6.0, the first request after `revalidate` waited for the function to run again. On Next.js 16.4 and later it now gets the stored value at once, and the function runs behind the response — [`"use cache"`](/docs/concepts/caching#use-cache).

### Also in 0.7.0

| Area                | What changed                                                                                                                                                                                                                                                                                                                                              |
| ------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Commands            | `upwind migrate` (or `upwind init`) sets up an existing app and shows each change first, `upwind inspect /path` shows how the build serves one path, and `upwind telemetry` shows or changes what is sent. Every command has a `--help` of its own, and `--help-all` lists every option — [CLI](/docs/reference/cli)                                      |
| Deploying           | A deploy stops before the build on what it can find without one, such as a missing token or an adapter of another version. The plan separates what a deploy creates from what it keeps, and the result leads with the URL. `--json` prints one JSON object — [What a deploy prints](/docs/deploy/cloudflare#what-a-deploy-prints)                         |
| `deploy` settings   | `deploy.bindings` binds resources already on your account: Hyperdrive, another Worker, a Durable Object namespace another Worker owns, a Secrets Store secret, or Images. An entry of `deploy.checks` can name the statuses it expects — [Configuration](/docs/reference/configuration)                                                                   |
| Previewing          | `upwind preview --check` shows its progress, says what it judged and what it left out, and takes `--json` — [Preview](/docs/deploy/preview)                                                                                                                                                                                                               |
| `create-upwind`     | Starts the Git repository on `main` before the install and commits after it, writes a `pnpm-workspace.yaml` that answers pnpm's build-script question, and takes `--no-telemetry`. It writes `next` as `^16.5.3` — [create-upwind](/docs/reference/create-upwind)                                                                                         |
| Next.js and Node.js | Built and tested against Next.js 16.5.3. Native Functions run on Next.js 16.5.2 and 16.5.3, and on Node.js 26.15.1. Go Proxy builds with 16.5.2 and 16.5.3                                                                                                                                                                                                |
| Security            | The runtime does for every supported Next.js what 16.5.2 fixed in three places: a middleware matcher tests every value of a repeated query key, the request a Server Action's redirect makes stays on your app's origin, and the body a Route Handler makes for a `HEAD` request is cancelled. The Node.js target's image optimizer takes 16.5.2's limits |
| Bun                 | Experimental: `bun --bun upwind dev`, and `bun --bun upwind build`, with `--target=node` too — [Runtimes](/docs/develop/runtimes)                                                                                                                                                                                                                         |
| Rewrites            | `documentRewriteHints` takes up to 16 prefix pairs, where `documentRewriteHint` takes one — [Configuration](/docs/reference/configuration)                                                                                                                                                                                                                |
| MCP                 | In a Turbopack build, tool calls of an `@next/mcp` Route Handler no longer answer 500 on Cloudflare when they validate a schema                                                                                                                                                                                                                           |
| Windows             | A build no longer stops at "noncanonical logical path". It still fails on 0.7.0, at a later step — [Does it work on Windows?](/docs/resources/common-questions#does-it-work-on-windows)                                                                                                                                                                   |

## What changed from 0.5.0

0.6.0 keeps 0.5.0's bundle versions and manifest schema, so a host that serves 0.5.0's output can serve 0.6.0's. The external-rewrite change below also needs an edge that reads `x-arkor-proxied-answer`: `upwind deploy` and `upwind preview` 0.6.0 bring one, and an edge built from 0.5.0 keeps 0.5.0's behaviour. Upgrade every Upwind package together, as [Versioning](#versioning) says, and build again.

### Read this before you upgrade to 0.6.0

**An external rewrite now sends the target's own headers where your app and the target both name one**, as `next start` does. A header from a `headers()` rule or from `proxy.ts` is sent only where the target names none. Up to 0.5.0, your app's header replaced the target's. If a rewritten page relied on your app's `Content-Security-Policy` or `X-Frame-Options`, fetch the target in a Route Handler and set the headers there, forwarding the cookies a session needs; [Headers on an external rewrite](/docs/concepts/requests#headers-on-an-external-rewrite) shows how.

### Also in 0.6.0

| Area             | What changed                                                                                                                                                                                                                                                                                         |
| ---------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Building         | The audit reads a Function's code, not its text, so a page that names `require("vm")` or `runInNewContext` builds. Over 64 MiB, the build leaves page bodies out largest first, from 16 KiB, as many as it takes — [Large prerendered pages](/docs/develop/large-apps#large-prerendered-pages)       |
| Local runtime    | Miniflare 5.20261208.1, whose `ws` is 8.23.1. 0.5.0's Miniflare pins 8.21.0, which has a high-severity advisory                                                                                                                                                                                      |
| Errors           | `captureException(error, { tags })` from browser or server code, and `setErrorFilter` — [Logs and errors](/docs/develop/observability#report-caught-exceptions)                                                                                                                                      |
| Routing          | A Proxy's `Link` ahead of the page's own preloads, a middleware's `Link` in place of a rule's, your app's own `x-next-*` request headers passed on, `/_next/image` under `images.path`, and `htmlLimitedBots` judged in any case, with a list longer than a route condition may be no longer refused |
| Native Functions | Next.js 16.5.1, and Node.js 24.24.0 and 26.15.0                                                                                                                                                                                                                                                      |
| For hosts        | `classInstrumentationModules`, `unshippedPrerenderBodies.limitBytes` and `UPWIND_FUNCTION_LIMIT_BYTES`, and the `x-arkor-proxied-answer` header — [Adapter](/docs/reference/adapter), [Protocol](/docs/reference/protocol)                                                                           |

## What changed from 0.4.0

Each table below is one area. **0.5.0** is the release that followed **0.4.0**. What the 0.5.0 column says holds for 0.6.0, 0.7.0 and 0.8.0 too, except where [What changed from 0.5.0](#what-changed-from-050), [from 0.6.0](#what-changed-from-060) and [from 0.7.0](#what-changed-from-070) say otherwise, and that each `create-upwind` writes its own version of the Upwind packages. Read them before you upgrade a project from 0.4.0, together with [Upgrading from 0.4.0](#upgrading-from-040) below.

### Commands

| Command              | 0.4.0                       | 0.5.0                                                                                                   |
| -------------------- | --------------------------- | ------------------------------------------------------------------------------------------------------- |
| `upwind dev`         | Yes                         | Yes                                                                                                     |
| `upwind build`       | Yes, for Cloudflare Workers | Yes, plus `--target=node` for a native Node.js artifact                                                 |
| `upwind preview`     | No                          | Serves the build on this machine as a deployment serves it — [Preview](/docs/deploy/preview)            |
| `upwind deploy`      | No                          | Deploys the build to a Cloudflare account of your own — [Deploy to Cloudflare](/docs/deploy/cloudflare) |
| `upwind deployments` | No                          | Lists the deployments `upwind deploy` made — [Deployments](/docs/deploy/deployments)                    |
| `upwind rollback`    | No                          | Makes an earlier deployment live again                                                                  |
| `upwind destroy`     | No                          | Deletes everything a deploy made, and with `--include-storage` its storage                              |
| `upwind start`       | No                          | Serves a `--target=node` artifact with Node.js — [Node.js](/docs/deploy/node)                           |

On 0.4.0, any command but those two fails with:

```text nocopy
upwind: unknown command `preview`; the commands are `dev` and `build`
```

### Flags and defaults

| Flag or default                                                                                  | 0.4.0                             | 0.5.0                                                                                            |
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

The change of `upwind dev`'s default address is the one to notice. On 0.4.0, `upwind dev` listens on every interface, so other machines on your network can reach the dev server; pass `-H 127.0.0.1` to keep it to yours. On 0.5.0 it listens on the loopback unless you pass `--hostname`. See [The dev server](/docs/develop/dev-server).

### `create-upwind`

| What it writes                     | 0.4.0                                                                                        | 0.5.0                                                                                       |
| ---------------------------------- | -------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------- |
| Scripts                            | `dev` (`upwind dev`) and `build` (`upwind build`)                                            | Also `preview` (`upwind preview`)                                                           |
| `next`                             | `^16.4.2` — which a fresh install now resolves to 16.5, which the 0.4.0 adapter cannot build | `^16.5.1`                                                                                   |
| `typescript`                       | `^5.9.3`                                                                                     | `^6.0.3`                                                                                    |
| `@types/node`                      | `^24.13.4`                                                                                   | `^24.19.2`                                                                                  |
| `upwind`, `@stayingupwind/adapter` | `^0.4.0`: its own version                                                                    | `^0.5.0`: its own version                                                                   |
| `AGENTS.md`                        | Next.js's agent-rules block                                                                  | Also Next.js 16.5's upgrade block, when the installed Next.js writes one                    |
| Next steps on Windows              | `cd` the directory                                                                           | PowerShell's `Set-Location -LiteralPath`, so a directory name with special characters works |

The options are the same in both: `--skip-install`, `--no-git`, `--no-agents-md`, `--use-npm`, `--use-pnpm`, `--use-yarn`, `--use-bun`, `-v`, `-h` and `--`. See [create-upwind](/docs/reference/create-upwind).

### Building and serving

| Feature                                                          | 0.4.0                              | 0.5.0                                                                                                         |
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

| Feature                                                            | 0.4.0                                            | 0.5.0                                                                                 |
| ------------------------------------------------------------------ | ------------------------------------------------ | ------------------------------------------------------------------------------------- |
| D1, KV and R2 through `@stayingupwind/sdk` (`/db`, `/kv`, `/blob`) | Yes, local under `upwind dev` and `upwind build` | Yes                                                                                   |
| Workers AI (`@stayingupwind/sdk/ai`, `--remote-ai`)                | Yes                                              | Yes                                                                                   |
| Durable Objects (`@stayingupwind/sdk/durable-object`)              | Yes, local                                       | Yes, and Durable Objects backed by a container                                        |
| Containers                                                         | No                                               | Yes, run locally with Docker — [Containers](/docs/storage/containers)                 |
| The Workflow SDK (`"use workflow"`)                                | Yes, with a World the host names                 | Yes                                                                                   |
| Cloudflare Workflows (`@stayingupwind/sdk/workflow`)               | No                                               | Yes, also locally — [Workflows](/docs/storage/workflows)                              |
| Service bindings (`@stayingupwind/sdk/service`)                    | No                                               | Yes — [Services](/docs/storage/services)                                              |
| `@stayingupwind/sdk/logs`, `@stayingupwind/sdk/errors`             | No                                               | `setLogContext` and `captureException` — [Observability](/docs/develop/observability) |
| `@stayingupwind/sdk/websocket`                                     | No                                               | `handleNodeWebSocket`, with `ws` as an optional peer (`>=8.22.0 <9`)                  |
| Cron jobs declared beside `next.config`                            | Yes: validated and recorded in the bundle        | Yes, and fired by `upwind preview --crons` and by `upwind deploy`'s deployments       |
| `@stayingupwind/auth`                                              | Yes                                              | Yes                                                                                   |

The SDK's entry points in 0.4.0 are `@stayingupwind/sdk`, `/db`, `/kv`, `/blob`, `/ai` and `/durable-object`. An import of any other path fails to resolve on 0.4.0.

:::caution[Development sign-in in `@stayingupwind/auth` 0.4.0]
With no OAuth credentials configured, `@stayingupwind/auth` signs you in against a stand-in provider served by your own app. In 0.4.0 it does so whenever `NODE_ENV` is not `production`, and `upwind dev` 0.4.0 listens on every interface — so anyone who can reach your machine can sign in to your dev server as anyone. Run `upwind dev -H 127.0.0.1` while you use auth on 0.4.0, or upgrade: on 0.5.0, the stand-in answers only under `upwind dev` on a loopback address with `NODE_ENV` set to `development`. See [Authentication](/docs/storage/auth).
:::

### Configuration files

| Feature                                                                       | 0.4.0 | 0.5.0                                                                                                                        |
| ----------------------------------------------------------------------------- | ----- | ---------------------------------------------------------------------------------------------------------------------------- |
| `upwind.config.ts`, `upwind.jsonc`, `upwind.json`, `crons` from `vercel.json` | Yes   | Yes                                                                                                                          |
| `crons` and `functions.split`                                                 | Yes   | Yes                                                                                                                          |
| A `deploy` section (`upwind deploy`'s settings)                               | No    | Yes — [Configuration](/docs/reference/configuration)                                                                         |
| `rootRewriteHint` and `documentRewriteHint`                                   | No    | Yes — [Configuration](/docs/reference/configuration#rootrewritehint)                                                         |
| `@stayingupwind/adapter/project-config` (a reader for these files)            | No    | `findProjectConfigFile` and `readProjectConfigFile`, with type declarations. Neither release declares an `UpwindConfig` type |

### Coding agents

| Behavior                                          | 0.4.0                                                                | 0.5.0                                                                                                |
| ------------------------------------------------- | -------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------- |
| `upwind dev` keeps Next.js's rules in `AGENTS.md` | When a coding agent runs it, and the block is missing or out of date | As `next dev` does on the installed Next.js: on 16.5 every run, and removed with `agentRules: false` |
| Next.js 16.5's upgrade block                      | Not written by `upwind dev`                                          | Written, or removed with `experimental.agentUpgrade: false`                                          |

See [Coding agents](/docs/get-started/agents#agentsmd-in-your-project) for what each Next.js version does.

### Requirements and limits

| Requirement                                   | 0.4.0                                                                                                                                                                                                                      | 0.5.0                                                                         |
| --------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------- |
| Next.js (peer range)                          | `>=16.2.0 <17`                                                                                                                                                                                                             | `>=16.2.0 <17`                                                                |
| Next.js that builds                           | **16.2 to 16.4.** 16.5 fails with a patch error                                                                                                                                                                            | 16.2 to 16.5; the repository builds against 16.5.1                            |
| Node.js (`engines`)                           | `>=24` for every package that declares one (`@stayingupwind/sdk` and `@stayingupwind/core` declare none). Up to 0.8.0, `upwind` does not check it; the next release refuses an older one :badge[Next release]{tone="next"} | `>=24.10` for `upwind`; `>=24` for the others that declare one                |
| Oldest Next.js without known security issues  | `16.4.1` ([advisory](https://nextjs.org/blog/nextjs-security-update-october-14-2026))                                                                                                                                      | `16.4.5` ([advisory](https://nextjs.org/blog/november-2026-security-release)) |
| `better-auth` (peer of `@stayingupwind/auth`) | `>=1.7.0 <2`                                                                                                                                                                                                               | `>=1.7.0 <2`                                                                  |

The security floor is not a requirement. A build or dev run on an older Next.js still works, and warns, naming the release with the fixes and the advisory. The newer floor in 0.5.0 means an app on 16.4.1 to 16.4.4 starts seeing that warning once it upgrades Upwind.

### Upgrading from 0.4.0

Two problems in 0.4.0 are fixed in 0.5.0, and a project made while 0.4.0 was current may carry the workaround for each. Take both out when you upgrade:

- **Next.js 16.5.** The 0.4.0 adapter cannot build Next.js 16.5 — the build stops with `PatchError: @stayingupwind/adapter: load-manifest could not patch …` — so a project may have `next` pinned to a 16.4 release such as `"next": "16.4.5"`. 0.5.0 builds 16.2 to 16.5: give `next` a range again, for example `^16.5.1`, which is what `create-upwind` 0.5.0 writes.
- **`upwind dev` stopping at start.** `upwind dev` 0.4.0 stops right after its banner with `failed to bridge Next cache module …`, so a project may have its `dev` script set to `node --import @stayingupwind/adapter node_modules/upwind/dist/cli.js dev`, or a build environment with `NODE_OPTIONS="--import @stayingupwind/adapter"`. 0.5.0 fixes it: set the script back to `upwind dev`, and drop the `NODE_OPTIONS`.

Then upgrade every Upwind package together, as [Versioning](#versioning) below says, and build again: a bundle 0.5.0 writes can carry a bundle version (7 to 14) or a manifest schema (7 to 10) that no reader built for 0.4.0 accepts, by design.

:::note[Why not plain `next dev`?]
`next dev` starts, and the app renders. But nothing publishes the project's local storage to it, so every `@stayingupwind/sdk` import throws `` `db` found no storage published in this run ``, and there is no `/__upwind`. Use it only for an app that reads no storage.
:::

### For hosts

A host that builds bundles with its own adapter, or serves them, also sees these differences:

| Feature                                   | 0.4.0                                                                                                                                                                                       | 0.5.0                                                                                                                                                                                                                                                                                                                                                                   |
| ----------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Bundle versions                           | `1` to `6`                                                                                                                                                                                  | Also `7`/`8` (containers), `9`/`10` (Cloudflare Workflows), `11`/`12` (native Functions), `13`/`14` (Go Proxy)                                                                                                                                                                                                                                                          |
| `createAdapter` options                   | `durableObjects`, `cacheHostModule`, `unshippedOutputs`, `hostConfigFiles`, `instrumentationModules`, `clientInstrumentationSource`, `workflowWorldModule`, `sourceMaps`, `functions.split` | Also `target`, `cloudflareWorkflows`, `edgeInstrumentationModules`, `unshippedPrerenderBodies` and `functions.splitRouting`                                                                                                                                                                                                                                             |
| `@stayingupwind/runtime` entry points     | `./bundle-blobs`, `./cache-host`, `./function`                                                                                                                                              | Also `./native`, `./node-bindings`, `./node-container`, `./node-environment`, `./node-rewrite-fetch`, `./node-http-bridge` and `./node-resources`                                                                                                                                                                                                                       |
| A prerender's `bypassFor` on Next.js 16.5 | Not built: 0.4.0 cannot build 16.5                                                                                                                                                          | The adapter declares `supportsPrerenderMethodBypass`, and under Cache Components `supportsHtmlLimitedBotPrerenders` where it can judge the app's `htmlLimitedBots` itself. It leaves out the `POST` condition Next.js then writes on an App Router page's prerender in place of the `next-action` header and multipart conditions. No new condition type reaches a host |

The bundle's own version is what a host reads to know the shape it is serving; see [Build output](/docs/concepts/build-output) and [Protocol](/docs/reference/protocol).

## Versioning

**Every package carries the same version.** The version of every published package moves in lockstep, in one pull request, and is released from one tag. There is no `@stayingupwind/sdk` 0.5 beside an `upwind` 0.4: there is one Upwind release, and each package is that release's copy.

**Install them from the same release.** The packages speak to each other through formats that change between releases — the deployment bundle, the storage `upwind dev` publishes for the SDK, the runtime cache's contracts — and a mismatch is not always caught at build time. Where it is, the message says so:

- The SDK refuses storage published by a different release:

  ```text nocopy
  @stayingupwind/sdk reads version 1 of a project's published storage, and this run published version 2 — the usual reason is `upwind` and `@stayingupwind/sdk` from different releases, so install both from the same one
  ```

  Version `1` is what every release so far publishes and reads, so today this appears only when something else wrote the storage.

- `upwind build` warns when the adapter is not its own version, because the runtime cache it names is built for its own:

  ```text nocopy
  upwind: @stayingupwind/adapter 0.4.0 is installed, and this is upwind 0.5.0, so the Functions are built without the runtime cache's host — install the same version of both
  ```

  The version numbers here are an example.

`create-upwind` writes `upwind` and `@stayingupwind/adapter` with caret ranges of its own version, `^0.8.0`. Before 1.0, npm reads `^0.8.0` as `>=0.8.0 <0.9.0`, so an install never moves a project to the next minor version on its own; you upgrade on purpose. When you do, upgrade every `upwind` and `@stayingupwind/*` package in the project together:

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
   git -c gpg.format=openpgp tag -s v0.8.0 -m v0.8.0
   git push origin v0.8.0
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

- **Against the GitHub Release.** The release for a tag attaches the same tarballs and both SBOMs, so you can compare a tarball's digest, or audit the dependency closure, without installing anything. The release for 0.7.0 is the exception: it was published without them, and a published release cannot be changed.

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

What this does not give you: the SDK and auth your app imports are still the ones in its `node_modules`, so a new SDK entry point such as `@stayingupwind/sdk/workflow` will not resolve. The storage format the SDK reads has been version `1` in every release so far, so `db`, `kv()` and `blob()` keep working.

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
