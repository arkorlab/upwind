# Telemetry

`upwind` and `create-upwind` report anonymous usage data to [PostHog](https://posthog.com): which
commands run, how long they take, whether they succeed, and on what kind of machine and project.
It is what tells us which Next.js releases, platforms and features people actually use, where a
command is slow, and which failures are common enough to fix first.

It is **on by default**, it is **never** the contents of your project or anything that names you,
and it is **off with one command**.

## Turning it off

Any one of these is enough:

| How                            | Where it applies                                                                           |
| ------------------------------ | ------------------------------------------------------------------------------------------ |
| `upwind telemetry disable`     | This machine, for both `upwind` and `create-upwind`, until `upwind telemetry enable`       |
| `UPWIND_TELEMETRY_DISABLED=1`  | Wherever the variable is set — a shell profile, a CI job                                   |
| `DO_NOT_TRACK=1`               | Every tool that honours [the convention](https://consoledonottrack.com), this one included |
| `create-upwind --no-telemetry` | That one run of the scaffolder                                                             |

`upwind telemetry` (or `upwind telemetry status`) says whether it is on, and why not if it is not.
The choice is kept in `telemetry.json` under `$XDG_CONFIG_HOME/upwind`, else `~/.config/upwind` on
Linux, `~/Library/Preferences/upwind` on macOS and `%APPDATA%\upwind` on Windows;
`UPWIND_TELEMETRY_CONFIG_DIR` moves it.

Once telemetry is off nothing is recorded, nothing is written and nothing is sent — not even an
event saying that it was turned off.

## Seeing what is sent

`UPWIND_TELEMETRY_DEBUG=1` prints every event to stderr, exactly as it would be sent, and sends
nothing:

```sh
UPWIND_TELEMETRY_DEBUG=1 upwind build
```

The first run on a machine that would send anything prints a notice saying so, once.

## What is collected

Every event carries:

- **The tool**: `upwind` or `create-upwind`, and its version.
- **A random ID for this machine**, a UUID made on the first run and kept in `telemetry.json`. It is
  not derived from anything about the machine or you. A run that cannot keep it says so
  (`persistent_id: false`) and gets a new one.
- **A random ID for the run**, so its events can be read together.
- **The machine, in general terms**: operating system, its release and architecture; Node.js (or
  Bun, or Deno) and its version; the number of CPUs, their model name, and the memory rounded to a
  GiB; whether it runs in a container, WSL or Codespaces; locale and time zone; whether stdout and
  stdin are terminals, and the terminal program's name (`TERM_PROGRAM`).
- **What ran it**: whether it is CI and which service (GitHub Actions, Vercel, Cloudflare…); whether
  a coding agent ran it and which (Claude Code, Cursor, Codex…, by the variables each sets — the
  same rules Next.js's own telemetry uses); the package manager and its version, from
  `npm_config_user_agent`; and the name of the package script it was run from, such as `dev`.

Each command records `command started` and `command completed`. The latter adds:

- **The command** (`dev`, `build`, `create`…), the **names** of the flags it was given (`--port`,
  never `3000`; `--message`, never the message), and how many arguments there were.
- **How it ended**: its exit code, how long it ran, whether it was a usage error, and the kind of
  error it failed with.
- **What it did**, by counts and switches. For `build`: the target; how long `next build` took and
  how it ended; whether storage, the runtime cache's host and split routing were wired in; and, of
  the bundle it wrote, its version and the number of entrypoints by kind, runtime and language,
  prerenders, static files, cron jobs, gates, Durable Objects, Workflows, split and Python
  Functions, and whether it has middleware, source maps, the Workflow SDK or AI inference. For
  `dev`: how long until the server was listening, how many times it restarted, and how it stopped.
  For `preview`: how many paths `--check` asked and how many failed. For `deploy`: the number of
  hostnames, secrets, checks and storage bindings of each kind; the number of Functions and Workers
  the deployment makes; the number of Workers on the account; how long the build and the deploy
  took, and the stage a deploy stopped at. For `create-upwind`: the options it was given, the
  package manager it installed with, how long the install took, and whether the first commit was
  made.

Once a command knows the project it runs in, its events also carry:

- **A project ID**: a SHA-256 hash of the repository's `origin` URL — or, outside a repository,
  of the project's directory — salted with this machine's random ID. Runs in one project can be
  counted together; nobody can tell which project it is, even by guessing and hashing the guess.
- **The installed versions** of `next`, `react`, `react-dom`, `typescript` and upwind's own
  packages, and the **declared ranges** of a fixed list of well-known public packages (Tailwind
  CSS, Better Auth, Drizzle, Prisma, Zod and the like) and of upwind's own. No other dependency is
  named: only the number of dependencies is counted.
- **How the project is laid out**, by which well-known files exist: `app/` or `pages/`, `src/`,
  `public/`; which `next.config` and `upwind.config` files, middleware or proxy, and
  instrumentation; `tsconfig.json`, `vercel.json`, a Wrangler config, a `Dockerfile`, `AGENTS.md`;
  which of the standard `.env` files exist (never what is in them); the lockfile's package manager;
  whether it is in a monorepo or a Git repository; and whether the repository is on GitHub, GitLab,
  Bitbucket, Codeberg or Azure DevOps — or simply `other`.

When a command fails, an `$exception` event carries the error's kind, its message and the frames of
its stack, for PostHog's error tracking. Before it leaves the machine, every path in it becomes
`<path>` — except the part from `node_modules/` on, which is published code — and every URL,
e-mail address, long hexadecimal ID and anything shaped like a credential is replaced by what it
is. Frames outside a published package keep only the file's name.

## What is never collected

The contents of any file. Your source code, routes, page names or environment variables' values.
Paths, hostnames, user names, project or package names, Git remotes, Cloudflare account IDs,
deployment names or messages. The values of any flag. Nothing is sent from `upwind telemetry`
itself.

PostHog receives each request from your IP address, as any server does, and by default uses it to
estimate a country and city; the events themselves do not create person profiles
(`$process_person_profile: false`).

## How it is sent

Events are kept in memory while a command runs and handed, as it exits, to a detached Node.js
process that makes one HTTPS request to PostHog and gives up after ten seconds. A command never
waits for it, and a failure to send is silently dropped. A long-running command (`dev`, `preview`,
`start`) also sends its `command started` event as soon as it begins.

Nothing is sent from a copy of upwind run from this repository's sources, so its own development,
CI and fixtures are not counted as anyone using it.
