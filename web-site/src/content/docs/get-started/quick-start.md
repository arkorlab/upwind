---
title: Quick start
description: Create a Next.js app wired to Upwind, run it and build it in about two minutes, then put it on your own Cloudflare account.
---

This guide creates a new Next.js 16 app with Upwind already wired in, runs and builds it on your machine, and puts it on Cloudflare. To add Upwind to an app you already have, see [Add Upwind to an existing app](/docs/get-started/existing-app) instead.

## Before you begin

- **Node.js 24.10 or later.** Check with `node --version`. `upwind` declares `node >=24.10`.
- **A package manager.** The commands below use pnpm; every command has an npm, Yarn and Bun form in the tabs. Pick one once and every tab on this site follows it.
- **No account**, until you deploy. Creating, running, building and previewing an app needs no account and no credentials. `create-upwind` and `upwind` send [anonymous usage data](/docs/reference/environment-variables#telemetry) unless you turn it off, for example with `UPWIND_TELEMETRY_DISABLED=1`.

:::prompt{title="Create an Upwind app and check it works" description="Paste into a coding agent in the folder where the new app should go."}
Create a new Next.js app wired to Upwind 0.10.0 and check that it works.

1. Run `pnpm create upwind my-app` (use `npm create upwind@latest my-app`, `yarn create upwind my-app` or `bun create upwind my-app` if this machine uses another package manager). Node.js must be 24.10 or later; stop and tell me if it is not.
2. Start the dev server with the `dev` script in the background, wait until `http://localhost:3000/__upwind/health` answers 200, then fetch `http://localhost:3000/` and confirm it answers 200. Stop the dev server.
3. Run the `build` script and confirm that `.arkor/bundle.json` exists.
4. Summarise what was created, which versions of `next`, `upwind` and `@stayingupwind/adapter` were installed, and anything the build warned about.
:::

## Create and run an app

:::steps
1. Create the app

   ::pm{type="create" pkg="upwind" args="my-app"}

   `create-upwind` asks one question at most — where to put the app — and you have answered it with `my-app`. It writes the app, starts a Git repository on `main`, installs the dependencies with the package manager you ran it with, and makes a first commit. It ends with `Created my-app.` and a `Git:` line that says what became of the repository: none is made when the directory is already inside one, and there is no commit yet when Git has no name and email to commit as, in which case it prints the commands that make it.

2. Start the dev server

   ```sh
   cd my-app
   pnpm dev
   ```

   ```console nocopy
     upwind 0.10.0 dev
     - Local:     http://127.0.0.1:3000
     - Internal:  http://127.0.0.1:3000/__upwind

     Applying modifyConfig from upwind
   ✓ Running next.config.ts took 30ms
     ✓ Next.js 16.5.3 ready in 1188ms
   ```

   `pnpm dev` runs `upwind dev`, which starts **your project's own Next.js dev server** — the same Turbopack, Fast Refresh and error overlay — behind a thin front door on the same port. "Applying modifyConfig from upwind" is Next.js loading the adapter that `next.config.ts` names.

3. Open the app

   Open [http://localhost:3000](http://localhost:3000) and edit `app/page.tsx`. The page updates as you save, exactly as it does under `next dev`.

4. Look behind the front door

   Open [http://localhost:3000/\_\_upwind](http://localhost:3000/__upwind). Upwind answers this path itself, never your app, so it responds even while the app compiles or fails to compile. It shows the versions in use, the address, the project directory and the adapter it resolved.

   `/__upwind/health` answers `200` once Next.js is ready and `503` until then — useful for a script that waits for the server:

   ```sh
   until curl -sf http://localhost:3000/__upwind/health; do sleep 1; done
   ```
:::

## Build the deployment bundle

Stop the dev server, and build:

```sh
pnpm build
```

```console nocopy
▲ Next.js 16.5.3 (Turbopack)
  Applying modifyConfig from upwind
  …
  Running onBuildComplete from upwind
@stayingupwind/adapter: NEXT_DEPLOYMENT_ID is not set; using dpl_LfhdyF2SR1pJ4wWBRrhZR. Assets will not carry a deployment id.
@stayingupwind/adapter: wrote .arkor/bundle.json (8 prerenders, 12 static files, 45 blobs)
```

`pnpm build` runs `upwind build`, which runs your own `next build` with the adapter plugged in. Alongside the usual `.next/`, the adapter writes the deployment bundle. Your app's server code becomes an `app` Function, and a `middleware` Function too when the app has a `proxy.ts` or `middleware.ts`:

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

## Put it on Cloudflare

See the build as a deployment first. [`upwind preview`](/docs/deploy/preview) serves `.arkor/` on your machine, on Cloudflare's own runtime, with the edge and the cache a deployment has:

::pm{type="run" script="preview"}

Then log in to your Cloudflare account, and deploy:

```sh
npx wrangler login
```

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

- `next`, `react` and `react-dom` are the app's own dependencies, as `^` ranges from the versions `create-upwind` was released with — `^16.5.3` for `next` in 0.10.0.
- `upwind` and `@stayingupwind/adapter` are dev dependencies at `create-upwind`'s own version (`^0.10.0`), so what scaffolds the project and what runs it start out as the same release.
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
