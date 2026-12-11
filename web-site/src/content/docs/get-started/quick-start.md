---
title: Quick start
description: Create a Next.js app wired to Upwind, run it behind the front door, and build its deployment bundle — in about two minutes.
---

This guide creates a new Next.js 16 app with Upwind already wired in, runs it locally, and builds the deployment bundle that a host serves. To add Upwind to an app you already have, see [Add Upwind to an existing app](/docs/get-started/existing-app) instead.

## Before you begin

- **Node.js 24 or later.** Check with `node --version`. The 0.4.0 packages declare `node >=24`; the next release of `upwind` raises that to 24.10, so 24.10 or later saves you an upgrade.
- **A package manager.** The commands below use pnpm; every command has an npm, Yarn and Bun form in the tabs. Pick one once and every tab on this site follows it.
- **No account.** Creating, running and building an app calls no service and needs no credentials.

:::prompt{title="Create an Upwind app and check it works" description="Paste into a coding agent in the folder where the new app should go."}
Create a new Next.js app wired to Upwind 0.4.0 and check that it works.

1. Run `pnpm create upwind my-app` (use `npm create upwind@latest my-app`, `yarn create upwind my-app` or `bun create upwind my-app` if this machine uses another package manager). Node.js must be 24 or later; stop and tell me if it is not.
2. In `my-app`, apply the two fixes 0.4.0 needs: pin `next` to exactly `16.4.5` (the 0.4.0 adapter cannot build Next.js 16.5) with the package manager's exact-version flag, then check that `package.json` says `"next": "16.4.5"` with no `^` (pnpm 10 keeps the `^` of a dependency already listed; remove it by hand if so), and change the `dev` script in `package.json` to `node --import @stayingupwind/adapter node_modules/upwind/dist/cli.js dev` (0.4.0's `upwind dev` otherwise stops at start). If `upwind --version` already prints a version newer than 0.4.0, skip this step.
3. Start the dev server with the `dev` script in the background, wait until `http://localhost:3000/__upwind/health` answers 200, then fetch `http://localhost:3000/` and confirm it answers 200. Stop the dev server.
4. Run the `build` script and confirm that `.arkor/bundle.json` exists.
5. Summarise what was created, which versions of `next`, `upwind` and `@stayingupwind/adapter` were installed, and anything the build warned about.
:::

## Create and run an app

:::steps
1. Create the app

   ::pm{type="create" pkg="upwind" args="my-app"}

   `create-upwind` asks one question at most — where to put the app — and you have answered it with `my-app`. It writes the app, installs its dependencies with the package manager you ran it with, and makes a first git commit — unless the directory is already inside a git repository, or git has no identity to commit with, in which case it makes none and says "Created my-app." instead of "Created my-app with a first commit.".

2. Apply the two 0.4.0 fixes

   Run these in `my-app` (`cd my-app`). The release you install today, 0.4.0, needs two changes before it runs. Both are fixed on `main`, and [Release status](/docs/resources/release-status) explains each; skip this step once `upwind --version` prints a newer version.

   Pin Next.js to 16.4. `create-upwind` 0.4.0 asks for `^16.4.2`, which now installs Next.js 16.5, and the 0.4.0 adapter cannot build 16.5:

   ::pm{type="install" pkg="next@16.4.5" exact}

   Check that `package.json` now says `"next": "16.4.5"`. pnpm 10 keeps the `^` of a dependency that is already listed, and writes `"^16.4.5"`: the lockfile still installs 16.4.5, but `pnpm update`, or an install without the lockfile, would bring 16.5 back. If you see the `^`, delete it by hand.

   Then load the adapter before the dev server starts. In `my-app/package.json`, change the `dev` script:

   ```json title="package.json"
   {
     "scripts": {
       "dev": "node --import @stayingupwind/adapter node_modules/upwind/dist/cli.js dev",
       "build": "upwind build"
     }
   }
   ```

   It is still `upwind dev`; without the change, 0.4.0 stops at start with `failed to bridge Next cache module`.

3. Start the dev server

   ```sh
   pnpm dev
   ```

   ```console nocopy
     upwind 0.4.0 dev
     - Local:     http://localhost:3000
     - Internal:  http://localhost:3000/__upwind

     Applying modifyConfig from upwind
   ✓ Running next.config.ts took 30ms
     ✓ Next.js 16.4.5 ready in 1188ms
   ```

   `pnpm dev` runs `upwind dev`, which starts **your project's own Next.js dev server** — the same Turbopack, Fast Refresh and error overlay — behind a thin front door on the same port. "Applying modifyConfig from upwind" is Next.js loading the adapter that `next.config.ts` names.

4. Open the app

   Open [http://localhost:3000](http://localhost:3000) and edit `app/page.tsx`. The page updates as you save, exactly as it does under `next dev`.

5. Look behind the front door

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
▲ Next.js 16.4.5 (Turbopack)
  Applying modifyConfig from upwind
  …
  Running onBuildComplete from upwind
@stayingupwind/adapter: NEXT_DEPLOYMENT_ID is not set; using dpl_LfhdyF2SR1pJ4wWBRrhZR. Assets will not carry a deployment id.
@stayingupwind/adapter: wrote .arkor/bundle.json (10 prerenders, 12 static files, 45 blobs)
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
The new app's `next.config.ts` sets `adapterPath`, so a `next build` started by anything that has never heard of Upwind — a CI step, a script — writes `.arkor/` too. `upwind build` sets the same adapter in the environment, so it needs nothing from that file. From the next release, `upwind build` also names Upwind's runtime cache, which only matters once the bundle is served by `upwind preview` or `upwind deploy`.
:::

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
├── package.json       # "dev": "upwind dev", "build": "upwind build"
├── postcss.config.mjs
├── tsconfig.json
└── README.md
```

- `next`, `react` and `react-dom` are the app's own dependencies, as `^` ranges from the versions `create-upwind` was released with — `^16.4.2` for `next` in 0.4.0, which is why step 2 pins it.
- `upwind` and `@stayingupwind/adapter` are dev dependencies at `create-upwind`'s own version (`^0.4.0`), so what scaffolds the project and what runs it start out as the same release.
- There is no ESLint, no `src/` directory and no component library.
- There is no `start` script, on purpose: a Cloudflare deployment needs no server of yours. See [Why is there no start script?](/docs/resources/faq#why-is-there-no-start-script)

:::details[Options of `create-upwind`]
| Option                                               | What it does                                                                             |
| ---------------------------------------------------- | ---------------------------------------------------------------------------------------- |
| `--use-npm`, `--use-pnpm`, `--use-yarn`, `--use-bun` | Install with this package manager instead of the one you ran `create upwind` with.       |
| `--skip-install`                                     | Write the app and install nothing.                                                       |
| `--no-git`                                           | Do not make the first commit.                                                            |
| `--no-agents-md`                                     | Leave `AGENTS.md` out. `upwind dev` may still write it later, wherever `next dev` would. |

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

:::card{title="Preview the build" href="/docs/deploy/preview" badge="Next release"}
Serve `.arkor/` on your machine the way it is deployed: an edge in front, the cache behind.
:::

:::card{title="Deploy" href="/docs/deploy/cloudflare" badge="Next release"}
Put the app on your own Cloudflare account with `upwind deploy`.
:::
::::
