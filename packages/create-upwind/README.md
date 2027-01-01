# create-upwind

**A new Next.js app, ready to deploy to your own Cloudflare account or to any Node.js server.**

```bash
pnpm create upwind my-app      # or: npm create upwind@latest, yarn create upwind, bun create upwind
cd my-app
pnpm dev                       # Open the printed /__upwind URL for server status
```

It writes a Next.js 16 app with the App Router, TypeScript and Tailwind CSS 4, wired to
[Upwind](https://upwind.surf), installs it and makes the first commit. `pnpm dev` is your own `next dev`,
with a database, a key-value store and a bucket already running. `pnpm build` is your own `next build`,
`pnpm preview` serves the build as a deployment does, and `pnpm upwind deploy` puts it on Cloudflare.

To try the build on Workers locally, stop the dev server and run:

```bash
pnpm build
pnpm preview
```

Open the URL it prints. For an automated check, use `pnpm preview --check` after the build.
Neither preview needs a Cloudflare account.

[Quick start](https://upwind.surf/docs/get-started/quick-start) ·
[What Upwind is](https://upwind.surf/docs/get-started/what-is-upwind) ·
[Every option](https://upwind.surf/docs/reference/create-upwind)

## What it writes

```
my-app
├── .gitignore
├── AGENTS.md
├── app/
│   ├── globals.css
│   ├── layout.tsx
│   └── page.tsx
├── next.config.ts
├── package.json
├── pnpm-workspace.yaml   (with pnpm, outside a workspace)
├── postcss.config.mjs
├── tsconfig.json
├── upwind.config.ts      (next release)
└── README.md
```

```jsonc
{
  "scripts": {
    "dev": "upwind dev",
    "build": "upwind build",
    "preview": "upwind preview"
  },
  "dependencies": { "next": "…", "react": "…", "react-dom": "…" },
  "devDependencies": { "upwind": "…", "@stayingupwind/adapter": "…", "tailwindcss": "…", … }
}
```

## What it wires, and why

**Next.js, React and React DOM are dependencies of the application.** upwind is not a framework and
carries no copy of one: `upwind dev` resolves Next.js _from the project_ and refuses to start without
it. An application upwind can run is one that has Next.js of its own, which is what this writes.

**Keep `upwind` and `@stayingupwind/adapter` at the same version.** From 0.11.0,
`create-upwind` pins both to its exact version, as `upwind migrate` does. Through 0.10.0 the
generator used caret ranges. Commit the lockfile and update both packages together.

**The adapter is named twice, on purpose.** `package.json` runs builds through `upwind build`, which
names the adapter in the environment; and `next.config.ts` names it too, so a plain `next build` —
from CI, from a script, from anything that has never heard of upwind — writes the same deployment
bundle.

**Tailwind 4 is set up** (`@import "tailwindcss";` and a PostCSS plugin, no config file). The app
has no ESLint, no `src/` and no component library.

**Next release.** The template adds `phinbel` as a dev dependency and registers it in
[`upwind.config.ts`](https://upwind.surf/docs/reference/configuration#plugins). Phinbel requires
Node.js 24.10 or later. To disable Phinbel,
remove `phinbel()` from `plugins` and delete its import.

**`AGENTS.md` is Next.js's, word for word.** It carries the block Next.js writes to tell a coding
agent that this major is not the one it was trained on, and where in `node_modules/next/dist/docs/`
to read before writing any code — the same file `create-next-app` writes, from the same text. Until
Next.js 16.4 that was two files, with a `CLAUDE.md` importing `AGENTS.md`; 16.4 writes `AGENTS.md`
alone, and so does this.

Keeping it identical is the point, so this scaffolder tries not to be the last word on it. The text
it was built against is written first; then, where the install left a Next.js it can reach, that one
is asked to write its own, before the first commit — so a project made after a release that words
the block differently is committed with that release's wording rather than this one's.

From Next.js 16.5 that file holds a second block too, asking an agent to follow the upgrade reminders
Next.js prints, which `next dev` writes unless `experimental.agentUpgrade` is `false` — and the
template's `next.config.ts` leaves it on. The text this release carries has only the first, so the
installed Next.js writes both, its own words for each, and the first `next dev` finds nothing to
change in what the first commit holds.

Where there is nothing to reach, the text this release carries is what the project keeps until the
first `upwind dev` corrects it. Under `--skip-install` there is no install to ask and nothing is
said, which is the flag doing what it says. After an install that left nothing this can read — a
Yarn Plug'n'Play project keeps its packages zipped, where a plain Node process cannot open them —
it says so before it finishes.

`upwind dev` asks the same question on the starts `next dev` would — every start from 16.5 — so a
project stays current as its Next.js moves, and a plain `next dev` then agrees with what is already
there instead of rewriting it.

`--no-agents-md` leaves it out — and the first `upwind dev` writes it, because that is what the
project's Next.js does about a missing block, and `next dev` would do it too. The switches that last
are Next.js's own: `agentRules: false` in `next.config.ts`, and `experimental.agentUpgrade: false`
for the upgrade block, which both commands obey.

## Options

`create-upwind --help` prints:

```
Create a Next.js app, set up to run, build and deploy with upwind.

Usage
  pnpm create upwind [directory] [options]

Examples
  pnpm create upwind                        # Ask for a name, then create it
  pnpm create upwind my-app                 # Create the app in my-app
  pnpm create upwind my-app --skip-install  # Install nothing

Options
  --skip-install             Write the app, and install nothing
  --[no-]git                 Create a Git repo with a first commit (default: on)
  --[no-]telemetry           Send anonymous usage data (default: on)

Package manager
  --use-npm                  Install with npm
  --use-pnpm                 Install with pnpm
  --use-yarn                 Install with Yarn
  --use-bun                  Install with Bun

Environment variables
  UPWIND_TELEMETRY_DISABLED  Set to 1 to send no usage data
  DO_NOT_TRACK               Set to 1 to send no usage data

Without a --use-* option, it installs with the package manager that started it.
Docs: https://upwind.surf/docs/reference/create-upwind
All options: create-upwind --help-all
```

`create-upwind --help-all` shows `--[no-]agents-md` too, and the options every run takes: `-v`,
`--version` prints create-upwind's version, and `--` ends the options, so everything after it is
the directory, even `--help`. Help is only printed: it sends no telemetry and writes nothing.

Given no directory it asks for one — once, because there is one template and nothing else to decide.
An empty answer or Ctrl-D takes `my-upwind-app`; Ctrl-C cancels, writes nothing and exits 1.
Asked from something that is not a terminal (a script, a CI job, `< /dev/null`) it takes
`my-upwind-app` rather than waiting for an answer that is not coming.

The install runs with the package manager this was started from — `pnpm create` installs with pnpm,
`npm create` with npm — as `npm_config_user_agent` reports it, unless a `--use-*` says otherwise.

The Git repository is started on `main` once the files are written, before the install, and its
first commit comes after the install, so the lockfile is in it. A repository it started is never
removed: if the install fails, the run exits 1, says the repository has no commit yet, and prints
the commands that finish it; if git cannot be run, or has no name and email to commit as, the app is
still created and the run says what to run. It makes no repository where the directory already has a
`.git` or is inside a repository, and never touches git's configuration, a remote or another
repository.

With pnpm it also writes a `pnpm-workspace.yaml` that lets esbuild run its install script and not
workerd, the answer this repository gives itself: pnpm 11 and later refuse to finish an install
while a dependency's script has not been allowed or refused. Inside an existing pnpm workspace it
writes none, since the workspace's own settings govern the install, and if that install fails it
says what to add there: `esbuild: true` and `workerd: false` as entries of the workspace's
existing `allowBuilds`, or under a new `allowBuilds:` where it has none — never a second one.
Outside a workspace, a pnpm install that fails says to answer each package pnpm names under
`allowBuilds`, true or false, and never to allow every one. A test keeps these entries in step with
every build script `upwind` and the adapter bring, as this repository answers them.

Like `upwind`, it reports anonymous usage data — the options it was given, how long the install
took, whether it succeeded — unless `--no-telemetry`, `UPWIND_TELEMETRY_DISABLED=1`,
`DO_NOT_TRACK=1` or `upwind telemetry disable` says not to.
[What is collected](https://github.com/arkorlab/upwind/blob/main/docs/telemetry.md).

## Licence

MIT or Apache-2.0, at your option.
