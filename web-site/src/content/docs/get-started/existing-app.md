---
title: Add Upwind to an existing app
sidebar: Existing app
description: Install the CLI and the adapter, point two scripts and one line of `next.config` at them, and check that `next build` writes the deployment bundle — without changing a page.
---

This guide adds Upwind to a Next.js app you already have: two dev dependencies, two scripts, one line of `next.config` and two lines of `.gitignore`. No page, route or component changes. When you are done, `upwind dev` serves your app behind the front door, and every build — `upwind build`, or a plain `next build` from CI — writes the deployment bundle `.arkor/`. To start from nothing instead, see the [Quick start](/docs/get-started/quick-start).

Already set up? [Check the dev server and the build](#check-that-it-works). If you only ran `upwind try`, it changed just the temporary copy.

**Evaluating Upwind for a client?** [Review a client project](/docs/get-started/client-projects) has a read-only prompt for your agent and a one-page memo to take to the client.

## Everything that changes

This is all that `upwind migrate` changed in a small app. **To leave, take the same lines out.**

```diff title="package.json"
   "scripts": {
-    "dev": "next dev",
-    "build": "next build",
+    "dev": "upwind dev",
+    "build": "upwind build",
     "start": "next start"
   },
   "devDependencies": {
-    "typescript": "^5.9.0"
+    "typescript": "^5.9.0",
+    "upwind": "0.10.0",
+    "@stayingupwind/adapter": "0.10.0"
   }
```

```diff title="next.config.ts"
+import { createRequire } from 'node:module';
 import type { NextConfig } from 'next';

 const nextConfig: NextConfig = {
+  ...(process.env.VERCEL ? {} : { adapterPath: createRequire(import.meta.url).resolve('@stayingupwind/adapter') }),
   reactStrictMode: true,
 };
```

```diff title=".gitignore"
+# the deployment bundle a build writes
+/.arkor/
+# this machine's own copy of the project's storage
+/.upwind/
```

|                                                                           | Moving in                                                           | Moving out                                                                          |
| ------------------------------------------------------------------------- | ------------------------------------------------------------------- | ----------------------------------------------------------------------------------- |
| Pages, routes and components                                              | No change                                                           | No change                                                                           |
| The lines above                                                           | [One command](#let-upwind-migrate-do-it), or [by hand](#add-upwind) | [The same diff in reverse](#remove-upwind)                                          |
| The build                                                                 | Your own `next build`, which writes a bundle as well                | Your own `next build`                                                               |
| Vercel, if you deploy there                                               | [Builds the same commit as before](#deploy-on-vercel-too)           | Nothing to put back                                                                 |
| [Workflows](/docs/storage/workflow-sdk) :badge[Next release]{tone="next"} | No change to their code                                             | No change to their code                                                             |
| Your data                                                                 | On your own account or server                                       | Stays there, unless you [delete it too](/docs/deploy/deployments#destroy-a-project) |

## Before you begin

Check these first. Each one is a reason the steps below can fail.

| Requirement                     | Why                                                                                                                                                                                                                                  | Check with                                       |
| ------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------ |
| **Node.js 24.10 or later**      | `upwind` declares `engines: { node: ">=24.10" }`.                                                                                                                                                                                    | `node --version`                                 |
| **Next.js 16.2 or later 16.x**  | The published `upwind` and `@stayingupwind/adapter` declare `peerDependencies: { "next": ">=16.2.0 <17" }`. 16.2 is where Next.js's Adapter API became stable; earlier versions only have an experimental hook of a different shape. | `npm ls next`, or `next` in `package.json`       |
| **`next` installed in the app** | Upwind carries no copy of Next.js. `upwind dev` and `upwind build` resolve `next` from the app's own directory, and refuse to start without it.                                                                                      | `node -p "require.resolve('next/package.json')"` |
| **A Turbopack build**           | The adapter is built for what Turbopack writes; a webpack build of server-rendered routes is experimental. A static export (`output: 'export'`) is taken from either bundler. See [Webpack](#webpack).                               | No `--webpack` in your `build` script            |
| **No account**                  | Installing, running and building need no account and no credentials. The commands report [anonymous usage data](/docs/resources/faq#does-upwind-collect-data-about-how-i-use-it), which one command turns off.                       | —                                                |

App Router and Pages Router are both served, in any mix. So are `proxy.ts` and the deprecated `middleware.ts`, `"use cache"` and Partial Prerendering, Server Actions, `next/image`, `next/og`, edge-runtime routes and WebAssembly. [What Upwind serves](/docs/concepts/nextjs-support) has the full list, and the short list of what it does not serve. Your npm packages come along as they are, and the few that need a native addon have [a replacement](/docs/develop/npm-packages#native-addons).

:::note[Next.js versions with known security fixes]
Upwind runs whatever Next.js your app installed, and refuses nothing. When that version is older than the newest release with security fixes Upwind knows of (16.5.2 for the 0.10.0 packages), `upwind dev` and the adapter both print a warning with a link to the advisory. Upgrade Next.js when you see it.
:::

:::prompt{title="Try Upwind on this app, in a copy" description="Paste into a coding agent working in the app's directory. It installs, builds and checks a temporary copy, which runs the app's code, and leaves your project as it is."}
Find out whether this Next.js app runs on Upwind (the Next.js deployment adapter, https://github.com/arkorlab/upwind) by trying it on a temporary copy. I trust this project: the trial installs it and runs its code. Do not change the project, sign in anywhere, deploy or push.

1. Read the scripts an install runs by itself, such as `postinstall` and `prepare`, as they are in my last commit, which is what the trial runs. If one writes outside the project, as a database migration does, ask me before you go on.
2. From a new empty directory outside the project, so that npm does not read the project's `.npmrc`, run `npx --yes upwind@latest try <the app's directory> --json`. Add `--path` for each dynamic page and route handler that matters, with a real address, such as `--path /blog/hello`. It copies my last commit, sets Upwind up in the copy, installs, builds, checks, and deletes the copy. That can take many minutes: run it in the background, or with a long time limit. On a Node.js older than 24.10, `upwind` stops and prints the command to run instead.
3. Read the JSON. If `verdict` is `stopped` and `needsDecision` is true, stop and tell me what there is to decide, such as which app of several, or an upgrade of Next.js. Do not decide it for me. If its only blocker is `next-unknown`, and the app asks for Next.js by a tag such as `latest`, look up the version behind that tag from that empty directory, such as with `npm view next@latest version`, clone the project to a temporary directory, write that version into the app's `package.json` there, commit it in the clone, and try the clone.
4. If the app needs environment variables, do not use mine. Write values made for a test to a file outside the project, and run it again with `--env-file <its absolute path>`.
5. If it failed, read `error`, `check.failures` and `pages`. To look closer, run it again with `--keep`, which leaves the copy where `copy` says. In the app's directory there, from a shell without my production values, `./node_modules/.bin/upwind inspect <path>` shows the error behind a page, and `VERCEL=1 ./node_modules/.bin/next build` says whether the app builds without Upwind. The copy does not keep the `--env-file`: give `inspect` the same one, and that build the variables themselves. If the log of the build still names Upwind, take `adapterPath` out of the copy's `next.config` and build again. Delete that copy when you are done. Do not change application code.

Where `notVerified` names a page that matters and was not asked, run it again with that page as a `--path`. Then report the commit and the versions you tried, which pages answered and with what, and every failure and manual step with its file.
:::

## Try it on a copy first

`upwind try` answers whether your app works with Upwind before you change it:

```sh
npx upwind@latest try
```

It copies your current commit to a temporary directory, sets Upwind up there, installs, builds, runs [`upwind preview --check`](/docs/deploy/preview), asks the home page, and deletes the copy. Your files stay as they are, nothing is deployed, and no account is needed. Commit your changes first to have them in the copy: only a project that is in no commit yet is copied as its files are. Dynamic pages and Route Handlers are not asked for by themselves, so name those that matter with `--path /blog/hello`, and read `notVerified` in the report for what was left out. Pass values for a test with `--env-file`. See [`upwind try`](/docs/reference/cli#upwind-try) for what the copy gets and leaves out.

For a dynamic route, pass a real URL such as `--path /shop/blue`. A successful visit to a static page like `/shop/about` says nothing about product pages. :badge[Next release]{tone="next"} Check [`matchedRoute` in the JSON report](/docs/reference/cli#upwind-try) to see which route both requests reached.

## Let `upwind migrate` do it

`upwind migrate` (also `upwind init`) reads your app and says what it would change before it changes anything:

```sh
npx upwind@latest migrate --dry-run
```

`npx` comes with Node.js and works in an app that uses any package manager. `pnpm dlx` and `bunx` run it too. Do not use `yarn dlx`: under Plug'n'Play, its default, `migrate` cannot read the app's `package.json`.

To look at a checkout you do not trust yet, run it from an empty directory outside, so that npx does not read the checkout's `.npmrc`: `npx upwind@latest migrate /path/to/app --dry-run`.

It reports the Node.js and Next.js the app asks for, the package manager it is installed with, whether it is an app inside a workspace or the workspace's root, its `dev` and `build` scripts, and what it brings from Vercel, OpenNext and Wrangler. Each part of a `wrangler.json`, `wrangler.jsonc` or `wrangler.toml` is marked **ready** (`deploy.bindings` binds it as it is), **manual** (a step for you), **not supported** by `upwind deploy` yet, or **not needed** with Upwind. Each entry names the binding and its kind. Values, ids and connection strings are not printed, and control characters in what it prints from the project are shown escaped. Then it shows the change to each file as a diff.

`--dry-run` writes nothing, installs nothing, runs none of the app's code and reaches no account. Without a flag, it asks `Apply these changes to N files? [y/N]` on a terminal, and writes only after `y`. Outside a terminal, or in CI, it writes nothing. `--apply` writes without asking, and `--json` prints the report as one JSON object.

It changes only these, and leaves everything else as it was, comments and formatting included:

- `package.json`: `upwind` and `@stayingupwind/adapter` at the CLI's exact version, and `next dev` and `next build` in the `dev` and `build` scripts. A script with a flag that `upwind` does not take, a wrapper (`dotenv -- next dev`) or a second command is left as it is, with the step to take. :badge[Next release]{tone="next"} So is one of the two packages that is declared as `catalog:` in a pnpm, Yarn or Bun workspace: the step names the version to set in the catalog.
- `next.config.*`: the `adapterPath` line from [Configure `next.config`](#configure-nextconfig), in the file Next.js loads — `.js` before `.mjs`, `.ts` and `.mts` where there are several, which 0.10.0 and earlier take in another order — where the config is one object it can find at the top of the file: `export default { … }`, `module.exports = { … }`, or a `const` declared as one and exported. A wrapped or computed config, or one that spreads another object into itself (whose own `adapterPath` would win), is left with the line to add, and so is one with settings on the same line as its `{`. :badge[Next release]{tone="next"} One that the Workflow SDK's `withWorkflow(…)` wraps gets the line too, inside it. With `vercel.json` or `.vercel/` present, it is never added, so Vercel keeps building its own way. Where it is added, it names the adapter only while `VERCEL` is unset, as in [Deploy on Vercel too](#deploy-on-vercel-too): a project whose Vercel settings are all in the dashboard has neither file.
- `.gitignore`: `/.arkor/` and `/.upwind/`.

It does not upgrade Next.js or Node.js. On a version Upwind does not support, it says so and changes nothing. At a workspace's root with no Next.js of its own, it names the apps to run it in. It looks for them in every folder up to four levels down, whatever the workspace calls its folders, and does the same above an app that is in no workspace. Before an install, it takes the Next.js version from the lockfile (npm, pnpm, Yarn or Bun), and a `catalog:` from the lockfile or the catalog. A version it cannot tell, such as `latest` with no lockfile, is not taken for a supported one: it stops and says to install first. A file that changed while it was asking is not written. Through 0.10.0, a write that fails partway leaves the files already written in place. Check them and run it again to finish. A run on its own result changes nothing.

**After switching branches**, check that the installed Next.js matches `package.json`. Through 0.10.0 the diagnosis gives the installed version precedence over the lockfile and the declared range. If they disagree, repeat the diagnosis after installing the dependencies of the branch you intend to build.

**If the build script names a subdirectory**, such as `next build site`, check the paths before following `next` or `deployPlan`. Through 0.10.0, the script keeps `site`, but the suggested commands and the new ignore rules target the package directory. From there, run `npx upwind build site` and `npx upwind preview site --check` after installing. Check `site/next.config.*` and ignore `/site/.arkor/`, `/site/.upwind/` and `/site/.next/` in the package’s `.gitignore`.

**Changes to the migration** :badge[Next release]{tone="next"}

- If the installed Next.js falls outside the version range in `package.json` or its catalog, the diagnosis stops before writing. Install this branch’s dependencies and run the diagnosis again.
- For a simple script such as `next build site`, Upwind reads the settings in `site` and includes `site` in the proposed commands. It applies the config change to `site/next.config.*` and adds the three rules above to the package’s `.gitignore`. A missing directory, an absolute path, a path outside the workspace or a symbolic link stops the migration. A sibling app in the same workspace is allowed. Check its config and ignore rules yourself.
- A build with a wrapper, a second command or a target flag stays as written. Review the manual steps before using the proposed checks. They run `upwind build` directly for Workers and skip the additional commands.
- Upwind keeps `catalog:` entries for the CLI and adapter. If the catalog does not pin them to this CLI’s exact version, update it yourself before installing.
- If a write fails, Upwind tries to undo its earlier changes. A file edited in the meantime stays as it is. Check any paths left in `written` in the JSON report before trying again.

It ends with your manual steps and the checks for a migration. Install, build and run `upwind preview --check` with the project's package manager. Save `upwind deploy --dry-run` for a first deployment because it can read Cloudflare credentials. In `--json` it is under `deployPlan`, apart from `next`.

Where `vercel.json` has cron jobs and a route reads `CRON_SECRET`, one step says how to give the preview and the deployment that secret. With pnpm, where `pnpm-workspace.yaml` does not already answer the build scripts `upwind` brings, the first step left to you is to add `esbuild: true` and `workerd: false` under `allowBuilds`: pnpm 11 and later stop the install otherwise (see [`ERR_PNPM_IGNORED_BUILDS`](/docs/resources/troubleshooting#pnpm-stops-at-err_pnpm_ignored_builds)). Where that file cannot be read as settings — a syntax error, a key said twice, anything but a mapping at the top — the step says so, and what the file has to say.

:::prompt{title="Migrate this app with upwind migrate" description="Paste into a coding agent working in the app's directory. It runs the diagnosis, shows you the changes and writes them only when you agree."}
From a new empty directory outside this project, so that npm does not read the project's `.npmrc`, run `npx upwind@latest migrate <the app's directory> --dry-run`, whichever package manager the app uses. Do not edit any file yourself, and do not install anything yet.

1. Report what it printed under "project", every Wrangler item it marked manual or not supported, and the change it shows for each file.
2. If it says it changed nothing because of the Next.js or Node.js version, or because this is a workspace root, stop and tell me what it said.
3. Ask me before running it again, from the same empty directory, with `--apply` in place of `--dry-run`. Do not answer its question yourself. Ask me too whether I trust this project: the install and the checks after it use its `.npmrc` and run its code.
4. After I agree to both and it has written the changes, do the steps it left that the install or the build needs, then run the checks it listed in order and report each result. Only preview if this build succeeded and printed `wrote .arkor/bundle.json`. Leave out `upwind deploy --dry-run` unless I ask for a deployment: it can read Cloudflare credentials.
5. Report the build and `upwind preview --check` results separately, including untested routes. Show me how to check the dev server at `/__upwind` and give me the command to open the build on local Workers for this app.
6. Do not change application code to make a check pass unless I ask.
:::

## Add Upwind

:::::steps
1. Install the CLI and the adapter

   ::pm{type="install" pkg="upwind @stayingupwind/adapter" dev}

   `upwind` is the command you run; `@stayingupwind/adapter` is what runs inside `next build` and writes the bundle. Both are dev dependencies: nothing of either is imported by your app, and the adapter bundles what a deployment needs into the Functions it builds.

   Keep the two at the **same version**. Every Upwind package is released together at one version, and a mismatched pair is the usual cause of the errors in [Troubleshooting](/docs/resources/troubleshooting). Upgrade them together, too.

2. Point the scripts at Upwind

   ```json title="package.json" {3-4}
   {
     "scripts": {
       "dev": "upwind dev",
       "build": "upwind build"
     }
   }
   ```

   - **`upwind dev`** runs your project's own Next.js dev server behind the front door. It takes `-p, --port` and `-H, --hostname` as `next dev` does, a directory, and `--remote-ai` for [Workers AI](/docs/storage/ai). Every other `next dev` flag — `--turbopack`, `--webpack`, `--experimental-https`, `--inspect` — is refused with an error rather than quietly ignored. Turbopack is Next.js 16's default anyway, so `next dev --turbopack` becomes plain `upwind dev`.
   - **`upwind build`** runs your project's own `next build` with the adapter named. It takes a directory and `--target`, and nothing else: `next build`'s own flags (`--debug`, `--profile`, `--no-lint`, `--webpack`) are refused, not forwarded. A build that needs one runs `next build` itself — with `adapterPath` set in step 3, that build writes the same bundle. :badge[Next release]{tone="next"} `--webpack` is the one flag it passes on, and `upwind deploy` does too: see [Webpack](#webpack).
   - **Leave your other scripts alone.** Upwind needs no `start` script; [Why is there no start script?](/docs/resources/faq#why-is-there-no-start-script) explains, and says what to add for a Node.js server. A script that runs OpenNext is the exception: see [Move from OpenNext](/docs/get-started/from-opennext).

   | Before                          | After                                                                         |
   | ------------------------------- | ----------------------------------------------------------------------------- |
   | `next dev`                      | `upwind dev`                                                                  |
   | `next dev --turbopack`          | `upwind dev`                                                                  |
   | `next dev -p 4000`              | `upwind dev -p 4000`                                                          |
   | `next dev -H 0.0.0.0`           | `upwind dev -H 0.0.0.0`                                                       |
   | `next dev --experimental-https` | Keep `next dev` for HTTPS work; `upwind dev` has no HTTPS                     |
   | `next build`                    | `upwind build`                                                                |
   | `next build --webpack`          | Keep `next build --webpack`, with `adapterPath` set — see [Webpack](#webpack) |
   | `next build --debug`            | Keep `next build --debug`, with `adapterPath` set                             |

3. Name the adapter in `next.config`

   This step is optional for `upwind build`, which names the adapter itself, and **recommended** anyway: with `adapterPath` set, a plain `next build` — from CI, a script, a host, anything that has never heard of Upwind — writes the same bundle.

   ::::tabs{sync="next-config"}
   :::tab[next.config.ts]
   ```ts title="next.config.ts" {1,6}
   import { createRequire } from 'node:module';

   import type { NextConfig } from 'next';

   const config: NextConfig = {
     adapterPath: createRequire(import.meta.url).resolve('@stayingupwind/adapter'),
   };

   export default config;
   ```
   :::

   :::tab[next.config.mjs]
   ```js title="next.config.mjs" {1,5}
   import { createRequire } from 'node:module';

   /** @type {import('next').NextConfig} */
   const config = {
     adapterPath: createRequire(import.meta.url).resolve('@stayingupwind/adapter'),
   };

   export default config;
   ```
   :::

   :::tab[next.config.js (CommonJS)]
   ```js title="next.config.js" {3}
   /** @type {import('next').NextConfig} */
   const config = {
     adapterPath: require.resolve('@stayingupwind/adapter'),
   };

   module.exports = config;
   ```
   :::
   ::::

   Add the line to the config object you already have; nothing else in it changes. [Why `createRequire`](#why-createrequire-and-not-the-package-name) explains why the path is resolved and not written as the package name.

4. Ignore what Upwind writes

   ```gitignore title=".gitignore"
   # the deployment bundle a build writes
   /.arkor/

   # this machine's own copy of the project's storage, which `upwind dev` and `upwind build` bind
   /.upwind/
   ```

   `.arkor/` is rewritten by every build. `.upwind/` holds your local D1, KV and R2 data and a development auth secret; no deployment reads it. Neither belongs in git, and Tailwind CSS would [take the words in them for class names](/docs/resources/troubleshooting#the-stylesheet-has-classes-that-nothing-uses).

5. Run the dev server

   ::pm{type="run" script="dev"}

   ```console nocopy
     upwind 0.10.0 dev
     - Local:     http://127.0.0.1:3000
     - Internal:  http://127.0.0.1:3000/__upwind

     Applying modifyConfig from upwind
   ✓ Running next.config.ts took 130ms
     ✓ Next.js 16.5.3 ready in 971ms
   ```

   Open the app at the `Local` URL and [check the server at `/__upwind`](#check-that-it-works). `Applying modifyConfig from upwind` means Next.js loaded the adapter. A [`turbopack.root` warning](/docs/resources/troubleshooting#the-turbopackroot-warning) is separate.

6. Stop the dev server with Ctrl-C and build

   ::pm{type="run" script="build"}

   Check that the build succeeded and printed `wrote .arkor/bundle.json` in this run. A Node.js build can leave a previous Workers bundle in `.arkor/`. If you didn't get a new Workers bundle, stop here and [check the build](#if-the-build-fails).

7. Try the Workers build locally

   ::pm{type="exec" cmd="upwind preview"}

   Open the [preview](/docs/deploy/preview) URL. `next start` serves the regular Next.js build. `upwind preview` serves `.arkor/` on the Workers runtime on your machine, without a Cloudflare account.

   If you have `proxy.ts` or `middleware.ts`, visit one URL covered by its [matcher](/docs/concepts/requests#middleware) and one outside it. For example, while signed out, check that a members-only page redirects to sign-in and a public page opens directly.
:::::

## Check that it works

### The dev server

The HTML and `/_next/static/…` URLs should look familiar. With `adapterPath` set, even `next dev` can log that it loaded the adapter. To check [Upwind's dev server](/docs/develop/dev-server#how-to-tell-upwind-is-running), stop any preview with Ctrl-C and run the `dev` script. Replace `http://127.0.0.1:3000` in both examples with the full `Local` URL it prints, including the hostname and port.

For a quick look, run the command below. It checks once and shows `503` during startup or `200` when Next.js is ready. In CI, [wait for readiness with a timeout](/docs/develop/dev-server#wait-for-the-server-from-a-script).

```sh
curl -i http://127.0.0.1:3000/__upwind/health
```

`/__upwind` describes the run. Look at `adapter`: it is the path of the adapter `upwind dev` resolved from your project, and `null` when none was found.

```console
$ curl -s http://127.0.0.1:3000/__upwind
{
  "upwind": "0.10.0",
  "next": "16.5.3",
  "ready": true,
  "address": "http://127.0.0.1:3000",
  "prefix": "/__upwind",
  "projectDir": "/home/you/app",
  "adapter": "/home/you/app/node_modules/@stayingupwind/adapter/dist/index.js",
  "startedAt": "2026-12-23T14:59:30.959Z",
  "readyInMs": 971,
  "endpoints": [
    "/__upwind",
    "/__upwind/health"
  ]
}
```

When the adapter is not installed, the dev server still serves your app and still answers `/__upwind`, and prints:

```text nocopy
upwind: @stayingupwind/adapter is not installed in this project, so nothing reserves /__upwind inside Next.js's own routing — this server still answers it first
```

### The build

```console
$ ls .arkor
blobs  bundle.json  dependencies.json
```

- `bundle.json` is the deployment's manifest. Its `functions` name an `app` Function, and a `middleware` one when the app has `proxy.ts` or `middleware.ts`.
- `dependencies.json` records what each Function bundles and imports, for review.
- `blobs/` holds every static file, prerender and Function's code, each named by the SHA-256 of its content.

[Build output](/docs/concepts/build-output) explains every field. A local build also prints this, which is expected:

```text nocopy
@stayingupwind/adapter: NEXT_DEPLOYMENT_ID is not set; using dpl_…. Assets will not carry a deployment id.
```

A host sets `NEXT_DEPLOYMENT_ID` for the builds it deploys. Set it yourself only to a deployment id of the shape the adapter generates — `dpl_` followed by 21 Base58 characters, like the one in the warning. Anything else, `dpl_test` included, fails the build with `@stayingupwind/adapter: NEXT_DEPLOYMENT_ID must be a deployment id (dpl_…), got <value>`.

## Configure `next.config`

### Why `createRequire` and not the package name

`next build` loads the adapter **by path**, and resolves that path from Next.js's own module rather than from your config file. A bare package name, `adapterPath: '@stayingupwind/adapter'`, is therefore looked for beside Next.js — and under a package manager with a strict `node_modules`, pnpm's default, it is not there. Resolving it in your config names the copy **your project** installed.

`createRequire(import.meta.url)` resolves from the config file's own location, however Next.js reads that file:

- read as an ES module, `import.meta.url` is the config file itself;
- read the way Next.js reads a `next.config.ts` by default — transpiled to CommonJS — it becomes the file URL of the compiled config, which is in the same directory.

Both resolve from the project. Basing the path on the current working directory instead (`path.resolve('node_modules/…')`) would be wrong for a `next build ./apps/web` run from anywhere else. In a CommonJS `next.config.js`, `require.resolve` already resolves from the file, so it needs nothing more.

### Which adapter wins

Three things can name an adapter. Next.js reads them in this order, and the first one that names something wins:

| Source                                 | Set by                                       | Notes                                                                                                                                                                                                                                                                              |
| -------------------------------------- | -------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `adapterPath` in `next.config`         | You                                          | Outranks the environment, on every platform — including Vercel.                                                                                                                                                                                                                    |
| `NEXT_ADAPTER_PATH` in the environment | `upwind dev`, `upwind build`, a host, or you | `upwind dev` and `upwind build` set it to the adapter resolved from your project, unless the environment already names one. A `.env` file cannot set it for `upwind build`: the build passes the variable explicitly, and Next.js leaves a variable the process already has alone. |
| Nothing                                | —                                            | A plain `next build` with neither writes no bundle.                                                                                                                                                                                                                                |

Without `adapterPath`, `upwind build` still names the adapter and writes the bundle — and refuses to run at all when the adapter is not installed, rather than finishing a build that produced no bundle:

```text nocopy
upwind: @stayingupwind/adapter is not installed in /home/you/app, and without it a build produces no deployment bundle — install it, or run `next build` if that is what you meant
```

### Let a host name its own adapter

A host that builds your app may name an adapter of its own through `NEXT_ADAPTER_PATH`. Because `adapterPath` in `next.config` outranks the environment, an unconditional line would override it. To leave that choice to the build, name the installed adapter only when the environment names none — the way this documentation site's own `next.config.ts` does:

```ts title="next.config.ts" {5-6,9-11}
import { createRequire } from 'node:module';

import type { NextConfig } from 'next';

const namedAdapter = process.env.NEXT_ADAPTER_PATH;
const environmentNamesAdapter = namedAdapter !== undefined && namedAdapter !== '';

const config: NextConfig = {
  ...(environmentNamesAdapter
    ? {}
    : { adapterPath: createRequire(import.meta.url).resolve('@stayingupwind/adapter') }),
};

export default config;
```

### Deploy on Vercel too

An adapter named in a build takes the deployment over, and on Vercel the deployment is Vercel's: `next build` writes a bundle under `.arkor/` that Vercel does not read, and — measured on Next.js 16.3 — stops writing the file traces Vercel's own build writes (`next-server.js.nft.json` and `next-minimal-server.js.nft.json` are missing from `.next/` when an adapter is named). Vercel sets `VERCEL` on every build it runs, so a project that deploys to both names the adapter only when `VERCEL` is unset:

```ts title="next.config.ts" {5,8-10}
import { createRequire } from 'node:module';

import type { NextConfig } from 'next';

const onVercel = process.env.VERCEL !== undefined && process.env.VERCEL !== '';

const config: NextConfig = {
  ...(onVercel
    ? {}
    : { adapterPath: createRequire(import.meta.url).resolve('@stayingupwind/adapter') }),
};

export default config;
```

When `VERCEL` is set and `NEXT_ADAPTER_PATH` is unset, a standard `upwind build` runs the project's own `next build` on the Node.js version Vercel provides, including Node.js 22. It leaves the choice of adapter to `next.config`, skips local storage and prints this message.

```text nocopy
upwind: VERCEL is set, so this command names no adapter and publishes no storage — what runs is the project’s own `next build`. A `next.config` that names an adapter still names it; `NEXT_ADAPTER_PATH` names one for this build.
```

That is why the condition in `next.config` matters: a config that names an adapter outranks the nothing `upwind build` says there. With the conditional form, one `build` script serves both platforms. A job that runs on Vercel to produce a bundle rather than a Vercel deployment sets `NEXT_ADAPTER_PATH` and gets one. [Deploy on Vercel](/docs/deploy/vercel) has the rest.

## Monorepos and pnpm

Upwind resolves everything from the **app's directory**, not from the repository root or from wherever `upwind` itself is installed: the `next` that runs, the adapter it names, and `@stayingupwind/sdk`. In a workspace:

- **Install `upwind` and `@stayingupwind/adapter` in the app's own `package.json`**, beside its `next`, so that the adapter resolves from the app and is checked against the app's own Next.js as its peer.
- **Use `createRequire(import.meta.url).resolve(…)` in `next.config`**, for the reason [above](#why-createrequire-and-not-the-package-name): `next build` resolves a bare name from Next.js's own module, which under pnpm is in the store and cannot see your app's dependencies.
- **Run the scripts from the app's directory**, as `pnpm --filter web dev` does — or pass the directory: `upwind dev apps/web`, `upwind build apps/web`. Each command takes one directory, resolved to an absolute path, and uses it as the project for everything.
- **Storage during a build.** `upwind build` publishes the project's local storage to the pages it prerenders only when the app can reach `@stayingupwind/sdk`. It looks for the SDK from the app's directory, and — because pnpm does not hoist — also in any `node_modules/.pnpm` store from the app's directory upward, so a workspace package that depends on the SDK counts. A project that reads storage is prerendered by one build worker rather than several; see [Storage](/docs/storage/overview).
- **One storage owner at a time.** A directory of local storage belongs to one process: a dev server and a build of the **same app** cannot run at once, and neither can two dev servers of it. Different apps of the workspace each have their own `.upwind/`.

## Webpack

Upwind develops with Turbopack: `upwind dev` leaves the bundler to Next.js 16's default, which is Turbopack, and refuses `--webpack`.

For the production build:

| Build                                 | Status                                                                                      |
| ------------------------------------- | ------------------------------------------------------------------------------------------- |
| `next build` (Turbopack)              | Supported                                                                                   |
| `next build --webpack`, static export | Supported: a static export carries no built server code, so it is taken from either bundler |
| `next build --webpack`, SSR and PPR   | Experimental, on Cloudflare Workers, for pages on Next.js's default Node.js route runtime   |

`upwind build` passes no flags to `next build`, so a webpack build is always run directly, with `adapterPath` set in `next.config`:

::pm{type="exec" cmd="next build --webpack"}

That is a [plain `next build`](/docs/concepts/caching#a-plain-next-build): on Workers it has no cache host, so nothing in it is revalidated or cached, and `upwind deploy` does not take it.

:badge[Next release]{tone="next"} `upwind build` and `upwind deploy` take `--webpack` and pass it on to `next build`. The build is otherwise the one they always run, with the adapter and the runtime cache's host named, and a deploy takes it:

::pm{type="exec" cmd="upwind build --webpack"}

::pm{type="exec" cmd="upwind deploy --webpack"}

Give the flag to every run that builds. Without it, the build is Turbopack's, and Next.js stops a Turbopack build of a `next.config` that has a `webpack` function. `upwind deploy --prebuilt` deploys what `upwind deploy --build-only --webpack` built. [`upwind migrate`](#let-upwind-migrate-do-it) keeps the flag when it rewrites a `next build --webpack` script, and [`upwind try`](#try-it-on-a-copy-first) builds with it.

If you customize webpack's server `output.chunkFilename`, keep it a relative `.js` path under Next.js's `server/chunks` directory with no `.` or `..` segments, such as `lazy/[name].js`. The adapter refuses any other name, because the Worker looks chunks up by their traced file names.

## If the build fails

The build fails **on purpose** when the bundle would not run once deployed: the adapter audits every Function and refuses what it knows would break, before anything is uploaded. Each message starts with `upwind:` or `@stayingupwind/adapter:` and names the cause. The ones a first build meets most:

| The message says                                                                                                               | What to do                                                                                                                                                                |
| ------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| ``no `next` is installed in …``                                                                                                | Install `next` in the app itself, or pass the app's directory to the command.                                                                                             |
| `@stayingupwind/adapter is not installed in …`                                                                                 | Install the adapter as a dev dependency of the app.                                                                                                                       |
| `… could not patch …: …; this Next.js version is not supported`                                                                | Your Next.js is newer than the adapter knows. Use a release in `>=16.2.0 <17`, and report it.                                                                             |
| `the app Function would not run:` followed by a list                                                                           | See [The Function would not run](/docs/resources/troubleshooting#the-function-would-not-run).                                                                             |
| :badge[Next release]{tone="next"} `the app Function loads native Node.js addons, which Workers cannot run:` followed by a list | Use what the message names in place of each package: [npm packages](/docs/develop/npm-packages#native-addons) says how.                                                   |
| `the app server bundle is … MiB, over the 64.0 MiB limit`                                                                      | The Function is too large to upload. See [When an app cannot be split](/docs/develop/large-apps#when-an-app-cannot-be-split).                                             |
| `<route> does not fit in a Worker` :badge[Next release]{tone="next"}                                                           | One route is too large, and a route is not divided. The error names its largest files. See [the fix for each case](/docs/develop/large-apps#when-an-app-cannot-be-split). |
| `@stayingupwind/adapter: upwind.config.ts: …` (or `vercel.json`, `upwind.json`…)                                               | A cron schedule or config value the build cannot honour.                                                                                                                  |

:badge[Next release]{tone="next"} A build that succeeds may end with `Workers cannot run these parts of the packages this application uses`. That needs nothing from you unless a route uses that part: see [What the build tells you](/docs/develop/npm-packages#what-the-build-tells-you).

[Troubleshooting](/docs/resources/troubleshooting) has every message with its cause and fix. If yours is not there, or a page builds and is served differently from `next start`, [open an issue](https://github.com/arkorlab/upwind/issues/new) with your Next.js version, your `next.config` and the full message.

## Remove Upwind

Upwind writes nothing into your source except the lines you added, so removing it is the same diff in reverse.

::::steps
1. Restore the scripts

   Set `dev` back to `next dev` and `build` back to `next build`, with the flags you had.

2. Remove `adapterPath`

   Delete the `adapterPath` line from `next.config`, and the `createRequire` import if nothing else uses it. Without it, `next build` writes `.next/` alone.

3. Uninstall the packages

   Remove `upwind` and `@stayingupwind/adapter` from `devDependencies`, and `@stayingupwind/sdk` and `@stayingupwind/auth` if you added them, then install again with your package manager.

4. Delete the local directories

   ```sh
   rm -rf .arkor .upwind
   ```

   :::danger
   `.upwind/` holds your **local** database, key-value and object data, and the local development auth secret. Deleting it deletes that data for good. No deployment reads it, so a deployed app's data is not affected.
   :::
::::

What remains for you to replace is only what you chose to build on Upwind:

- **Code that imports `@stayingupwind/sdk`** — `db`, `kv`, `blob` and their named forms — needs another way to reach its database and storage.
- **Code that uses `@stayingupwind/auth`**, and the route it mounts at `/__upwind/auth`. `upwind dev` and `upwind build` write that route into your `app` directory as a generated file; once the auth config is gone, delete the file if it is still there.
- **`crons` in `upwind.config.ts`, `upwind.jsonc` or `upwind.json`.** A `vercel.json` that declares `crons` keeps working on Vercel as it is.

You can then also remove `.arkor/` and `.upwind/` from `.gitignore`.

## Related

::::cards
:::card{title="The dev server" href="/docs/develop/dev-server"}
Everything `upwind dev` does, every flag, and what it does differently from `next dev`.
:::

:::card{title="PostgreSQL, MySQL, MongoDB and Redis" href="/docs/storage/external-databases"}
Connect to the database your app already has, with the driver it uses now.
:::

:::card{title="npm packages" href="/docs/develop/npm-packages"}
The packages checked on Workers, and what to use in place of a native addon.
:::

:::card{title="Build output" href="/docs/concepts/build-output"}
What is in `.arkor/`, file by file.
:::

:::card{title="Configuration" href="/docs/develop/configuration"}
`upwind.config.ts`: cron jobs, Function splitting, and what else a project declares.
:::

:::card{title="Troubleshooting" href="/docs/resources/troubleshooting"}
Every error message, with its cause and the fix.
:::
::::
