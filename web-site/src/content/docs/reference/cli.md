---
title: Upwind CLI
description: Every `upwind` command, option, default, environment variable, message and exit code.
sidebar: CLI
---

`upwind` is the command-line tool that runs a Next.js project behind Upwind's front door, builds its deployment bundle, serves that bundle locally, and deploys it to a Cloudflare account. This page lists every command and option the CLI accepts, what each one reads from the environment, what it prints when something is wrong, and how it exits. For a guided introduction, see the [dev server](/docs/develop/dev-server) and [Deploy to Cloudflare](/docs/deploy/cloudflare) pages.

## Installing and running

The CLI is the `upwind` package. Its binary is `upwind`. A project installs it as a dev dependency next to the adapter, and `create-upwind` does this for you.

::pm{type="install" pkg="upwind @stayingupwind/adapter" dev}

Run it through a package script (`"dev": "upwind dev"`) or with your package manager's `exec`:

::pm{type="exec" cmd="upwind dev"}

| Requirement | Value                                                                                                                                                               |
| ----------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Node.js     | `>=24.10` (`engines.node`). Experimentally, `dev`, `build` and `start` also run on Bun: `bun --bun upwind dev`.                                                     |
| Next.js     | installed in the project. The peer range is `>=16.2.0 <17`, and the adapter builds 16.2 to 16.5 (see [Adapter reference](/docs/reference/adapter#nextjs-versions)). |
| Adapter     | `@stayingupwind/adapter` of the **same version**, installed in the project, for builds and deploys                                                                  |

`upwind` runs the project's own `next`. It never brings a Next.js of its own.

## Synopsis

```console nocopy
upwind try [directory] [options]
upwind migrate [directory] [options]
upwind dev [directory] [options]
upwind build [directory] [options]
upwind start [directory] [options]
upwind preview [directory] [options]
upwind inspect <path> [directory] [options]
upwind deploy [directory] [options]
upwind deployments [directory] [options]
upwind rollback [directory] [options]
upwind destroy [directory] --yes [options]
upwind telemetry [status | enable | disable]
```

- **`directory`** is the project. It defaults to the current directory and is resolved to an absolute path. Every command takes at most one, except `telemetry`, which takes none. Two or more are an error, for example ``upwind: `upwind dev` takes at most one directory, and was given 2``. :badge[Next release]{tone="next"} A directory that is not there is an error too, `upwind: there is no directory at <path>`: nothing is made there, and no login is looked for. Up to 0.10.0, `upwind build` creates the directory, and the other commands report what they could not find in it, such as a build.
- **`--`** ends the options. Everything after it is the directory, even `--help`.
- **Options are strict.** An option a command does not know, or an option given to the wrong command, is an error. The CLI prints `upwind: <message>`, says which command's help to read, and exits `1`. It names the option you most likely meant, if one is close: ``upwind: `upwind deploy` does not take --dryrun. Did you mean --dry-run?``. It does not repeat a value given to an option it does not know.

## Global behaviour

| Invocation                      | What happens                                                                                                                                                                                                                                                                    | Exit |
| ------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---- |
| `upwind` (no command)           | Prints `upwind --help`'s page to stdout.                                                                                                                                                                                                                                        | `0`  |
| `upwind -h`, `upwind --help`    | Prints what upwind is and every command in a line, grouped by what it is for: Develop, Deploy and Project.                                                                                                                                                                      | `0`  |
| `upwind <command> --help`       | Prints that command's own help: what it is for, its usage, the ways it is most often run, and the options most runs need, in groups. It ends with `All options: upwind <command> --help-all`.                                                                                   | `0`  |
| `upwind <command> --help-all`   | Prints the same page with every option the command takes, its advanced ones too, and the options every command takes (see [Help pages](#help-pages)). `upwind --help-all` lists the commands and those options.                                                                 | `0`  |
| `upwind -v`, `upwind --version` | Prints the CLI's version, or `unknown` if its `package.json` cannot be read. Every command also accepts `-v`/`--version`.                                                                                                                                                       | `0`  |
| `upwind <unknown>`              | ``upwind: `deplyo` is not an upwind command. Did you mean `upwind deploy`?``, that command's usage line and where its help is, on stderr. A word close to no command is not repeated back: ``upwind: that is not an upwind command. Run `upwind --help` to see every command.`` | `1`  |
| A malformed option              | `upwind: <message>` and where that command's help is, on stderr.                                                                                                                                                                                                                | `1`  |
| Any other uncaught error        | `upwind: <message>` on stderr, then the summary below.                                                                                                                                                                                                                          | `1`  |

On Node.js older than 24.10, most commands stop before reading the project. They show the required version and how to run the same command with a compatible Node.js through npx. The exit code is `1` and the stage is `unsupported-node`, also reported with `--json`. Help, version queries and `telemetry` still work. Starting in Upwind 0.10.0, `upwind build` [on Vercel](#on-vercel) can use the project's Node.js version if Next.js supports it. See [Node.js is too old](/docs/resources/troubleshooting#nodejs-is-too-old).

**The summary of a failure.** `preview`, `inspect`, `try`, `migrate`, `deploy`, `deployments`, `rollback` and `destroy` end every run that failed with a summary you can paste into an issue. Every other command prints it after an uncaught error. It says which versions of upwind and Node.js ran, on which system, which command, how far it got, a code for the error, and what to run next. It leaves out the message itself. An unknown command, or arguments a command cannot use, get no summary.

```console nocopy
upwind: summary of this failure, with no secrets, paths, account or log in it — yours to share if you choose:
  upwind 0.10.0 · Node.js 26.15.1 · linux x64 · command deploy · stage no-credentials · error exit-1
  next: upwind deploy --dry-run
```

## `upwind try`

Tries Upwind on a copy of your app, and leaves the app as it is. It copies the current commit to a temporary directory, makes the changes [`upwind migrate`](#upwind-migrate) would make, installs, runs `upwind build` and `upwind preview --check`, asks the home page, reports, and deletes the copy.

```console nocopy
upwind try [directory] [--path <path>]... [--env-file <file>]... [--keep] [--json]
```

| Option              | What it does                                                                                                                                                                                                                |
| ------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `--path <path>`     | Asks this page too, such as `/blog/hello` for a dynamic route. It has to be there: a 404 or another error makes the verdict `fails`. A redirect, a 401 or a 403 does not: the page is listed under `notVerified`. Up to 20. |
| `--env-file <file>` | Gives the build and the pages the variables in the file. Use values made for a test.                                                                                                                                        |
| `--keep`            | Keeps the copy and says where it is, with the logs beside it. In the copy, run `upwind inspect` and `upwind preview` from a shell without production values, and give them the same `--env-file`, by its absolute path.     |
| `--json`            | One JSON report on stdout.                                                                                                                                                                                                  |

**What it copies.** The whole repository at its current commit, so a workspace keeps its other packages and its lockfile. Uncommitted changes are not in the copy, and the report names them. A project that is in no commit is copied file by file, without what Git ignores. Either way it needs Git on your machine. In a directory with one Next.js app below it, it tries that app. With several, it stops and lists them.

**What it leaves out.** No `.env` file is copied, committed or not, and the report names the ones left out. So are Git submodules, and links that lead out of the project. The programs it runs get only the variables a program needs to run, such as `PATH`, `HOME` and the proxy settings: no other variable of your shell, and no Cloudflare credential. This is not a sandbox. The install and the build run your project's code as your user, as they would in the project. On Windows, a process that a step leaves running in the background after it ends is not stopped.

**How it installs.** With your package manager, at the version the project pins. pnpm is run with `--config.strictDepBuilds=false`, so that a build script nobody has answered for is left unrun. Where one was, the report says that a plain `pnpm install` stops there in pnpm 11 and later, and the step left to you says what to set. What the install itself writes into the package manager's settings, such as pnpm's `minimumReleaseAgeExclude`, is listed with the changes. With Yarn, `try` needs a `node_modules` directory in the app or workspace root. A Plug’n’Play install without one stops with `no-node-modules`. If the project can change linkers, set `nodeLinker: node-modules` in `.yarnrc.yml` and include the change in the commit you test.

**What it leaves to you.** The trial runs `upwind build` directly for Workers. It skips `prebuild`, `postbuild`, extra commands and options such as `--target=node`. [Build and test the Node.js target separately](/docs/deploy/node). :badge[Next release]{tone="next"} Check `manual` for scripts the trial could not reproduce.

It exits `0` only when the install and the build end well, everything asked of the build is answered as it should be, and at least one answer shows that the app works. It exits `130` after Ctrl+C, once it has stopped what it started and deleted the copy.

**For a dynamic route**, use a real member such as `--path /shop/blue`. Through 0.10.0, a successful static page such as `/shop/about` can make `/shop/[slug]` disappear from `notVerified`. :badge[Next release]{tone="next"} A route leaves that list only when both requests succeed and `inspect` can attribute them to the same route. Check `pages[].matchedRoute` in the JSON report. `check.notAsked` still records what the earlier preview step left out.

**`--json`.** The object has, besides `command`, `ok` and `exitCode`:

| Field                               | What it says                                                                                                                                                                                                                                                                                                            |
| ----------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `verdict`                           | `works`, `fails`, or `stopped` when the run did not get far enough to say either.                                                                                                                                                                                                                                       |
| `stage`                             | `finished`, or where it stopped: `not-migratable`, `copy-failed`, `install-failed`, `build-failed`, `check-unfinished`, `checks-failed`, `nothing-judged` or `interrupted`.                                                                                                                                             |
| `source`                            | `from` (`commit` or `files`), `commit`, `uncommitted` and `envFilesLeftOut`.                                                                                                                                                                                                                                            |
| `changes`, `manual`                 | What was changed in the copy, with diffs, and the steps left to you.                                                                                                                                                                                                                                                    |
| `writtenByInstall`                  | What the install wrote into the package manager's settings, in the same form as `changes`.                                                                                                                                                                                                                              |
| `steps`, `check`, `pages`           | Each command with its time, what `preview --check` found, and each page asked.                                                                                                                                                                                                                                          |
| `verified`, `notVerified`           | What was seen to work, and what was not looked at or could not be, with why. A deployment is always in `notVerified`.                                                                                                                                                                                                   |
| `originalUnchanged`                 | Whether the project is as it was before the run, by its manifest, lockfile, `next.config`, `.gitignore` and Upwind output and, where a commit was copied, its `git status`. Another edit to any other file that already had changes does not show, and in a project that is in no commit, no edit to another file does. |
| `next`, `needsDecision`, `decision` | The commands that follow, and what the app's owner has to decide first.                                                                                                                                                                                                                                                 |
| `retryable`, `error`                | Whether the same run may pass later with nothing changed; and `message`, with a `code`, a `hint` and the last lines of the `log` where there are any. The values of `--env-file` are replaced by their names in `log`, and in each `reason` of `check`.                                                                 |
| `blockers`                          | Where it is `not-migratable`: the same as [`upwind migrate`](#upwind-migrate)'s.                                                                                                                                                                                                                                        |

## `upwind migrate`

Reads an existing Next.js app, prints a diagnosis and the change to each file it would make, and writes them only when told to. `upwind init` is the same command. To start a new app, use [`create-upwind`](/docs/reference/create-upwind).

```console nocopy
upwind migrate [directory] [--dry-run | --apply] [--json]
```

| Option      | What it does                                                                                         |
| ----------- | ---------------------------------------------------------------------------------------------------- |
| `--dry-run` | Reads and prints. Writes nothing, installs nothing, runs none of the app's code, reaches no account. |
| `--apply`   | Writes the changes it prints without asking.                                                         |
| `--json`    | One JSON report on stdout. Writes only with `--apply`.                                               |

Without `--dry-run` or `--apply`, it asks `[y/N]` on a terminal and writes nothing anywhere else. It exits `1`, having changed nothing, for an unsupported Next.js or Node.js, a workspace root with no Next.js of its own, a Wrangler file it cannot read (including a symbolic link), or a change detected during the initial check of all files. It reads only regular files of the project and follows no symbolic link, so a link in a checkout cannot bring a file from elsewhere on the machine into what it prints. See [Add Upwind to an existing app](/docs/get-started/existing-app#let-upwind-migrate-do-it).

`upwind deploy --dry-run` is another check, for later. The two differ in what they run and touch:

|                       | `upwind migrate --dry-run` | [`upwind deploy --dry-run`](#upwind-deploy)                                                                                                                                                                                                                                                                                                                                                                 |
| --------------------- | -------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Runs the app's code   | No                         | Yes: it builds, unless `--prebuilt`                                                                                                                                                                                                                                                                                                                                                                         |
| Writes to the project | Nothing                    | What a build writes: Next.js's own output, the build in `.arkor/` and `.upwind/deploy/cache-host.mjs`. With an `@stayingupwind/auth` config, the build also prepares the [`/__upwind/auth`](/docs/concepts/front-door#__upwindauth) route under `app/` and its secret; once the config is gone, it removes the route it wrote. With `--prebuilt` it builds nothing and reads the build already in `.arkor/` |
| Reads your account    | No                         | Only where a token or a login is found; it changes nothing                                                                                                                                                                                                                                                                                                                                                  |

Ask for the first to learn whether an app can take Upwind, and the second once it builds.

The JSON report says what follows, so that a script or a coding agent does not have to read the text:

- `next` is an array of commands to run in one shell, in order. After a diagnosis they are the install, `upwind build` and `upwind preview --check`, after a `cd` where the app is in another directory; none of them needs an account. Where it stopped and one app is below, it is `npx upwind@<version> migrate <app>`. It is empty where the next step is someone's choice.
- `deployPlan` has the `command` to run in the app's directory before a first deploy, and a `note` on what it reads. It is not part of `next`.
- `manual` lists the steps left to you, and `changes` each file with its diff.
- `applied` is true only when the entire set of edits was written. Through 0.10.0, earlier edits remain on disk if a write fails. :badge[Next release]{tone="next"} On a write failure, `migrate` tries to undo its earlier edits, leaving any file changed in the meantime alone. Check `written` for files it could not restore, review their diffs and run `migrate --dry-run` again.
- `blockers` is there only when it stopped, with every reason at once. Each has a `code`, a `message` and `needsDecision`, which is `true` where the app's owner has to choose. `found`, `supported`, `apps` and `next` are there where they apply.

| `code`                 | It stopped because                                                                                                                                                   |
| ---------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `not-an-app`           | The directory declares no Next.js. `apps` lists the apps below it.                                                                                                   |
| `next-unsupported`     | The Next.js version is one Upwind does not build. It upgrades nothing.                                                                                               |
| `next-unknown`         | Install the declared dependencies before retrying. :badge[Next release]{tone="next"} This includes a stale installation outside an otherwise supported range.        |
| `build-directory`      | :badge[Next release]{tone="next"} The build script names an unavailable directory, a link or a path outside the project workspace. Check the script before retrying. |
| `node-pin-unsupported` | The project asks for a Node.js too old for Upwind, in `.nvmrc` or `engines.node` for example.                                                                        |
| `wrangler-unreadable`  | The Wrangler file cannot be read.                                                                                                                                    |

## `upwind dev`

Runs the project's own Next.js development server behind Upwind's front door, on one port. Upwind answers `/__upwind` itself; no request for that prefix ever reaches Next.js. Everything else goes to Next.js, with Turbopack, Fast Refresh and the error overlay unchanged. The [dev server](/docs/develop/dev-server) page explains the model.

```console nocopy
upwind dev [directory] [-p <port>] [-H <host>] [--remote-ai]
```

### Options

| Option                    | Type    | Default              | Description                                                                                         |
| ------------------------- | ------- | -------------------- | --------------------------------------------------------------------------------------------------- |
| `-p`, `--port <port>`     | integer | `$PORT`, else `3000` | Port to listen on. Digits only, `0`–`65535`.                                                        |
| `-H`, `--hostname <host>` | string  | `127.0.0.1`          | Address to bind. Brackets around an IPv6 address (`[::1]`) are removed.                             |
| `--remote-ai`             | boolean | off                  | Connects the AI bindings declared in `UPWIND_AI_BINDINGS` to Workers AI on your Cloudflare account. |

The local sign-in provider of `@stayingupwind/auth` only works when the server is bound to a loopback address. See [Auth reference](/docs/reference/auth#local-development-and-the-stand-in-provider).

### Port selection

The port comes from the first of these that is set and not empty:

1. `UPWIND_DEV_WORKER_PORT` (internal: the port an earlier worker process bound, kept across restarts);
2. `--port`;
3. `PORT`;
4. `3000`.

A value that is not all digits, or is above `65535`, is an error: ``a port has to be a whole number from 0 to 65535, and `x` is not``. If the port is in use, `upwind dev` tries the next one, up to ten times, and says so each time: `upwind: port 3000 is in use, trying 3001 instead`.

### What it prints

```console nocopy
  upwind 0.10.0 dev
  - Local:     http://127.0.0.1:3000
  - Internal:  http://127.0.0.1:3000/__upwind

  ✓ Next.js 16.5.3 ready in 1127ms
```

It may also print these lines:

| Message                                                                                                                                                            | When                                                                                                             |
| ------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ---------------------------------------------------------------------------------------------------------------- |
| `upwind: Next.js X is older than Y, the first release with the newest security fixes…` (or `…the first canary…`)                                                   | The project's Next.js is below the security floor that this Upwind release knows. Upwind runs it anyway.         |
| `upwind: @stayingupwind/adapter is not installed in this project, so nothing reserves /__upwind inside Next.js's own routing — this server still answers it first` | The adapter cannot be resolved from the project.                                                                 |
| `upwind: could not set this project's authentication up (…)`                                                                                                       | An auth config exists but its route or secret could not be prepared. See [Auth reference](/docs/reference/auth). |

### `/__upwind`

| Path               | Answer                                                                                        |
| ------------------ | --------------------------------------------------------------------------------------------- |
| `/__upwind`        | The run's details: versions, address, project directory, the adapter it resolved.             |
| `/__upwind/health` | `200` once Next.js is ready, `503` while it starts. Use it to wait for the server in scripts. |
| `/__upwind/auth/…` | Handed to the app, where the route `@stayingupwind/auth` mounts answers it.                   |

### Process model and exit codes

`upwind dev` is two processes. A supervisor starts a worker process with `UPWIND_DEV_WORKER=1`, and it restarts the worker when Next.js asks for a restart (exit code `77`, Next.js's restart code). The supervisor passes on `SIGINT` and `SIGTERM`. A worker that has not exited 2000 ms after a stop is killed with `SIGKILL`.

| Exit      | Meaning                                                               |
| --------- | --------------------------------------------------------------------- |
| `0`       | You stopped it (Ctrl-C or `SIGTERM`), or `--help`/`--version`.        |
| `1`       | An option was malformed, or the run failed with an error.             |
| `128 + n` | The worker was killed by signal `n` that the supervisor did not send. |
| other     | The worker's own exit code.                                           |

### Environment

| Variable                                          | Read or set        | Effect                                                                                                                         |
| ------------------------------------------------- | ------------------ | ------------------------------------------------------------------------------------------------------------------------------ |
| `PORT`                                            | read               | Default port.                                                                                                                  |
| `NEXT_ADAPTER_PATH`                               | set if unset       | Points Next.js at the project's adapter.                                                                                       |
| `UPWIND_DEV_ADDRESS`                              | set                | The internal address the adapter reserves `/__upwind` for.                                                                     |
| `UPWIND_AI_BINDINGS`                              | read               | JSON array of AI binding names to declare locally.                                                                             |
| `CLOUDFLARE_ACCOUNT_ID`, `CLOUDFLARE_API_TOKEN`   | read, then removed | With `--remote-ai` only: the account Workers AI runs on. Both are removed from the environment before the project's code runs. |
| `UPWIND_AUTH_LOCAL_DEV`                           | set                | `1` when bound to a loopback address (`127.0.0.0/8` or `::1`), else `0`.                                                       |
| `DOCKER_HOST`, `MINIFLARE_CONTAINER_EGRESS_IMAGE` | read               | Where local Containers run, and the egress image they use.                                                                     |

The complete list, internal variables included, is in [Environment variables reference](/docs/reference/environment-variables).

### Examples

```sh
# Another port, reachable from your local network
upwind dev --port 4000 --hostname 0.0.0.0

# A project in another directory
upwind dev ./apps/web

# Workers AI from your account (needs both variables)
CLOUDFLARE_ACCOUNT_ID=… CLOUDFLARE_API_TOKEN=… UPWIND_AI_BINDINGS='["AI"]' upwind dev --remote-ai
```

## `upwind build`

Runs the project's own `next build` with the deployment adapter named. The adapter writes the deployment bundle under `.arkor/`. See [Build output](/docs/concepts/build-output) for what is in it.

```console nocopy
upwind build [directory] [--target <cloudflare|node>]
```

### Options

| Option                                       | Type                   | Default      | Description                                                                                                                     |
| -------------------------------------------- | ---------------------- | ------------ | ------------------------------------------------------------------------------------------------------------------------------- |
| `--target <target>`                          | `cloudflare` \| `node` | `cloudflare` | `node` writes a relocatable Node.js server under `.arkor/node/`, which `upwind start` serves. See [Node.js](/docs/deploy/node). |
| `--webpack`                                  | boolean                | off          | :badge[Next release]{tone="next"} Run `next build --webpack`. See [Bundlers](/docs/concepts/nextjs-support#bundlers).           |
| `--report` :badge[Next release]{tone="next"} | boolean                | off          | Print the time, CPU time and memory of each part of the build.                                                                  |
| `--json` :badge[Next release]{tone="next"}   | boolean                | off          | Print one JSON result on stdout, and everything else on stderr.                                                                 |

Any other `--target` is an error: `` `--target` must be `cloudflare` or `node` ``. Without `--target`, an inherited `UPWIND_BUILD_TARGET=node` also selects the Node.js build.

### What it does

1. It finds `@stayingupwind/adapter` in the project. If it is missing (and the build is not on Vercel), it stops: ``@stayingupwind/adapter is not installed in <dir>, and without it a build produces no deployment bundle — install it, or run `next build` if that is what you meant``.
2. It finds the project's `next` package. If it is missing, it stops: ``no `next` is installed in <dir> — `upwind build` builds the project's own Next.js, so install it there first``.
3. If the project has an [auth config](/docs/reference/auth), it writes the auth route and the development signing key.
4. It runs the project's own `next build`, on the same runtime `upwind` runs on (Node.js, or Bun under `bun --bun`), with the project as the working directory and stdio inherited. It forwards `SIGINT` and `SIGTERM` to the build. :badge[Next release]{tone="next"} With `--webpack`, it runs `next build --webpack`.

The child build gets this environment, on top of the current one:

| Variable                                                                                                                                                       | Value                                                                                                                                                                                                                        |
| -------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `NEXT_ADAPTER_PATH`                                                                                                                                            | The resolved adapter.                                                                                                                                                                                                        |
| `UPWIND_PROJECT_DIR`, `UPWIND_LOCAL_RESOURCES=1`, `NODE_OPTIONS` (`--import <resources entry>` appended; Bun is given `--preload` on its command line instead) | Only when `@stayingupwind/sdk` is reachable from the project. Publishes local storage to prerendering, so the SDK works during the build.                                                                                    |
| `UPWIND_AUTH_SECRET`                                                                                                                                           | The development signing key, when the project has an auth config.                                                                                                                                                            |
| `UPWIND_BUILD_SPLIT_ROUTING=1`                                                                                                                                 | When the adapter is the project's own.                                                                                                                                                                                       |
| `UPWIND_BUILD_SPLIT_BY_SIZE=1`                                                                                                                                 | :badge[Next release]{tone="next"} When Upwind's runtime cache host is named too: [an app too large for one Function is split](/docs/develop/large-apps). Empty for every other build.                                        |
| `UPWIND_BUILD_NODE_CONTAINERS=0`                                                                                                                               | :badge[Next release]{tone="next"} When the adapter is the project's own, unless this variable or `UPWIND_CACHE_HOST_MODULE` is set already. The build is for Workers alone, and an addon a route cannot do without stops it. |
| `UPWIND_CACHE_HOST_MODULE`, `UPWIND_BUILD_CACHE_HOST_MODULE`                                                                                                   | Upwind's runtime cache host, unless `NEXT_ADAPTER_PATH` was already set or a host is already named.                                                                                                                          |
| `UPWIND_WORKFLOW_WORLD_MODULE`                                                                                                                                 | :badge[Next release]{tone="next"} The World Upwind runs the [Workflow SDK](/docs/storage/workflow-sdk) on, wherever the cache host is named, unless you name one.                                                            |
| `UPWIND_BUILD_TARGET`                                                                                                                                          | The value of `--target`, when given.                                                                                                                                                                                         |

A `--target=node` build gets only `NEXT_ADAPTER_PATH`, `UPWIND_AUTH_SECRET` and `UPWIND_BUILD_TARGET` from this table: no storage, no split across Functions and no cache host.

If the adapter's version is not the CLI's, the cache host is left out and the CLI warns: `upwind: @stayingupwind/adapter X is installed, and this is upwind Y, so the Functions are built without the runtime cache's host — install the same version of both`. An app too large for one Function is then not split either :badge[Next release]{tone="next"}.

### What it says at the end :badge[Next release]{tone="next"}

Every build that ends well ends with what it took, and what it found of an earlier build:

```console nocopy
upwind: built in 3.3 s, with 6.4 s of CPU time and at most 558 MiB of memory. Reused from an earlier build: Next.js's cache, 148 of 149 server files.
```

CPU time and memory are those of all the build's processes together. They are read from `/proc`, so only a build on Linux says them. `--report` adds a line for each part of the build, which [Build performance](/docs/develop/build-performance#see-what-a-build-took) explains. `upwind deploy` ends its build with the same sentence.

**`--json`.** The object has, besides `command`, `ok` and `exitCode`:

| Field                                                         | What it has                                                                                                                                                                                   |
| ------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `report.durationMs`, `report.cpuMs`, `report.peakMemoryBytes` | The whole build. The last two are missing where the system does not tell                                                                                                                      |
| `report.phases`                                               | The same three for each part, and its `name`: `compile`, `types`, `page-data`, `prerender` or `adapter`                                                                                       |
| `report.reused`                                               | `nextCache`: whether Next.js's bundler started from a cache, left out where it keeps none. `serverFiles` of `allServerFiles`: how many the adapter took as an earlier build had compiled them |
| `report.before`                                               | What the build before took                                                                                                                                                                    |
| `error.message`                                               | Of a build that the system killed: that it did, and the memory there is                                                                                                                       |

### On Vercel

When `VERCEL` is nonempty, `NEXT_ADAPTER_PATH` is unset or empty and the target is not `node`, `upwind build` runs the project's `next build` with `NEXT_ADAPTER_PATH=''`. It names no adapter, publishes no storage and prints the following message.

```console nocopy
upwind: VERCEL is set, so this command names no adapter and publishes no storage — what runs is the project’s own `next build`. A `next.config` that names an adapter still names it; `NEXT_ADAPTER_PATH` names one for this build.
```

See [Deploy to Vercel](/docs/deploy/vercel).

### Exit codes

`upwind build` exits with the build's own exit code. If the build was killed by a signal, it exits `1`, and says so where [memory ran out](/docs/resources/troubleshooting#the-build-was-killed) :badge[Next release]{tone="next"}. A missing `next` or adapter also exits `1`.

### Examples

::pm{type="run" script="build"}

```sh
# A native Node.js server instead of Workers
upwind build --target=node
```

:badge[Next release]{tone="next"} A webpack build:

```sh
upwind build --webpack
```

## `upwind start`

Serves the native Node.js artifact that `upwind build --target=node` wrote under `.arkor/node/`. It needs no Cloudflare account and no Workers runtime. See [Node.js](/docs/deploy/node).

```console nocopy
upwind start [directory] [-p <port>] [-H <host>] [--origin <url>] [--cache-dir <dir>] [--keepAliveTimeout <ms>] [--env-file <file>]...
```

| Option                    | Type             | Default                                                       | Description                                                                                                |
| ------------------------- | ---------------- | ------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------- |
| `-p`, `--port <port>`     | integer          | `$PORT`, else `3000`                                          | Port. `0`–`65535`; otherwise `a port must be a whole number from 0 to 65535`.                              |
| `-H`, `--hostname <host>` | string           | `$UPWIND_NODE_HOSTNAME`, else `0.0.0.0`                       | Address to bind. Brackets around an IPv6 address are removed.                                              |
| `--origin <url>`          | URL              | `$UPWIND_NODE_ORIGIN`, else none                              | The trusted public origin. Must be an `http:` or `https:` origin with no path, query, hash or credentials. |
| `--cache-dir <dir>`       | path             | `$UPWIND_NODE_CACHE_DIR`, else `<project>/.upwind/node-cache` | Directory for the persistent local cache.                                                                  |
| `--keepAliveTimeout <ms>` | integer          | `$UPWIND_NODE_KEEP_ALIVE_TIMEOUT`, else Node.js's own         | How long an idle connection stays open after a response. `1`–`2147482647`.                                 |
| `--env-file <file>`       | path, repeatable | none                                                          | Files of variables for the server. A later file wins over an earlier one.                                  |

**Precedence.** The variables from `--env-file` come first. The inherited environment wins over the files. Flags win over both. A bad origin is reported without echoing the value: `--origin must be an HTTP(S) origin without a path or credentials, like https://app.example` (or `UPWIND_NODE_ORIGIN must be …` when it came from the environment).

**What it runs.** It reads `.arkor/node/manifest.json`, then runs `node .arkor/node/server.mjs` with the project as the working directory and the composed environment. It stops with ``no native artifact was found; run `upwind build --target=node` first`` if the manifest is missing, and `unsupported native artifact format` if it is not version 1 of `upwind-node`. `SIGINT` and `SIGTERM` are forwarded to the server.

**Exit codes.** The server's exit code, or `1`.

```sh
upwind build --target=node
upwind start --port 8080 --origin https://app.example --env-file .env.production
```

## `upwind preview`

Serves the bundle that `upwind build` wrote, on this machine, the way a deployment serves it: the edge in front, the runtime cache behind it, and the build's Functions under Miniflare. It builds nothing and deploys nothing. See [Preview locally](/docs/deploy/preview).

```console nocopy
upwind preview [directory] [-p <port>] [--env-file <file>]... [--check [--json] | --crons]
```

| Option                | Type             | Default                                                    | Description                                                                     |
| --------------------- | ---------------- | ---------------------------------------------------------- | ------------------------------------------------------------------------------- |
| `-p`, `--port <port>` | integer          | `$PORT`, else `3000`; under `--check`, `0` (any free port) | Port. `PORT` is not read under `--check`.                                       |
| `--env-file <file>`   | path, repeatable | none                                                       | Secrets for the Functions, read and refused as `upwind deploy` reads them.      |
| `--check`             | boolean          | off                                                        | Ask the build once, and the paths in `deploy.checks`, then stop.                |
| `--crons`             | boolean          | off                                                        | Run the build's cron jobs on their schedules while serving.                     |
| `--json`              | boolean          | off                                                        | With `--check`: print one JSON result on stdout, and everything else on stderr. |

`--check` and `--crons` together are an error: `--crons fires the cron jobs of a preview that serves, and --check serves nothing: give one or the other`. So is `--json` without `--check`: `--json prints the result of a check, and a preview that serves has none: give --check with it`.

**Behaviour.**

- It listens on the loopback interface only.
- It refuses a port that is already answering: `upwind: something answers on port 3000 already; serve on another with --port`.
- With no bundle it stops: ``upwind: .arkor/bundle.json is not in <dir>; build the project first, with `upwind build` ``.
- It removes Cloudflare credentials from the environment, as `deploy` does.
- While serving it prints `upwind: serving <deployment> at <url> (Ctrl-C to stop)`. Paths in `deploy.checks` that fail are reported as warnings: `upwind: <failure>, which a deploy would not switch to`.

**Warnings.** It warns when:

- files of the project are newer than the build (`the build is older than N files of the project (…)`);
- a Function was built without the runtime cache's host, so every cache read is a miss;
- `deploy.storage` names storage: the preview binds stores of its own, empty as it starts and gone when it stops;
- `deploy.bindings` names resources. The preview starts with an empty local store for each KV namespace, R2 bucket or D1 database and discards it when it stops. Other resources are bound only after deployment.
- the build declares cron jobs and `--crons` was not given;
- `--crons` was given and there are no jobs;
- the project signs users in and none of `AUTH_SECRET`, `BETTER_AUTH_SECRET` or `BETTER_AUTH_SECRETS` has a value;
- `PORT` is among the secrets (the Functions get the preview's port instead).

**`--check`.** While it runs, it says on stderr which phase it is in and how long it has taken. It ends with what it judged, passed, failed and did not judge, and each `deploy.checks` entry's status. See [Check a build](/docs/deploy/preview#check-a-build) for what it asks, the output and the fields of `--json`. :badge[Next release]{tone="next"} An `OPTIONS` response with a 5xx status fails the check even when a binding is unavailable.

**Cron jobs.** With `--crons`, each job is a `GET` of its path with `user-agent: upwind-cron/1.0`, the header `x-vercel-cron-schedule`, and `Authorization: Bearer <CRON_SECRET>` when `CRON_SECRET` is set. Schedules are in UTC. If a scheduled job's `CRON_SECRET` cannot be sent unchanged in a header, the preview stops before serving requests ([Scheduled work](/docs/storage/scheduled-work#cron_secret)).

**Exit codes.** `0` for a stop you asked for or a check that passed. `1` for a check that failed, a check that could not finish, a missing bundle, a busy port or another error. A signal received while the preview is starting exits at once with `128 + n`. Once it serves, the first Ctrl-C stops it cleanly, and a second exits at once.

```sh
upwind build
upwind preview --check          # CI-friendly: exits 1 if anything fails
upwind preview --crons --env-file .env.local
```

## `upwind inspect`

Asks one path of the build `upwind build` left, served on your machine as `upwind preview` serves it, and says how each answer was served. It asks twice: once as an anonymous `GET`, and once as a desktop browser's navigation to the page.

Each request sends only its own headers. The navigation sends the Fetch Metadata a browser sends (`sec-fetch-dest: document`, `sec-fetch-mode: navigate`), and the anonymous `GET` sends none. The edge decides by these headers (see [Requests](/docs/concepts/requests)), so the two answers can differ: for a prerendered App Router page, the navigation is composed from the stored shell and the anonymous `GET` goes to the Function.

```console nocopy
upwind inspect <path> [directory] [--env-file <file>]... [--json]
```

For each answer it prints the status; `x-nextjs-cache`, which is Next.js's own cache behind the edge; the edge's decision (`shell`, `static-page`, `static`, `passthrough` and others), its reason and the cache it read from, from the edge's `x-arkor-edge` header; `cache-control`, `age` and `server-timing` where present; a redirect's `location`; and the time to the headers and to the last byte. A field that no header gives is `unknown`. `x-nextjs-cache: HIT` is not read as the edge serving from storage. It does not guess whether a page has a static shell, which parts are dynamic, or what Cache Components did.

`path` must start with `/` and must not start with `//`. A URL, or a path of any other host, is refused before anything starts. Redirects are not followed, and no cookie or credential is sent. Nothing is deployed and no account is read. `--json` prints one JSON object on stdout with `path`, `deploymentId` and an `answers` array.

:badge[Next release]{tone="next"} The JSON includes `matchedRoute` only when both complete answers can be attributed to the same on-demand route. Static files, redirects and requests that middleware could reroute have no such field.

It exits `1` when a request got no answer, when an answer is a 5xx, or when a page did not finish: Next.js sends the status with the first byte, so a page that fails later is still a `200`. Each answer in `--json` has an `outcome`: `answered`, `redirect`, `refused` (401 or 403), `not-found` (404 or 410), `client-error`, `server-error` or `incomplete`, with a `why` for the last. It also has `bytes`, the length of the body as sent. A request that got no answer has only `error`, which says why. A 4xx alone exits `0`, so read `outcome` before you call a page working. `warnings` lists what makes the build older than the project.

```console nocopy
upwind: / of dpl_4fJq8ZrT2mKx9WbN3cYhV, as this machine serves the build — nothing deployed was asked
anonymous GET: 200
  Next.js cache (x-nextjs-cache): HIT
  Upwind edge: passthrough — handed the request to the Function, and passed its answer on
  edge reason: sec-fetch-dest
  edge cache source: unknown
  cache-control: private, no-store
  time: 21 ms to the headers, 21 ms to the last byte, asked on this machine
browser navigation GET: 200
  Next.js cache (x-nextjs-cache): HIT
  Upwind edge: shell — composed the page from the build's stored shell
  edge reason: unknown
  edge cache source: gen-kv
  …
```

## `upwind deploy`

Builds the project and deploys it to a Cloudflare account of your own. It deploys the edge in front, the runtime cache behind it, and each deployment's Functions as separate Workers. It switches the edge to the new deployment once that deployment answers. Only one standard deploy or rollback of a project runs at a time. See [Deploy to Cloudflare](/docs/deploy/cloudflare).

```console nocopy
upwind deploy [directory] [--dry-run] [--build-only | --prebuilt] [--env-file <file>]... [--keep <n>] [--message <text>] [--reset-cache-key] [--static-assets] [--json]
```

| Option              | Type                       | Default                      | Description                                                                                                                                                                                                                                                 |
| ------------------- | -------------------------- | ---------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `--dry-run`         | boolean                    | off                          | Build (unless `--prebuilt`), print the plan and change nothing on the account. Works without `CLOUDFLARE_API_TOKEN` or a `cf` or Wrangler login; the account is then not read. :badge[Next release]{tone="next"} With `--static-assets` it is never read.   |
| `--build-only`      | boolean                    | off                          | Build for a deploy and stop. It needs no token, reads no account, and does not read `deploy.secrets`. Prints `upwind: built <id> for a deploy; the account was not read, and nothing on it was checked`.                                                    |
| `--prebuilt`        | boolean                    | off                          | Deploy what `--build-only` or `--dry-run` built, without building again.                                                                                                                                                                                    |
| `--webpack`         | boolean                    | off                          | :badge[Next release]{tone="next"} Build with webpack, as [`upwind build --webpack`](#upwind-build) does. Not with `--prebuilt`, which builds nothing.                                                                                                       |
| `--env-file <file>` | path, repeatable           | none                         | Every variable in the file becomes a secret of every Function. A later file wins.                                                                                                                                                                           |
| `--keep <n>`        | integer `0`–`50`           | `deploy.keep`, else `5`      | How many earlier deployments stay ready to roll back to.                                                                                                                                                                                                    |
| `--message <text>`  | string, ≤ 200 UTF-16 units | `upwind deploy <deployment>` | A note recorded with the deployment and shown by `upwind deployments`.                                                                                                                                                                                      |
| `--reset-cache-key` | boolean                    | off                          | Give the runtime cache a new key.                                                                                                                                                                                                                           |
| `--json`            | boolean                    | off                          | Print one JSON result on stdout, and everything else on stderr.                                                                                                                                                                                             |
| `--static-assets`   | boolean                    | off                          | :badge[Next release]{tone="next"} Deploy an app whose every page is prerendered as files alone, as a site of its own, `<name>-static`. It cannot be combined with `--build-only`, `--prebuilt`, `--env-file`, `--keep`, `--message` or `--reset-cache-key`. |

Argument errors:

- `--keep takes a whole number from 0 to 50, and was given X`
- `--message is N characters, over the 200 kept`
- `--prebuilt deploys a build and --build-only stops before deploying; give one`
- :badge[Next release]{tone="next"} ``--prebuilt deploys a build as it was made and --webpack is for making one; give --webpack to the run that builds, `upwind deploy --build-only --webpack` ``

**Credentials.** `deploy` reads `CLOUDFLARE_API_TOKEN` and `CLOUDFLARE_ACCOUNT_ID`, trimmed, and then deletes every Cloudflare credential variable from the environment before the project's code runs. These are `CLOUDFLARE_ACCOUNT_ID`, `CLOUDFLARE_API_TOKEN`, `CLOUDFLARE_API_KEY`, `CLOUDFLARE_API_USER_SERVICE_KEY`, `CLOUDFLARE_EMAIL`, `CF_ACCOUNT_ID`, `CF_API_KEY`, `CF_API_TOKEN` and `CF_EMAIL`. It also deletes `CF_PAGES_UPLOAD_JWT`, `CLOUDFLARE_ACCESS_CLIENT_ID`, `CLOUDFLARE_ACCESS_CLIENT_SECRET`, `CLOUDFLARE_API_HEADERS`, `CLOUDFLARE_CUSTOM_HEADERS`, `TUNNEL_MANAGEMENT_TOKEN`, `TUNNEL_TOKEN`, `WRANGLER_BASIN_SQL_AUTH_TOKEN` and `WRANGLER_CF_AUTHORIZATION_TOKEN`. Without an account ID, the token must reach exactly one account. Otherwise the deploy stops: `the API token reaches 2 accounts; name one in CLOUDFLARE_ACCOUNT_ID`, or `the API token reaches no account; give it access to the one to deploy to`. The token needs **Workers Scripts Edit**, **Workers KV Storage Edit** and **Workers R2 Storage Edit**, plus **D1 Edit** when `deploy.storage` names a database. Without `CLOUDFLARE_API_TOKEN`, `deploy` (but not `--build-only`), `deployments`, `rollback` and `destroy` use the login `cf auth login` left, or else the one `wrangler login` left, of the profile that CLI uses in the project's directory, and say `upwind: reaching the account with the cf login`; the account messages then name the login (`the cf login reaches 2 accounts; name one in CLOUDFLARE_ACCOUNT_ID`). See [Use a cf or Wrangler login](/docs/deploy/cloudflare#use-a-cf-or-wrangler-login).

**Secrets.** Each name in `deploy.secrets` is read from this process's environment and wins over the env files. A name listed there but set nowhere stops the deploy. These secrets are refused:

- a name that is not a valid Worker variable name;
- a Cloudflare credential (any name in the list above, or any name starting with `CLOUDFLARE_`);
- a name the deployment binds itself, or one `deploy.storage` or `deploy.bindings` uses;
- a value over 5120 bytes.

**What it prints.** First the plan. A line such as `secrets:` or `cron jobs:` is there only when the project has them:

```console nocopy
upwind: shop, deployment dpl_4fJq8ZrT2mKx9WbN3cYhV
  this deployment: 1 Worker of its own — app as shop-b7kq2mx4ntz6vr3wy5pd2jhce-app
  shared by every deployment: shop-edge, shop-cache, shop-cache-read, shop-prefetch, shop-agent
  to create: 6 Workers — shop-b7kq2mx4ntz6vr3wy5pd2jhce-app, shop-edge, shop-cache, shop-cache-read, shop-prefetch, shop-agent
  at the switch: 6 Workers for this project, 9 on the account, while the live deployment keeps its Functions
  kept to roll back to: 5 earlier deployments, each with its Functions; with them, this project holds at most 12 Workers (500 is the most a deploy lets an account hold)
  upwind's own storage: KV upwind:shop:edge-state (to create), upwind:shop:cache-state (to create); R2 shop-artifacts (to create); the R2 bucket upwind--shop--deploy-lock only while a deploy runs
  deploy.storage: DB (d1) — made on the first deploy that names it, then found again
  secrets: CRON_SECRET, AUTH_SECRET
  cron jobs: 2, on 2 Cron Triggers of shop-edge; an account holds 5 on Workers Free, 250 on Workers Paid
  reached at: https://shop-edge.example.workers.dev
  account 0123456789abcdef0123456789abcdef: 3 Workers, 0 of them this project's; with this project's at most, 15 of 500
  live: nothing yet; this would be the first deployment
```

:badge[Next release]{tone="next"} The plan of an app that uses the [Workflow SDK](/docs/storage/workflow-sdk) has a `workflows:` line, and says which version, where its runs are kept and for how long.

When [the app is split across several Functions](/docs/develop/large-apps), each of the deployment's Workers has a line of its own, with its uncompressed size :badge[Next release]{tone="next"}:

```console nocopy
  this deployment: 4 Workers of its own, its routes split across 4
    app as shop-b7kq2mx4ntz6vr3wy5pd2jhce-app, 45.3 MiB
    app-2 as shop-b7kq2mx4ntz6vr3wy5pd2jhce-app-2, 44.8 MiB
    app-3 as shop-b7kq2mx4ntz6vr3wy5pd2jhce-app-3, 44.8 MiB
    app-4 as shop-b7kq2mx4ntz6vr3wy5pd2jhce-app-4, 40.9 MiB
```

Then warnings (`upwind: warning: …`), and anything that stops the deploy once it is built:

```console nocopy
upwind: 2 things stop this deployment:
  - …
  - …
```

| Exit  | When                                                                                                                                                                                                                   |
| ----- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `0`   | Deployed, or live already; or `--dry-run` with no problems; or `--build-only` finished.                                                                                                                                |
| `1`   | Any problem: no token or usable login, without `--dry-run` or `--build-only`; `--prebuilt` with nothing built; a bundle that is not the one the build note names; a failed check; Cron Triggers that could not be set. |
| `3`   | The edge was switched to the new deployment, and it was not confirmed in time.                                                                                                                                         |
| other | The exit code of a failed build.                                                                                                                                                                                       |

**Before the build.** A deploy stops before it builds when `CLOUDFLARE_API_TOKEN` is not set and there is no usable `cf` or Wrangler login (except with `--dry-run` or `--build-only`), when the adapter is missing or of another version, and when the `deploy` settings or `deploy.secrets` cannot be used. `--build-only` reads no secret: they are read by the `--prebuilt` deploy that takes its build. It prints each problem with its `fix:`, then `then run:`, and exits `1`.

**The result.** A successful run prints the URL first, then the time it took, each check's status and what the cleanup did. A failed run ends with [the summary of the failure](#global-behaviour). See [What a deploy prints](/docs/deploy/cloudflare#what-a-deploy-prints).

**`--json`.** It prints one JSON object on stdout, on success or failure, and everything else goes to stderr, the build's output included. The object always has `command`, `ok` and `exitCode`. `mode` (`dry-run`, `build-only` or `deploy`), `prebuilt`, `project`, `deploymentId`, `stage`, `plan`, `outcome`, `warnings`, `problems`, `durationMs`, `took`, `diagnostics` and `error` are there only when the run got that far or failed that way: a run refused before the build has no `plan` or `outcome`, and a successful one has no `problems`. Arguments it cannot use also end with one JSON object. `plan.package` names the current package. When the command reads the account, `plan.live` lists the versions the edge serves, each with `deploymentId`, `versionId` and `percentage`. It is `[]` before the first deploy. `plan.lastDeployedBy` names the package that last deployed the project, or is `null` if the account has no record. `plan.functions` lists each Function's `name` and `worker`. :badge[Next release]{tone="next"} Each entry also includes `bytes`, the uncompressed size. For apps using the Workflow SDK, `plan.workflows` includes `sdk`, `workers` and `durableObjects`.

**A static site.** :badge[Next release]{tone="next"} `--static-assets` deploys an app of prerendered pages without Functions, KV or R2. It prints the plan in one line (`upwind: Static Assets plan: 8 pages, as 51 files and one routing Worker, shop-static; no KV or R2`) and then `upwind: the site is published at https://shop-static.<subdomain>.workers.dev`. Run static deploys one at a time. They take no project lock, so an older build can finish last and replace a newer one. No check runs. The command exits `0` on success or `1` on a deploy error. A failed build passes through its exit code, including `3`. Here `3` means the build failed before publication, not that a switch was unconfirmed. With `--json`, a run that got that far has `url`, and a `plan` with `workerName`, `pages`, `files`, `resources` (`workers`, `kv`, `r2`) and `accountRead`; it has no `outcome`. Its `stage` is one of `refused-before-build`, `adapter-mismatch`, `no-credentials`, `build-failed`, `refused-locally`, `dry-run`, `refused-by-account`, `deploying`, `unconfirmed` (the upload was sent and may have gone through), `activation-failed` and `deployed`. `upwind deployments` and `upwind rollback` do not cover it. See [Deploy a static site](/docs/deploy/cloudflare#deploy-a-static-site).

**What a deploy creates**, for a project named `shop`:

| Resource                                            | Names                                                                                                                                                                                                                                                                                                                                                                                                                    |
| --------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Workers                                             | `shop-edge`, `shop-cache`, `shop-cache-read`, `shop-prefetch`, `shop-agent`, and per deployment `shop-<label>-app`, `-app-2`…, `-mw`, `-go-proxy`, where `<label>` is the deployment ID written as a 25-character lowercase DNS label. :badge[Next release]{tone="next"} With the [Workflow SDK](/docs/storage/workflow-sdk#what-a-deploy-makes), `shop-workflow` and `shop-workflow-dispatch`, and `-wf` per deployment |
| KV namespaces                                       | `upwind:shop:edge-state`, `upwind:shop:cache-state`                                                                                                                                                                                                                                                                                                                                                                      |
| R2 buckets                                          | `shop-artifacts`, and the lock bucket `upwind--shop--deploy-lock`                                                                                                                                                                                                                                                                                                                                                        |
| Storage named in `deploy.storage`                   | The D1 databases, KV namespaces and R2 buckets you declared                                                                                                                                                                                                                                                                                                                                                              |
| `--static-assets` :badge[Next release]{tone="next"} | The Worker `shop-static`, and nothing else                                                                                                                                                                                                                                                                                                                                                                               |

The resources `deploy.bindings` names are on the account already: a deploy binds them, and never creates, changes or deletes them. See [Resources already on your account](/docs/deploy/cloudflare#resources-already-on-your-account).

The project name is `deploy.name`, or the package name made to fit (scope dropped, lowercased, runs of other characters made one hyphen, cut to 24). If neither works, the deploy stops with ``the project's package name cannot be a name on a Cloudflare account; set `deploy.name` in upwind.config.ts — 2 to 24 lowercase letters, digits and single hyphens, from a letter``. If `deploy.name` is unset and the account records a different package for the same project name, `deploy`, `rollback` and `destroy` name both packages and stop before making changes. For example, `@acme/web` and `@other/web` both map to `web`. See [Configuration reference](/docs/reference/configuration#the-project-name).

**After a successful deploy: one question about a GitHub star.** After a deploy that makes a new deployment live, `upwind deploy` may ask once:

```console nocopy
Star arkorlab/upwind on GitHub using your current gh account? [y/N]
```

- **When.** Only after the new deployment is live and confirmed, the cleanup is done, the project lock is released, and the result and URL are printed. Only when stdin, stdout and stderr are all a terminal. It is never asked in CI, by a known coding agent, with `--json`, `--dry-run` or `--build-only`, after a failure or an unconfirmed switch (exit `3`), after a run of a deployment that was already live, after a deploy that printed a warning (older deployments not cleaned up, or a project lock not released, among others), or by another command.
- **Turning it off.** `UPWIND_NO_STAR_PROMPT=1` turns it off. It is also not asked when `GH_PROMPT_DISABLED`, `GH_TOKEN`, `GITHUB_TOKEN`, `GH_ENTERPRISE_TOKEN` or `GITHUB_ENTERPRISE_TOKEN` is set, or when `GH_HOST` names a host other than `github.com`.
- **Once per user.** Before asking, it creates an empty file `star-prompt-shown` in upwind's configuration directory, the same one that holds `telemetry.json` (`$UPWIND_TELEMETRY_CONFIG_DIR`, else `$XDG_CONFIG_HOME/upwind`, else `~/.config/upwind` on Linux, `~/Library/Preferences/upwind` on macOS, `%APPDATA%\upwind` on Windows). If the file is already there, or cannot be created, it does not ask. This applies across projects and versions. The file records only that the question was shown, not your answer or your account. Nothing is written to your repository.
- **The answer.** Only `y` or `Y` followed by Enter is yes. Enter alone, `n`, anything else, end of input, Ctrl+C, or 15 seconds without an answer each mean no. It is not asked again.
- **What runs.** On yes, and only then, it runs once, without a shell, using a `gh` found on `PATH` outside the project (never `node_modules/.bin`):

  ```sh
  gh api -X PUT /user/starred/arkorlab/upwind --hostname github.com
  ```

  `gh` is given at most 5 seconds and is told not to prompt or check for updates. It is never asked to log in or to add a scope. If it is missing, not signed in, lacks the permission or times out, the deploy prints `https://github.com/arkorlab/upwind` once so you can star it yourself. It does not retry.

- **Network.** Before you answer, nothing about this runs `gh`, checks whether you are signed in, checks whether you have already starred the repository, or contacts GitHub. So someone who has already starred it may still be asked once.
- **No effect on the deploy.** The deployment's result, what is live and the exit code are settled before the question, and none of them changes. Telemetry for the run is completed before it asks, so the time spent waiting is not counted. Nothing about the question, your answer, or `gh` is sent to telemetry or an error report.

**Account limits to know.** The deploy checks its plan against Workers Paid's limits as Cloudflare documents them, which Upwind holds as 500 Workers per account and 128 variables per Worker. Cloudflare documents Cron Triggers as limited to 5 per account on Workers Free and 250 on Workers Paid, and says a new trigger can take up to 15 minutes to fire.

```sh
upwind deploy --dry-run
CLOUDFLARE_API_TOKEN=… upwind deploy --message "Fix checkout" --env-file .env.production

# Build in one CI step, deploy in another
upwind deploy --build-only
upwind deploy --prebuilt
```

## `upwind deployments`

Lists the deployments `upwind deploy` made of the project, newest first.

```console nocopy
upwind deployments [directory] [--json]
```

`--json` prints one JSON object on stdout with `project` and a `deployments` array (`deploymentId`, `status`, `versionId`, `number`, `message`). It takes no other option of its own. It needs `CLOUDFLARE_API_TOKEN` or a `cf` or Wrangler login. Without either, it prints ``upwind: deployments reads the account with CLOUDFLARE_API_TOKEN or a cf or wrangler login, and CLOUDFLARE_API_TOKEN is not set and no cf or wrangler login could be used; set the token in the environment or log in, as for `upwind deploy` `` and exits `1`. Each line shows the deployment ID, its status, its version ID, its number and its message:

```console nocopy
upwind: shop, 3 deployments on shop-edge
  dpl_…  <status>  version <version-id> (#3)  Fix checkout
```

With no deployments it prints `upwind: shop has no deployments on the account`. It exits `0` on success and `1` on error.

## `upwind rollback`

Switches the edge back to an earlier deployment that is still kept.

```console nocopy
upwind rollback [directory] [--to <deployment>] [--env-file <file>]...
```

| Option              | Type             | Default                     | Description                                                      |
| ------------------- | ---------------- | --------------------------- | ---------------------------------------------------------------- |
| `--to <deployment>` | deployment ID    | the one before the live one | The deployment to switch to: `dpl_` followed by 21 characters.   |
| `--env-file <file>` | path, repeatable | none                        | Where `CRON_SECRET` comes from, if it is not in the environment. |

A malformed `--to` is an error: `--to takes a deployment's id, dpl_ and 21 more, and was given X`. Without `CRON_SECRET` from either place, rollback warns: `upwind: warning: CRON_SECRET is in neither the environment nor an --env-file, so the cron jobs are sent with the one the edge's newest version holds, if it holds one`. It needs `CLOUDFLARE_API_TOKEN` or a `cf` or Wrangler login (`upwind: rollback reaches the account with CLOUDFLARE_API_TOKEN or a cf or wrangler login, and CLOUDFLARE_API_TOKEN is not set and no cf or wrangler login could be used`). It exits as `deploy` does: `0` when the earlier deployment is live and confirmed, `3` when the edge was switched and it was not confirmed in time, and `1` otherwise.

```sh
upwind rollback
upwind rollback --to dpl_… --env-file .env.production
```

## `upwind destroy`

Deletes everything `upwind deploy` made for the project: its site, every deployment, and every file they serve. :badge[Next release]{tone="next"} And every run of its [workflows](/docs/storage/workflow-sdk), finished or not. It also deletes the site `--static-assets` made, `<name>-static`.

```console nocopy
upwind destroy [directory] --yes [--include-storage]
```

| Option              | Type    | Default | Description                                                                                                                                                                                                                                    |
| ------------------- | ------- | ------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `--yes`             | boolean | off     | Required. Without it: `upwind: destroy deletes the project's site, every deployment of it and every file they serve; run it with --yes`, exit `1`. :badge[Next release]{tone="next"} It names the runs of its workflows too, where it has any. |
| `--include-storage` | boolean | off     | Also deletes the storage `deploy.storage` names, **with its data**.                                                                                                                                                                            |

:::danger
`upwind destroy --yes --include-storage` deletes your D1 databases, KV namespaces and R2 buckets along with their data. There is no undo.
:::

It needs `CLOUDFLARE_API_TOKEN` or a `cf` or Wrangler login (`upwind: destroy reaches the account with CLOUDFLARE_API_TOKEN or a cf or wrangler login, and CLOUDFLARE_API_TOKEN is not set and no cf or wrangler login could be used`). It exits `0` or `1`.

## `upwind telemetry`

Shows or changes whether `upwind` and `create-upwind` send anonymous usage data from this machine. They do unless you turn it off, in CI too. [What is collected](https://github.com/arkorlab/upwind/blob/main/docs/telemetry.md) lists all of it. This command sends nothing itself.

```console nocopy
upwind telemetry [status | enable | disable]
```

| Argument  | What it does                                                                                                     |
| --------- | ---------------------------------------------------------------------------------------------------------------- |
| `status`  | The default. Says whether telemetry is on, with the random ID the machine's events go by, or what turned it off. |
| `enable`  | Turns it on on this machine, then prints the status.                                                             |
| `disable` | Turns it off on this machine: `upwind: telemetry is disabled on this machine.`                                   |

```console nocopy
upwind: telemetry is enabled. This machine's events go by the random ID 0b2633d5-b9e6-4cac-8309-92b8f33231e5.
The choice is kept in /home/you/.config/upwind/choice.json. Read what is collected at https://github.com/arkorlab/upwind/blob/main/docs/telemetry.md
```

Your choice holds for both tools and every project on the machine. `DO_NOT_TRACK=1` and `UPWIND_TELEMETRY_DISABLED=1` turn telemetry off wherever they are set, whatever the choice: with either of them, `enable` saves the choice and the status still says `disabled`. See [Environment variables](/docs/reference/environment-variables#telemetry).

It takes no directory. Any other argument ends with ``upwind: `upwind telemetry` takes status, enable or disable.`` and exit `1`, as does a choice that cannot be saved (`upwind: could not write <path>`). Otherwise it exits `0`.

## Help pages

Every page has the same layout: a sentence on what the command is for, **Usage**, **Examples**, then the options in groups (**Options**, then groups such as **Build options** or **Deployment options** where a command has them), the **Environment variables** it reads, and a link to its documentation. The link is to the command's section of this page, except for `deploy` ([Deploy to Cloudflare](/docs/deploy/cloudflare)) and `telemetry` (what is collected).

- **One line per option**, with its default and whether it can be repeated in brackets after what it does. An option that has both forms is shown once, as `--[no-]name`.
- **Examples** are lines you can copy and run as they are. What each one does follows it as a shell comment (`# …`). Where the terminal is too narrow for both, the comment goes on the line above.
- **The width is the terminal's**, between 40 and 100 columns, and 80 when the output is not a terminal. Descriptions wrap under themselves.
- **Colour** marks headings, commands and defaults only. It is off when the output is not a terminal, when `NO_COLOR` is set, when `TERM` is `dumb`, and in CI. `FORCE_COLOR` turns it on.

**`--help` and `--help-all`.** A command's `--help` shows the options most runs need. Its `--help-all` adds the advanced ones, in their groups, any example that uses them, and **Other options**: `-h`/`--help`, `--help-all`, `-v`/`--version` and, except for `telemetry`, `--`. The advanced options are:

| Command     | Advanced options and variables                                                                 |
| ----------- | ---------------------------------------------------------------------------------------------- |
| `dev`       | `--remote-ai`                                                                                  |
| `preview`   | `--crons`, `--json`                                                                            |
| `inspect`   | `--env-file`                                                                                   |
| `start`     | `--origin`, `--cache-dir`, `--keepAliveTimeout`, `UPWIND_NODE_HOSTNAME`                        |
| `deploy`    | `--build-only`, `--prebuilt`, `--keep`, `--reset-cache-key`, `--json`, `UPWIND_NO_STAR_PROMPT` |
| `rollback`  | `--env-file`                                                                                   |
| `migrate`   | `--json`                                                                                       |
| `telemetry` | `UPWIND_TELEMETRY_DEBUG`                                                                       |

**Help has no side effects.** `--help`, `-h` and `--help-all` print the page and exit `0`. They work outside a project, without `upwind.config.ts` or credentials, and without arguments a command otherwise needs, such as `upwind inspect`'s path. They read no project, reach no account or network, write no file, build and deploy nothing, start no telemetry (not even its first-run notice) and ask nothing. After `--`, `--help` is the directory.

`upwind --help`, the commands' pages and each command's parser are built from one definition. An option a command's `--help-all` does not show is one its parser does not take.

| Option                                                                                | Commands                                                        |
| ------------------------------------------------------------------------------------- | --------------------------------------------------------------- |
| `-p`, `--port`                                                                        | `dev`, `preview`, `start`                                       |
| `-H`, `--hostname`                                                                    | `dev`, `start`                                                  |
| `--target`                                                                            | `build`                                                         |
| `--origin`, `--cache-dir`, `--keepAliveTimeout`                                       | `start`                                                         |
| `--remote-ai`                                                                         | `dev`                                                           |
| `--check`, `--crons`                                                                  | `preview`                                                       |
| `--dry-run`, `--build-only`, `--prebuilt`, `--keep`, `--message`, `--reset-cache-key` | `deploy`                                                        |
| `--static-assets` :badge[Next release]{tone="next"}                                   | `deploy`                                                        |
| `--json`                                                                              | `preview`, `inspect`, `deploy`, `deployments`, `migrate`, `try` |
| `--env-file`                                                                          | `deploy`, `preview`, `inspect`, `start`, `rollback`, `try`      |
| `--to`                                                                                | `rollback`                                                      |
| `--yes`, `--include-storage`                                                          | `destroy`                                                       |
| `--dry-run`, `--apply`                                                                | `migrate`                                                       |
| `--path`, `--keep`                                                                    | `try`                                                           |
| `-h`/`--help`, `--help-all`, `-v`/`--version`                                         | all                                                             |
| `--`                                                                                  | all except `telemetry`                                          |

The CLI's source is [`packages/upwind/src/cli.ts`](https://github.com/arkorlab/upwind/blob/main/packages/upwind/src/cli.ts).

## Related

::::cards
:::card{title="Dev server" href="/docs/develop/dev-server"}
How `upwind dev` fronts Next.js, and what `/__upwind` is.
:::

:::card{title="Deploy to Cloudflare" href="/docs/deploy/cloudflare"}
The task-oriented guide to `upwind deploy`.
:::

:::card{title="Configuration reference" href="/docs/reference/configuration"}
`upwind.config.ts` and the `deploy` block the CLI reads.
:::

:::card{title="Environment variables" href="/docs/reference/environment-variables"}
Every variable the CLI reads or sets.
:::
::::
