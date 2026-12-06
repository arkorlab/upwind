---
title: create-upwind
description: Every option of `create-upwind`, the rules for the directory name, how the package manager is chosen, and exactly what it writes, prints and exits with.
---

`create-upwind` creates a new Next.js application that is already wired to Upwind. It writes the application, installs its dependencies, writes `AGENTS.md` for coding agents, and makes a first git commit. This page covers every argument and option, each file it writes, and every way it can fail. For a walkthrough, see [Quick start](/docs/get-started/quick-start).

## Running it

::pm{type="create" pkg="upwind" args="my-app"}

Each form runs the `create-upwind` package's `create-upwind` binary. The package manager you run it with is the one it installs with, unless you pass a `--use-*` option.

```console nocopy
create-upwind [directory] [--skip-install] [--no-git] [--no-agents-md] [--use-npm | --use-pnpm | --use-yarn | --use-bun]
```

| Requirement | Value                                                   |
| ----------- | ------------------------------------------------------- |
| Node.js     | `>=24` (`engines.node`)                                 |
| Network     | Only for the install step. `--skip-install` needs none. |
| git         | Optional. Without it, no first commit is made.          |

## Arguments and options

| Argument or option               | Type    | Default                                     | Release | Description                                                                |
| -------------------------------- | ------- | ------------------------------------------- | ------- | -------------------------------------------------------------------------- |
| `directory`                      | path    | asked for; `my-upwind-app` if it cannot ask | 0.4.0   | Where to write the application. Its last segment becomes the package name. |
| `--skip-install`                 | boolean | off                                         | 0.4.0   | Write the application and install nothing.                                 |
| `--git` / `--no-git`             | boolean | `--git`                                     | 0.4.0   | Make (or skip) the first commit.                                           |
| `--agents-md` / `--no-agents-md` | boolean | `--agents-md`                               | 0.4.0   | Write (or skip) `AGENTS.md`.                                               |
| `--use-npm`                      | boolean | —                                           | 0.4.0   | Install with npm, and print npm commands.                                  |
| `--use-pnpm`                     | boolean | —                                           | 0.4.0   | Install with pnpm.                                                         |
| `--use-yarn`                     | boolean | —                                           | 0.4.0   | Install with Yarn.                                                         |
| `--use-bun`                      | boolean | —                                           | 0.4.0   | Install with Bun.                                                          |
| `-v`, `--version`                | boolean | —                                           | 0.4.0   | Print `create-upwind`'s version, or `unknown`, and exit `0`.               |
| `-h`, `--help`                   | boolean | —                                           | 0.4.0   | Print the usage text and exit `0`.                                         |
| `--`                             | —       | —                                           | 0.4.0   | Ends the options. Everything after it is the directory, even `--help`.     |

The parser accepts `--no-<option>` for every boolean, so `--no-git` and `--no-agents-md` are the forms you use. Options are strict: an unknown option is an error.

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

## What it writes

### Template files

| File                 | What it is                                                                                                                 |
| -------------------- | -------------------------------------------------------------------------------------------------------------------------- |
| `app/layout.tsx`     | Root layout. Metadata title `upwind app`, description `A Next.js application, run by upwind.`; imports `globals.css`.      |
| `app/page.tsx`       | A home page that links to `/__upwind`.                                                                                     |
| `app/globals.css`    | `@import "tailwindcss";`                                                                                                   |
| `next.config.ts`     | Sets `adapterPath` to `@stayingupwind/adapter`, resolved from the project, so a plain `next build` builds the same bundle. |
| `postcss.config.mjs` | The `@tailwindcss/postcss` plugin.                                                                                         |
| `tsconfig.json`      | Next.js's TypeScript settings with the `@/*` path alias.                                                                   |
| `README.md`          | How to run and build the app (and, on `main`, preview it), with its commands rewritten for your package manager.           |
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

The `.gitignore` covers `/node_modules`, Yarn and PnP files, `/.next/`, `/out/`, `/.arkor/` (the deployment bundle), `/.upwind/` (local storage and the development auth key), `.env*`, `*.pem`, debug logs, `*.tsbuildinfo` and `next-env.d.ts`. On `main` it also ignores `route.upwind-rust.js`, the Next.js route entries Upwind's adapter generates from `route.rs` files.

### `package.json`

```json title="package.json (main)"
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
    "next": "^16.5.0",
    "react": "^19.3.1",
    "react-dom": "^19.3.1"
  },
  "devDependencies": {
    "@stayingupwind/adapter": "^0.4.0",
    "@tailwindcss/postcss": "^4.3.3",
    "@types/node": "^24.19.2",
    "@types/react": "^19.3.0",
    "@types/react-dom": "^19.3.0",
    "tailwindcss": "^4.3.3",
    "typescript": "^6.0.3",
    "upwind": "^0.4.0"
  }
}
```

`upwind` and `@stayingupwind/adapter` get `^` followed by `create-upwind`'s own version, so all three always come from one release. If `create-upwind` cannot read its own version, both are `latest`.

| Field                         | 0.4.0       | `main` (next release) |
| ----------------------------- | ----------- | --------------------- |
| `scripts.preview`             | not written | `upwind preview`      |
| `dependencies.next`           | `^16.4.2`   | `^16.5.0`             |
| `devDependencies.@types/node` | `^24.13.4`  | `^24.19.2`            |
| `devDependencies.typescript`  | `^5.9.3`    | `^6.0.3`              |
| Everything else               | same        | same                  |

There is no `start` script. See [the FAQ](/docs/resources/faq#why-is-there-no-start-script).

### `AGENTS.md`

Unless you pass `--no-agents-md`, it writes `AGENTS.md` with Next.js's own agent-rules block, the same text `create-next-app` writes. After installing, it asks the Next.js that was installed to write its own version, through `next/dist/server/lib/generate-agent-files.js`. On `main`, that also writes the upgrade-reminder block that Next.js 16.5 adds. If the installed Next.js cannot be reached, as with Yarn Plug'n'Play, it keeps its own copy and says so (on `main`; 0.4.0 ends the second line with "The first `upwind dev` a coding agent runs" and prints "brings it up to date." on a third):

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

3. Install

   It runs `<pm> install` in the new directory with output shown, unless you passed `--skip-install`. Then it refreshes `AGENTS.md` from the installed Next.js.

4. Make the first commit

   With `--git` (the default) it runs `git init -b main`, `git add -A` and `git commit -m "Initial commit from create-upwind"`. It skips this when the target already has a `.git` or is inside a git work tree. A failure is never fatal: the half-made `.git` is removed, and the closing `Created …` line leaves out `with a first commit`.

5. Print the next steps

   It prints what to run next.
:::

## What it prints at the end

```console nocopy
Created my-app with a first commit.

  cd my-app
  pnpm dev

`pnpm dev` runs upwind in front of the project's own Next.js, and /__upwind is answered by
upwind itself. `pnpm build` writes the deployment bundle under .arkor/.
```

- `with a first commit` appears only if the commit was made.
- The `cd` line is left out when the app is in the current directory. A path that a shell would split is quoted, and a path starting with `-` is written as `./-…`.
- On Windows, `main` prints `# PowerShell` and `Set-Location -LiteralPath '<path>'` instead of `cd`. The 0.4.0 release prints `cd`, with the path in double quotes where it needs quoting.
- With `--skip-install`, a `<pm> install` line comes before the dev command.

With the 0.4.0 packages, the `dev` script this prints stops at start; see [Release status](/docs/resources/release-status#upwind-dev-stops-at-start-in-040) for the workaround.

## Exit codes and failures

| Exit | When                                                                                                                            |
| ---- | ------------------------------------------------------------------------------------------------------------------------------- |
| `0`  | The application was created, or `--help`/`--version`.                                                                           |
| `1`  | An option was malformed (`create-upwind: <message>` and the usage text), or any later step failed (`create-upwind: <message>`). |

Install failures leave the written application in place:

- ``create-upwind: `pnpm` could not be run; it may not be installed. The application is written; run `pnpm install` in it once you know why.``
- ``create-upwind: `pnpm install` failed. The application is written; run `pnpm install` in it once you know why.``

## Examples

```sh
# Write the app without installing or committing, for a CI template check
pnpm create upwind my-app --skip-install --no-git

# Install with Bun even though you ran it with npm
npm create upwind@latest my-app -- --use-bun

```

## Release and main

| Behaviour                                                        | 0.4.0                            | `main` (next release)                |
| ---------------------------------------------------------------- | -------------------------------- | ------------------------------------ |
| `preview` script and its README section                          | no                               | yes                                  |
| Versions of `next`, `@types/node`, `typescript`                  | `^16.4.2`, `^24.13.4`, `^5.9.3`  | `^16.5.0`, `^24.19.2`, `^6.0.3`      |
| `.gitignore` entry for Rust route entries                        | no                               | yes                                  |
| Next step on Windows                                             | `cd`, double-quoted where needed | `Set-Location -LiteralPath '<path>'` |
| `AGENTS.md` refresh writes Next.js 16.5's upgrade-reminder block | no                               | yes                                  |

Options, name rules, detection and exit codes are the same in both. Source: [`packages/create-upwind/src`](https://github.com/arkorlab/upwind/blob/main/packages/create-upwind/src/create.ts).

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
