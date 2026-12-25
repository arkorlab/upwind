---
title: Preview a build
description: Serve the `.arkor/` build on your machine the way a deployment serves it — edge, runtime cache and Functions under Miniflare — and check it in CI with `upwind preview --check`.
sidebar: Preview
---

`upwind preview` serves the build that `upwind build` left in `.arkor/`, on your machine, the way a deployment serves it: the edge in front, the runtime cache behind it, the Worker a Function reads the files its build left out of it from, and the build's Functions — all under one Miniflare, in Cloudflare's own `workerd` runtime. It is to `upwind build` what `next start` is to `next build`: it builds nothing and deploys nothing. Use it to see a production build before you deploy, and `upwind preview --check` to test one in CI.

## Before you begin

- **Node.js 24.10 or later.**
- **A build.** Run `upwind build` (or `upwind deploy --build-only`) first. A preview serves what is in `.arkor/` and never builds.
- **No account and no credentials.** A preview reaches no Cloudflare account. `upwind` depends on Miniflare, which brings `workerd`, so there is nothing else to install.
- **`upwind` and `@stayingupwind/adapter` at the same version**, as for a deploy.

:::prompt{title="Preview the production build locally" description="Paste into a coding agent in your project."}
Build this Upwind app and serve the build locally with `upwind preview`, the way a Cloudflare deployment would serve it.

1. Run the project's `build` script (it runs `upwind build`). Confirm `.arkor/bundle.json` exists.
2. If the project's Upwind config (`upwind.config.ts`, `upwind.jsonc` or `upwind.json`) has `deploy.secrets`, make sure each name is set in the environment, or pass an env file that holds them with `--env-file <file>`. Never print secret values or write them into tracked files.
3. Run `upwind preview --check`. It serves the build on a free port, asks every route and file of the build and each of `deploy.checks`, prints a summary line `<deployment>: X of Y answered as deployed; A of B deploy.checks answered`, and exits 1 if anything failed.
4. If it exits 1, report each failing path and the reason printed beside it. Do not change application code to make a check pass unless I ask.
5. If I want to browse it, start `upwind preview` in the background and give me the URL it prints (`http://localhost:3000/` unless PORT is set); stop it with Ctrl-C (SIGINT) when done.

Do not deploy anything and do not change the Upwind config. Report the summary line and every warning the preview printed.
:::

## Serve a build

:::steps
1. Build

   ::pm{type="run" script="build"}

2. Serve

   ::pm{type="exec" cmd="upwind preview"}

   ```console nocopy
   upwind: serving dpl_4fJq8ZrT2mKx9WbN3cYhV at http://localhost:3000/ (Ctrl-C to stop)
   ```

3. Open the site

   Open [http://localhost:3000](http://localhost:3000). Change something, and you must run the build again to see it: a preview serves the build, not your sources.

4. Stop

   Press Ctrl-C. The preview lets its stack go within 10 seconds; a second Ctrl-C stops it at once. It stops the same way on `SIGHUP` and `SIGTERM`. In the background, `SIGTERM` to the `npx` or `pnpm exec` you started it with ends that command alone, and 0.8.0 goes on serving. :badge[Next release]{tone="next"} After 0.8.0, `upwind dev`, `preview`, `start` and `try` stop once it is gone, except on Windows.
:::

`upwind preview [directory]` serves the project in the directory you name, or the current one. An app made by `create-upwind` runs it as its `preview` script.

## What a preview serves

A preview starts the same pieces a deployment has, from the same `.arkor/`:

| Piece                               | In a deployment                     | In a preview                                         |
| ----------------------------------- | ----------------------------------- | ---------------------------------------------------- |
| The edge                            | `<name>-edge` Worker                | A Worker under Miniflare                             |
| The runtime cache                   | `<name>-cache`, `<name>-cache-read` | Its authority and read gateway under Miniflare       |
| The prefetch Worker                 | `<name>-prefetch`                   | Under Miniflare                                      |
| The Functions                       | One Worker each                     | One Worker each, under Miniflare                     |
| Storage in `deploy.storage`         | D1, KV and R2 on the account        | Stores of the preview's own, **empty**               |
| Cloudflare Images (`deploy.images`) | The `IMAGES` binding                | Miniflare's Images binding                           |
| Native Cloudflare Workflows         | Not deployed by `upwind deploy` yet | Run from the build, with their own execution Workers |

Because the edge, the cache and the Functions are the deployed code under `workerd`, a page that misbehaves here — a cache miss where you expected a hit, a header the edge drops, a Function that fails in a Worker — will very likely misbehave the same way when deployed. That is the point of previewing.

## The `deploy` settings a preview reads

A preview reads your project's `deploy` section the way a deploy reads it, so it serves the build as the project would have it deployed. See [Deploy to Cloudflare](/docs/deploy/cloudflare#the-deploy-settings) for the fields.

| Setting                              | What a preview does with it                                                                                                                                                              |
| ------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `secrets`                            | Each name is read from the environment, as a deploy reads it, and refused where a deploy would refuse it. A name nothing sets stops the preview.                                         |
| `cspNonce`                           | The edge mints nonces as a deployed edge does.                                                                                                                                           |
| `hostnames`                          | Treated as the site's own: a Function that asks its own site by one of these hostnames reaches the preview, not your deployment.                                                         |
| `checks`                             | Each path is asked once the preview serves, and judged as a deploy judges it, `expect` included. A failing one is warned of: `<failure>, which a deploy would not switch to`.            |
| `storage`                            | Each store is bound under its name, as a D1 database, KV namespace or R2 bucket of the preview's own — empty when it starts, gone when it stops.                                         |
| `bindings`                           | Not bound: a preview reaches no account, and puts nothing in their place. It warns that they are bound only once deployed.                                                               |
| `images`                             | The edge transforms `next/image` requests with Miniflare's Images binding: the same widths and formats, encoded by Miniflare's own encoder. Without it, images are answered as they are. |
| `name`, `workersDev`, `keep`, `logs` | Not read: a preview reaches no account. Whether a deploy would take the project is `upwind deploy --dry-run`'s to say.                                                                   |

### Secrets and environment

The Functions get the secrets and nothing else of your machine's environment. **No `.env` file is read for them.** To give a preview your secrets:

```sh
AUTH_SECRET=dev-only-secret pnpm exec upwind preview
# or
pnpm exec upwind preview --env-file .env.local
```

`--env-file` adds every variable in the file, as for a deploy; repeat it for several files, a later one winning. A name in `deploy.secrets` that the environment sets wins over the files. `PORT` among the secrets is ignored with a warning: the Functions are given the port the preview serves on.

Cloudflare credentials (`CLOUDFLARE_API_TOKEN` and the rest) are removed from the preview's environment before your config runs, as for a deploy, and an env file that sets one is refused. As for a deploy, that is [a reduction, not a boundary](/docs/deploy/cloudflare#what-happens-to-your-credentials): a preview needs no token, so run it where none is set.

### Storage

A preview's storage is **its own and empty**, as a new deployment's is. It does not read `.upwind/`, where `upwind dev` keeps your development data, and it writes nothing there. When `deploy.storage` names anything, the preview says so as it starts:

```text nocopy
upwind: the storage deploy.storage names — DB (d1) — is bound to stores of the preview's own, empty as it starts and gone when it stops
```

**A database of your own**, such as PostgreSQL, is reached from your machine. :badge[Next release]{tone="next"} A Function can open TCP connections in a preview, so a driver connects to the database its connection string names, one on `localhost` included — which a deployed Function [cannot reach](https://developers.cloudflare.com/workers/runtime-apis/tcp-sockets/#troubleshooting). In 0.8.1 and earlier, a preview refuses every TCP connection.

## Flags

| Flag                  | Default                                             | What it does                                                                              |
| --------------------- | --------------------------------------------------- | ----------------------------------------------------------------------------------------- |
| `-p`, `--port <port>` | `$PORT`, else `3000`; with `--check`, any free port | The port to listen on. `0` takes any free port. A whole number from 0 to 65535.           |
| `--check`             | off                                                 | Ask the build once and stop, instead of serving. See [Check a build](#check-a-build).     |
| `--json`              | off                                                 | With `--check`: print one JSON result on stdout, and everything else on stderr.           |
| `--crons`             | off                                                 | Fire the build's cron jobs on their schedules while serving. See [Cron jobs](#cron-jobs). |
| `--env-file <file>`   | none                                                | Give the Functions every variable in the file, as secrets. May repeat.                    |
| `-h`, `--help`        |                                                     | Print the help of `upwind preview`, with the flags most runs need.                        |
| `--help-all`          |                                                     | Print the same help with every flag.                                                      |
| `-v`, `--version`     |                                                     | Print Upwind's version.                                                                   |

`--check` and `--crons` cannot be combined: `--crons fires the cron jobs of a preview that serves, and --check serves nothing: give one or the other`. `--json` needs `--check`: `--json prints the result of a check, and a preview that serves has none: give --check with it`.

### Where it listens

A preview **listens on the loopback alone** — `127.0.0.1` and `::1` — and is served as `http://localhost:<port>/`. Nothing else on your network can reach it, and there is no `--hostname` flag. A port something already answers on is refused, as `next start` refuses one, rather than moved from as `upwind dev` does:

```text nocopy
upwind: something answers on port 3000 already; serve on another with --port
```

An empty `PORT` names no port. A value that is not a whole number from 0 to 65535 is refused: ``a port has to be a whole number from 0 to 65535, and `…` is not``.

## Check a build

`upwind preview --check` starts the stack on a free port, asks it, prints what failed, and exits — `0` when everything answered as deployed, `1` otherwise. It is the test step for CI.

::pm{type="exec" cmd="upwind preview --check"}

```console nocopy
upwind: dpl_4fJq8ZrT2mKx9WbN3cYhV: 42 of 42 answered as deployed; 2 of 2 deploy.checks answered
  the build's routes, files and Functions: 42 requests judged — 42 passed, 0 failed; 3 not judged, for the reasons above
  deploy.checks: / 200, expected below 500 — passed; /checkout 200, expected 200 — passed
  what the build lists was asked, in 71 s; no link was followed
```

It asks two things:

1. **The whole build**, as a deployment's edge has to answer it: every prerendered route, every file of the build, and every app Function. A path that cannot be judged is printed as `<path>: not judged, <reason>` and does not fail the check.
2. **Each of `deploy.checks`**, as a deploy asks it before it switches: a path fails when it is answered with a 5xx, when the edge says it has no deployment, or when nothing answers within 15 seconds. Redirects are not followed; a 3xx or 4xx passes. A check written as `{ path, expect }` also fails on a status it does not list.

Each failure is printed with its path and reason, then the summary. If the stack itself could not finish the check, it prints `<deployment>: the check could not finish: …`. Either way it exits 1, and ends with [a summary of the failure](/docs/reference/cli#global-behaviour) you can paste into an issue.

**While it runs**, the check shows on stderr which phase it is in and how long it has taken: reading the build, starting the stack, asking `deploy.checks`, then the build's routes, files and Functions with how many requests have been judged so far. On a terminal this is one line redrawn in place. In CI, a pipe or a file, it prints one line per phase and one every 30 seconds in a long phase, with no control characters.

**When it ends**, it prints the summary line and then the build's requests judged, passed and failed, the ones not judged, and each of `deploy.checks` with its status and what was expected. It asks what the build lists — its routes, files and Functions, and some routes again as a browser would ask them — and leaves out a route the application answers itself, which is counted as not judged. It does not crawl the site or follow links.

**How it asks.** :badge[Next release]{tone="next"} It asks as one visitor, up to eight pages or files at a time. Each page is asked for again as a browser asks for it, and for the parts the client router fetches; each file, for a range of it and on its entity tag. In 0.8.0 and earlier it repeats this as every browser it knows and from many pages, one request at a time, so a project with middleware or many slow pages can take minutes to hours, with the count at `0 judged` for much of it.

**What it finds no request for.** :badge[Next release]{tone="next"} Some of what a build holds, the check cannot make a request to show: a `headers()` rule whose `has` asks for a value it cannot work out from the pattern, such as `[0-9]{4}`, or cookies a browser may keep in more ways than the check follows. It prints that as not judged, and judges the rest of the path. 0.8.1 fails such a path, and every path that two `headers()` rules with different `has` or `missing` apply to.

**Redirects that never end.** :badge[Next release]{tone="next"} A redirect fails when it leads a browser round for ever: a `redirects()` rule that matches its own destination, two that lead to each other, or a middleware that redirects a page or a file to itself. Next.js matches a rule's `source` in any case, so one from `/About` to `/about` goes round too, and `next build` does not warn of it. A redirect that sets a cookie and comes back once passes. For rules with a `host` condition, list the site's hostnames in `deploy.hostnames`: a rule that goes round under any other host is printed as not judged.

**With `i18n`.** :badge[Next release]{tone="next"} A project with `i18n` in `next.config` is judged like any other. 0.8.1 fails every file under `_next/static` there, for its `Cache-Control`, though the edge answers it as it should.

**`--json`**, with `--check`, prints one JSON object on stdout: `command`, `ok`, `exitCode`, `deploymentId`, `elapsedMs`, `build` (`judged`, `passed`, `failed`, `notJudged`), `failures`, `notJudged` and `deployChecks` (`path`, `expect`, `status`, `ok`, and the `reason` where one failed). A failed check adds `diagnostics`. The progress and every other line go to stderr. :badge[Next release]{tone="next"} `warnings` has the [warnings](#warnings) as an array.

**After a failed build.** :badge[Next release]{tone="next"} When `upwind build` fails before it writes anything, as on an error in the app's code, `.arkor/` keeps the build before it. `--check` and `upwind inspect` then stop with exit code `1` and ask for a new build, rather than report on the old one. A serving preview still serves it, with a warning.

:::tip
`--check` serves nothing to a browser and listens on a free port, so it can run next to a dev server or another preview. Give `--port` only if your CI needs a fixed one.
:::

## Cron jobs

A serving preview fires no cron jobs unless you pass `--crons`. A preview next to a deployment of the same project would otherwise run every job twice, against whatever both of them reach. Without `--crons`, a build with jobs prints:

```text nocopy
upwind: the build declares 2 cron jobs, which a preview fires only with --crons
```

With `--crons`, each job is a `GET` of its path on the preview, on its schedule, in UTC — sent as a deployed edge sends it, with `user-agent: upwind-cron/1.0`, the schedule in `x-vercel-cron-schedule`, and `Authorization: Bearer <CRON_SECRET>` when `CRON_SECRET` is among the secrets:

::pm{type="exec" cmd="upwind preview --crons --env-file .env.local"}

```console nocopy
upwind: serving dpl_4fJq8ZrT2mKx9WbN3cYhV at http://localhost:3000/ (Ctrl-C to stop)
upwind: firing 2 cron jobs on their schedules, in UTC — the first on "*/5 * * * *", at 2026-12-05T10:15:00.000Z
upwind cron: GET /api/cron/sync on "*/5 * * * *" answered 200
```

- A job is tried once; nothing is retried.
- A firing whose minute passed while your machine slept is not made up.
- `--crons` on a build with no jobs only warns: `--crons is given, and the build declares no cron job to fire`.

To fire a job once without waiting, request its path yourself with the same headers:

```sh
curl -H "Authorization: Bearer $CRON_SECRET" http://localhost:3000/api/cron/sync
```

## Warnings

A preview says what it would serve differently from your project, instead of leaving you to find out:

| Warning                                                                                                                                                       | Meaning                                                                                                                                                                                                                                  |
| ------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `` the build is older than N files of the project (…), and serves them as they were before; build it again with `upwind build` ``                             | Files under the project — sources, config, an `.env` file, a lockfile — changed after `.arkor/bundle.json` was written. Up to three are named. `node_modules`, `.next`, `.upwind`, `.git` and other written directories are not counted. |
| `` the <name> Function was built without the runtime cache's host, so every cache read is a miss; build it again with `upwind build` ``                       | The build was made by an older Upwind or a plain `next build`. Build again with this Upwind.                                                                                                                                             |
| `the storage deploy.storage names — … — is bound to stores of the preview's own…`                                                                             | Storage starts empty.                                                                                                                                                                                                                    |
| `deploy.bindings — … — are bound only once deployed: a preview reaches no account, binds nothing in their place, and code that reads them finds nothing here` | Test the code that reads them on a deployment.                                                                                                                                                                                           |
| `the build declares N cron jobs, which a preview fires only with --crons`                                                                                     | See [Cron jobs](#cron-jobs).                                                                                                                                                                                                             |
| `the project signs users in, and none of AUTH_SECRET, BETTER_AUTH_SECRET, BETTER_AUTH_SECRETS is among the secrets with a value…`                             | The build has no key to sign sessions with, unless your auth configuration names one itself, so signing in will fail. Set one of them in the environment or an env file.                                                                 |
| `PORT is among the secrets, and a preview gives its Functions the port it serves on instead`                                                                  | Remove `PORT` from the secrets.                                                                                                                                                                                                          |

**A `distDir` of your own.** :badge[Next release]{tone="next"} The directory Next.js writes to is not counted, whatever `distDir` names. In 0.8.1 and earlier only `.next` is left out, so with another `distDir` the first warning is printed right after a build too.

## How a preview differs from a deployment

- **Storage is empty and temporary.** Nothing persists across runs.
- **`deploy.bindings` are not bound.** Code that reads them finds nothing.
- **One machine, the loopback only.** No `workers.dev`, no custom domain, no Cloudflare edge network or Cache in front.
- **No checks before serving.** A deploy switches only after the checks pass; a preview serves at once and warns of failing checks.
- **Cron jobs fire only with `--crons`**, and from your machine's clock.
- **Native Cloudflare Workflows run**, from the build's artifacts, with their own execution Workers and the project's declared KV, R2 and D1 stores; their state lasts until the preview stops. `upwind deploy` does not deploy them yet.
- **Route gates are not bound.** Requests to routes behind a gate are answered that the gate is unavailable.
- **No account checks.** A preview does not check what a deploy checks against Cloudflare's limits and your account — a Function's size, the variables per Function, the Workers on the account, the project's name. Run `upwind deploy --dry-run` for those.

## Troubleshooting

| Message                                                                                                              | What to do                                                                                                                    |
| -------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------- |
| ``unknown command `preview`; the commands are `dev` and `build` ``                                                   | The installed `upwind` predates `upwind preview`. Update `upwind` and `@stayingupwind/adapter` together, to the same version. |
| `` .arkor/bundle.json is not in <dir>; build the project first, with `upwind build` ``                               | Build first.                                                                                                                  |
| `` .arkor/bundle.json in <dir> is no bundle this upwind reads (…); build it again with `upwind build` ``             | The build is from another version of the adapter. Build again.                                                                |
| `something answers on port N already; serve on another with --port`                                                  | Stop what holds the port, or pass `--port`.                                                                                   |
| `deploy.secrets names X, which neither the environment nor an --env-file sets…`                                      | Set `X`, or pass an env file that sets it.                                                                                    |
| `the preview did not start: <deployment> runs workflows, and a local stack runs no workflow World for it`            | Builds that use the Workflow SDK cannot be previewed yet.                                                                     |
| `the preview did not start: <deployment> has Durable Objects of its own (…), and a local stack runs none for it`     | Builds with Durable Objects of their own cannot be previewed yet. Use `upwind dev`.                                           |
| `Native-dependent Functions require a Container-capable host…`                                                       | The build has a Function that needs a Container. A preview cannot serve it.                                                   |
| `the @stayingupwind/adapter installed in <dir> cannot read a deploy configuration; install matching upwind packages` | Use `upwind` and `@stayingupwind/adapter` from the same release or checkout.                                                  |
| A page shows old content                                                                                             | A preview serves the last build. Run the build again; the staleness warning names changed files.                              |
| A page fails with a storage SDK error that it found no storage                                                       | A preview binds only the storage `deploy.storage` names. Add the store there.                                                 |

## Related

::::cards
:::card{title="Deploy to Cloudflare" href="/docs/deploy/cloudflare"}
Deploy the same build to your own account.
:::

:::card{title="Deploy from CI" href="/docs/deploy/ci"}
Run `upwind preview --check` as the test step before a deploy.
:::

:::card{title="The dev server" href="/docs/develop/dev-server"}
`upwind dev`: your own Next.js dev server, behind the front door.
:::

:::card{title="Build output" href="/docs/concepts/build-output"}
What is in `.arkor/`, and what each piece is for.
:::
::::
