# Telemetry

`upwind` and `create-upwind` report anonymous usage data to [PostHog](https://posthog.com): which
commands run, how long they take, whether they succeed, and on what kind of machine and project.
It is what tells us which Next.js releases, platforms and features people actually use, where a
command is slow, and which failures are common enough to fix first.

It is **on by default**, it is **never** the contents of your project or anything that names you
or it, and it is **off with one command**. What it collects is the kind of thing
[Next.js's own telemetry](https://nextjs.org/telemetry) collects, and no more: every value is a
version, a count, a duration, a yes or no, or one of a fixed list of names.

## Turning it off

Any one of these is enough:

| How                            | Where it applies                                                                           |
| ------------------------------ | ------------------------------------------------------------------------------------------ |
| `upwind telemetry disable`     | This machine, for both `upwind` and `create-upwind`, until `upwind telemetry enable`       |
| `UPWIND_TELEMETRY_DISABLED=1`  | Wherever the variable is set — a shell profile, a CI job                                   |
| `DO_NOT_TRACK=1`               | Every tool that honours [the convention](https://consoledonottrack.com), this one included |
| `create-upwind --no-telemetry` | That one run of the scaffolder                                                             |

`upwind telemetry` (or `upwind telemetry status`) says whether it is on, and why not if it is not.
The choice is kept in `choice.json` under `$XDG_CONFIG_HOME/upwind`, else `~/.config/upwind` on
Linux, `~/Library/Preferences/upwind` on macOS and `%APPDATA%\upwind` on Windows;
`UPWIND_TELEMETRY_CONFIG_DIR` moves it.

Once telemetry is off nothing is recorded, nothing is written and nothing is sent — not even an
event saying that it was turned off. That includes a command already running when you turn it off,
such as a `upwind dev` left open in another terminal: it checks again before it starts each sender,
and drops what it had. The choice has a file of its own, which nothing but `upwind telemetry enable` and
`disable` writes, so no other command running at the same time can undo it.

## Seeing what is sent

`UPWIND_TELEMETRY_DEBUG=1` prints every event to stderr, exactly as it would be sent, and sends
nothing:

```sh
UPWIND_TELEMETRY_DEBUG=1 upwind build
```

The first run on a machine that would send anything prints a notice saying so, once.

## What is collected

Every event carries:

- **The tool**: `upwind` or `create-upwind`, and its version — `other` for a build whose version is
  not a published one.
- **A random ID for this machine**, a UUID made on the first run and kept in `telemetry.json`. It is
  not derived from anything about the machine or you. A run that cannot keep it says so
  (`persistent_id: false`) and gets a new one.
- **A random ID for the run**, so its events can be read together.
- **The machine, in general terms**, as Next.js describes it: operating system, the numbers of its
  release, and architecture; Node.js (or Bun, or Deno) and its version; the number of CPUs and their
  maker (Intel, AMD, Apple…), and the memory rounded to a GiB; whether it runs in a container, WSL or Codespaces; and whether
  it was run at a terminal.
- **What ran it**: whether it is CI and which service (GitHub Actions, Vercel, Cloudflare…); whether
  a coding agent ran it and which (Claude Code, Cursor, Codex…, by the variables each sets — the
  same rules Next.js's own telemetry uses — or `other`); the package manager (`npm`, `pnpm`,
  `yarn`, `bun`, `deno` or `other`) and its version — only its numbers, where a build carries a
  name of its own; and whether it was started from a package
  script or a package runner such as `npx`.

Each command records `command started` and `command completed`. The latter adds:

- **The command** (`dev`, `build`, `create`…), the **names** of the flags it was given (`--port`,
  never `3000`; `--message`, never the message), and how many arguments there were. A flag the
  command does not define is counted and not named.
- **How it ended**: its exit code, how long it ran, whether it was a usage error, and the kind of
  error it failed with.
- **What it did**, by counts and switches. For `build`: the target it was asked for (`default` when none was) and the one
  it produced (a Workers bundle or a Node.js artifact); how long `next build` took and how it ended; whether storage, the runtime cache's host and split routing were wired in; and, of
  the bundle it wrote, its version and the number of entrypoints by kind, runtime and language,
  prerenders, static files, cron jobs, gates, Durable Objects, Workflows, split and Python
  Functions, and whether it has middleware, source maps, the Workflow SDK or AI inference. For
  `dev`: how long until the server was listening, how many times it restarted, and how it stopped.
  For `preview`: how many paths `--check` asked and how many failed. For `deploy`: the number of
  hostnames, secrets, checks and storage bindings of each kind; the number of Functions and Workers
  the deployment makes, and how many of the project's Workers are on the account already; how long
  the build and the deploy took, and the stage a deploy stopped at. For `create-upwind`: the options it was given, whether it ran inside a pnpm workspace, the
  package manager it installed with, how long the install took, and whether the first commit was
  made.

Once a command knows the project it runs in, its events also carry:

- **A project ID**: a SHA-256 hash of the repository's `origin` URL — or, outside a repository,
  of the project's directory — salted with a random secret kept in `telemetry.json` and never sent.
  Runs in one project on one machine can be counted together; nobody holding the events can tell
  which project it is, even by guessing and hashing the guess, because they do not have the salt.
- **The installed versions** of `next`, `react`, `react-dom`, `typescript` and upwind's own
  packages, and whether the project depends on any of a fixed list of public packages whose use
  decides how upwind has to serve it — Tailwind CSS, Better Auth, Drizzle, Prisma, the Workflow
  SDK, Sentry, next-intl, Vercel Analytics — and upwind's own published packages, by their exact
  names, with the range each declares. A range is reported as itself only when it is made of
  version numbers (`^19.3.1`, `>=6 <7`, `16.5.0-canary.3`) or is a public dist-tag (`latest`,
  `canary`…); one that names a place (`file:`, `link:`) is `local`, and anything else — a Git URL,
  a tag of your own — is `other`. An installed version that is not a published version number is
  `other` too. No other dependency is named: only the number of dependencies is counted.
- **How the project is laid out**, by which well-known files exist: `app/` or `pages/`, `src/`;
  which `next.config` and `upwind.config` files, middleware or proxy, and instrumentation;
  `tsconfig.json`, `vercel.json`, a Wrangler config, `AGENTS.md`; whether upwind has built it; the
  lockfile's package manager; and whether it is in a monorepo.

The list of fields is fixed by tests in `packages/telemetry`, so a field cannot be added without
this page changing too.

When a command fails, an `$exception` event carries the error's kind (`TypeError`, or `OtherError`
for a class with a name of its own), a Node.js error code such as `ENOENT` (one of the codes Node.js
defines, or `other`), and, for PostHog's error tracking, the frames of its stack that are upwind's own
published code — inside the `dist/` that `upwind` and `create-upwind` ship. Of Next.js, React and
upwind's other packages, a frame says only which package the error passed through
(`node_modules/next`), never a file or function. **Never its message**: an error is written about
your project, and no filter can be trusted to take every name out of it. Frames are read only from
below the error's own first line, so a message can never pass for a frame; none are read at all
where your project has installed a stack formatter of its own; and a frame from your own code, or
from any other package, is left out entirely. A stack is only text, so a frame that says it is
upwind's is kept only where the installed bundle bears it out — a file it has, a line and column in
that file, and a function name written there — and a frame inside Node.js says only which public
module it was in (`node:fs`), or `node:internal`.

## What is never collected

The contents of any file, error messages, or anything else written in free text. Your source code,
routes, page or file names, environment variables or which `.env` files you have. Paths, hostnames,
user names, project or package names of your own, Git remotes or where they are hosted, Cloudflare
account IDs or anything else about your account beyond this project's Workers, deployment names or
messages. The values of any flag. Your locale or time zone. Nothing is sent from
`upwind telemetry` itself.

PostHog receives each request from your IP address, as any server does. Every event asks it not to
look up a location from it (`$geoip_disable: true`), and the project the events go to discards
client IP addresses. The events do not create person profiles (`$process_person_profile: false`).

## How it is sent

Events are kept in memory while a command runs and handed, as it exits, to a detached Node.js
process that makes one HTTPS request to PostHog and gives up after ten seconds. That process is
given only the proxy and certificate settings a request needs, not the rest of your environment. A command never
waits for it, and a failure to send is silently dropped. A long-running command (`dev`, `preview`,
`start`) also sends its `command started` event as soon as it begins.

Nothing is sent from a copy of upwind run from this repository's sources, so its own development,
CI and fixtures are not counted as anyone using it.
