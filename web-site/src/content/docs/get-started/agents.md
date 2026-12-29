---
title: Use Upwind with coding agents
sidebar: Coding agents
description: Have a coding agent try Upwind on your app with one line, and give it what it needs to work on one — this documentation as Markdown and `llms.txt`, a prompt for every task, JSON output, and a dev server it can wait on.
---

Upwind is made for coding agents as much as for people. One line has Claude Code, Codex, Cursor or another agent try Upwind on your app and tell you what it found. The commands an agent needs print JSON, the dev server says when it is ready, every page of this documentation is also plain Markdown, and every page where you do something has a prompt to copy.

## The Agent Skill

To have an agent try Upwind on an existing app, tell it:

```text
Set up https://upwind.surf/SKILL.md and try Upwind on this project.
```

[`SKILL.md`](https://upwind.surf/SKILL.md) is a short [Agent Skill](https://agentskills.io) that works from its address, with nothing installed. It has the agent run [`upwind try`](/docs/reference/cli#upwind-try), which builds a temporary copy of your last commit, asks real pages of it in the local Workers runtime and deletes it, then report which pages answered and what, if anything, has to change. If you only ask whether the app fits, it runs `upwind migrate --dry-run --json`, which reads the app and builds nothing. Your project, its Vercel settings and its DNS stay as they are, and it deploys only when you ask.

To keep it in your project, for work after the first try:

```sh
npx skills add arkorlab/upwind
```

The `upwind` package also carries the Skill of its own version, in `node_modules/upwind/dist/skills/upwind/SKILL.md`. `npx skills sync` links the Skills of a project's direct dependencies, so yours changes when you upgrade.

## This documentation, for agents

Every part of this site has a form an agent can read without a browser.

### Every page as Markdown

Every page is also served as plain Markdown, at the page's address with `.md` added. The overview, `/docs`, is `/docs/index.md`:

| Page                                          | Markdown                                         |
| --------------------------------------------- | ------------------------------------------------ |
| `https://upwind.surf/docs`                    | `https://upwind.surf/docs/index.md`              |
| `https://upwind.surf/docs/get-started/agents` | `https://upwind.surf/docs/get-started/agents.md` |
| `https://upwind.surf/docs/<slug>`             | `https://upwind.surf/docs/<slug>.md`             |

The Markdown copy is served as `text/markdown` and is the page with nothing left out, written for a reader that sees only text:

- the title and description come first, as `# Title` and a `>` quote;
- every link to another page is absolute, so it can be fetched as it stands;
- a package-manager command is one `sh` block with the pnpm command and the npm, Yarn and Bun forms as comments;
- a prompt card becomes a paragraph, `**Prompt for your coding agent — <title>**`, followed by the prompt in a `text` block;
- tabs, steps, callouts and cards are written out as plain Markdown.

Japanese pages under `/ja/docs/` have their own Markdown at `/docs/<slug>.ja.md` (overview: `/docs/index.ja.md`). The Japanese index and full text are `/llms.ja.txt` and `/llms-full.ja.txt`.

### `/llms.txt` and `/llms-full.txt`

- **[`/llms.txt`](https://upwind.surf/llms.txt)** is the index of the documentation in the [llmstxt.org](https://llmstxt.org) format: what Upwind is, why to choose it and what it needs, then one section per sidebar group with a link to each page's Markdown and its one-line description.
- **[`/llms-full.txt`](https://upwind.surf/llms-full.txt)** is every page's Markdown in one file, in sidebar order. Each page starts with a `---` line and an HTML comment naming its Markdown address, `<!-- https://upwind.surf/docs/<slug>.md -->`.

Point an agent at `/llms.txt`: from there it finds the page it needs. `/llms-full.txt` is well over 1 MB, for a tool that indexes the whole documentation.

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

Each prompt names the Markdown page once. If the instructions do not already give its address, the prompt ends with this line.

```text nocopy
If you do not already have the full guide, read https://upwind.surf/docs/<slug>.md before you start.
```

The prompt in the Markdown, the text under **Show the prompt** and what **Copy prompt** copies are the same. If the browser refuses the clipboard, the card says so, opens the prompt and selects it for you to copy.

**Open in Claude Code**, **Codex** and **Cursor** open the agent with the same prompt filled in. Nothing runs until you read it and send it.

| Link            | Opens                                                                                                                       | Which project it works in                                            |
| --------------- | --------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------- |
| **Claude Code** | [claude.ai/code](https://support.claude.com/en/articles/14898120-open-the-claude-mobile-app-with-a-link), or the Claude app | The repository you pick there, from the GitHub account you connected |
| **Codex**       | The [Codex desktop app](https://developers.openai.com/codex/app/commands). Without the app, nothing opens                   | The project that is open in the app                                  |
| **Cursor**      | A page on cursor.com that opens the [editor](https://cursor.com/docs/integrations/deeplinks)                                | The folder that is open in the editor                                |

A prompt too long for a link is replaced by one line that tells the agent which page to read it on. Codex and Cursor need the project to be on your machine already.

### Prompts by goal

The [home page](https://upwind.surf/) has a prompt for each thing you may have come to do: try Upwind on your app, check it without building, keep Vercel, move from OpenNext, use Cache Components, look into an error, or create an app. None of them changes your project before you agree.

Choose what you came to do, copy its prompt, and paste it into an agent that has your app's project open. Nothing about your app is entered on the page: the prompt is the same text for every reader, and the agent learns about the project from where it runs.

## Tell your agent about these docs

An agent that knows where this documentation is will look things up instead of guessing from what it remembers of Next.js. Hand it this once, or let it add a section to your `AGENTS.md`:

:::prompt{title="Teach this project's agent where Upwind's documentation is" description="Paste into a coding agent working in an Upwind project. It adds a short section to AGENTS.md, outside Next.js's managed blocks."}
This project is a Next.js app that uses Upwind (https://upwind.surf/docs): `upwind dev` and `upwind build` run the project's own Next.js, and the `@stayingupwind/adapter` named in next.config writes a deployment bundle to `.arkor/`.

Add a section named "Upwind" to AGENTS.md at the project root, after any existing content and outside every `<!-- BEGIN:… -->` / `<!-- END:… -->` block (those blocks belong to Next.js; do not edit them). Create the file if it does not exist. The section should say, in a few lines:

- Upwind's documentation is at https://upwind.surf/docs. Every page has a plain Markdown copy at the same address with `.md` added (the overview is https://upwind.surf/docs/index.md). https://upwind.surf/llms.txt indexes every page; https://upwind.surf/llms-full.txt is all of them in one file. Read the relevant page before changing how the app is run, built, configured or deployed, or how it reads storage.
- The documentation describes the newest release on npm. Compare its version, on https://upwind.surf/docs/resources/release-status.md, with the `upwind` version in package.json.
- Run the dev server with the project's `dev` script (`upwind dev`), not `next dev`. Wait for `http://localhost:<port>/__upwind/health` to answer 200 before sending requests; `/__upwind` reports the address, versions and project directory. Run only one dev server per project, and stop it before running the build script.
- Do not edit `.arkor/` (build output) or `.upwind/` (local storage data); delete `.upwind/` only when asked to reset local data.
- Keep `upwind` and `@stayingupwind/adapter` (and `@stayingupwind/sdk`, `@stayingupwind/auth` if present) at the same version.

Do not change any other file. Show me the section you added.
:::

## Good prompts for an Upwind app

An agent does better work on an Upwind app when the prompt names the few things that differ from plain Next.js. A few that are worth saying, and why:

| Say                                                                                         | Why                                                                                                                                                    |
| ------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------ |
| "Use the `dev` and `build` scripts; do not run `next dev` or `next build` directly."        | Under a plain `next dev` there is no `/__upwind` and no local storage, and the SDK throws when it reads storage.                                       |
| "Wait for `/__upwind/health`, then test."                                                   | It answers while the app compiles, and is `200` only once Next.js is ready.                                                                            |
| "Read D1, KV and R2 with `@stayingupwind/sdk`; do not add a `wrangler` config."             | The SDK reads what the dev server and the deployment publish, with nothing to configure. [Storage](/docs/storage/overview)                             |
| "Do not change `adapterPath` in `next.config`."                                             | It is what makes every build — including a host's — write the deployment bundle.                                                                       |
| "Run the build and report every line starting with `upwind:` or `@stayingupwind/adapter:`." | The adapter fails a build that would not run once deployed, and warns about what it serves differently. Those lines are the useful part of the output. |
| "Do not edit `.arkor/` or `.upwind/`."                                                      | One is rebuilt by every build; the other is your local data.                                                                                           |

A prompt to start a working session with, which carries all of the above:

:::prompt{title="Work on this Upwind app" description="A session primer for any task in an Upwind project. Paste it, then describe the task."}
This is a Next.js app that uses Upwind. Before you start the task I give you next:

1. Read AGENTS.md, and the Next.js docs it points to in node_modules/next/dist/docs/ for anything you change.
2. Read https://upwind.surf/llms.txt and fetch the Markdown of any Upwind page relevant to the task. It describes the newest release on npm: where the installed `upwind` is older, check `upwind <command> --help` too.
3. Run the app with the project's `dev` script (it runs `upwind dev`), with the package manager the lockfile belongs to. Wait until `/__upwind/health` on the dev server's port answers 200 before testing. Run one dev server at a time, and stop it before you build.
4. Read and write D1, KV and R2 through `@stayingupwind/sdk` (`@stayingupwind/sdk/db`, `/kv`, `/blob`), with no wrangler config or Cloudflare credentials. A database the app already has, such as PostgreSQL, keeps its own driver.
5. Do not change `adapterPath` in next.config, the `dev` and `build` scripts, `.arkor/`, `.upwind/`, or the Next.js blocks in AGENTS.md.
6. When you are done, run the `build` script, confirm `.arkor/bundle.json` was written, and report every line of its output that starts with `upwind:` or `@stayingupwind/adapter:`, along with the files you changed.
:::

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
  "upwind": "0.10.0",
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

## Run several agents at once

Two agents in one directory edit each other's files, and share one `.next` and one local database. Give each a Git worktree of its own, a second directory of the same repository:

```sh
git worktree add ../my-app-login -b fix-login
```

Install the packages there, as in any new checkout. Then:

- **What Git does not track is not there.** That is `.env.local`, most of all. Copy the values that development needs, and none of production's.
- **Local storage is the agent's own, and starts empty.** `.upwind/` is in the worktree, so no agent reads or breaks another's data. [Create your tables](/docs/storage/database#create-your-tables) in each.
- **The second dev server takes the next port**, as [above](#know-where-the-port-is). Have each agent read the address, and not assume `3000`.
- **The first build can start from yours.** With one line of `next.config`, a new worktree [takes what another checkout compiled](/docs/develop/build-performance#start-a-new-worktree-from-another-checkout), instead of compiling the whole application again.
- **Builds at the same time each take their memory.** [What four at once were measured to hold](/docs/develop/build-performance#several-changes) says how much to plan for. What yours takes is in [the last line of every build](/docs/develop/build-performance#see-what-a-build-took) :badge[Next release]{tone="next"}.

When the branch is pushed, `git worktree remove ../my-app-login` deletes the directory, with its builds and its local data.

:::prompt{title="Set this project up for several agents at once" description="Paste into a coding agent in your Upwind project. It has new worktrees start from what another checkout compiled, writes the rules down for the agents that come after it, and tries one."}
Set this Upwind project up so that several coding agents can work on it at once, each in a Git worktree of its own. Follow https://upwind.surf/docs/get-started/agents#run-several-agents-at-once.

1. Check that `.gitignore` has `.next`, `.arkor`, `.upwind` and `.env*.local`, and add what is missing.
2. Ask me whether any checkout of this repository on this machine holds code we do not trust, such as a pull request from somebody we do not know. If none does, and the project's Next.js is 16.3 or newer, add `turbopackSeedCacheFromWorktree: true` to `experimental` in `next.config`, beside what is there. Change nothing else in that file.
3. Add a section named "Worktrees" to AGENTS.md, outside every `<!-- BEGIN:… -->` / `<!-- END:… -->` block. It says: work in a worktree of your own (`git worktree add ../<project>-<branch> -b <branch>`); install the packages there with this project's package manager; copy the development values of `.env.local` and never a production secret; read the dev server's address from its output or from `/__upwind`; run one build at a time in a worktree; remove the worktree when its branch is pushed.
4. Try it: run the `build` script here, make a worktree, install there, run the `build` script there, and compare how long the two took. Then remove that worktree and its branch.

Do not commit, and do not change application code. Report the files you changed, and the times of the two builds.
:::

## `AGENTS.md` in your project

A project made by `create-upwind` starts with the `AGENTS.md` that `create-next-app` writes, word for word. It tells an agent that this Next.js is newer than the one it learned, and to read the guides in `node_modules/next/dist/docs/` before it writes code. From Next.js 16.5, a second block asks it to follow the upgrade reminders the Next.js CLI prints.

`upwind dev` keeps the file current as `next dev` does, by having your project's own Next.js write it, so an app you add Upwind to gets one too. On Next.js 16.5 it looks at every start; on 16.3 and 16.4, when a coding agent starts the server. Commit the file with the rest of the project.

Next.js owns what is between its `BEGIN` and `END` comments, and leaves the rest of the file alone. **Add your own instructions outside them**, such as [where this documentation is](#tell-your-agent-about-these-docs).

### Turn it off

Two settings in `next.config` turn the blocks off, for `upwind dev` and `next dev` alike: `agentRules` for the rules, and `experimental.agentUpgrade` for the upgrade reminders. Set them to a literal `false`:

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

`create-upwind --no-agents-md` leaves the file out of a new project. The first `upwind dev` still adds it, unless the two settings say no.

## Related

::::cards
:::card{title="The dev server" href="/docs/develop/dev-server"}
Everything `upwind dev` does, its flags, and how it restarts.
:::

:::card{title="The front door" href="/docs/concepts/front-door"}
What `/__upwind` answers, to whom, and why it is reserved twice.
:::

:::card{title="Build performance" href="/docs/develop/build-performance"}
What an agent's repeated builds reuse, and how CI keeps it.
:::

:::card{title="Release status" href="/docs/resources/release-status"}
What an agent can use with the version you installed.
:::

:::card{title="Troubleshooting" href="/docs/resources/troubleshooting"}
Every message Upwind prints, with its cause and its fix.
:::
::::
