---
title: Quick start
description: Create a Next.js app wired to Upwind, run it and build it in about two minutes, then put it on your own Cloudflare account.
---

Start a new Next.js 16 app and try it on the Workers runtime on your machine. You can stop there or publish it on Cloudflare. Already have an app? [Try it on a copy first](/docs/get-started/existing-app#try-it-on-a-copy-first).

## Before you begin

- **Node.js 24.10 or later.** Check with `node --version`. `upwind` declares `node >=24.10`.
- **A package manager.** The commands below use pnpm; every command has an npm, Yarn and Bun form in the tabs. Pick one once and every tab on this site follows it.
- **No account**, until you deploy. Creating, running, building and previewing an app needs no account and no credentials. `create-upwind` and `upwind` send [anonymous usage data](/docs/reference/environment-variables#telemetry) unless you turn it off, for example with `UPWIND_TELEMETRY_DISABLED=1`.

:::prompt{title="Create an Upwind app and check it works" description="Paste into a coding agent in the folder where the new app should go."}
Create a new Next.js app wired to Upwind and check that it works.

1. Run `pnpm create upwind my-app` (use `npm create upwind@latest my-app`, `yarn create upwind my-app` or `bun create upwind my-app` if this machine uses another package manager). Node.js must be 24.10 or later; stop and tell me if it is not.
2. In the new app, start the `dev` script in the background. At the address it prints, wait up to 120 seconds for `/__upwind/health` to return 200. Confirm that `projectDir` at `/__upwind` points to this app and that `/` returns 200. Always stop the server you started.
3. Run the `build` script. Confirm this build succeeded and reported writing `.arkor/bundle.json`, then run the project's own `upwind preview --check`. Do not sign in or deploy.
4. Report the installed versions of `next`, `upwind` and `@stayingupwind/adapter`, what worked in Next.js development and on local Workers, any warnings and what went untested. Give me the command to preview the build in a browser.
:::

## Create and run an app

:::steps
1. Create the app

   ::pm{type="create" pkg="upwind" args="my-app"}

   `create-upwind` asks one question at most — where to put the app — and you have answered it with `my-app`. It writes the app, starts a Git repository on `main`, installs the dependencies with the package manager you ran it with, and makes a first commit. It ends with `Created my-app.` and a `Git:` line that says what became of the repository: none is made when the directory is already inside one, and there is no commit yet when Git has no name and email to commit as, in which case it prints the commands that make it.

2. Start the dev server

   ```sh
   cd my-app
   ```

   ::pm{type="run" script="dev"}

   ```console nocopy
     upwind dev 0.11.0

     Local   http://127.0.0.1:3000
     Status  http://127.0.0.1:3000/__upwind

     Same Next.js server as `next dev`.
     Upwind adds local storage in .upwind/. Nothing gets deployed.

     Applying modifyConfig from upwind
   ✓ Running next.config.ts took 30ms
     ✓ Next.js 16.5.3 ready in 1188ms
   ```

   The `dev` script runs `upwind dev`, which starts the same Next.js server as `next dev`. `Applying modifyConfig from upwind` means Next.js loaded Upwind's settings. That's expected. A [`turbopack.root` warning](/docs/resources/troubleshooting#the-turbopackroot-warning) only comes up in some projects. It tells you where Next.js will look for your files.

3. Open the app

   Open the `Local` URL ([http://127.0.0.1:3000](http://127.0.0.1:3000) here) and edit `app/page.tsx`. Next.js still renders your pages, so the page updates as you save and you still see `/_next/static/…` in DevTools.

4. Check that Upwind is running

   Open the printed URL ending in [`/__upwind`](http://127.0.0.1:3000/__upwind) (two underscores). Upwind answers directly with JSON. Look for `"ready": true` and a path in `adapter`. Use the full `Local` URL below, including the hostname and port. This checks once. For CI, [wait for readiness with a timeout](/docs/develop/dev-server#wait-for-the-server-from-a-script).

   ```sh
   curl -i http://127.0.0.1:3000/__upwind/health
   ```

   This returns `503` while Next.js starts and `200` once it is ready. See [how to check the server and the adapter separately](/docs/develop/dev-server#how-to-tell-upwind-is-running).
:::

## Build the deployment bundle

Stop the dev server with Ctrl-C. This next step prepares a local build for Workers. Nothing goes live.

::pm{type="run" script="build"}

```console nocopy
▲ Next.js 16.5.3 (Turbopack)
  Applying modifyConfig from upwind
  …
  Running onBuildComplete from upwind
@stayingupwind/adapter: NEXT_DEPLOYMENT_ID is not set; using dpl_LfhdyF2SR1pJ4wWBRrhZR. Assets will not carry a deployment id.
@stayingupwind/adapter: wrote .arkor/bundle.json (8 prerenders, 12 static files, 45 blobs)
```

The `build` script runs `upwind build`, which runs your own `next build` with the adapter plugged in. Alongside the usual `.next/`, the adapter writes the deployment bundle. Your app's server code becomes an `app` Function, and a `middleware` Function too when the app has a `proxy.ts` or `middleware.ts`:

```text title=".arkor/"
.arkor/
├── bundle.json        # the manifest: routing, prerenders, static files, cron jobs, Functions
├── dependencies.json  # what each Function bundles and imports, for review
└── blobs/             # every file bundle.json names, as <sha256>: static files, prerenders, Function code
```

That directory is the whole deployment: it is what a host uploads and serves. [Build output](/docs/concepts/build-output) explains each part.

:::tip[A plain `next build` writes the same bundle]
The new app's `next.config.ts` sets `adapterPath`, so a `next build` started by anything that has never heard of Upwind — a CI step, a script — writes `.arkor/` too. `upwind build` sets the same adapter in the environment, so it needs nothing from that file. `upwind build` also names Upwind's runtime cache, which only matters once the bundle is served by `upwind preview` or `upwind deploy`.
:::

## Try the build locally

First check that the latest build succeeded and printed `wrote .arkor/bundle.json`. [`upwind preview`](/docs/deploy/preview) serves the build in `.arkor/` on the Workers runtime on your machine. No Cloudflare account is needed.

::pm{type="run" script="preview"}

Open the URL it prints. To see an edit, stop the preview with Ctrl-C, build again and restart the preview. For a check without a browser, use `--check`. It prints the results and exits.

::pm{type="run" script="preview" args="--check"}

## Put it on Cloudflare

If you're just trying Upwind, you're done. Publishing creates resources in your Cloudflare account. You'll need [Workers Paid, R2 and a `workers.dev` subdomain](/docs/deploy/cloudflare#before-you-begin).

Log in, then check the plan. The dry run builds locally and can read your account. It leaves the account unchanged.

```sh
npx wrangler login
```

::pm{type="exec" cmd="upwind deploy --dry-run"}

Ready to go live? On your first deployment, visitors can reach the app as soon as the edge Worker uploads, before checks finish.

::pm{type="exec" cmd="upwind deploy"}

The run ends with the address your app is live at. [Deploy to Cloudflare](/docs/deploy/cloudflare) says what the account needs, and goes through the first deploy step by step.

## What the app contains

`create-upwind` writes the shape `create-next-app --empty` writes, with Tailwind CSS 4, and nothing else:

```text
my-app
├── .gitignore         # includes .arkor/ and .upwind/
├── AGENTS.md          # Next.js's own rules for coding agents, word for word
├── app/
│   ├── globals.css    # @import "tailwindcss";
│   ├── layout.tsx
│   └── page.tsx
├── next.config.ts     # sets adapterPath
├── package.json       # "dev": "upwind dev", "build": "upwind build", "preview": "upwind preview"
├── pnpm-workspace.yaml  # with pnpm only: which dependencies may run their build scripts
├── postcss.config.mjs
├── tsconfig.json
└── README.md
```

- `next`, `react` and `react-dom` are the app's own dependencies, as `^` ranges from the versions `create-upwind` was released with — `^16.5.3` for `next` in 0.11.0.
- `create-upwind` pins both dev dependencies, `upwind` and `@stayingupwind/adapter`, to its exact version (`0.11.0`).
- There is no ESLint, no `src/` directory and no component library.
- There is no `start` script, on purpose: a Cloudflare deployment needs no server of yours. See [Why is there no start script?](/docs/resources/faq#why-is-there-no-start-script)

:::details[Options of `create-upwind`]
| Option                                               | What it does                                                                             |
| ---------------------------------------------------- | ---------------------------------------------------------------------------------------- |
| `--use-npm`, `--use-pnpm`, `--use-yarn`, `--use-bun` | Install with this package manager instead of the one you ran `create upwind` with.       |
| `--skip-install`                                     | Write the app and install nothing.                                                       |
| `--no-git`                                           | Make no Git repository, and so no first commit.                                          |
| `--no-agents-md`                                     | Leave `AGENTS.md` out. `upwind dev` may still write it later, wherever `next dev` would. |
| `--no-telemetry`                                     | Send no anonymous usage data from this run.                                              |

Every option is in the [`create-upwind` reference](/docs/reference/create-upwind).
:::

## Next steps

::::cards
:::card{title="How it works" href="/docs/concepts/how-it-works"}
What the adapter does inside `next build`, and what serves the bundle afterwards.
:::

:::card{title="Read and write storage" href="/docs/storage/overview"}
A database, a key-value store and object storage, with nothing to configure.
:::

:::card{title="Sign users in" href="/docs/storage/auth"}
Better Auth from one file, with a stand-in for the provider while you develop.
:::

:::card{title="Deploy from CI" href="/docs/deploy/ci"}
Build, check and deploy from GitHub Actions, and roll back.
:::
::::
