---
title: create-upwind
description: Every option of `create-upwind`, the rules for the directory name, how the package manager is chosen, and exactly what it writes, prints and exits with.
---

`create-upwind` creates a new Next.js application that is already wired to Upwind. It writes the application, starts a Git repository, installs the dependencies, writes `AGENTS.md` for coding agents, and makes a first commit. This page covers every argument and option, each file it writes, and every way it can fail. For a walkthrough, see [Quick start](/docs/get-started/quick-start).

## Running it

::pm{type="create" pkg="upwind" args="my-app"}

Each form runs the `create-upwind` package's `create-upwind` binary. The package manager you run it with is the one it installs with, unless you pass a `--use-*` option.

```console nocopy
create-upwind [directory] [--skip-install] [--no-git] [--no-agents-md] [--no-telemetry] [--use-npm | --use-pnpm | --use-yarn | --use-bun]
```

| Requirement | Value                                                                                                                               |
| ----------- | ----------------------------------------------------------------------------------------------------------------------------------- |
| Node.js     | `>=24` (`engines.node`)                                                                                                             |
| Network     | For the install step, unless you pass `--skip-install`, and for the [anonymous usage data](#telemetry) it sends unless that is off. |
| git         | Optional. Without it, no repository is made.                                                                                        |

## Arguments and options

| Argument or option               | Type    | Default                                     | Description                                                                |
| -------------------------------- | ------- | ------------------------------------------- | -------------------------------------------------------------------------- |
| `directory`                      | path    | asked for; `my-upwind-app` if it cannot ask | Where to write the application. Its last segment becomes the package name. |
| `--skip-install`                 | boolean | off                                         | Write the application and install nothing.                                 |
| `--git` / `--no-git`             | boolean | `--git`                                     | Start a Git repository and make its first commit, or make neither.         |
| `--agents-md` / `--no-agents-md` | boolean | `--agents-md`                               | Write (or skip) `AGENTS.md`.                                               |
| `--telemetry` / `--no-telemetry` | boolean | `--telemetry`                               | Send [anonymous usage data](#telemetry) from this run, or none.            |
| `--use-npm`                      | boolean | —                                           | Install with npm, and print npm commands.                                  |
| `--use-pnpm`                     | boolean | —                                           | Install with pnpm.                                                         |
| `--use-yarn`                     | boolean | —                                           | Install with Yarn.                                                         |
| `--use-bun`                      | boolean | —                                           | Install with Bun.                                                          |
| `-v`, `--version`                | boolean | —                                           | Print `create-upwind`'s version, or `unknown`, and exit `0`.               |
| `-h`, `--help`                   | boolean | —                                           | Print the help and exit `0`.                                               |
| `--help-all`                     | boolean | —                                           | Print the help with every option, and exit `0`.                            |
| `--`                             | —       | —                                           | Ends the options. Everything after it is the directory, even `--help`.     |

The parser accepts `--no-<option>` for every boolean, so `--no-git` and `--no-agents-md` are the forms you use. Options are strict: an unknown option is an error.

The help is laid out as `upwind`'s is: what it does, its usage, examples, then the options in groups, `--git` and `--no-git` shown once as `--[no-]git` with its default. `--help` leaves out `--[no-]agents-md` and the options every run takes; `--help-all` shows them. Neither sends telemetry or writes anything. An option it does not take is answered with that option's name and where the help is, not with the whole help again, and never with a value given with it:

```console nocopy
create-upwind: it does not take --foo
Run `create-upwind --help` for its examples and options.
```

| Error                                                   | Cause                              |
| ------------------------------------------------------- | ---------------------------------- |
| `only one package manager can be asked for, and 2 were` | More than one `--use-*`.           |
| `one directory at most, and 2 were given`               | More than one positional argument. |

### The directory, when you give none

If stdin is a terminal, `create-upwind` asks:

```console nocopy
Where should the application go? (my-upwind-app)
```

An empty answer or Ctrl-D accepts `my-upwind-app`. If stdin is not a terminal (in CI, or when piped), it uses `my-upwind-app` without asking.

Ctrl-C cancels: it prints `create-upwind: Cancelled.`, writes nothing and exits `1`.

## Name rules

The package name is the last segment of the target directory. It must be a name npm accepts. Otherwise `create-upwind` stops before it writes anything, with ``create-upwind: `<name>` <problem>``:

| Rule                                         | Problem reported                                                                                 |
| -------------------------------------------- | ------------------------------------------------------------------------------------------------ |
| Not empty                                    | `is empty`                                                                                       |
| Not `favicon.ico` or `node_modules`          | `is a name npm will not take, whatever is in the directory`                                      |
| At most 214 characters                       | `is longer than npm's 214 characters`                                                            |
| No capital letters                           | `has capital letters, which npm does not allow in a package name`                                |
| Does not start with `.` or `_`               | `starts with a dot or an underscore, which npm does not allow in a package name`                 |
| Only `a`–`z`, `0`–`9`, `.`, `-`, `_` and `~` | ``has characters npm does not allow in a package name (letters, digits, `.`, `-`, `_` and `~`)`` |

## An existing directory

The target may exist only if it is empty, apart from `.DS_Store` and `.git`. Otherwise `create-upwind` stops and lists the first five entries:

```console nocopy
create-upwind: /home/me/my-app already has something in it (README.md, app, package.json, src, tsconfig.json, and 3 more)
```

A directory that exists but cannot be read is an error too. It is never treated as empty.

## Package-manager detection

Without a `--use-*` option, the package manager comes from `npm_config_user_agent`, which every package manager sets when it runs a `create` command. The first segment before `/` is used if it is `npm`, `pnpm`, `yarn` or `bun`. Anything else, or no variable at all, means `npm`.

The package manager decides three things:

1. which command installs (`<pm> install`; on Windows it is run through the shell);
2. how the commands in the written `README.md` are spelled;
3. how the next steps it prints are spelled.

npm and Bun run scripts with `run` (`npm run dev`); pnpm and Yarn use the bare name (`pnpm dev`). With npm, arguments to a script follow `--` (`npm run preview -- --check`).

### pnpm's build scripts

With pnpm, and outside an existing pnpm workspace, it writes a `pnpm-workspace.yaml` beside `package.json`:

```yaml title="pnpm-workspace.yaml"
packages: []
allowBuilds:
  esbuild: true
  workerd: false
```

pnpm 11 and later refuse to finish an install while a dependency's build script has been neither allowed nor refused (`ERR_PNPM_IGNORED_BUILDS`). This answers the two that every app installs through `upwind`: esbuild's script runs, and workerd's does not, since Miniflare finds its binary without it. Nothing else is allowed, and pnpm's own settings and yours still apply. `packages: []` keeps the directory one project, which pnpm 9 needs before it reads the rest. npm, Yarn and Bun get no such file.

Inside an existing pnpm workspace it writes nothing, because the workspace's settings govern the install. If that install fails, the error says to add `esbuild: true` and `workerd: false` to the workspace's `allowBuilds`. If a pnpm install fails outside a workspace, the error says to answer each package pnpm names under `allowBuilds`.

## What it writes

### Template files

| File                 | What it is                                                                                                                 |
| -------------------- | -------------------------------------------------------------------------------------------------------------------------- |
| `app/layout.tsx`     | Root layout. Metadata title `upwind app`, description `A Next.js application, run by upwind.`; imports `globals.css`.      |
| `app/page.tsx`       | A home page that links to `/__upwind` under `upwind dev`, and to the documentation in a build.                             |
| `app/globals.css`    | `@import "tailwindcss";`                                                                                                   |
| `next.config.ts`     | Sets `adapterPath` to `@stayingupwind/adapter`, resolved from the project, so a plain `next build` builds the same bundle. |
| `upwind.config.ts`   | :badge[Next release]{tone="next"} Registers `phinbel` in [`plugins`](/docs/reference/configuration#plugins).               |
| `postcss.config.mjs` | The `@tailwindcss/postcss` plugin.                                                                                         |
| `tsconfig.json`      | Next.js's TypeScript settings with the `@/*` path alias.                                                                   |
| `README.md`          | How to run, build and preview the app, with its commands rewritten for your package manager.                               |
| `.gitignore`         | Shipped as `gitignore` and renamed when it is written.                                                                     |

The `next.config.ts` it writes:

```ts title="next.config.ts"
import { createRequire } from 'node:module';

import type { NextConfig } from 'next';

const config: NextConfig = {
  adapterPath: createRequire(import.meta.url).resolve('@stayingupwind/adapter'),
};

export default config;
```

This sets `adapterPath` for every build. To deploy the same project to Vercel, [set it only outside Vercel](/docs/deploy/vercel).

The `.gitignore` covers `/node_modules`, Yarn and PnP files, `/.next/`, `/out/`, `/.arkor/` (the deployment bundle), `/.upwind/` (local storage and the development auth key), `.env*`, `*.pem`, debug logs, `*.tsbuildinfo` and `next-env.d.ts`. It also ignores `route.upwind-rust.js`, the Next.js route entries Upwind's adapter generates from `route.rs` files.

### `package.json`

```json title="package.json"
{
  "name": "my-app",
  "version": "0.1.0",
  "private": true,
  "scripts": {
    "dev": "upwind dev",
    "build": "upwind build",
    "preview": "upwind preview"
  },
  "dependencies": {
    "next": "^16.5.3",
    "react": "^19.3.1",
    "react-dom": "^19.3.1"
  },
  "devDependencies": {
    "@stayingupwind/adapter": "^0.10.0",
    "@tailwindcss/postcss": "^4.3.3",
    "@types/node": "^24.19.2",
    "@types/react": "^19.3.0",
    "@types/react-dom": "^19.3.0",
    "tailwindcss": "^4.3.3",
    "typescript": "^6.0.3",
    "upwind": "^0.10.0"
  }
}
```

Through 0.10.0, both packages use the same version range. For example, `create-upwind` 0.9.0 writes `^0.9.0` for `upwind` and `@stayingupwind/adapter`, which allows later 0.9.x releases. Check that they resolve to the same version and commit the lockfile. If the generator cannot read its own version, it writes `latest` for both.

:badge[Next release]{tone="next"} As with `upwind migrate`, the generator pins both packages to its exact version. Update them together.

:badge[Next release]{tone="next"} The template also adds `phinbel` (`^0.1.1`) to `devDependencies`. Phinbel requires Node.js 24.10 or later.

There is no `start` script. See [the FAQ](/docs/resources/faq#why-is-there-no-start-script).

### `AGENTS.md`

Unless you pass `--no-agents-md`, it writes `AGENTS.md` with Next.js's own agent-rules block, the same text `create-next-app` writes. After installing, it asks the Next.js that was installed to write its own version, through `next/dist/server/lib/generate-agent-files.js`. That also writes the upgrade-reminder block that Next.js 16.5 adds. If the installed Next.js cannot be reached, as with Yarn Plug'n'Play, it keeps its own copy and says so:

```console nocopy
AGENTS.md holds create-upwind's own copy of Next.js's agent rules: this project's
Next.js could not be reached to write its own. The first `upwind dev` brings it up to date.
```

See [Use with coding agents](/docs/get-started/agents).

## Order of work

:::steps
1. Choose and check the name

   It takes the directory from the argument or the prompt, resolves it, checks the name rules, and checks the directory is empty. Nothing is written if any check fails.

2. Write the application

   It prints `Creating <name> in <absolute path>`, copies the template, rewrites the README's commands for your package manager, writes `package.json`, and writes `AGENTS.md`.

3. Start the Git repository

   With `--git` (the default) it runs `git init -b main` (`git init` and `git symbolic-ref HEAD refs/heads/main` on a git older than 2.28). It skips this when the target already has a `.git` or is inside a git work tree, and leaves that repository as it is. It removes `GIT_DIR`, `GIT_WORK_TREE`, `GIT_INDEX_FILE` and the other variables that would point git at another repository from git's environment.

4. Install

   It runs `<pm> install` in the new directory with output shown, unless you passed `--skip-install`. Then it refreshes `AGENTS.md` from the installed Next.js.

5. Make the first commit

   It runs `git add -A` and `git commit -m "Initial commit from create-upwind"`, so the lockfile is in the first commit. With `--skip-install` it commits the written files.

6. Print the result and the next steps

   It says what became of the repository and of its first commit, each on its own, with the reason and the commands to finish where either was not made.
:::

**The repository is never removed.** A failure of the install, `git add` or `git commit` leaves it in place. Git failures are never fatal. create-upwind never changes git's configuration (global or the repository's), adds no remote and pushes nothing.

| Git outcome                       | What it prints                                                                                                       |
| --------------------------------- | -------------------------------------------------------------------------------------------------------------------- |
| Repository and first commit       | `Git: a new repository on main, with a first commit.`                                                                |
| `--no-git`                        | `Git: no repository was made (--no-git).`                                                                            |
| The target has a `.git`           | `Git: the directory already has a .git, which was left as it is.`                                                    |
| The target is inside a repository | `Git: the directory is inside a repository, which was left as it is.`                                                |
| git cannot be run                 | `Git: no repository was made: git could not be run.` and the `git init -b main && git add -A && git commit …` to run |
| `git init` failed                 | ``Git: no repository was made: `git init` failed.`` and the same commands                                            |
| git has no name and email         | `Git: a new repository on main, with no commit yet: git has no name and email to commit as.` and how to set them     |
| `git add` or `git commit` failed  | ``Git: a new repository on main, with no commit yet: `git commit` failed.`` and the command to commit                |

## What it prints at the end

```console nocopy
Created my-app.

Git: a new repository on main, with a first commit.

Next:
  cd my-app
  pnpm dev

`pnpm dev` runs upwind in front of the project's own Next.js, and /__upwind is answered by
upwind itself. `pnpm build` writes the deployment bundle under .arkor/.
```

- The `cd` line is left out when the app is in the current directory. A path that a shell would split is quoted, and a path starting with `-` is written as `./-…`.
- On Windows, it prints `# PowerShell` and `Set-Location -LiteralPath '<path>'` instead of `cd`.
- With `--skip-install`, a `<pm> install` line comes before the dev command.

## Exit codes and failures

| Exit | When                                                                                                                                                                     |
| ---- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `0`  | The application was created, or `--help`, `--help-all` or `--version`.                                                                                                   |
| `1`  | An option was malformed (`create-upwind: <message>` and where the help is), or any later step failed (`create-upwind: <message>`). Ctrl-C at the question does the same. |

An install failure is not reported as success. The run prints, on stderr, that the application was written but the install did not finish, what became of the repository (started, with no commit yet), and the commands that finish it: `<pm> install`, then `git add -A && git commit -m "Initial commit from create-upwind"`, then the dev command. It then prints the error and exits `1`.

Install failures leave the written application, and the repository, in place:

- ``create-upwind: `pnpm` could not be run; it may not be installed. The application is written; run `pnpm install` in it once you know why.``
- ``create-upwind: `pnpm install` failed. The application is written; run `pnpm install` in it once you know why.``

## Telemetry

`create-upwind` reports [anonymous usage data](https://github.com/arkorlab/upwind/blob/main/docs/telemetry.md), such as the names of the options it was given, how long the install took, whether it succeeded, and the operating system and Node.js version. It never sends the directory's name or path. The first run on a machine that sends anything says so once, on stderr. `--no-telemetry` turns it off for one run. `UPWIND_TELEMETRY_DISABLED=1`, `DO_NOT_TRACK=1` and [`upwind telemetry disable`](/docs/reference/cli#upwind-telemetry) turn it off for `upwind` too, and `--telemetry` does not turn it back on where one of them did.

## Examples

```sh
# Write the app without installing or committing, for a CI template check
pnpm create upwind my-app --skip-install --no-git

# Install with Bun even though you ran it with npm
npm create upwind@latest my-app -- --use-bun

```

Source: [`packages/create-upwind/src`](https://github.com/arkorlab/upwind/blob/main/packages/create-upwind/src/create.ts).

## Related

::::cards
:::card{title="Quick start" href="/docs/get-started/quick-start"}
Create an app and run it in two minutes.
:::

:::card{title="Add Upwind to an existing app" href="/docs/get-started/existing-app"}
What `create-upwind` writes, done by hand.
:::

:::card{title="Upwind CLI" href="/docs/reference/cli"}
The commands the generated scripts run.
:::
::::
