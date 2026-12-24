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
`UPWIND_TELEMETRY_CONFIG_DIR` moves it. Either variable counts as unset when it is empty, `0`, `false`,
`no` or `off`.

Once telemetry is off nothing is recorded, nothing is written and nothing is sent — not even an
event saying that it was turned off. That includes a command already running when you turn it off,
such as an `upwind dev` left open in another terminal: it checks again before it starts each sender,
and drops what it had. The choice has a file of its own, which nothing but `upwind telemetry enable` and
`disable` writes, so no other command running at the same time can undo it.

## Seeing what is sent

`UPWIND_TELEMETRY_DEBUG=1` prints every event to stderr, exactly as it would be sent, and sends
nothing:

```sh
UPWIND_TELEMETRY_DEBUG=1 upwind build
```

The first run on a machine that would send anything prints a notice saying so on stderr, once. A CI
job on a machine that starts empty is a first run each time.

## What is collected

Every event carries:

- **The tool**: `upwind` or `create-upwind`, and its version — `other` for a build whose version is
  not a published one.
- **A random ID for this machine**, a UUID made on the first run and kept in `telemetry.json`. It is
  not derived from anything about the machine or you. A run that cannot keep it says so
  (`persistent_id: false`) and gets a new one.
- **A random ID for the run**, so its events can be read together.
- **The machine, in general terms**, as Next.js describes it: operating system, the numbers of its
  release, and architecture; Node.js (or Bun, Deno or a WebContainer) and its version; the number of
  CPUs and their maker (Intel, AMD, Apple…), and the memory rounded to a GiB; whether it runs in a
  container, WSL or Codespaces; and whether it was run at a terminal.
- **What ran it**: whether it is CI and which service (GitHub Actions, Vercel, Cloudflare…); whether
  a coding agent ran it and which (Claude Code, Cursor, Codex…, by the variables each sets — the
  same rules Next.js's own telemetry uses — or `other`); the package manager (`npm`, `pnpm`,
  `yarn`, `bun`, `deno` or `other`) and its version — only its numbers, where a build carries a
  name of its own; and whether it was started from a package
  script or a package runner such as `npx`.

Each command records `command started` and `command completed`. The latter adds:

- **The command** (`dev`, `build`, `create`…; `version` for `--version`, and `unknown` for a word that
  is no command), the **names** of the flags it was given (`--port`, never `3000`; `--message`, never
  the message), and how many arguments there were. Only flags `upwind` defines are named. Any other
  is counted. Up to 0.8.0, `--json` and `--apply` are counted too.
- **How it ended**: its exit code, how long it ran, whether it was a usage error, and the kind of
  error it failed with. Where `upwind` summarizes a failure, also the stage it names there (after 0.8.0).
- **What it did**, by counts and switches:
  - `build`: the target it was asked for (`default` when none was) and the one it produced (a Workers
    bundle or a Node.js artifact); whether it was a deploy's build or one on Vercel; how long
    `next build` took and how it ended, by exit code or signal; whether storage, the runtime cache's
    host, split routing and a development auth secret were wired in; whether the environment named an
    adapter or set `NODE_OPTIONS`; and what it wrote. Of a Node.js artifact, that is its format and
    version. Of a bundle, it is the bundle's version and Next.js version; the number of entrypoints
    by kind, runtime and language, source pages, prerenders, static files, cron jobs, gates, Durable
    Objects, Workflows, and split and Python Functions; and whether it has middleware and on which
    runtime, a Go proxy, source maps, the Workflow SDK, AI inference, resource changes or a bypass
    token, and is of a project in a subdirectory.
  - `dev`: whether `--hostname` was the default, any address, loopback or another (never the
    address), whether Workers AI was on, how long until the server was listening, how many times it
    restarted, and how it stopped.
  - `start`: the number of `--env-file`s, and whether a port, a hostname, an origin, a cache
    directory and a keep-alive timeout were given.
  - `preview`: whether `--check` and `--crons` were given; the number of `--env-file`s, warnings,
    secrets, storage bindings, hostnames and cron jobs; the Next.js version of the build; and how
    many paths `--check` asked, how many failed and how many it skipped, and how many of
    `deploy.checks` there were and failed.
  - `inspect`: the number of `--env-file`s; after 0.8.0, how many of its two requests were answered and how many
    were not; and the class of each status (`2xx`, `5xx`).
  - `try`, after 0.8.0: the number of `--path`s and `--env-file`s, never what they name; whether `--keep` was given;
    the step it stopped at, with the reasons `migrate` counts where it could not begin; and whether
    the app worked, failed or was not judged. The commands it runs in its copy report nothing.
  - `migrate` and `init`: whether `--dry-run` or `--apply` was given; after 0.8.0, whether the app's Next.js and
    this Node.js are supported, unsupported or unknown; whether the app has OpenNext; the number of
    files it would change and of steps left to you; whether it applied its changes, and to how many
    files; and where it stopped before a plan, which of its own fixed reasons it gave
    (`not-an-app`, `next-unsupported`, `next-unknown`, `node-pin-unsupported`,
    `wrangler-unreadable`), never the versions or files they were about.
  - `deploy`: which of its options were given, with the number for `--keep`; whether it had
    credentials; whether the project has an Upwind configuration file; whether `workers.dev`,
    Cloudflare Images, logs and a CSP nonce (and in which mode) are on; how many deployments it
    keeps; the number of hostnames, secrets, checks, cron jobs, `--env-file`s and storage bindings
    of each kind; the number of Functions and Workers the deployment makes, and of problems and
    warnings found; how many of the project's Workers are on the account already and whether this is
    its first deployment; how long the build and the deploy took; the stage a deploy stopped at; and
    the same counts of the bundle as for `build`.
  - `deployments`, `rollback` and `destroy`: whether it had credentials; for `rollback`, whether `--to`
    was given and the number of `--env-file`s; for `destroy`, whether `--yes` and
    `--include-storage` were.
  - `create-upwind`: the options it was given, and whether a directory was and was the default one;
    whether it ran inside a pnpm workspace; the package manager it installed with, and how long the
    install took; how many existing files were in its way; whether the project's Next.js wrote its
    agent rules; whether a repository was started and the first commit made, and if not, which of a
    fixed list of reasons it was; and the stage it got to.

Once a command knows the project it runs in, its events also carry:

- **A project ID**: a SHA-256 hash, cut to 32 characters, of the repository's `origin` URL — or,
  where there is none, of the project's directory — salted with a random secret kept in
  `telemetry.json` and never sent.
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
- **A few facts of its `package.json`**: whether there is one, its `type`, whether it declares
  workspaces, and whether any of its scripts runs `upwind` or `next`.
- **How the project is laid out**, by which well-known files exist: `app/` or `pages/`, `src/`;
  which `next.config` and `upwind.config` files, middleware or proxy, and instrumentation;
  `tsconfig.json`, `vercel.json`, a Wrangler config, `AGENTS.md`; whether upwind has built it, for
  Workers or for Node.js; the lockfile's package manager, and how many directories up it is; and
  whether it is in a monorepo.

Tests in `packages/telemetry` fix the fields that describe the machine, what ran the command and the
project, so none can be added there without a test failing. The fields a command adds of its own,
listed above under what it did, have no such test: a change that adds one has to add it here.

When a command fails, an `$exception` event carries the error's kind (`TypeError`, or `OtherError`
for a class with a name of its own), a Node.js error code such as `ENOENT` (one of the codes Node.js
defines, or `other`), and, for PostHog's error tracking, the frames of its stack that are upwind's own
published code — inside the `dist/` that `upwind` and `create-upwind` ship — or Node.js's own
(`node:fs`). It carries at most 30 frames of each error, and up to four causes of it. Of Next.js, React and
upwind's other packages, a frame says only which package the error passed through
(`node_modules/next`), never a file or function. **Never its message**: an error is written about
your project, and no filter can be trusted to take every name out of it. Frames are read only from
below the error's own first line, so a message can never pass for a frame; none are read at all
where your project has installed a stack formatter of its own; and a frame from your own code, or
from any other package, is left out entirely.

## What is never collected

The contents of any file, error messages, or anything else written in free text. Your source code,
routes, page or file names, environment variables or which `.env` files you have. Paths, hostnames,
user names, project or package names of your own, Git remotes or where they are hosted, Cloudflare
account IDs or anything else about your account beyond this project's Workers, deployment names or
messages. The values of any flag. Your locale or time zone. Nothing is sent from
`upwind telemetry` itself, nor for a command's `--help`.

PostHog receives each request from your IP address, as any server does. Every event asks it not to
look up a location from it (`$geoip_disable: true`), and the project the events go to discards
client IP addresses. The events do not create person profiles (`$process_person_profile: false`).

## How it is sent

Events are kept in memory while a command runs and handed, as it exits, to a detached process of the
runtime the command ran on (Node.js, or Bun), which makes one HTTPS request to PostHog and gives up
after ten seconds. That process is
given only the proxy and certificate settings a request needs, not the rest of your environment. A command never
waits for it, and a failure to send is silently dropped. A long-running command (`dev`, `preview`,
`start`) also sends its `command started` event as soon as it begins.

Nothing is sent from a copy of upwind run from this repository's sources, so its own development,
CI and fixtures are not counted as anyone using it.
