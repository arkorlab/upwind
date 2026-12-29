---
title: Preview a build
description: Serve the `.arkor/` build on your machine the way a deployment serves it — edge, runtime cache and Functions under Miniflare — and check it in CI with `upwind preview --check`.
sidebar: Preview
---

`upwind preview` shows you a deployment before you make it. It serves the build in `.arkor/` on your machine, in `workerd`, Cloudflare's own runtime, with the same edge, runtime cache and Functions a deployment has. `upwind preview --check` asks the build's routes, files and Functions once and exits, which makes it the test step of your CI. Neither needs a Cloudflare account.

## Before you begin

- **Node.js 24.10 or later.**
- **A build.** Run `upwind build` first. A preview serves what is in `.arkor/` and never builds.
- **`upwind` and `@stayingupwind/adapter` at the same version**, as for a deploy.

:::prompt{title="Preview the production build locally" description="Paste into a coding agent in your project."}
Build this Upwind app and serve the build locally with `upwind preview`, the way a Cloudflare deployment would serve it.

1. Run the project's `build` script (it runs `upwind build`). Proceed only if the build succeeded and this run printed `wrote .arkor/bundle.json`. A Node.js build can leave an older Workers bundle on disk.
2. If the project's Upwind config (`upwind.config.ts`, `upwind.jsonc` or `upwind.json`) has `deploy.secrets`, make sure each name is set in the environment, or pass an env file that holds them with `--env-file <file>`. Never print secret values or write them into tracked files.
3. Run `upwind preview --check`. It serves the build on a free port, checks prerendered routes and files, tests whether Route Handlers load, and requests each URL in `deploy.checks`.
4. If it exits 1, report each failing path and the reason printed beside it. Do not change application code to make a check pass unless I ask.
5. If I want to browse it, start `upwind preview` in the background and give me the URL it prints. Stop it with Ctrl-C (SIGINT) when done.

Do not deploy anything or change the Upwind config. Report the number of checks that passed, failed or were skipped, any paths left unverified and all warnings.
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

   :badge[Next release]{tone="next"} In a terminal, open the URL beside **Local**. **Build** identifies the version you’re previewing. Piped output keeps the one-line format above.

3. Open the site

   Open [http://localhost:3000](http://localhost:3000). Change something, and you must run the build again to see it: a preview serves the build, not your sources.

4. Stop

   Press Ctrl-C. The preview stops within 10 seconds, and a second Ctrl-C stops it at once. `SIGHUP` and `SIGTERM` stop it the same way. So does the end of the `npx` or `pnpm exec` that started it in the background, except on Windows.
:::

`upwind preview [directory]` serves the project in the directory you name, or the current one. An app made by `create-upwind` runs it as its `preview` script.

## What a preview serves

A preview starts the same pieces a deployment has, from the same `.arkor/`:

| Piece                                                                                              | In a deployment                               | In a preview                                         |
| -------------------------------------------------------------------------------------------------- | --------------------------------------------- | ---------------------------------------------------- |
| The edge                                                                                           | `<name>-edge` Worker                          | A Worker under Miniflare                             |
| The runtime cache                                                                                  | `<name>-cache`, `<name>-cache-read`           | Its authority and read gateway under Miniflare       |
| The prefetch Worker                                                                                | `<name>-prefetch`                             | Under Miniflare                                      |
| The Functions                                                                                      | One Worker each                               | One Worker each, under Miniflare                     |
| :badge[Next release]{tone="next"} What [Workflow SDK](/docs/storage/workflow-sdk) runs are kept in | `<name>-workflow`, `<name>-workflow-dispatch` | Under Miniflare, **empty**                           |
| The stores your configuration names                                                                | D1, KV and R2 on the account                  | Stores of the preview's own, **empty**               |
| Cloudflare Images (`deploy.images`)                                                                | The `IMAGES` binding                          | Miniflare's Images binding                           |
| Native Cloudflare Workflows                                                                        | Not deployed by `upwind deploy`               | Run from the build, with their own execution Workers |

The edge, the cache and the Functions are the deployed code under `workerd`. A cache miss where you expected a hit, a header the edge drops, a Function that fails in a Worker: you see it here, before a visitor does.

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

Cloudflare credentials (`CLOUDFLARE_API_TOKEN` and the rest) are removed from the preview's environment before your config runs, as for a deploy, and an env file that sets one is refused. A preview needs no token: run it where none is set.

### Storage

A preview uses **its own empty stores** for every KV namespace, R2 bucket and D1 database in `deploy.storage` and `deploy.bindings`. It does not read `.upwind/`, where `upwind dev` keeps your development data, and it writes nothing there. When `deploy.storage` names anything, the preview says so as it starts:

```text nocopy
upwind: the storage deploy.storage names — DB (d1) — is bound to stores of the preview's own, empty as it starts and gone when it stops
```

**[A database of your own](/docs/storage/external-databases)**, such as PostgreSQL, is reached from your machine: a driver connects to the database its connection string names, one on `localhost` included. A deployed Function takes the address of a database [on the network](https://developers.cloudflare.com/workers/runtime-apis/tcp-sockets/#troubleshooting).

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
upwind: dpl_4fJq8ZrT2mKx9WbN3cYhV: 24 of 24 answered as deployed; 1 of 1 deploy.checks answered
  the build's routes, files and Functions: 24 requests judged — 24 passed, 0 failed; 0 not judged
  deploy.checks: / 200, expected below 500 — passed
  what the build lists was asked, in 1 s; no link was followed
```

It asks three things:

1. **The whole build**, as a deployment's edge has to answer it: every prerendered route, every file of the build, and every app Function. A path that cannot be judged is printed as `<path>: not judged, <reason>` and does not fail the check.
2. **Each of `deploy.checks`**, as a deploy asks it before it switches: a path fails when it is answered with a 5xx, when the edge says it has no deployment, or when nothing answers within 15 seconds. Redirects are not followed; a 3xx or 4xx passes. A check written as `{ path, expect }` also fails on a status it does not list.
3. **Whether each Route Handler loads.** `next build` loads your handlers on Node.js, so one that uses a package Workers cannot run builds, and then answers 500 to every request. The check sends each an `OPTIONS` request. Next.js answers it once the handler's code has loaded, without running your `GET` or `POST`; an `OPTIONS` the file exports does run. A 5xx fails the check, with the error that was logged. A handler that throws as it loads because a variable is missing fails too: give it the variable in `deploy.secrets` or with `--env-file`.

Each failure is printed with its path and reason, then the summary. If the stack itself could not finish the check, it prints `<deployment>: the check could not finish: …`. Either way it exits 1, and ends with [a summary of the failure](/docs/reference/cli#global-behaviour) you can paste into an issue.

**While it runs**, the check shows on stderr which phase it is in and how long it has taken: reading the build, starting the stack, asking `deploy.checks`, then the build's routes, files and Functions with how many requests have been judged so far. On a terminal this is one line redrawn in place. In CI, a pipe or a file, it prints one line per phase and one every 30 seconds in a long phase, with no control characters.

**When it ends**, it prints the summary line and then the build's requests judged, passed and failed, the ones not judged, and each of `deploy.checks` with its status and what was expected. It asks what the build lists: its routes, files and Functions, and some routes again as a browser would ask them. It does not crawl the site or follow links. A page or a handler that runs for each request it names, for you to [add to the check](#add-your-dynamic-pages), or to ask for once with [`upwind inspect`](/docs/reference/cli#upwind-inspect).

**How it asks.** It asks as one visitor, up to eight pages or files at a time. Each page is asked for again as a browser asks for it, and for the parts the client router fetches; each file, for a range of it and on its entity tag.

**What it finds no request for.** :badge[Next release]{tone="next"} Some of what a build holds, the check cannot make a request to show: a `headers()` rule whose `has` asks for a value it cannot work out from the pattern, such as `[0-9]{4}`, or cookies a browser may keep in more ways than the check follows. It prints that as not judged, and judges the rest of the path. 0.11.0 and earlier fail such a path, and every path that two `headers()` rules with different `has` or `missing` apply to.

**Redirects that never end.** :badge[Next release]{tone="next"} A redirect fails when it leads a browser round for ever: a `redirects()` rule that matches its own destination, two that lead to each other, or a middleware that redirects a page or a file to itself. Next.js matches a rule's `source` in any case, so one from `/About` to `/about` goes round too, and `next build` does not warn of it. A redirect that sets a cookie and comes back once passes. For rules with a `host` condition, list the site's hostnames in `deploy.hostnames`: a rule that goes round under any other host is printed as not judged.

**With `i18n`.** A project with `i18n` in `next.config` is judged like any other. 0.9.0 fails every file under `_next/static` there, for its `Cache-Control`, though the edge answers it as it should.

**`--json`**, with `--check`, prints one JSON object on stdout: `command`, `ok`, `exitCode`, `deploymentId`, `elapsedMs`, `build` (`judged`, `passed`, `failed`, `notJudged`), `failures`, `notJudged` and `deployChecks` (`path`, `expect`, `status`, `ok`, and the `reason` where one failed). A failed check adds `diagnostics`. `warnings` has the [warnings](#warnings) as an array, and `notAsked` the pages and handlers that run for each request, each with its `path` and a `reason`. The progress and every other line go to stderr.

**In CI**, review `notJudged` and `notAsked` even on exit code `0`. Through 0.10.0, an unavailable binding can put an unrelated `OPTIONS` failure in `notJudged`. :badge[Next release]{tone="next"} The binding warning is separate. A 5xx on `OPTIONS` always goes in `failures` and exits `1`. Check required variables and bindings as well as the handler itself.

Add a real URL with `expect: [200]` to `deploy.checks` for each GET endpoint that must return 200. Test other methods separately. `build.judged` counts checks. A single file check can send several HTTP requests.

**After a failed build.** When `upwind build` fails before it writes anything, as on an error in the app's code, `.arkor/` keeps the build before it. `--check` and `upwind inspect` then stop with exit code `1` and ask for a new build, rather than report on the old one. A serving preview still serves it, with a warning.

:::tip
`--check` serves nothing to a browser and listens on a free port, so it can run next to a dev server or another preview. Give `--port` only if your CI needs a fixed one.
:::

### Add your dynamic pages

A page that runs for each request has no address in the build. Name one real address of each that matters in `deploy.checks`. Every check then asks it, and so does every deploy before it switches the traffic. It fails on a status you do not list:

```ts title="upwind.config.ts"
export default {
  deploy: {
    checks: ['/', { path: '/products/blue-shirt', expect: [200] }],
  },
};
```

A check judges the status, so read those pages once in the preview too. Signing in with your real provider, a value after it is revalidated, and [`upwind rollback`](/docs/deploy/deployments) are for a first deployment to show you, before your domain points at it.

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
| `the stores deploy.bindings names — … — are not the account's here, which a preview does not reach: each is bound to one of the preview's own…`               | Storage starts empty, and your account's data is never touched.                                                                                                                                                                          |
| `the build declares N cron jobs, which a preview fires only with --crons`                                                                                     | See [Cron jobs](#cron-jobs).                                                                                                                                                                                                             |
| `the project signs users in, and none of AUTH_SECRET, BETTER_AUTH_SECRET, BETTER_AUTH_SECRETS is among the secrets with a value…`                             | The build has no key to sign sessions with, unless your auth configuration names one itself, so signing in will fail. Set one of them in the environment or an env file.                                                                 |
| `PORT is among the secrets, and a preview gives its Functions the port it serves on instead`                                                                  | Remove `PORT` from the secrets.                                                                                                                                                                                                          |

**A `distDir` of your own.** :badge[Next release]{tone="next"} The directory Next.js writes to is not counted, whatever `distDir` names. In 0.11.0 and earlier only `.next` is left out, so with another `distDir` the first warning is printed right after a build too.

**A log in the project.** A file whose name ends in `.log` is not counted, unless it is under `public`. If `public` is a symbolic link, or has one in it, every log is counted, because the link is not followed to see what it serves. In 0.9.0 and earlier every log is counted: with `upwind build > build.log` the first warning is printed right after a build, and building again does not clear it. On those versions, keep the build's output outside the project.

**`AGENTS.md` at the top of the project.** It is not counted either: Next.js writes its rules for agents into it when its development server starts, and no build reads it. In 0.9.0 and earlier, a project built before `upwind dev` first ran is given the first warning once, naming `AGENTS.md`. The next build clears it.

## How a preview differs from a deployment

- **Storage starts empty**, and is gone when the preview stops.
- **Account resources** in `deploy.bindings` are never used. The preview substitutes empty local stores for KV, R2 and D1. Other resources are unavailable.
- **It is one machine, on the loopback only**, with no domain and no Cloudflare network in front.
- **Cron jobs fire only with `--crons`**, from your machine's clock.
- **[Workflow SDK](/docs/storage/workflow-sdk) runs go on as they do deployed**, and last until the preview stops. :badge[Next release]{tone="next"}
- **Native Cloudflare Workflows run**, with their own execution Workers and the project's KV, R2 and D1 stores. Their state lasts until the preview stops.
- **Your account and Cloudflare's limits are for `upwind deploy --dry-run` to check:** a Function's size, the variables per Function, the Workers on the account, the project's name.

## Troubleshooting

| Message                                                                                                              | What to do                                                                                                                                                       |
| -------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `` .arkor/bundle.json is not in <dir>; build the project first, with `upwind build` ``                               | Build first.                                                                                                                                                     |
| `` .arkor/bundle.json in <dir> is no bundle this upwind reads (…); build it again with `upwind build` ``             | The build is from another version of the adapter. Build again.                                                                                                   |
| `something answers on port N already; serve on another with --port`                                                  | Stop what holds the port, or pass `--port`.                                                                                                                      |
| `deploy.secrets names X, which neither the environment nor an --env-file sets…`                                      | Set `X`, or pass an env file that sets it.                                                                                                                       |
| `the preview did not start: <deployment> runs workflows, and a local stack runs no workflow World for it`            | Upwind 0.10.0 and earlier show this message. Run the app with `upwind dev`, which runs its workflows. :badge[Next release]{tone="next"} A preview runs them too. |
| `the preview did not start: <deployment> has Durable Objects of its own (…), and a local stack runs none for it`     | Run the app with `upwind dev`, which runs its Durable Objects.                                                                                                   |
| `Native-dependent Functions require a Container-capable host…`                                                       | The build has a Function that needs a Container. A preview cannot serve it.                                                                                      |
| `the @stayingupwind/adapter installed in <dir> cannot read a deploy configuration; install matching upwind packages` | Use `upwind` and `@stayingupwind/adapter` from the same release or checkout.                                                                                     |
| A page shows old content                                                                                             | A preview serves the last build. Run the build again; the staleness warning names changed files.                                                                 |
| A page fails with a storage SDK error that it found no storage                                                       | A preview binds only the stores your configuration names. Use `deploy.storage` for a new store or `deploy.bindings` for an existing one.                         |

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
