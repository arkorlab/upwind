---
title: The dev server
sidebar: Dev server
description: Run the same dev server as `next dev` with local D1, KV and R2 storage under `.upwind/`. Check your server at `/__upwind`.
---

`upwind dev` starts the same Next.js server as `next dev`. Edit a page and save it. You'll see the same Fast Refresh, Turbopack and error overlay you're used to.

Upwind adds a status URL at `/__upwind` and starts local D1, KV and R2 storage under `.upwind/`. You can try them without a Cloudflare account. Starting dev doesn't publish your app.

::diagram{name="development" alt="upwind dev holds the port; it answers /__upwind and /__upwind/health itself and hands every other request, and WebSocket upgrades, to the project's Next.js dev server running in the same process."}

## How to tell Upwind is running

Next.js still renders your pages under `upwind dev`. The scripts and styles you see in DevTools still load from `/_next/static/…`.

1. **Check the server.** Open the URL ending in `/__upwind` (two underscores) printed at startup. Upwind answers it with JSON. Once you see `"ready": true`, open the app at the `Local` URL too.
2. **Check the adapter.** `Applying modifyConfig from upwind` means Next.js loaded Upwind's settings. Even `next dev` can print this line when `next.config` sets `adapterPath`. If you also see a [`turbopack.root` warning](/docs/resources/troubleshooting#the-turbopackroot-warning), Next.js is telling you which folders it can look in for your code.
3. **Try Workers locally.** Stop the server with Ctrl-C and run `upwind build`. Check that it succeeded and printed `wrote .arkor/bundle.json` this time. A Node.js build can leave an older Workers bundle on disk. Run [`upwind preview`](/docs/deploy/preview) to serve the new Workers build on your machine. You don't need a Cloudflare account.

## Before you begin

- **Node.js 24.10 or later.** `upwind` declares `node >=24.10`. Running it on Bun is [experimental](#nodejs-versions).
- **Next.js installed in the project.** `upwind dev` carries no copy of Next.js. It runs the `next` your project depends on (16.2 or later 16.x), and refuses to start without one.
- **`@stayingupwind/adapter` installed in the project** (recommended). Without it the server still runs, but nothing reserves `/__upwind` inside Next.js's own router, and local Durable Objects cannot run. See [The prefix is reserved twice](#the-prefix-is-reserved-twice).
- **A `dev` script that runs `upwind dev`.** A project from `create-upwind` already has one. To add Upwind to an existing app, see [Add Upwind to an existing app](/docs/get-started/existing-app).

:::prompt{title="Wire a script that waits for the dev server" description="Paste into a coding agent in your Next.js project. It adds a script that starts `upwind dev`, waits for it, and runs a command against it."}
Add a way to start this project's Upwind dev server, wait until it is ready, run a command against it, and stop it.

1. Check that `package.json` has a `dev` script that runs `upwind dev`, and that `upwind` is installed as a dev dependency. If not, stop and tell me.
2. Create `scripts/with-dev-server.sh` (make it executable) that:
   - starts the `dev` script in the background with the package manager this project already uses, passing `--port "${PORT:-3000}"` after `--` if the package manager needs it, and records its PID;
   - reads the full `Local` URL from this run, including the hostname and port, and exports it as `APP_URL`. Poll `$APP_URL/__upwind/health` with `curl --fail` once a second for HTTP 200. Stop with an error if the server exits or 120 seconds pass. Verify the `projectDir` at `$APP_URL/__upwind` belongs to this app.
   - runs the command it was given as arguments (`"$@"`), keeps its exit code, then stops the dev server with `kill -INT <pid>` and waits for it to exit;
   - exits with the command's exit code.
3. Add a `with-dev` script to `package.json` that runs `scripts/with-dev-server.sh`.
4. Verify it by running `with-dev sh -c 'curl -sf "$APP_URL/"'`. Confirm it prints the home page HTML, exits 0 and leaves no server running on the chosen port.

Do not change `next.config.*`, any page, route or component, or the existing `dev` and `build` scripts. Do not delete `.upwind/`. Report the files you created and the output of the verification run.
:::

## Start the server

::pm{type="run" script="dev"}

```console nocopy
  upwind 0.10.0 dev
  - Local:     http://127.0.0.1:3000
  - Internal:  http://127.0.0.1:3000/__upwind

  Applying modifyConfig from upwind
✓ Running next.config.ts took 130ms
  ✓ Next.js 16.5.3 ready in 971ms
```

The two addresses are printed as soon as the port is bound, before Next.js has compiled anything. Next.js then prints its own messages as it loads `next.config`. The `✓ Next.js … ready` line follows once Next.js has prepared. Until then, the server is already listening: a request for `/__upwind` is answered at once, and any other request waits until Next.js is ready, then goes through. If Next.js fails to start, the requests that were waiting are answered `500 Internal Server Error`.

Stop the server with Ctrl-C. It exits with code `0`.

## Options

```text nocopy
upwind dev [directory] [options]
```

| Option             | Value                    | Default                   | What it does                                                                                                                                                                            |
| ------------------ | ------------------------ | ------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `[directory]`      | a path                   | `.`                       | The Next.js project to run. Resolved to an absolute path once, and used for everything: Next.js's `dir`, the adapter lookup, the config watch, and `.upwind/`. At most one is accepted. |
| `-p`, `--port`     | `0`–`65535`              | `$PORT`, else `3000`      | The port to listen on. `0` lets the operating system pick one.                                                                                                                          |
| `-H`, `--hostname` | a hostname or IP address | see [Hostname](#hostname) | The address to bind. `[::1]` is accepted and the brackets removed.                                                                                                                      |
| `--remote-ai`      | —                        | off                       | Connect the declared Workers AI bindings to your Cloudflare account. See [Workers AI](#workers-ai).                                                                                     |
| `-v`, `--version`  | —                        | —                         | Print Upwind's version and exit.                                                                                                                                                        |
| `-h`, `--help`     | —                        | —                         | Print the help, without the options few runs need, and exit.                                                                                                                            |
| `--help-all`       | —                        | —                         | Print the help with every option, `--remote-ai` among them, and exit.                                                                                                                   |
| `--`               | —                        | —                         | Everything after it is the directory, even `--help`.                                                                                                                                    |

```sh
upwind dev                      # this directory, port $PORT or 3000
upwind dev apps/web             # another project directory
upwind dev -p 4000 -H 0.0.0.0   # port 4000, every interface
PORT=4000 upwind dev            # the same port, from the environment
upwind dev -- --help            # a directory literally named --help
```

When you run it through a package manager script, pass the options after the script name: `pnpm dev -p 4000`, `npm run dev -- -p 4000`.

### Port

The port is decided in this order: `--port`, then the `PORT` environment variable, then `3000`. An empty `PORT` counts as unset.

- **Digits only.** `1e3`, `0x10`, or `3000` with a space before it, are refused with ``upwind: a port has to be a whole number from 0 to 65535, and `1e3` is not``. The same check applies to a `PORT` from the environment.
- **A port in use moves up**, as `next dev` does. The server warns `upwind: port 3000 is in use, trying 3001 instead` and tries the next one, up to ten times. The banner shows the port it ended up on.
- **The port survives restarts.** When the server restarts (below), it takes the same port again, including one the operating system picked for `--port 0`, so a browser tab or script keeps working.

### Hostname

Without `--hostname`, the server binds `127.0.0.1` only, so nothing else on the network can reach it. Pass `-H 0.0.0.0` to reach the server from another device. The banner shows the address the server binds, and `localhost` for a wildcard address (`0.0.0.0`, `::`).

### Flags that are refused

Apart from `--port` and `--hostname`, `next dev`'s flags are refused rather than quietly ignored. These include `--experimental-https`, `--inspect`, `--turbopack` and `--webpack`. An unknown flag prints ``upwind: `upwind dev` does not take --inspect.`` and where the help is, and exits with code `1`. So does a second directory: ``upwind: `upwind dev` takes at most one directory, and was given 2``.

- **Bundler.** Development always uses Next.js's default, Turbopack.
- **Inspector.** To debug the server, set `NODE_OPTIONS=--inspect` in the environment instead. Node.js reads it, not the CLI.
- **HTTPS.** There is no HTTPS option. Put a local TLS proxy in front if you need one.

## How it wraps `next dev`

`upwind dev` listens on the port, and Next.js runs **in the same process** behind it, started the way Next.js documents a [custom server](https://nextjs.org/docs/app/guides/custom-server): `next({ dev: true })`, `prepare()`, `getRequestHandler()`. That handler is a thin wrapper over the same request handlers the `next dev` worker runs. So there is no second server and no proxy hop:

```text nocopy
client → upwind's HTTP server
          ├─ /__upwind, /__upwind/… → answered by upwind; Next.js never sees it
          └─ everything else        → your Next.js dev server (Turbopack, HMR, error overlay)
```

What Next.js's own parent process does, `upwind dev` does too:

- **It prints the banner.**
- **It restarts the server when asked.** A restart has to be a new process, because what it throws away is everything the old one loaded. So `upwind dev` is two processes: a supervisor that you started, and a child that serves. When the child leaves with exit code `77` (Next.js's own `RESTART_EXIT_CODE`), the supervisor starts a new child on the same port and prints `upwind: <reason>; restarting...`.
- **It keeps `AGENTS.md`** the way `next dev` keeps it (and, before Next.js 16.4, a `CLAUDE.md` beside it), with the project's own Next.js writing the agent-rules block. It calls the same agent-rules and (from Next.js 16.5) upgrade-instructions functions `next dev` calls, so the blocks are written at the moments the project's Next.js decides, and `agentRules: false` and `experimental.agentUpgrade: false` take them out, as they do under `next dev`. It does not write the agent-feedback block `next dev` 16.4 and later also keeps (`experimental.agentFeedback`).

### What restarts the server

| Change                                                                                 | Why                                                                                                                                       |
| -------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------- |
| `next.config.js`, `.mjs`, `.ts` (and `.mts` where Node.js strips types)                | The names are read from the project's own Next.js, so they match what `next dev` watches. The restart reason is `next.config.ts changed`. |
| `auth.ts` (or `.tsx`, `.mts`, `.js`, `.jsx`, `.mjs`), at the project root or in `src/` | Upwind reads the auth config only at startup. See [Authentication](/docs/storage/auth).                                                   |
| The source of a local Durable Object class or one of its dependencies                  | The class runs in its own local Worker, built at startup. See [Local Durable Objects](#local-durable-objects).                            |
| The error overlay's **Restart** button                                                 | Next.js's own button, patched to reach the supervisor.                                                                                    |

The watch follows symbolic links and waits 150 ms for a burst of saves to settle. `upwind.config.ts`, `upwind.jsonc`, `upwind.json` and `vercel.json` are **not** watched: `upwind dev` does not read them; they matter to `upwind build`. Next.js reloads `.env` files itself when they change, as it does under `next dev`.

When you stop the server, the supervisor gives the child 2 seconds to close before it kills it. Before a restart, or when you stop it while it is still starting, the child gives its cleanup 1.5 seconds; past that it warns `upwind: could not finish resource cleanup before exiting` and leaves anyway.

### Exit codes

| Code      | When                                                                                          |
| --------- | --------------------------------------------------------------------------------------------- |
| `0`       | You stopped it (Ctrl-C, or `SIGTERM` sent to the supervisor).                                 |
| `1`       | It could not start: a bad option, no `next` installed, a port that stayed taken.              |
| `128 + n` | The serving process was ended by signal `n` from elsewhere (for example `137` for `SIGKILL`). |
| other     | The serving process's own exit code.                                                          |

### The banner

```console nocopy
  upwind 0.10.0 dev
  - Local:     http://127.0.0.1:3000
  - Internal:  http://127.0.0.1:3000/__upwind

  Applying modifyConfig from upwind
✓ Running next.config.ts took 130ms
  ✓ Next.js 16.5.3 ready in 971ms
```

- **The version line** is Upwind's own version.
- **Local** is the address to open. A wildcard bind is shown as `localhost`.
- **Internal** is the `/__upwind` endpoint on the same address. :badge[Next release]{tone="next"} Look for **Local** and **Status** at the top of your terminal. If a config change restarts the server, Upwind repeats the local URL and skips the introduction.
- **The lines between** are Next.js's own, as it loads `next.config` (the first is the adapter's `modifyConfig`).
- **Ready** is the project's Next.js version and the time from start to ready.

When the project's Next.js is older than the newest release carrying security fixes that Upwind knows of, a warning appears right under the ready line: `upwind: Next.js 16.2.0 is older than <version>, the first release with the newest security fixes that upwind knows of, and a development run is the one that optimizes images itself — <link>`. Nothing is refused; upgrade `next` when you can.

## `/__upwind` and `/__upwind/health`

The front door answers `/__upwind` itself, never your app. It answers while the app compiles and while a compile is failing. [The front door](/docs/concepts/front-door) explains why it exists.

| Path               | Answers                                                                                                               |
| ------------------ | --------------------------------------------------------------------------------------------------------------------- |
| `/__upwind`        | `200` with what this run is: versions, address, project directory, the adapter it named.                              |
| `/__upwind/health` | `200` `{"status":"ready","uptimeMs":…}` once Next.js is ready; `503` `{"status":"starting","uptimeMs":…}` until then. |

Use the full `Local` URL printed by this run, including the hostname and port. Replace `http://127.0.0.1:3000` in this example if yours differs.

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

`adapter` is `null` when there is no adapter; `next` and `readyInMs` are `null` until Next.js is ready. Every answer here follows the same rules:

- **`GET` and `HEAD` only.** Any other method gets `405` with `allow: GET, HEAD`.
- **JSON, never cached.** `content-type: application/json; charset=utf-8`, `cache-control: no-store`, and an `x-upwind-run` header naming this run.
- **No `access-control-allow-origin`.** A page on another origin can send a request here but cannot read the answer.
- **Only for this machine's own names.** The `Host` (and every `x-forwarded-host`) must be an IP address, `localhost` or a `*.localhost` name, or the `--hostname` you passed. Anything else gets `403` `/__upwind is answered for this machine's own names only`. This stops a DNS-rebinding page from reading it.
- **An unknown path lists the known ones.** `/__upwind/nope` gets `404` `{"error":"no upwind endpoint at /__upwind/nope","endpoints":[…]}`. A trailing slash is accepted.
- **HTTP only.** These are not WebSocket endpoints.

`/__upwind/auth` is the one exception: it belongs to the app's [authentication](/docs/storage/auth) route, so the front door hands it to Next.js.

### Wait for the server from a script

Start the dev server first. Set `APP_URL` to the full `Local` URL from this run, including a custom hostname or port. This example waits for that server to answer with HTTP 200 before running tests.

```sh
APP_URL=${APP_URL:-http://127.0.0.1:3000}
http_code=$(curl --fail --silent --show-error --max-time 3 --retry 60 \
  --retry-delay 1 --retry-connrefused --retry-max-time 60 \
  --output /dev/null --write-out '%{http_code}' "$APP_URL/__upwind/health") &&
  test "$http_code" = 200 &&
  pnpm exec playwright test
```

`--fail` makes a `503` count as a failure and `--retry` tries again. The retry window is 60 seconds. Each request gets at most 3 seconds. Stop the server you started when the job ends, even on failure.

### The prefix is reserved twice

The front door answers `/__upwind` before Next.js sees the request. But a request can also reach Next.js's router from inside: a middleware that rewrites to `/__upwind/…`, or a request Next.js makes of itself. Without a reservation, a catch-all route such as `app/[...slug]/page.tsx` would answer it.

So `upwind dev` points Next.js at `@stayingupwind/adapter` while it loads `next.config`, through `NEXT_ADAPTER_PATH`, but only if that variable is unset. An `adapterPath` in `next.config` wins over it. The adapter then puts `/__upwind` in `beforeFiles`, ahead of your routes, pointing at this server's address. Both variables are set only while the config loads and are put back afterwards, so nothing the project starts inherits them.

The server warns when it cannot reserve the prefix, and still answers `/__upwind` first:

- `upwind: @stayingupwind/adapter is not installed in this project, so nothing reserves /__upwind inside Next.js's own routing — this server still answers it first`
- `upwind: no address of this socket can be named in a Next.js rewrite, so nothing reserves /__upwind inside Next.js's own routing — this server still answers it first` — printed when `--hostname` is an IPv6 address, or when the server cannot reach itself at the address it would name.

Under a plain `next dev`, nothing is reserved.

## Local storage under `.upwind/`

`upwind dev` starts the project's storage before Next.js: a D1 database, a KV namespace and an R2 bucket, run locally on Miniflare (the runtime a Cloudflare deployment uses), and published to your code through `@stayingupwind/sdk`. Their names are `UPWIND_D1`, `UPWIND_KV` and `UPWIND_R2`. :badge[Next release]{tone="next"} Where your configuration file names stores of its own, those are bound in their place, and a change to the file restarts the server. [Storage](/docs/storage/overview) covers how to read and write them.

Everything is kept in `.upwind/`, in the project directory. It is local data: no build or deployment reads it, and it belongs in `.gitignore` (a `create-upwind` app already has it there).

| Path                       | What it holds                                                                                                                                                   |
| -------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `.upwind/d1/`              | The local D1 database.                                                                                                                                          |
| `.upwind/kv/`              | The local KV namespace.                                                                                                                                         |
| `.upwind/r2/`              | The local R2 bucket.                                                                                                                                            |
| `.upwind/do/`              | Local Durable Object storage (SQLite), when the project registers classes.                                                                                      |
| `.upwind/workflows/`       | Local Cloudflare Workflow state.                                                                                                                                |
| `.upwind/owners/`          | One empty file per running process that holds the storage, named by its PID.                                                                                    |
| `.upwind/kept-stores.json` | :badge[Next release]{tone="next"} Which of [the stores you name](/docs/storage/overview#two-databases-in-one-project) holds the data from before you named any. |
| `.upwind/auth/secret`      | The local signing key for [authentication](/docs/storage/auth), readable by your user only.                                                                     |
| `.upwind/node-cache/`      | The cache of `upwind start` on the [Node.js target](/docs/deploy/node).                                                                                         |
| `.upwind/deploy/`          | A file `upwind build` writes for the runtime cache.                                                                                                             |

Miniflare names each storage directory after its own plugin, and may create others beside these.

### Reset local data

Stop the dev server, then delete the directory:

```sh
rm -rf .upwind
```

The next run starts from empty storage. This also deletes local Durable Object data and the local auth secret, which signs out every local session.

:::caution
Only one process can hold a project's storage at a time. A dev server and `upwind build` cannot run on the same project at once, and neither can two dev servers. The second one says so and publishes no storage:

`upwind: another process (12345) is already using this project's local storage (.upwind/), so nothing is published in this run — a dev server and a build cannot use it at the same time, and neither can two dev servers on the same project. If nothing is using it, delete .upwind/owners/`

Entries for processes that no longer exist are cleared automatically. Delete `.upwind/owners/` by hand only when you are sure nothing is running.

With Next.js 16.4, a second dev server in the same directory then goes no further: Next.js itself refuses it (`Another next dev server is already running.`), and it exits with code `1`.
:::

When storage cannot start, the dev server keeps running without it, and `db`, `kv` and `blob` find nothing:

| Message                                                                                                                                                | Cause                                                                 |
| ------------------------------------------------------------------------------------------------------------------------------------------------------ | --------------------------------------------------------------------- |
| `upwind: this project's local storage did not come up within 20s, so nothing is published in this run`                                                 | Miniflare took longer than 20 seconds to start.                       |
| ``upwind: could not start this project's local storage (<reason>) — nothing is published, so `db`, `kv()` and `blob()` will find nothing in this run`` | Any other startup failure. The reason is the first line of the error. |

## Local Durable Objects

The project's Durable Object classes run locally too, each in its own local Worker with a SQLite namespace persisted in `.upwind/`. Register them in the environment before starting the server, as a JSON array of `{ name, module, className }` (and an optional positive integer `definitionRevision`). Modules are relative to the project directory:

```sh
export UPWIND_DURABLE_OBJECTS='[{"name":"COUNTERS","module":"src/counter.ts","className":"Counter"}]'
pnpm dev
```

- **No object is constructed at startup.** The first call from your app runs the class.
- **Editing the class, or anything it imports, restarts the server** and keeps its data. Changing the registration itself needs a fresh `upwind dev`.
- **It needs the adapter.** Without it the server says `install @stayingupwind/adapter to run local Durable Objects`.
- **A failure leaves the rest running.** `upwind: could not prepare a local Durable Object; other local resources remain available`.

Set the variable in your shell, not in `.env`: local storage starts before Next.js reads `.env` files. [Durable Objects](/docs/storage/durable-objects) has the class and request-handler code.

### Local Workflows and Containers

`upwind dev` also runs these locally, from the same kind of registration:

- **Cloudflare Workflows.** `UPWIND_CLOUDFLARE_WORKFLOWS='[{"name":"JOBS","module":"src/jobs.ts","className":"Job"}]'`. The class extends `WorkflowEntrypoint` from `cloudflare:workers`. Steps, sleeps, retries, event waits and instance controls run locally, and state is kept in `.upwind/`. No account is needed. See [Workflows](/docs/storage/workflows).
- **Containers.** A Durable Object registration can carry a `container` (a Dockerfile or an image). It needs a running Docker-compatible engine; images are built or pulled for `linux/amd64`. Editing the Dockerfile or `.dockerignore` restarts the server. See [Containers](/docs/storage/containers).

## Workers AI

There is no local AI emulator. Declare your AI binding names, and calls give a clear error rather than a missing binding:

```sh
export UPWIND_AI_BINDINGS='["AI"]'
pnpm dev
```

A call then fails with `Workers AI is disabled locally; declare UPWIND_AI_BINDINGS and use upwind dev --remote-ai with CLOUDFLARE_ACCOUNT_ID and CLOUDFLARE_API_TOKEN`. To use real Workers AI on your own account (and be charged for it), pass `--remote-ai` with both credentials set:

```sh
CLOUDFLARE_ACCOUNT_ID=… CLOUDFLARE_API_TOKEN=… pnpm dev --remote-ai
```

The credentials are taken out of the environment your app sees. Use a token limited to what Workers AI needs. Without the credentials, the server warns `upwind: remote AI requires CLOUDFLARE_ACCOUNT_ID and CLOUDFLARE_API_TOKEN; local storage remains available`. If the connection fails, or does not start within 15 seconds, it warns `upwind: could not connect remote AI; check Cloudflare credentials and permissions; local storage remains available`. [Workers AI](/docs/storage/ai) has the details.

## WebSockets

`upwind dev` serves [WebSocket Route Handlers](/docs/develop/websockets) with the same `WebSocketPair` and `101` response a deployment uses. Next.js handles its own HMR socket and origin checks first. Accepted connections close when the server stops or restarts.

To keep a plain `next dev` instead, preload the development bridge:

```sh
NODE_OPTIONS="${NODE_OPTIONS:+$NODE_OPTIONS }--import upwind/websocket-dev" pnpm exec next dev
```

## Environment variables in development

Next.js loads `.env`, `.env.local`, `.env.development` and `.env.development.local` in the serving process, as it does under `next dev`. `NODE_ENV` is `development`. [Environment variables](/docs/develop/environment-variables#in-development) covers what else `upwind dev` sets and takes away.

The variables `upwind dev` itself reads:

| Variable                                        | Read for                                                                             |
| ----------------------------------------------- | ------------------------------------------------------------------------------------ |
| `PORT`                                          | The port, when `--port` is not given.                                                |
| `UPWIND_DURABLE_OBJECTS`                        | [Local Durable Objects](#local-durable-objects).                                     |
| `UPWIND_AI_BINDINGS`                            | [Workers AI](#workers-ai) binding names.                                             |
| `CLOUDFLARE_ACCOUNT_ID`, `CLOUDFLARE_API_TOKEN` | `--remote-ai` only.                                                                  |
| `UPWIND_CLOUDFLARE_WORKFLOWS`                   | Local Workflows.                                                                     |
| `NEXT_ADAPTER_PATH`                             | Left alone when set: an adapter you name wins.                                       |
| `UPWIND_TELEMETRY_DISABLED`, `DO_NOT_TRACK`     | Turning off [anonymous usage data](/docs/reference/environment-variables#telemetry). |

Set these in the shell or the script, not in `.env`: storage and the AI bindings are set up before Next.js reads `.env` files.

## Node.js versions

- **`upwind` declares Node.js `>=24.10`.**
- **Node.js 26 works.** Upwind's own development and CI run on Node.js 26.15.1, and its build tests run on both 24.24.0 and 26.15.1. Generated apps keep Node.js 24 support and its type definitions.
- **Bun, experimentally.** `bun --bun upwind dev` runs the server on Bun instead, with Fast Refresh and WebSocket routes. See [Does it work with Bun?](/docs/resources/faq#does-it-work-with-bun)
- `upwind.config.ts` is loaded with Node.js's built-in type stripping, so it needs no loader on either version. See [Project configuration](/docs/develop/configuration#upwindconfigts).

## Troubleshooting

:::details[``no `next` is installed in <dir>``]
`upwind dev` runs the project's own Next.js. Install `next` in the project directory, or pass the right directory: `upwind dev apps/web`.
:::

:::details[The app answers on `/__upwind/…` instead of Upwind]
A middleware rewrite reached a catch-all route because nothing reserved the prefix. Install `@stayingupwind/adapter`, and do not set `NEXT_ADAPTER_PATH` to another adapter.
:::

:::details[`db` throws, or finds no data]
Look for a storage warning above the banner. Another dev server or a build may hold `.upwind/`; stop it. A build run while the dev server is up gets no storage either.
:::

:::details[Another device cannot reach the server]
The default bind is `127.0.0.1`. Pass `-H 0.0.0.0`. `/__upwind` still answers only for IP addresses, `localhost` names and the hostname you passed.
:::

:::details[`upwind: cannot watch <dir>, so changes to the watched config or class sources will not restart this server`]
The operating system refused a file watch, usually because of a watcher limit. Raise the limit (on Linux, `fs.inotify.max_user_watches`), or restart by hand after editing `next.config`.
:::

## Related

::::cards
:::card{title="The front door" href="/docs/concepts/front-door"}
Why `/__upwind` is answered outside your app, and what it promises.
:::

:::card{title="Storage" href="/docs/storage/overview"}
Read and write the D1, KV and R2 that `upwind dev` runs locally.
:::

:::card{title="Environment variables" href="/docs/develop/environment-variables"}
What your app sees in development, at build time and when deployed.
:::

:::card{title="CLI reference" href="/docs/reference/cli"}
Every command and flag of `upwind`.
:::
::::
