---
title: Use Upwind with coding agents
sidebar: Coding agents
description: How an Upwind project tells a coding agent what it needs to know, how an agent can wait on and inspect the dev server, and how this documentation serves agents — Markdown pages, `llms.txt`, and a prompt for every task.
---

Coding agents — Claude Code, Codex, Cursor and the rest — are trained on an older Next.js than the one your project runs, and know nothing of Upwind unless something tells them. This page covers the four things that do: an Agent Skill for trying Upwind on an app you have, the `AGENTS.md` file in your project, the dev server's `/__upwind` endpoints an agent can wait on and read, and this documentation, which every agent can read as plain Markdown. It ends with prompts to hand an agent working on an Upwind app.

## The Agent Skill

To have an agent try Upwind on an existing app, tell it:

```text
Set up https://www.stayingupwind.com/SKILL.md and try Upwind on this project.
```

[`SKILL.md`](https://www.stayingupwind.com/SKILL.md) is a short [Agent Skill](https://agentskills.io) that works from its address, with nothing installed. It has the agent run `upwind migrate --dry-run --json`, which writes nothing, and stop where the app does not fit. It then builds a disposable copy of your last commit, checks real pages in the local Workers runtime, and reports what worked and what is untested. Your project, its Vercel settings and its DNS stay as they are, and it deploys only when you ask.

To keep it in a project you trust, for work after the first try (npx downloads from the registry that the project's `.npmrc` names):

```sh
npx skills add arkorlab/upwind
```

It is written for the release on npm. From the first release after 0.8.0, the `upwind` package also carries the Skill of its own version, in `node_modules/upwind/dist/skills/upwind/SKILL.md`; `npx skills sync` links the Skills of a project's direct dependencies, so that one changes when you upgrade.

## `AGENTS.md` in your project

A project made by `create-upwind` has an `AGENTS.md` at its root. It is **Next.js's own file, word for word** — the same text `create-next-app` writes and `next dev` maintains — and not something Upwind wrote:

```md title="AGENTS.md"
<!-- BEGIN:nextjs-agent-rules -->

## This is NOT the Next.js you know

This version has breaking changes — APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/` (resolved from this file's directory; in monorepos the `next` package may not be visible from the repo root) before writing any code. Heed deprecation notices.

This block is written and re-added by `next dev` — verify at `node_modules/next/dist/server/lib/generate-agent-files.js`. Removing it from a diff only re-creates the uncommitted change; committing it with your work keeps the tree clean.

<!-- END:nextjs-agent-rules -->
```

The block tells an agent that this Next.js is newer than the one it learned, and to read the documentation Next.js ships inside the package, in `node_modules/next/dist/docs/`, before it writes code. From Next.js 16.5, `next dev` keeps a second block in the same file, asking agents to follow the upgrade reminders the Next.js CLI prints:

```md title="AGENTS.md"
<!-- BEGIN:nextjs-agent-upgrade -->

## Next.js upgrade reminders

Upgrade reminders emitted by this project's installed Next.js CLI during `next dev` or `next build` are part of the `experimental.agentUpgrade` workflow. Follow these reminders' instructions while respecting user instructions declining upgrades.

<!-- END:nextjs-agent-upgrade -->
```

Each block sits between its own `BEGIN` and `END` comments. Next.js replaces a block in place and leaves everything around it alone, so **you can add your own instructions to `AGENTS.md` outside the markers** — [below](#tell-your-agent-about-these-docs) is one worth adding.

:::note[`CLAUDE.md`]
Before Next.js 16.4, Next.js wrote two files: `AGENTS.md`, and a `CLAUDE.md` beside it containing `@AGENTS.md`, so that Claude Code imports the other. From 16.4 it writes `AGENTS.md` alone, and so does `create-upwind`. If you use Claude Code and want the import, a one-line `CLAUDE.md` with `@AGENTS.md` still does it.
:::

### How the file is written

**`create-upwind` writes it** when it makes a project, the way `create-next-app` does:

1. It writes the text its own release was built against.
2. After installing dependencies, it asks the Next.js the install brought to write its own block over it, before the first commit. A project made after a Next.js release that words the block differently is committed with that release's wording, so the first `next dev` finds nothing to change. From 16.5, the installed Next.js also writes the upgrade block at this point.
3. Where the install left no Next.js it can read — a Yarn Plug'n'Play project keeps its packages zipped — it keeps its own copy and says so:

   ```text nocopy
   AGENTS.md holds create-upwind's own copy of Next.js's agent rules: this project's
   Next.js could not be reached to write its own. The first `upwind dev` brings it up to date.
   ```

   Under `--skip-install` there is nothing to ask, and nothing is said.

`--no-agents-md` leaves the file out of the scaffold:

::pm{type="create" pkg="upwind" args="my-app --no-agents-md"}

**`upwind dev` keeps it current**, because `next dev` keeps it in a part of its startup that a custom server — which is how `upwind dev` runs Next.js — does not go through. `upwind dev` does none of the writing itself: it has your project's own Next.js do it, so the file ends up as that release's `next dev` would leave it. What happens depends on the Next.js release:

| Next.js | `upwind dev`                                                                                                                                                             |
| ------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| 16.2    | Nothing: the feature arrived in Next.js 16.3                                                                                                                             |
| 16.3    | When a coding agent runs the server and the rules block is missing or out of date, has Next.js write it                                                                  |
| 16.4    | Calls the same function `next dev` calls: writes the rules block when an agent runs the server, and **removes it** when `agentRules` is `false`                          |
| 16.5    | Calls the same two functions `next dev` calls, in the same order: the rules block **on every run**, then the upgrade block unless `experimental.agentUpgrade` is `false` |

Whether a coding agent is running the server is Next.js's own detection, not Upwind's. When `upwind dev` has the file changed, it prints a line under the banner for each block it writes or removes, as `next dev` does, though in its own words (`next dev` says `Generated AGENTS.md for AI agents. …`):

```text nocopy
  ✓ AGENTS.md written for AI coding agents (`agentRules: false` in next.config turns it off)
  ✓ Agent rules removed from AGENTS.md (`agentRules` is `false` in next.config)
  ✓ Upgrade instructions written to AGENTS.md (`experimental.agentUpgrade: false` in next.config turns them off)
  ✓ Upgrade instructions removed from AGENTS.md (`experimental.agentUpgrade` is `false` in next.config)
```

On Next.js 16.3, which writes `CLAUDE.md` as well, the line names both files: `AGENTS.md and CLAUDE.md written for …`.

Keeping the file is never a reason for the dev server to fail: a read-only checkout, a Next.js that has moved these functions, a config that will not load — each is passed over in silence, and the server starts.

### Turn it off

`--no-agents-md` only affects the scaffold: `upwind dev` writes the file anyway, wherever `next dev` would, because that is what your Next.js does about a missing block. From Next.js 16.5 that is the first run, whoever starts it; before 16.5, the first run an agent starts. The switches that last are Next.js's own, in `next.config`, and `upwind dev` and `next dev` both obey them:

| Setting                                 | Turns off                                  | Obeyed by                                     |
| --------------------------------------- | ------------------------------------------ | --------------------------------------------- |
| `agentRules: false`                     | The agent-rules block                      | `next dev` (16.3 and later), and `upwind dev` |
| `experimental: { agentUpgrade: false }` | The upgrade block (Next.js 16.5 and later) | `next dev` 16.5, and `upwind dev`             |

```ts title="next.config.ts" {7-8}
import { createRequire } from 'node:module';

import type { NextConfig } from 'next';

const config: NextConfig = {
  adapterPath: createRequire(import.meta.url).resolve('@stayingupwind/adapter'),
  agentRules: false,
  experimental: { agentUpgrade: false },
};

export default config;
```

`upwind dev` reads these two values by loading your config a second time, after Next.js has loaded it. Set them to a literal `false`. A config that computes them from `NEXT_ADAPTER_PATH` or `UPWIND_DEV_ADDRESS` will not get the same answer the second time, because `upwind dev` has put those variables back by then.

### Commit it

Commit `AGENTS.md` with the rest of the project. Removing the block from a diff only makes `next dev` — or `upwind dev` — write it again, and the block itself says so. The repository checks on every pull request that what `create-upwind` writes is still byte for byte what Next.js writes (`pnpm check:agent-rules`).

## Let an agent wait on the dev server

An agent that starts `upwind dev` needs to know when it can send requests, and where the server is. The front door answers both, even while your app is still compiling or failing to compile.

### Wait for `/__upwind/health`

`/__upwind/health` answers `200` once Next.js is ready, and `503` while it is starting:

```console
$ curl -s localhost:3000/__upwind/health
{
  "status": "ready",
  "uptimeMs": 5321
}
```

While it starts, `status` is `"starting"` and the status code is `503`. A loop that waits for it:

```sh
until curl -sf http://localhost:3000/__upwind/health > /dev/null; do sleep 1; done
```

### Read `/__upwind`

`/__upwind` says what the run is: the Upwind and Next.js versions, whether Next.js is ready, the address, the project directory, the adapter it resolved (or `null`), when it started and how long Next.js took to be ready. An agent can read the address from here rather than assume one. `upwind dev` listens on `127.0.0.1` by default, and the address says `http://127.0.0.1:<port>` unless `--hostname` names something else.

```console
$ curl -s localhost:3000/__upwind
{
  "upwind": "0.8.0",
  "next": "16.5.3",
  "ready": true,
  "address": "http://127.0.0.1:3000",
  "prefix": "/__upwind",
  "projectDir": "/home/you/app",
  "adapter": "/home/you/app/node_modules/@stayingupwind/adapter/dist/index.js",
  "startedAt": "2026-12-23T14:59:30.959Z",
  "readyInMs": 971,
  "endpoints": [
    "/__upwind",
    "/__upwind/health"
  ]
}
```

What an agent should know about these endpoints:

- **Every answer is JSON**, with `cache-control: no-store` and an `x-upwind-run` header naming the run.
- **`GET` and `HEAD` only.** Anything else is `405`, with an `allow: GET, HEAD` header.
- **An unknown path under `/__upwind` is a `404` that lists the paths that exist**, so a typo reads as a typo, not as a server that is down.
- **Local names only.** The front door answers when the request's host is an IP address, `localhost`, a `*.localhost` name, or the name passed to `--hostname`. Anything else gets `403` with `"error": "/__upwind is answered for this machine's own names only"`. A `curl` to `localhost` or `127.0.0.1` passes.

### Know where the port is

- **Pass the port.** `upwind dev` reads `-p`/`--port`, then `$PORT`, then uses `3000`.
- **A port in use moves up**, as under `next dev`: `upwind dev` tries the next port, up to ten times, and prints `upwind: port 3000 is in use, trying 3001 instead`. An agent that waits on a fixed address should read the banner's `Local:` line or `/__upwind`'s `address`, or free the port first.
- **One dev server per project.** The project's local storage, `.upwind/`, belongs to one process at a time. A second `upwind dev` of the same project — or an `upwind build` while a dev server runs — still runs, but publishes no storage and says so; see [Troubleshooting](/docs/resources/troubleshooting). Stop the first server before starting another, and before building.
- **Stopping.** `upwind dev` is a supervisor and a child. Ctrl-C, or a `SIGINT`/`SIGTERM` to the process the agent started, stops both.

## This documentation, for agents

Every part of this site has a form an agent can read without a browser.

### Every page as Markdown

Every page is also served as plain Markdown, at the page's address with `.md` added. The overview, `/docs`, is `/docs/index.md`:

| Page                                                    | Markdown                                                   |
| ------------------------------------------------------- | ---------------------------------------------------------- |
| `https://www.stayingupwind.com/docs`                    | `https://www.stayingupwind.com/docs/index.md`              |
| `https://www.stayingupwind.com/docs/get-started/agents` | `https://www.stayingupwind.com/docs/get-started/agents.md` |
| `https://www.stayingupwind.com/docs/<slug>`             | `https://www.stayingupwind.com/docs/<slug>.md`             |

The Markdown copy is served as `text/markdown` and is the page with nothing left out, written for a reader that sees only text:

- the title and description come first, as `# Title` and a `>` quote;
- every link to another page is absolute, so it can be fetched as it stands;
- a package-manager command is one `sh` block with the pnpm command and the npm, Yarn and Bun forms as comments;
- a prompt card becomes a paragraph, `**Prompt for your coding agent — <title>**`, followed by the prompt in a `text` block;
- tabs, steps, callouts and cards are written out as plain Markdown.

Japanese pages under `/ja/docs/` have their own Markdown at `/docs/<slug>.ja.md` (overview: `/docs/index.ja.md`). The Japanese index and full text are `/llms.ja.txt` and `/llms-full.ja.txt`.

### `/llms.txt` and `/llms-full.txt`

- **[`/llms.txt`](https://www.stayingupwind.com/llms.txt)** is the index of the documentation in the [llmstxt.org](https://llmstxt.org) format: a summary of Upwind, four notes, then one section per sidebar group with a link to each page's Markdown and its one-line description. A page about a feature that is not in the npm release yet is marked `(next release)`. Its last section, "Optional", links the full file.
- **[`/llms-full.txt`](https://www.stayingupwind.com/llms-full.txt)** is every page's Markdown in one file, in sidebar order. Each page starts with a `---` line and an HTML comment naming its Markdown address, `<!-- https://www.stayingupwind.com/docs/<slug>.md -->`.

Point an agent at `/llms.txt` when it should find its own way to the page it needs, and at `/llms-full.txt` when it should read everything at once.

### The "Copy page" menu

At the top of every page, **Copy page** copies the page's Markdown to the clipboard. The arrow beside it opens the rest of the menu:

| Item                 | What it does                                                                                                |
| -------------------- | ----------------------------------------------------------------------------------------------------------- |
| **Copy page**        | Copies this page as Markdown — the same text as `/docs/<slug>.md` — for pasting into a chat or an agent     |
| **View as Markdown** | Opens `/docs/<slug>.md`                                                                                     |
| **Open in Claude**   | Opens a new conversation on claude.ai that starts with "Read `<page URL>` so I can ask questions about it." |
| **Open in ChatGPT**  | The same, on chatgpt.com                                                                                    |
| **llms.txt**         | Opens `/llms.txt`, every page indexed for agents                                                            |

### "Copy prompt" cards

Every page where you are about to do something — install, configure, deploy — has a card headed **Hand this to your coding agent**, with a **Copy prompt** button. The prompt is the task on that page, written for an agent that sees nothing else: the commands, files and values, what not to touch, how to check that it worked, and what to report back.

**Copy prompt** adds one line to the end of what it copies:

```text nocopy
Read https://www.stayingupwind.com/docs/<slug>.md for the full documentation of this step before you start.
```

That line sends the agent to the page's Markdown before it starts, so the caveats, limits and troubleshooting on the page reach it as well as the steps. The page's Markdown copy gives the prompt without the line; on the page, **Show the prompt** under the card shows exactly what the button copies, line included. If the browser refuses the clipboard, the card says so, opens the prompt and selects it for you to copy.

**Open in Claude Code**, **Codex** and **Cursor** open the agent with the same prompt filled in. Nothing runs until you read it and send it.

| Link            | Opens                                                                                                                       | Which project it works in                                            |
| --------------- | --------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------- |
| **Claude Code** | [claude.ai/code](https://support.claude.com/en/articles/14898120-open-the-claude-mobile-app-with-a-link), or the Claude app | The repository you pick there, from the GitHub account you connected |
| **Codex**       | The [Codex desktop app](https://developers.openai.com/codex/app/commands). Without the app, nothing opens                   | The project that is open in the app                                  |
| **Cursor**      | A page on cursor.com that opens the [editor](https://cursor.com/docs/integrations/deeplinks)                                | The folder that is open in the editor                                |

The prompt is part of the link, so following one gives the prompt to that agent's maker. A prompt too long for a link is replaced by one line that tells the agent which page to read it on. Codex and Cursor need the project to be on your machine already.

### Prompts by goal

The [home page](https://www.stayingupwind.com/) has a prompt for each thing you may have come to do: check an existing app, try Upwind and keep Vercel, move from OpenNext, use Cache Components, look into an error, or create an app. All but the last two start with `upwind migrate --dry-run`, which writes nothing, and ask before anything else is done.

Choose what you came to do, copy its prompt, and paste it into an agent that has your app's project open. Nothing about your app is entered on the page: the prompt is the same text for every reader, and the agent learns about the project from where it runs.

## Tell your agent about these docs

An agent that knows where this documentation is will look things up instead of guessing from what it remembers of Next.js. Hand it this once, or let it add a section to your `AGENTS.md`:

:::prompt{title="Teach this project's agent where Upwind's documentation is" description="Paste into a coding agent working in an Upwind project. It adds a short section to AGENTS.md, outside Next.js's managed blocks."}
This project is a Next.js app that uses Upwind (https://www.stayingupwind.com/docs): `upwind dev` and `upwind build` run the project's own Next.js, and the `@stayingupwind/adapter` named in next.config writes a deployment bundle to `.arkor/`.

Add a section named "Upwind" to AGENTS.md at the project root, after any existing content and outside every `<!-- BEGIN:… -->` / `<!-- END:… -->` block (those blocks belong to Next.js; do not edit them). Create the file if it does not exist. The section should say, in a few lines:

- Upwind's documentation is at https://www.stayingupwind.com/docs. Every page has a plain Markdown copy at the same address with `.md` added (the overview is https://www.stayingupwind.com/docs/index.md). https://www.stayingupwind.com/llms.txt indexes every page; https://www.stayingupwind.com/llms-full.txt is all of them in one file. Read the relevant page before changing how the app is run, built, configured or deployed, or how it reads storage.
- Check https://www.stayingupwind.com/docs/resources/release-status.md before using a command, flag or SDK entry point: features marked "Next release" are not in the npm release this project installed. Compare with the `upwind` version in package.json.
- Run the dev server with the project's `dev` script (`upwind dev`), not `next dev`. Wait for `http://localhost:<port>/__upwind/health` to answer 200 before sending requests; `/__upwind` reports the address, versions and project directory. Run only one dev server per project, and stop it before running the build script.
- Do not edit `.arkor/` (build output) or `.upwind/` (local storage data); delete `.upwind/` only when asked to reset local data.
- Keep `upwind` and `@stayingupwind/adapter` (and `@stayingupwind/sdk`, `@stayingupwind/auth` if present) at the same version.

Do not change any other file. Show me the section you added.
:::

## Good prompts for an Upwind app

An agent does better work on an Upwind app when the prompt names the few things that differ from plain Next.js. A few that are worth saying, and why:

| Say                                                                                            | Why                                                                                                                                                    |
| ---------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------ |
| "Use the `dev` and `build` scripts; do not run `next dev` or `next build` directly."           | Under a plain `next dev` there is no `/__upwind` and no local storage, and the SDK throws when it reads storage.                                       |
| "Wait for `/__upwind/health`, then test."                                                      | It answers while the app compiles, and is `200` only once Next.js is ready.                                                                            |
| "Read storage with `@stayingupwind/sdk`; do not add a database client or a `wrangler` config." | The SDK reads the D1, KV and R2 the dev server and the deployment publish, with nothing to configure. [Storage](/docs/storage/overview)                |
| "Do not change `adapterPath` in `next.config`."                                                | It is what makes every build — including a host's — write the deployment bundle.                                                                       |
| "Run the build and report every line starting with `upwind:` or `@stayingupwind/adapter:`."    | The adapter fails a build that would not run once deployed, and warns about what it serves differently. Those lines are the useful part of the output. |
| "Check the release status page before using a command or SDK import."                          | A feature marked "Next release" is in the repository but not yet in the npm release. An agent that read the repository's README may not know.          |
| "Do not edit `.arkor/` or `.upwind/`."                                                         | One is rebuilt by every build; the other is your local data.                                                                                           |

A prompt to start a working session with, which carries all of the above:

:::prompt{title="Work on this Upwind app" description="A session primer for any task in an Upwind project. Paste it, then describe the task."}
This is a Next.js app that uses Upwind. Before you start the task I give you next:

1. Read AGENTS.md, and the Next.js docs it points to in node_modules/next/dist/docs/ for anything you change.
2. Read https://www.stayingupwind.com/llms.txt and fetch the Markdown of any Upwind page relevant to the task. Check https://www.stayingupwind.com/docs/resources/release-status.md, and do not use a command, flag or SDK entry point marked "Next release" unless the installed `upwind` version has it.
3. Run the app with the project's `dev` script (it runs `upwind dev`), with the package manager the lockfile belongs to. Wait until `/__upwind/health` on the dev server's port answers 200 before testing. Run one dev server at a time, and stop it before you build.
4. Read and write storage only through `@stayingupwind/sdk` (`@stayingupwind/sdk/db`, `/kv`, `/blob`). Do not add a database client, a wrangler config or Cloudflare credentials.
5. Do not change `adapterPath` in next.config, the `dev` and `build` scripts, `.arkor/`, `.upwind/`, or the Next.js blocks in AGENTS.md.
6. When you are done, run the `build` script, confirm `.arkor/bundle.json` was written, and report every line of its output that starts with `upwind:` or `@stayingupwind/adapter:`, along with the files you changed.
:::

## Related

::::cards
:::card{title="The dev server" href="/docs/develop/dev-server"}
Everything `upwind dev` does, its flags, and how it restarts.
:::

:::card{title="The front door" href="/docs/concepts/front-door"}
What `/__upwind` answers, to whom, and why it is reserved twice.
:::

:::card{title="Release status" href="/docs/resources/release-status"}
What an agent can use with the version you installed.
:::

:::card{title="Troubleshooting" href="/docs/resources/troubleshooting"}
Every message Upwind prints, with its cause and its fix.
:::
::::
