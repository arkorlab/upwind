---
title: Troubleshooting
description: Every message Upwind prints when something is wrong — from `create-upwind`, `upwind dev`, `upwind build`, the adapter and the SDK — with what causes it and how to fix it.
---

Upwind's messages are written to say what happened, why, and what to do, so the message itself is usually the fastest answer. This page collects them by where you meet them, quotes each one as the code prints it, and adds what the message cannot: the usual cause in a real project, and the fix. Words in `<angle brackets>` stand for what your run fills in.

## Before you begin

Three things answer most questions before you look anything up:

- **Which package printed it.** Every message starts with its source: `create-upwind:`, `upwind:` (the CLI), or `@stayingupwind/adapter:` (the adapter, during `next build`). An error from `@stayingupwind/sdk` starts with the accessor you used, such as `` `db` ``, or with `@stayingupwind/sdk`. Anything else is Next.js, Node.js, or your own code.
- **Which version you run.** Check `upwind --version`, and that `upwind`, `@stayingupwind/adapter` and any other `@stayingupwind/*` packages in the project are the same version. Mixed versions cause failures no single message can name. [Release status](/docs/resources/release-status) says what each version has.
- **Whether it is the current version.** This documentation describes the npm release, 0.9.0; what is marked :badge[Next release]{tone="next"} is on `main`, which is ahead of it. An older version lacks commands, options and imports that these pages use: [upgrade it](#errors-an-upgrade-fixes) first.

:::prompt{title="Diagnose an Upwind error in this project" description="An agent reproduces the failure, finds the message on this page, applies the documented fix and verifies it."}
This Next.js project uses Upwind, and something fails. Find the cause and fix it.

1. Record the installed versions of `upwind`, `@stayingupwind/adapter`, `next`, and any other `@stayingupwind/*` package, from their `package.json` files under `node_modules`. If the Upwind packages are not all on the same version, report that first; it is the likely cause.
2. Reproduce the failure with the project's own scripts and package manager (the `dev` script runs `upwind dev`, the `build` script runs `upwind build`). Capture the complete output. Run only one dev server for this project at a time, and stop it before building.
3. Find every line starting with `create-upwind:`, `upwind:` or `@stayingupwind/adapter:`, and any error naming `@stayingupwind/sdk`. Match each against https://upwind.surf/docs/resources/troubleshooting.md, which quotes the messages exactly, and apply the fix it gives.
4. Verify: run the same command again and show that the message is gone. For a build, confirm that `.arkor/bundle.json` was written.

Do not delete `.upwind/` (it holds the project's local data) unless the fix says to and you have told me first. Do not upgrade or downgrade packages, change `adapterPath` in next.config, or edit anything under `node_modules` without asking me. Report the cause, the change you made, and the output that shows it is fixed.
:::

## Creating a project

These come from `create-upwind`. Everything it can refuse is refused **before** it writes anything, so a refused run leaves nothing behind.

| Message                                                                                                                  | Cause                                                                                 | Fix                                                           |
| ------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------- | ------------------------------------------------------------- |
| `create-upwind: <directory> already has something in it (<a>, <b>, …, and <n> more)`                                     | The target directory exists and is not empty. `.DS_Store` and `.git` do not count     | Choose a new directory name, or empty the directory first     |
| ``create-upwind: `<name>` is empty``                                                                                     | The directory's name, which becomes the package name, is empty                        | Pass a directory name                                         |
| ``create-upwind: `<name>` is a name npm will not take, whatever is in the directory``                                    | npm refuses a few names outright, such as `node_modules` and `favicon.ico`            | Choose another name                                           |
| ``create-upwind: `<name>` is longer than npm's 214 characters``                                                          | npm's limit on a package name                                                         | Choose a shorter name                                         |
| ``create-upwind: `<name>` has capital letters, which npm does not allow in a package name``                              | The directory name has upper-case letters                                             | Use lower case: `my-app`, not `My-App`                        |
| ``create-upwind: `<name>` starts with a dot or an underscore, which npm does not allow in a package name``               | The name starts with `.` or `_`                                                       | Choose a name that starts with a letter or digit              |
| ``create-upwind: `<name>` has characters npm does not allow in a package name (letters, digits, `.`, `-`, `_` and `~`)`` | Spaces, `@`, `/` or other characters in the name                                      | Use only the characters the message lists                     |
| `create-upwind: only one package manager can be asked for, and <n> were`                                                 | More than one of `--use-npm`, `--use-pnpm`, `--use-yarn`, `--use-bun`                 | Pass one, or none to use the one you ran `create-upwind` with |
| `create-upwind: one directory at most, and <n> were given`                                                               | More than one positional argument. A typo in an option can read as a second directory | Pass one directory; check the spelling of every option        |

An option `create-upwind` does not know is refused by name, and the exit code is `1`:

```text nocopy
create-upwind: it does not take --foo
Run `create-upwind --help` for its examples and options.
```

### The install failed

```text nocopy
create-upwind: `pnpm install` failed. The application is written; run `pnpm install` in it once you know why.
create-upwind: `bun` could not be run; it may not be installed. The application is written; run `bun install` in it once you know why.
```

**Cause.** The files are written, but the package manager failed or is not on your `PATH`. The first form is the package manager's own failure — its output is just above, usually a network or registry problem. The second means the command itself could not start, typically after `--use-bun` or `--use-yarn` on a machine without it.

**Fix.** Read the package manager's output, fix what it says, then run the install yourself in the new directory. Nothing else needs redoing: the application is complete, it only lacks `node_modules`. The repository is already started; `create-upwind` prints the `git add -A && git commit …` that makes its first commit once the install has finished, and exits `1`. Without a `--use-*` option, `create-upwind` uses the package manager that ran it (`pnpm create`, `npm create`, `yarn create`, `bun create`), and npm when it cannot tell.

### pnpm stops at `ERR_PNPM_IGNORED_BUILDS`

```text nocopy
[ERR_PNPM_IGNORED_BUILDS] Ignored build scripts: esbuild@0.28.2, workerd@1.20261208.1
```

**Cause.** pnpm 11 and later refuse to finish an install while a dependency's build script has been neither allowed nor refused. `upwind` brings two: esbuild, whose script has to run, and workerd, which does not need its own. An app `create-upwind` makes with pnpm gets a `pnpm-workspace.yaml` that answers both. In an app you already had, and in a workspace, the answer is yours to give.

**Fix.** Add an `allowBuilds` entry for each package pnpm names, `true` to run its build script or `false` to skip it, then run `pnpm install`. For the two `upwind` brings:

```yaml title="pnpm-workspace.yaml"
packages: []
allowBuilds:
  esbuild: true
  workerd: false
```

Inside a workspace, add the two entries to the workspace's own `allowBuilds`. Do not allow every package's scripts to make the error go away. `create-upwind` itself prints this advice when a pnpm install fails.

### No first commit

**Symptom.** The summary has a `Git:` line that says no repository was made, or that the new repository has no commit yet, with the reason.

**Cause.** `create-upwind` starts the repository (`git init -b main`) right after writing the files, and makes the first commit after the install. It makes no repository when `--no-git` is given, when the target already has a `.git`, when it is inside a Git repository (which is left as it is), or when `git` cannot be run. The commit fails most often because Git has no `user.name` and `user.email`. A repository it started is never removed.

**Fix.** Run the commands the `Git:` line prints, in the new directory. For a missing identity, set `user.name` and `user.email` first (`create-upwind` never changes Git's configuration itself), then run `git add -A && git commit -m "Initial commit from create-upwind"`. Without a repository, install Git and run `git init -b main` before those.

### `AGENTS.md` says Next.js could not be reached

```text nocopy
AGENTS.md holds create-upwind's own copy of Next.js's agent rules: this project's
Next.js could not be reached to write its own. The first `upwind dev` brings it up to date.
```

This is not an error. After the install, `create-upwind` asks the project's Next.js to write its own agent rules, and with Yarn Plug'n'Play the packages are zipped where it cannot read them. The file is still complete. See [Coding agents](/docs/get-started/agents).

### A notice about telemetry

```text nocopy
Attention: create-upwind collects anonymous telemetry about how it is used — which commands run, how
long they take, whether they succeed, and on what kind of machine and project — and never the
contents of a project or anything that names you. It helps decide what to fix and build next.
Turn it off with `upwind telemetry disable`, `--no-telemetry` for one run, or UPWIND_TELEMETRY_DISABLED=1 or DO_NOT_TRACK=1.
https://github.com/arkorlab/upwind/blob/main/docs/telemetry.md
```

This is not an error. `upwind` and `create-upwind` send anonymous usage data, and the first run that sends any prints this notice on stderr, once per machine. A CI job on a fresh machine prints it each time. To turn it off, use any of the ways it names. See [Telemetry](/docs/reference/environment-variables#telemetry).

## Running the command

### Node.js is too old

```text nocopy
upwind: upwind 0.9.0 runs on Node.js 24.10 and later, and this is 22.24.0. Nothing was read or changed. …
```

**Cause.** `upwind` runs on Node.js 24.10 or later, and this machine runs an older one. npm and npx only warn (`EBADENGINE`) and run the command anyway. The message goes on with the command below, and the stage is `unsupported-node`.

Where `next.config` names the adapter, a plain `next build` stops the same way: `@stayingupwind/adapter 0.9.0 runs on Node.js 24 and later, and this build runs on 22.24.0`.

**Fix.** Switch to Node.js 24.10 or later, or let npx bring one for a single run, which changes nothing installed on the machine:

```sh
npx --yes -p "node@^24.10" -p upwind@latest upwind migrate --dry-run
```

A plain build takes the same Node.js with `-c`:

```sh
npx --yes -p "node@^24.10" -c "next build"
```

On Vercel, set the version in `package.json`, which Vercel reads before the Node.js version of the project's settings:

```json title="package.json"
{
  "engines": { "node": "24.x" }
}
```

:badge[Next release]{tone="next"} `upwind build` runs on the Node.js a Vercel project has, 22 included, since what it runs there is your own `next build`. Yarn 1 refuses to install Upwind on Node.js 22, so a project that uses it keeps the line above.

## Starting the dev server

### The `turbopack.root` warning

`turbopack.root` tells Turbopack where to look for your app and its imports. Next.js usually picks the folder for you. If you see a warning, check the first line.

**Next.js skipped a folder.**

```text nocopy
Warning: Next.js ignored … because …
 To use this directory, set `turbopack.root` in your Next.js config.
```

Next.js found a lockfile or workspace marker above your app. Using that folder as the root would go outside your Git repository or include your home directory. If your app doesn't use anything there, you're all set. Leave the config and lockfiles alone.

**Next.js found multiple lockfiles.**

```text nocopy
Warning: Next.js inferred your workspace root, but it may not be correct.
 We detected multiple lockfiles and selected the directory of … as the root directory.
```

Check the folder on the second line. If it's the workspace you expected and your imports work, you can keep going. Separate projects can each need their own lockfile. Keep any lockfiles they use.

**Need to pick a different root?** Set [`turbopack.root`](https://nextjs.org/docs/app/api-reference/config/next-config-js/turbopack#root-directory) in `next.config` to the absolute path of the smallest folder containing your app and any shared packages it imports. For example, if `/work/shop/apps/web` imports `/work/shop/packages/ui`, use `/work/shop`. Avoid watching your entire home directory. Keep the other `turbopack` options. If you also set `outputFileTracingRoot`, use the same path for both. Restart and open a page that imports the package.

`Applying modifyConfig from upwind` is a separate, normal startup message. It means Next.js loaded the [Upwind adapter](/docs/develop/dev-server#how-to-tell-upwind-is-running).

### Next.js is not installed

```text nocopy
upwind: no `next` is installed in /home/you/app — `upwind dev` runs the project's own Next.js, so install it there first
```

**Cause.** `upwind dev` runs the Next.js your project installed, resolved from the project directory. There is none: the install has not run, or you ran `upwind` in a directory that is not the project — a monorepo root, for example.

**Fix.** Install dependencies in the project, or pass the project's directory: `upwind dev apps/web`. If `next` is installed somewhere the project cannot resolve it from, see [Monorepos](/docs/get-started/existing-app#monorepos-and-pnpm).

A related message from `upwind build`, ``upwind: the `next` installed in <directory> declares no `next` command``, means the package found under the name `next` is not Next.js, or is damaged. Reinstall it.

### An option is refused

```text nocopy
upwind: `upwind dev` does not take --turbopack.
Run `upwind dev --help` for its examples and options.
```

**Cause.** `upwind dev` takes `-p`/`--port`, `-H`/`--hostname`, `--remote-ai`, `-h`/`--help`, `--help-all` and `-v`/`--version`, and refuses everything else rather than ignoring it. `next dev`'s other flags — `--turbopack`, `--webpack`, `--experimental-https`, `--inspect` — are among those refused. Where the option is close to one the command has, the message suggests it: `Did you mean --port?`. The exit code is `1`. The other commands that take options refuse an unknown one the same way, each under its own name.

**Fix.** Remove the flag. Turbopack is already the default. To pass Node.js options, use `NODE_OPTIONS`.

Other argument errors:

| Message                                                                              | Fix                                                                                                   |
| ------------------------------------------------------------------------------------ | ----------------------------------------------------------------------------------------------------- |
| ``upwind: a port has to be a whole number from 0 to 65535, and `<value>` is not``    | Pass a number to `--port`, or fix `PORT` in the environment, which is read when `--port` is not given |
| `upwind: Option '-p, --port <value>' argument missing`                               | Give `--port` a value                                                                                 |
| ``upwind: `upwind dev` takes at most one directory, and was given <n>``              | Pass one directory. Any stray word on the command line counts as a directory                          |
| ``upwind: `<name>` is not an upwind command. Did you mean `upwind <command>`?``      | A name close to a command's. The message goes on with that command's usage                            |
| ``upwind: that is not an upwind command. Run `upwind --help` to see every command.`` | No command has a name close to it                                                                     |

### The port moves

```text nocopy
upwind: port 3000 is in use, trying 3001 instead
```

**Cause.** Something already listens on the port. As `next dev` does, `upwind dev` moves up one port at a time, up to ten times; after that it fails with Node.js's own `EADDRINUSE` error.

**Fix.** Nothing, if the new port suits you — the `Local:` line in the banner names it. To keep a fixed port, stop what holds it (often another dev server of the same project), or pass a different one with `--port`. Scripts and agents should read the address from the banner or from `/__upwind` rather than assume `3000`.

### `/__upwind` is not reserved inside Next.js

```text nocopy
upwind: @stayingupwind/adapter is not installed in this project, so nothing reserves /__upwind inside Next.js's own routing — this server still answers it first
upwind: no address of this socket can be named in a Next.js rewrite, so nothing reserves /__upwind inside Next.js's own routing — this server still answers it first
```

**Cause.** `upwind dev` answers `/__upwind` itself, at the front door, and also has the adapter reserve the prefix inside Next.js's own routing, so that a rewrite in your app cannot claim it. The first message means the adapter is not installed, so there is no reservation. The second means the server listens on an address that cannot be written into a Next.js rewrite — an IPv6 address passed to `--hostname`, for example.

**Fix.** Both are warnings, and the server works. For the first, install `@stayingupwind/adapter` — without it `upwind build` will refuse to run anyway. For the second, use an IPv4 address or a name with `--hostname`, or accept it. See [The front door](/docs/concepts/front-door).

### Changes to `next.config` do not restart the server

```text nocopy
upwind: could not read the config file names from Next.js, so a change to next.config will not restart this server
upwind: cannot watch <path>, so changes to the watched config or class sources will not restart this server (<reason>)
```

**Cause.** `upwind dev` restarts itself, with the line `upwind: <file> changed; restarting...`, when `next.config` or another watched file changes. The first message means the Next.js version names its config files somewhere `upwind dev` did not find; the second means the file system refused a watch — often the system's limit on watched files.

**Fix.** Restart the dev server by hand after a config change. On Linux, raise `fs.inotify.max_user_watches` if the reason names a limit.

### A Next.js contract is unsupported

```text nocopy
upwind: upwind: this Next.js devtools restart module has an unsupported exit contract
```

**Cause.** `upwind dev` hooks a few internal modules of Next.js — here, how the dev overlay's "restart server" button ends the process — and this Next.js version changed one. The dev server stops as Next.js starts, and the exit code is `1`. Two more checks of the same kind read `this Next.js router has an unsupported middleware rewrite contract` and `this Next.js <module> has an unsupported WebSocket contract`. Under Bun there is one more: `unsupported Next.js Turbopack project initialization under Bun`.

**Fix.** The Next.js version is newer or older than what this Upwind release knows. Use a Next.js the release supports (`>=16.2.0 <17`), and upgrade Upwind when a new Next.js minor version comes out. [Report it](https://github.com/arkorlab/upwind/issues/new) if it happens on a supported version.

### Security warning on start

```text nocopy
upwind: Next.js 16.5.1 is older than 16.5.2, the first release with the newest security fixes that upwind knows of, and a development run is the one that optimizes images itself — https://nextjs.org/blog/december-2026-security-release
```

**Cause.** The installed Next.js predates the newest security release Upwind knows of: 16.5.2 in 0.9.0. The installed version above is an example.

**Fix.** Upgrade `next`. The server runs either way; the warning repeats until you do.

## While the dev server runs

### `/__upwind` answers `403`, `404` or `405`

| Status | Body                                                                                         | Cause and fix                                                                                                                                                                                                                             |
| ------ | -------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `403`  | `{"error":"/__upwind is answered for this machine's own names only","host":…,"forwarded":…}` | The request's `Host`, or an `X-Forwarded-Host`, is not an IP address, `localhost`, a `*.localhost` name, or the name passed to `--hostname`. A tunnel or proxy usually causes it. Ask by `localhost`, or pass that name with `--hostname` |
| `404`  | `{"error":"no upwind endpoint at <path>","endpoints":[…]}`                                   | The path does not exist under `/__upwind`. The body lists those that do: `/__upwind` and `/__upwind/health`                                                                                                                               |
| `405`  | `{"error":"<METHOD> is not allowed under /__upwind","allow":"GET, HEAD"}`                    | Only `GET` and `HEAD` are answered                                                                                                                                                                                                        |

`/__upwind/health` answering `503` with `"status": "starting"` is not an error: Next.js is still starting. Keep asking until it answers `200`.

### Authentication warnings

These come from `upwind dev` when the project uses [`@stayingupwind/auth`](/docs/storage/auth).

| Message                                                                                                                                                                                         | Cause and fix                                                                                                                      |
| ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------- |
| ``upwind: <config> is an auth config, but this project has no `app` directory — mount it yourself, or give the config a base path of its own and /__upwind/auth stops being upwind's to serve`` | Upwind mounts the auth routes as an App Router route. A Pages Router project mounts them itself                                    |
| ``upwind: <file> is not where Next.js looks for a root file — it reads them from <directory>, which is where `app` or `pages` is. Nothing reads it where it is, upwind included.``              | `auth.ts` sits beside `app`, like `proxy.ts`: at the project root, or in `src/` when `app` is in `src/`. Move it there             |
| `upwind: could not set this project's authentication up (<reason>)`                                                                                                                             | Something in setting up the route failed. The reason says what                                                                     |
| `upwind: could not write <file>, so /__upwind/auth is served by whatever is there now (<reason>)`                                                                                               | The generated route file could not be written — usually a permission problem in `app/`                                             |
| `upwind: could not keep a development auth secret in <file>, so sessions will not survive a restart (<reason>)`                                                                                 | `.upwind/auth/secret` could not be written. Sign-in works, but every restart signs everyone out. Check that `.upwind/` is writable |

## Local storage and the SDK

### Another process is using the local storage

```text nocopy
upwind: another process (48213) is already using this project's local storage (.upwind/), so nothing is published in this run — a dev server and a build cannot use it at the same time, and neither can two dev servers on the same project. If nothing is using it, delete .upwind/owners/
```

**Cause.** The local D1, KV and R2 data in `.upwind/` belongs to one process at a time. An `upwind build` while a dev server runs still runs — but without storage, so `db`, `kv()` and `blob()` throw in that run. A second `upwind dev` of the same project gets no storage either, and Next.js 16.4 and 16.5 then stop it themselves, with `Another next dev server is already running.` and the address of the first. The number is the process that holds it.

**Fix.** Stop the other dev server, or wait for the build, and start again. If no such process exists — a crash left its entry behind — delete `.upwind/owners/` as the message says. Delete only that directory: the rest of `.upwind/` is your data.

The same situation can surface from the storage runtime itself:

```text nocopy
upwind: another process is already holding this project's local storage (.upwind/), so nothing is published in this one — a dev server and a build cannot hold it at the same time, and neither can two dev servers on the same project
```

### Local storage could not start

```text nocopy
upwind: could not start this project's local storage (<first line of the error>) — nothing is published, so `db`, `kv()` and `blob()` will find nothing in this run
```

**Cause.** The local runtime that holds D1, KV and R2 failed to start. The part in parentheses is the first line of its error; common causes are a `.upwind/` directory that cannot be written, or a platform the runtime binary does not support.

**Fix.** Fix what the error names. The dev server keeps serving; only storage is missing. If `.upwind/` is damaged and the data does not matter, deleting it starts you over with empty storage.

:::caution
`.upwind/` holds your local database, KV and blobs. Deleting it deletes that data. A project made by `create-upwind` lists it in `.gitignore`, so nothing in your repository brings it back.
:::

### `db` found no storage published in this run

```text nocopy
`db` found no storage published in this run, so there is no D1 database to reach: `upwind dev` and `upwind build` publish a project's storage locally and a deployment's Function publishes its own, so running under a plain `next dev`, a plain `next build` or a test runner is the usual reason to be reading this
```

The same message names `kv`, `blob`, `durableObject` or `ai` for the other kinds.

**Cause.** The SDK reads the storage `upwind dev`, `upwind build` or a deployment's Function published, and none was. The usual reasons: you ran `next dev` or `next build` directly; you ran a test runner; or storage failed to start in this run — look for one of the messages above.

**Fix.** Run the project's `dev` and `build` scripts, which run `upwind`. For tests, give the code under test its storage another way, such as an injected client. For `upwind build`, also check that `@stayingupwind/sdk` is installed in the project: a build publishes storage only when the SDK can be resolved from the project.

**In a container or a CI job that may use only some of its machine's CPUs**, a build can fail like this although storage did start. From Next.js 16.5 on, such a build renders its pages in several processes, which it says as `Generating static pages using 2 workers`, and only one of them can have the storage. Set `experimental: { cpus: 1, memoryBasedWorkersCount: false }` in `next.config`. The next release does so itself :badge[Next release]{tone="next"}.

### No storage of that kind, or more than one

```text nocopy
`db` found no D1 database among the storage published in this run, which is UPWIND_KV (kv_namespace), UPWIND_R2 (r2_bucket)
`db` found 2 D1 databases published — MAIN, ANALYTICS — and will not choose between them: name the one you mean, `d1('MAIN')` from '@stayingupwind/sdk/db'
```

The binding names above are examples; the message lists yours, each with its kind.

**Cause.** `db`, `kv()`, `blob()` and their siblings reach the **only** binding of their kind. With none, or with several, there is no only one.

**Fix.** For none, declare the storage, or check the binding's kind. For several, name the one you want: `d1('MAIN')`, `kv('NAME')`, `blob('NAME')`. A name that is not published returns `undefined` rather than throwing, so check for it. See [Storage](/docs/storage/overview).

### The SDK cannot read the storage

```text nocopy
@stayingupwind/sdk reads version 1 of a project's published storage, and this run published version 2 — the usual reason is `upwind` and `@stayingupwind/sdk` from different releases, so install both from the same one
```

**Cause.** What `upwind` published is in a shape this SDK does not read. In practice, `upwind` and `@stayingupwind/sdk` come from different releases.

**Fix.** Install both from the same release, with every other `@stayingupwind/*` package.

## Workers AI and Durable Objects

| Message                                                                                                                                         | Cause and fix                                                                                                                                                                                        |
| ----------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `upwind: remote AI requires CLOUDFLARE_ACCOUNT_ID and CLOUDFLARE_API_TOKEN; local storage remains available`                                    | `--remote-ai` was passed without credentials. Set both variables, or drop the flag                                                                                                                   |
| `upwind: could not connect remote AI; check Cloudflare credentials and permissions; local storage remains available`                            | The credentials were refused, or the token cannot use Workers AI. Check the token's permissions                                                                                                      |
| `upwind: could not declare local AI bindings (<error>)`                                                                                         | The AI binding declaration could not be read. The error says why                                                                                                                                     |
| `Workers AI is disabled locally; declare UPWIND_AI_BINDINGS and use upwind dev --remote-ai with CLOUDFLARE_ACCOUNT_ID and CLOUDFLARE_API_TOKEN` | Thrown by `ai.run()` under a dev server started without `--remote-ai`. Workers AI runs on Cloudflare, so local development reaches it through your account. Restart with the flag and both variables |
| `Workers AI could not connect locally; check CLOUDFLARE_ACCOUNT_ID, CLOUDFLARE_API_TOKEN and permissions, then restart upwind dev --remote-ai`  | Thrown by `ai.run()` after the remote connection failed at startup. Fix the credentials and restart                                                                                                  |
| `UPWIND_AI_BINDINGS must be a JSON array of binding names`, `UPWIND_AI_BINDINGS contains an invalid or duplicate name: <name>`                  | The variable naming AI bindings is malformed. Fix its value                                                                                                                                          |
| `AI inference accepts only run(model, inputs)`                                                                                                  | Call `run` with exactly two arguments                                                                                                                                                                |
| `Only public Workers AI models are supported`, `Unknown public Workers AI model`                                                                | Locally, the model name must start with `@cf/` or `@hf/` and be a public Workers AI model                                                                                                            |
| `AI inputs must be a string, object, binary or stream`                                                                                          | Pass one of those as the inputs                                                                                                                                                                      |
| `AI inference cannot include private LoRA adapters`, `AI inference cannot access batch requests`                                                | `lora`, `request_id` and `requests` are not available through the SDK                                                                                                                                |
| `upwind: could not prepare a local Durable Object; other local resources remain available:` followed by the reason                              | One Durable Object class failed to build or start locally; D1, KV and R2 still work. Two common reasons follow                                                                                       |
| `install @stayingupwind/adapter to run local Durable Objects`                                                                                   | Local Durable Objects are bundled by the adapter. Install it                                                                                                                                         |
| `the installed adapter does not support Durable Objects; install matching upwind packages`                                                      | The adapter is from an older release than `upwind`. Install both from the same release                                                                                                               |

See [Workers AI](/docs/storage/ai) and [Durable Objects](/docs/storage/durable-objects).

## Building

### `upwind build` will not start

```text nocopy
upwind: @stayingupwind/adapter is not installed in /home/you/app, and without it a build produces no deployment bundle — install it, or run `next build` if that is what you meant
```

**Cause.** `upwind build` exists to build with the adapter, and there is none. **Fix.** Install it as a dev dependency next to `upwind`:

::pm{type="install" pkg="@stayingupwind/adapter" dev}

``upwind: no `next` is installed in <directory> — `upwind build` builds the project's own Next.js, so install it there first`` and ``upwind: `upwind build` takes at most one directory, and was given <n>`` mean the same as their [dev server](#starting-the-dev-server) counterparts.

### Next.js version not supported by a patch

```text nocopy
PatchError: @stayingupwind/adapter: load-manifest could not patch /home/you/app/node_modules/next/dist/server/load-manifest.external.js: expected the manifest evaluation 1 time(s), found 0; this Next.js version is not supported
```

The general forms are:

```text nocopy
@stayingupwind/adapter: <patch> could not patch <file>: expected <what> <n> time(s), found <m>; this Next.js version is not supported
@stayingupwind/adapter: <importer> requires <module>, which Next.js's require hook sends to <path>, and there is no such module; this Next.js version is not supported
```

**Cause.** Where Next.js's Adapter API is not enough, the adapter rewrites parts of Next.js's own output, and it insists on finding exactly what it rewrites. This Next.js is shaped differently from every release the adapter knows: a release newer than the adapter, a canary, or a version outside the supported range.

**Fix.** [Upgrade every Upwind package](#errors-an-upgrade-fixes) to the current release, and use a Next.js in `>=16.2.0 <17`. If yours is in range and the adapter is the newest release, [open an issue](https://github.com/arkorlab/upwind/issues/new) with the Next.js version.

### Webpack

```text nocopy
@stayingupwind/adapter: no supported Turbopack or Webpack server runtime found
@stayingupwind/adapter: found both Turbopack and Webpack server runtimes; clean the build output
```

**Cause.** The first: the build output has neither bundler's server runtime where the adapter looks for it, which happens with a Next.js the adapter does not know. The second: `.next/` holds the output of a Turbopack build and a webpack build at once. **Fix.** For the first, use a Next.js in the supported range. For the second, delete `.next/` and build again. Webpack builds of server-rendered routes are experimental; see [Add Upwind to an existing app](/docs/get-started/existing-app#webpack).

### The Function would not run

```text nocopy
@stayingupwind/adapter: the app Function would not run:
  - a use of node:vm survived bundling (<pattern>)
  - <module> is imported but not known to be provided by the deployment runtime
  - a load the bundler could not follow: <expression>
```

**Cause.** After bundling, the adapter audits each Function for what would fail on Workers, and refuses the build rather than deploying something broken. Each line is one problem:

| Problem                                                                       | What it means                                                                                                                                                                                                                               |
| ----------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `a use of node:vm survived bundling`                                          | Code that compiles code at run time. Workers evaluate no code at run time. In an app that uses the Workflow SDK, look for an import of `workflow/runtime`: use `workflow/api` ([Workflows](/docs/storage/workflows#the-world-is-the-hosts)) |
| `a module-loader hook survived bundling`                                      | Code that hooks Node.js's module loader, which a Function does not have                                                                                                                                                                     |
| `a chunk loader that resolves paths survived bundling`                        | A loader that reads chunks from disk by path; a Function has no such disk                                                                                                                                                                   |
| `<module> is imported but not known to be provided by the deployment runtime` | A module left out of the bundle that the Worker runtime does not provide                                                                                                                                                                    |
| `a load the bundler could not follow: <expression>`                           | A `require()` of a computed name, which the bundler cannot resolve ahead of time                                                                                                                                                            |

**Fix.** Find which dependency brings the code in, and replace or avoid it — often a server-only package meant for a long-running Node.js server. A dependency that loads files by computed path usually has an option to import them statically instead.

:badge[Next release]{tone="next"} Only what would keep the whole Function from running stops the build. For the others it goes on, and names the package: `jsdom`, `prettier` and `knex` build and run. [npm packages](/docs/develop/npm-packages) lists more.

### A native addon stops the build :badge[Next release]{tone="next"}

```text nocopy
@stayingupwind/adapter: the app Function loads native Node.js addons, which Workers cannot run:
  - bcrypt (/api/login): `npm install bcrypt@npm:bcryptjs` puts bcryptjs in its place, with the same functions and hashes
A Node.js server runs them: `upwind build --target=node` builds for one.
```

**Cause.** The routes in brackets load a package that is nothing without its `.node` file, and Workers load none.

**Fix.** Use what the line names in its place: [npm packages](/docs/develop/npm-packages#native-addons) has each replacement. Or make the page at build time, in Node.js, where the addon loads. To keep the addon in a route that runs for each request, [build for Node.js](/docs/deploy/node).

### The Function is too large

```text nocopy
@stayingupwind/adapter: the app server bundle is 70.1 MiB, over the 64.0 MiB limit; its largest modules are <module> (<size>), …
```

After 0.10.0, an app that no split brings within the limit fails with an error like one of these instead :badge[Next release]{tone="next"}:

```text nocopy
@stayingupwind/adapter: /api/report does not fit in a Worker. With what every Worker of this application carries, it comes to about 73.8 MiB, over the 64.0 MiB limit, and a route is not divided between Workers.
@stayingupwind/adapter: 3 of the 40 routes do not fit in a Worker. …
@stayingupwind/adapter: no split of the routes brings this application within the 64.0 MiB limit: what every Worker of it carries is past that by itself.
```

**Cause.** The adapter holds each Function's bundle to 64 MiB, uncompressed — the Worker size limit Cloudflare documents. The sizes above are an example. An error about one Function names its five largest modules. :badge[Next release]{tone="next"} Your app's code is bundled into one or a few of them, such as `app.cjs`, so the error also names the five largest of the built files and packages in that code. Where many small modules weigh more together, such as prerendered pages and the small files of `public/`, it says how many and how much.

A build that `upwind build` or `upwind deploy` runs with the project's own `@stayingupwind/adapter`, of the same version as `upwind`, first [leaves its largest prerendered pages out](/docs/develop/large-apps#large-prerendered-pages), unless `UPWIND_UNSHIPPED_PRERENDER_BODIES=none`. It then [splits the app's routes across several Functions](/docs/develop/large-apps), unless `functions.split` is `false` :badge[Next release]{tone="next"}. [Where no split helps](/docs/develop/large-apps#when-an-app-cannot-be-split), it fails, and the error lists the routes that are too large, or the largest, and the files they need. 0.10.0 and earlier do not split. Nor does `upwind build` with `NEXT_ADAPTER_PATH` set, or a build whose adapter is a module of your own, unless [that module sets the split up](/docs/develop/large-apps#splitting-on-another-host).

**Fix.** Look at what the message names: a large dependency imported on the server by mistake, data files bundled in, or a library that has a lighter entry point. Where the message says that `functions.split` is `false`, remove it. [When an app cannot be split](/docs/develop/large-apps#when-an-app-cannot-be-split) has a fix for each case.

### The build was killed :badge[Next release]{tone="next"}

```text nocopy
upwind: memory ran out during this build, and the system killed one of its processes. There is <n> MiB here, for the build and all that runs beside it. The same build will most likely end the same way again: see …
upwind: this build was killed (SIGKILL) before it could say why. A container or a CI does that to one that takes more memory than it is given. There is <n> MiB here: see …
```

**Cause.** The build needed more memory than the machine or the container had left, and the system ended one of its processes. Before the next release nothing says so: the output stops in the middle, or Next.js reports a worker that `exited with code: null and signal: SIGKILL`, and the last lines are about whatever came before.

**Fix.** Building again changes nothing by itself. In the order of what is quickest to try:

- **Run one build at a time.** Two at once need twice the memory, and so does a dev server beside a build.
- **Keep the cache of the last build.** A build that reuses it compiles less, and [needs less memory](/docs/develop/build-performance#what-builds-were-measured-to-take).
- **Give the build more memory:** a larger CI runner, a higher limit of the container (`docker run --memory`), or a larger virtual machine for Docker Desktop.

A build that ends with `JavaScript heap out of memory` ran into something else: the limit Node.js sets itself, which can be lower than the memory there is. Raise it with `NODE_OPTIONS=--max-old-space-size=<MiB>`, to no more than the machine has.

### Configuration file errors

Upwind reads one configuration file beside `next.config`: the first that exists of `upwind.config.ts`, `upwind.jsonc`, `upwind.json`, and `vercel.json` (from which only `crons` is read). Its errors start with the file name:

| Message                                                               | Cause and fix                                                                                                                                                                         |
| --------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `@stayingupwind/adapter: upwind.config.ts: expected a default export` | Export the configuration as `export default { … }`, or a function returning it                                                                                                        |
| `@stayingupwind/adapter: upwind.config.ts: <Node.js's error>`         | Node.js loads the file with its own type stripping, so it must be erasable TypeScript: no `enum`, no namespaces, no parameter properties. Errors thrown while it runs appear here too |
| `@stayingupwind/adapter: upwind.json: <JSON.parse's error>`           | The file is not valid JSON. Use `upwind.jsonc` for comments and trailing commas                                                                                                       |
| `@stayingupwind/adapter: upwind.jsonc: <error> at offset <n>; …`      | A syntax error at that character offset                                                                                                                                               |
| `@stayingupwind/adapter: <file>: <path>: <problem>; …`                | A value has the wrong type or shape. The path names it, such as `crons.0.schedule`                                                                                                    |

An unknown key is ignored at the top level of the file, in `functions` and in an entry of `crons`. Inside `functions.split` and `deploy` it fails the build, as in `upwind.json: deploy: Unrecognized key: "storages"`. See [Configuration](/docs/reference/configuration).

### Cron job errors

| Message                                                                                                                                          | Fix                                                                                                                                               |
| ------------------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------- |
| `invalid cron expression "<expression>": expected 5 fields, found <n>`                                                                           | Write five fields: minute, hour, day of month, month, day of week. No seconds, no year                                                            |
| `invalid cron expression "<expression>": expected printable ASCII with spaces between the fields`                                                | Remove tabs, newlines or non-ASCII characters                                                                                                     |
| `invalid cron expression "<expression>": <field>: <a>-<b> is outside <min>-<max>`                                                                | Keep each field in range: minute `0-59`, hour `0-23`, day of month `1-31`, month `1-12`, day of week `0-6`                                        |
| `invalid cron expression "<expression>": <field>: "<text>" is not a number`, `… is not a value or a range`, `… is not a step`, `… is not a term` | Use numbers, `*`, ranges `a-b`, steps `*/n` or `a-b/n`, and lists `a,b`. Names such as `MON` or `JAN` and shortcuts such as `@daily` are not read |
| `invalid cron expression "<expression>": <field>: the range <a>-<b> ends before it begins`                                                       | Write the range low to high                                                                                                                       |
| `invalid cron expression "<expression>": day of month and day of week cannot both name days; one of them must be "*"`                            | Restrict one of the two, and leave the other `*`                                                                                                  |
| `expected a path beginning with "/"`, `expected a path, not a protocol-relative URL`                                                             | A cron job's `path` is a path on your app, such as `/api/cron/daily`, of at most 512 characters                                                   |
| `expected no "\" in the path, which a URL reads as "/"`                                                                                          | :badge[Next release]{tone="next"} In a cron job's `path` or a path of `deploy.checks`, write `/`, or `%5C` for a backslash that belongs to a name |
| `<path> is scheduled twice on "<schedule>"`                                                                                                      | Remove the duplicate job                                                                                                                          |

A project may declare at most 100 cron jobs. See [Scheduled work](/docs/storage/scheduled-work).

### The stylesheet has classes that nothing uses

**Cause.** Tailwind CSS 4 looks for class names in every file of the project that `.gitignore` does not leave out.

- If yours does not name `.arkor/`, that includes the deployment bundle of your last build. Each build reads megabytes of code, and takes the words in it for class names. The first build of a fresh checkout has no bundle to read, so the next one makes another stylesheet.
- If it does not name `.upwind/`, that includes your local data. Under `upwind dev`, each value you write to KV or R2 compiles the stylesheet again, and a word in the value that is a class name is added to it.

**Fix.** Leave out what Upwind writes:

```gitignore title=".gitignore"
/.arkor/
/.upwind/
```

:badge[Next release]{tone="next"} Upwind puts a `.gitignore` of its own into both directories, and a project without these lines builds the stylesheet Next.js alone would build.

### Other build errors

| Message                                                                                                                                                                                                                  | Cause and fix                                                                                                                                                                                                                                |
| ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `@stayingupwind/adapter: distDir must not be the project directory or an ancestor of it: <dir>`                                                                                                                          | A `distDir` may be outside the project directory, but may not contain it. Name a directory of its own                                                                                                                                        |
| `@stayingupwind/adapter: distDir must not be public/ or inside it, …`                                                                                                                                                    | The files in `public/` are served. Set `distDir` to a directory outside it, and delete what an earlier build wrote there                                                                                                                     |
| ``@stayingupwind/adapter: <file> is private output of `next build`, which holds the build's keys, and would be served. …``                                                                                               | `public/` holds the output of an earlier build, or a link into one. Delete it from `public/`                                                                                                                                                 |
| `@stayingupwind/adapter: the application reads <file>, which the app Function carries a module of its own under; rename the file`                                                                                        | A file your app reads has the same path as a module the Function itself carries. Rename your file                                                                                                                                            |
| `@stayingupwind/adapter: unsafe traced declaration: <reason>`                                                                                                                                                            | A traced type declaration is not where its path says, as with a link out of the repository. Keep it out of `outputFileTracingIncludes`. 0.9.0 also refuses npm aliases and Prisma's client: fixed in :badge[Next release]{tone="next"}       |
| `@stayingupwind/adapter: the <kind> Function carries a module named <a> and another under it, <a>/<b>; workerd cannot mount a module as the directory of another`                                                        | A package the build leaves out of the server chunks (one in `serverExternalPackages` or on Next.js's own list, for example) is imported by two paths, one inside the other, such as `pkg/core` and `pkg/core/deep`. Import it by one of them |
| `@stayingupwind/adapter: the Function would carry <link> and <link>/index.mjs as one module, <link>/index.mjs`                                                                                                           | Such a package is imported both whole (`pkg`) and by its own `pkg/index.mjs`. Import it one way                                                                                                                                              |
| `@stayingupwind/adapter: NEXT_DEPLOYMENT_ID must be a deployment id (dpl_…), got <value>`                                                                                                                                | `NEXT_DEPLOYMENT_ID` is set to something else. Unset it, and the adapter makes one. Up to 0.10.0, a `deploymentId` of another form in `next.config` brings this too: remove it                                                               |
| `@stayingupwind/adapter: <option> names <file>, which is not there to bundle into the Function`                                                                                                                          | `cacheHandler` or a `cacheHandlers` entry names a file that does not exist. Fix the path                                                                                                                                                     |
| A cache handler written as an ES module that uses top-level `await` is refused by the bundler                                                                                                                            | The Function's bundle is CommonJS. Move the `await` into a function                                                                                                                                                                          |
| `non-ecmascript placeable asset` for a `.node` file, or `Module parse failed: Unexpected character` in one                                                                                                               | Next.js cannot bundle a native addon. List its package in `serverExternalPackages`, and see [Native addons](/docs/develop/npm-packages#native-addons). :badge[Next release]{tone="next"} The build for Workers lists `ssh2` itself           |
| `Module not found: Can't resolve '../build/Release/cpufeatures.node'`                                                                                                                                                    | Next.js bundled `ssh2` with webpack. List it in `serverExternalPackages`, and add the version that `node-ssh` or another package uses to your own dependencies. See [SSH connections](/docs/develop/runtimes#ssh-connections-with-ssh2)      |
| `AuditError: A guarded native load has no proved Worker-safe representation`                                                                                                                                             | With 0.10.0, an addon loaded in a `try` stops the build: [build for Node.js](/docs/deploy/node). :badge[Next release]{tone="next"} The build goes on, and [`ssh2`](/docs/develop/runtimes#ssh-connections-with-ssh2) runs without its addons |
| `Could not resolve '../build/Release/cpufeatures.node' in <file>`                                                                                                                                                        | `ssh2` was installed without its addons compiled. [Build for Node.js](/docs/deploy/node). :badge[Next release]{tone="next"} [It builds for Workers](/docs/develop/runtimes#ssh-connections-with-ssh2)                                        |
| ``@stayingupwind/adapter: `workflow` <version> runs workflows on `node:vm`, which workerd does not implement; 5.0.0 is the first release with an engine that runs there (QuickJS). Upgrade `workflow` and build again.`` | Upgrade the Workflow SDK to 5.x or later                                                                                                                                                                                                     |
| ``@stayingupwind/adapter: could not read the engine `workflow` runs workflows on: <reason>. Install the project's packages again and build again.``                                                                      | A file of the Workflow SDK's engine is missing, or is not the one the build was made with. Install the project's packages again                                                                                                              |
| ``@stayingupwind/adapter: `workflow` <version> loads the engine it runs workflows on in a way this release of Upwind does not know, …``                                                                                  | The Workflow SDK is newer than this Upwind can run. Install an earlier 5.x of `workflow`, or a later Upwind                                                                                                                                  |
| ``@stayingupwind/adapter: this build carries the Workflow SDK's routes, but `workflow` cannot be resolved from <project>``                                                                                               | Install `workflow` in the project                                                                                                                                                                                                            |
| :badge[Next release]{tone="next"} `@stayingupwind/adapter: WORKFLOW_TARGET_WORLD names <world>, which a Worker cannot load. …`                                                                                           | The project keeps its workflow runs in a World of its own. See [An app with a World of its own](/docs/storage/workflow-sdk#an-app-with-a-world-of-its-own)                                                                                   |
| `@stayingupwind/adapter: functions.split.maxMiB must be more than 0 and at most 64, got <n>`, `functions.split.maxCodeMiB must be more than 0, got <n>`                                                                  | Fix the value in your configuration file. A host that takes less than 64 MiB says its own number                                                                                                                                             |
| ``@stayingupwind/adapter: this Next.js has no `instrumentationClientInject`, which arrived in 16.3; …``                                                                                                                  | A host that injects client instrumentation needs Next.js 16.3 or later. Upgrade `next`                                                                                                                                                       |
| `upwind: local storage on Bun requires a single prerender worker. Set experimental.cpus to 1 and experimental.memoryBasedWorkersCount to false in your Next.js adapter.`                                                 | Under Bun, a build with local storage prerenders in one worker, and an adapter of your own asked Next.js for more. Set the two options there                                                                                                 |
| `upwind: could not confirm release of local storage by the previous Bun prerender worker.`                                                                                                                               | Under Bun, the worker that held the local storage ended without saying it had closed it, so the next one was not started on the same storage. Build again                                                                                    |

### Warnings that do not fail the build

The adapter says what it does differently, and these lines are worth reading once. None stops the build.

| Warning                                                                                                                                                                                            | What it means                                                                                                                                                                                                                                                                                                                                                                                                      |
| -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `@stayingupwind/adapter: NEXT_DEPLOYMENT_ID is not set; using dpl_…. Assets will not carry a deployment id.`                                                                                       | Every local build says this. A host sets `NEXT_DEPLOYMENT_ID`; you do not need to                                                                                                                                                                                                                                                                                                                                  |
| `@stayingupwind/adapter: Next.js <version> is older than <floor>, the first release with the newest Next.js security fixes that this adapter knows of. …`                                          | Upgrade `next` and build again. The deployment runs the Next.js you installed                                                                                                                                                                                                                                                                                                                                      |
| `@stayingupwind/adapter: on the deprecated edge runtime: <routes>. …`                                                                                                                              | Those routes run on the edge runtime, and a page among them is answered in full, with no shell served ahead                                                                                                                                                                                                                                                                                                        |
| `@stayingupwind/adapter: Next.js <version> does not classify its prerenders, which Next.js 16.3 is the first to do. …`                                                                             | On Next.js 16.2, `/_next/static/immutable/*` is off. Upgrade to 16.3 or later to have it                                                                                                                                                                                                                                                                                                                           |
| `@stayingupwind/adapter: this build configures its own cache handler: <handler>.`                                                                                                                  | Your `cacheHandler` or `cacheHandlers` is bundled into the Function and runs in each isolate. See [Caching](/docs/concepts/caching)                                                                                                                                                                                                                                                                                |
| `@stayingupwind/adapter: files of public/ whose names start with a dot are not served, as Next.js's own server does not serve them: <files>`                                                       | :badge[Next release]{tone="next"} `next start` answers an error for them too. To serve one, rename it. Files in a directory such as `.well-known/` are served. See [`staticFiles`](/docs/concepts/build-output#staticfiles)                                                                                                                                                                                        |
| `@stayingupwind/adapter: this build has the project's local storage in it, so its pages are rendered in one process. …`                                                                            | `upwind build` published local storage, so prerendering runs in one process unless you set `experimental.cpus` yourself. Under [Bun](/docs/resources/faq#does-it-work-with-bun) it always runs in one, whatever you set, and no line says so                                                                                                                                                                       |
| `@stayingupwind/adapter: <file> asks for functions.split, but this host has no size-based split budgets`                                                                                           | The host builds with an adapter configuration that does not split by size, as `upwind build` and `upwind deploy` do up to 0.10.0. The build goes on with one Function, and [fails if that is over the limit](#the-function-is-too-large)                                                                                                                                                                           |
| `@stayingupwind/adapter: this application is past the budgets for one Function, and its routes cannot be split any further: they stay in one`                                                      | :badge[Next release]{tone="next"} The app has one route, or only Pages Router routes, so there is nothing to divide. The build goes on with one Function, and [fails if that is over the limit](#the-function-is-too-large). See [When an app cannot be split](/docs/develop/large-apps#when-an-app-cannot-be-split)                                                                                               |
| `@stayingupwind/adapter: Next.js <version> was told this deployment serves the agents htmlLimitedBots names a prerender (supportsHtmlLimitedBotPrerenders), and still bypasses <path> for them. …` | The bots in `htmlLimitedBots` get partially prerendered pages from the Function instead of the edge. Pages are still served to them                                                                                                                                                                                                                                                                                |
| `@stayingupwind/adapter: this build uses the Workflow SDK (<package>), and the host named no World for it …`                                                                                       | Workflow runs need a World to keep their state in: one the host names (`workflowWorldModule`), or one your `instrumentation.ts` sets with `setWorld()`. Expected in a local build when your host has one. Without either, every run fails where it starts. :badge[Next release]{tone="next"} A build by `upwind build` or `upwind deploy` has one. See [Workflows](/docs/storage/workflows#the-world-is-the-hosts) |
| `@stayingupwind/adapter: this worktree compiles every server file itself, as those of another checkout could not be taken: …` :badge[Next release]{tone="next"}                                    | The first build of this Git worktree takes longer, and comes out the same. It could not read what [another checkout compiled](/docs/develop/build-performance#start-a-new-worktree-from-another-checkout), for the reason at the end of the line                                                                                                                                                                   |
| `@stayingupwind/adapter: this worktree checks the types of every file, as the check of another checkout could not be taken: …` :badge[Next release]{tone="next"}                                   | The same for the type check of that build: it takes longer, and finds the same errors                                                                                                                                                                                                                                                                                                                              |

A build that worked ends with a line like `@stayingupwind/adapter: wrote .arkor/bundle.json (<n> prerenders, <n> static files, <n> blobs)`.

## On Vercel

```text nocopy
upwind: VERCEL is set, so this command names no adapter and publishes no storage — what runs is the project’s own `next build`. A `next.config` that names an adapter still names it; `NEXT_ADAPTER_PATH` names one for this build.
```

**Cause.** `upwind build` ran on Vercel, where the build is Vercel's: it names no adapter there, so Vercel's own output is written.

**Fix.** Nothing, if your `next.config` names no adapter on Vercel. If it does — the usual `adapterPath` line — the Upwind adapter still takes the build over, and Vercel finds nothing it can deploy. Make the line conditional on `VERCEL`, as [Deploy on Vercel](/docs/deploy/vercel) shows.

## At request time

| Error                                                                                                                                                     | Cause and fix                                                                                                                                                                                                                                                                                                                                                                               |
| --------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `experimental.optimizeCss is not supported on this platform`                                                                                              | `experimental.optimizeCss` reads built stylesheets from a disk a Function does not have; the first render that needs it fails. Turn it off                                                                                                                                                                                                                                                  |
| `node:vm.<name> cannot run on workerd, which evaluates no code at run time; the Workflow SDK's workflows run on its QuickJS engine (WORKFLOW_VM=quickjs)` | Something reached `node:vm` in a Function. Under the Workflow SDK, its QuickJS engine is the one that runs on Workers                                                                                                                                                                                                                                                                       |
| `@stayingupwind/adapter: refused a request body, because the limit its route sets is not a size: <limit>. …`, and `413` for the visitor                   | :badge[Next release]{tone="next"} The `bodyParser.sizeLimit` of a Pages Router API route starts with no digit, as `unlimited` does. `next start` has no limit then. Write a size, such as `4mb`                                                                                                                                                                                             |
| `EvalError: Code generation from strings disallowed for this context`                                                                                     | A package calls `eval()` or `new Function()`, which Workers refuse; `firebase-admin/firestore` does as it loads. [npm packages](/docs/develop/npm-packages#code-made-from-strings) has the form that runs of `ajv`, `handlebars` and others. For the rest, [build for Node.js](/docs/deploy/node). With `mysql2` and 0.9.0, see [what to change](/docs/storage/external-databases#with-090) |
| `CompileError: WebAssembly.Module(): Wasm code generation disallowed by embedder`                                                                         | A package compiles WebAssembly as it runs, which Workers refuse. Prisma 7 does by default: set [`runtime = "workerd"`](/docs/storage/database#prisma) in its schema. :badge[Next release]{tone="next"} Packages with [their own WebAssembly](/docs/develop/runtimes#packages-with-their-own-webassembly) work as they are                                                                   |
| `Cannot perform I/O on behalf of a different request`                                                                                                     | A request used a connection, or another resource, that an earlier one had opened. For a database, see [One client for every request](/docs/storage/external-databases#one-client-for-every-request)                                                                                                                                                                                         |
| `This promise was created by a request that has since ended, so it can never settle`                                                                      | A module keeps the promise of something an earlier request began, such as a `fetch`, and that request ended first. Wait for it in the request that begins it, and keep the value. :badge[Next release]{tone="next"} What a database client begins, such as `client.connect()`, is finished, so its promise can be kept                                                                      |
| `<method> <path> got no answer from the application: <reason>`, in what `upwind preview` prints                                                           | :badge[Next release]{tone="next"} The request ended with no response, and its visitor got a `502`. It usually waited for something that never came, such as what another request had begun                                                                                                                                                                                                  |
| `proxy request failed, cannot connect to the specified address`, from `nodemailer`                                                                        | With 0.9.0, `nodemailer` 10 and 11 ask for an encrypted connection in a way Workers do not have. Install `nodemailer@9`. :badge[Next release]{tone="next"} Every release from 6 works                                                                                                                                                                                                       |
| `Could not load the "sharp" module using the linuxnull-x64 runtime`                                                                                       | `sharp` is a native addon, which a Worker does not load. The build on Node.js did, and installing it for another platform changes nothing. Let `next/image` resize the pictures, make the page at build time, or [build for Node.js](/docs/deploy/node): see [npm packages](/docs/develop/npm-packages#native-addons)                                                                       |
| A page or route that calls Stripe is never answered, or answers `502`                                                                                     | `stripe` 22 and earlier wait for an event that Workers do not send. Upgrade `stripe` to 23, or give the client `httpClient: Stripe.createFetchHttpClient()`. :badge[Next release]{tone="next"} They run as they are                                                                                                                                                                         |
| `Redirected request failed: Cannot read properties of undefined (reading 'getHeader')`                                                                    | `axios` followed a redirect over `node:http`. Make the client with `axios.create({ adapter: 'fetch' })` (`axios` 1.7 or later). :badge[Next release]{tone="next"} `axios` runs as it is                                                                                                                                                                                                     |
| `node-fetch` 3 or `google-auth-library` 10 and later hands on a compressed answer as it came                                                              | Use the global `fetch`; for Google's clients, `transporterOptions: { fetchImplementation: fetch }`. :badge[Next release]{tone="next"} Both run as they are                                                                                                                                                                                                                                  |
| `Connection error.` from `openai` 4 or `@anthropic-ai/sdk` 0.41 and earlier, or `Cannot read properties of null (reading 'has')`                          | The client sends its requests through `node-fetch` 2. Give it `fetch: globalThis.fetch`, or upgrade it: `openai` 5 and `@anthropic-ai/sdk` 0.50 use the global `fetch`. :badge[Next release]{tone="next"} They run as they are                                                                                                                                                              |
| An upload with the AWS SDK takes one or six seconds longer than it should, or is never answered                                                           | The SDK asks S3 before it sends a file, and Workers do not hand on the answer. Send without asking: `s3.middlewareStack.remove('addExpectContinueMiddleware')`. :badge[Next release]{tone="next"} Files go out at once                                                                                                                                                                      |
| `Cannot read properties of undefined (reading 'constructor')` from a route that imports `got`                                                             | `got` 14 and 15 reach for a part of Node.js that Workers do not have. Upgrade `got` to 16. :badge[Next release]{tone="next"} They run as they are                                                                                                                                                                                                                                           |
| `Invalid redirect value. Use "follow" or "manual".`                                                                                                       | Workers' `fetch` does not take `redirect: 'error'`. Use `redirect: 'manual'`, and treat an answer with a status from 300 to 399 as the error                                                                                                                                                                                                                                                |
| A page or route answers `500` in the deployment but not under `upwind dev`                                                                                | Read the Function's logs on your host. Code that relies on a writable disk, a long-lived process, or native modules works in development and not in a Function. See [Runtimes](/docs/develop/runtimes)                                                                                                                                                                                      |

## Preview, deploy and start

What `upwind preview`, `deploy`, `deployments`, `rollback`, `destroy` and `start` print:

| Message                                                                                                                                    | Cause and fix                                                                                                                                                                                                                                                                                                                                                      |
| ------------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| ``upwind: .arkor/bundle.json is not in <directory>; build the project first, with `upwind build` ``                                        | `upwind preview` serves a build and makes none. Build first                                                                                                                                                                                                                                                                                                        |
| `upwind: something answers on port <port> already; serve on another with --port`                                                           | `upwind preview` does not move to another port. Pass `--port`                                                                                                                                                                                                                                                                                                      |
| `CLOUDFLARE_API_TOKEN is not set and no cf or wrangler login could be used, and a deploy reaches your Cloudflare account with one of them` | One of the reasons `upwind deploy` lists after `upwind: the deploy stopped before building`. Set `CLOUDFLARE_API_TOKEN`, or log in with `cf auth login` or `wrangler login`; `upwind deploy --dry-run` shows the plan without either. `deployments`, `rollback` and `destroy` say the same in their own words                                                      |
| `<METHOD> <path> did not reach Cloudflare: fetch failed` or `the deploy agent could not be reached for <METHOD> <path>`                    | The connection broke off during an upload, which Node.js 26 can repeat on every try. Deploy with Node.js 24: `npx -y -p node@24 -c "upwind deploy"`. :badge[Next release]{tone="next"} The deploy sends again what was cut off, on every version of Node.js                                                                                                        |
| `could not acquire the project lock upwind--<name>--deploy-lock…`                                                                          | Another deploy, rollback or destroy of the project is running, or one that stopped left the lock. Wait, or follow [the recovery steps](/docs/deploy/deployments#one-command-at-a-time)                                                                                                                                                                             |
| ``upwind: --prebuilt deploys what `upwind deploy --build-only` built, and nothing it built is here; build with it first — …``              | `--prebuilt` deploys an earlier `--build-only`, and there is none. Build first, or drop `--prebuilt`                                                                                                                                                                                                                                                               |
| ``.arkor/bundle.json is not in <directory>; build first (`upwind deploy --build-only`), or deploy without --prebuilt``                     | `--prebuilt` deploys an earlier `--build-only`. Build first, or drop `--prebuilt`                                                                                                                                                                                                                                                                                  |
| `Cloudflare answered PUT … with 400: Script startup exceeded CPU time limit (10021)`                                                       | A Worker has 1 second of CPU time to start in, and compiling its code takes most of that. Set [`functions.split`](/docs/develop/large-apps#choosing-the-sizes-yourself) to `true`, or to a smaller `maxCodeMiB`, for Workers with less code each :badge[Next release]{tone="next"}. Work done while a module loads counts too: move it into the code that needs it |
| `--prebuilt deploys a build and --build-only stops before deploying; give one`                                                             | Pass one of the two                                                                                                                                                                                                                                                                                                                                                |
| `--crons fires the cron jobs of a preview that serves, and --check serves nothing: give one or the other`                                  | Pass one of the two                                                                                                                                                                                                                                                                                                                                                |
| `--keep takes a whole number from 0 to <max>, and was given <value>`                                                                       | Fix the value                                                                                                                                                                                                                                                                                                                                                      |
| `--to takes a deployment's id, dpl_ and 21 more, and was given <value>`                                                                    | Pass a deployment id from `upwind deployments`                                                                                                                                                                                                                                                                                                                     |
| ``no native artifact was found; run `upwind build --target=node` first``                                                                   | `upwind start` serves a Node.js build. Build one                                                                                                                                                                                                                                                                                                                   |
| ``a native Node artifact is started with `upwind start`, not uploaded as Workers``                                                         | `upwind deploy` deploys Workers builds, and `UPWIND_BUILD_TARGET=node` in its environment asked for a native one. Unset it; run a `--target=node` build with `upwind start`                                                                                                                                                                                        |

See [Preview](/docs/deploy/preview), [Deploy to Cloudflare](/docs/deploy/cloudflare) and [Node.js](/docs/deploy/node).

## Errors an upgrade fixes

These come from older releases. Upgrade every Upwind package together, and build again:

::pm{type="install" pkg="upwind@latest @stayingupwind/adapter@latest" dev}

Add `@stayingupwind/sdk@latest` and `@stayingupwind/auth@latest` to the command if the project uses them.

| You see                                                                                               | Last seen in                                                                                                    |
| ----------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------- |
| ``upwind: unknown command `deploy`; the commands are `dev` and `build` ``                             | 0.4.0                                                                                                           |
| `failed to bridge Next cache module …`, right after the banner of `upwind dev`                        | 0.4.0. If the `dev` script was changed to `node --import @stayingupwind/adapter …`, set it back to `upwind dev` |
| `PatchError: @stayingupwind/adapter: load-manifest could not patch …`, on Next.js 16.5                | 0.4.0                                                                                                           |
| `only Turbopack builds are supported (no server runtime chunk found)`, under `next build --webpack`   | 0.4.0                                                                                                           |
| `Cannot find module '@stayingupwind/sdk/service'`, or another entry point of the SDK                  | 0.4.0                                                                                                           |
| `TS7016: Could not find a declaration file for module '@stayingupwind/adapter'`                       | 0.7.0                                                                                                           |
| `Unexpected identifier 'handle'` from `upwind`, or `Unexpected identifier 'bundle'` from `next build` | 0.8.1. The Node.js is [too old](#nodejs-is-too-old) as well                                                     |
| `Module not found: Can't resolve '@stayingupwind/auth/next'`, in an app that uses Auth.js             | 0.8.1. Delete `app/%5F%5Fupwind` too, which the build wrote                                                     |
| A database driver that cannot connect under `upwind preview`                                          | 0.8.1                                                                                                           |

## Still stuck

[Open an issue](https://github.com/arkorlab/upwind/issues/new). Include:

- the output of `upwind --version` and the versions of `next` and every `@stayingupwind/*` package;
- the command you ran and its complete output, including every `upwind:` and `@stayingupwind/adapter:` line, and the summary `upwind` ends a failure with, where it prints one;
- what your app uses that might matter: the router, `runtime = 'edge'` routes, a custom cache handler, a monorepo, a package manager other than pnpm.

`preview`, `inspect`, `try`, `migrate`, `deploy`, `deployments`, `rollback` and `destroy` end a failure with a summary you can paste as it is:

```text nocopy
upwind: summary of this failure, with no secrets, paths, account or log in it — yours to share if you choose:
  upwind 0.9.0 · Node.js 26.15.1 · linux x64 · command deploy · stage no-credentials · error exit-1
  next: upwind deploy --dry-run
```

A build the project has never seen is the most useful thing you can send. Report security problems privately, as [`SECURITY.md`](https://github.com/arkorlab/upwind/blob/main/SECURITY.md) describes.

## Related

::::cards
:::card{title="FAQ" href="/docs/resources/faq"}
Short answers to the questions people ask first.
:::

:::card{title="Release status" href="/docs/resources/release-status"}
What is in the version you installed.
:::

:::card{title="The dev server" href="/docs/develop/dev-server"}
What `upwind dev` does, and every flag.
:::

:::card{title="Build output" href="/docs/concepts/build-output"}
What `.arkor/` holds, and why.
:::
::::
