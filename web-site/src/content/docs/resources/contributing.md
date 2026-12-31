---
title: Contributing
description: How to help Upwind — report a bug or a security issue, set up the repository, run the checks CI runs, send a pull request, and write or fix a page of this documentation.
---

Upwind is developed in the open at [github.com/arkorlab/upwind](https://github.com/arkorlab/upwind), and issues, questions and pull requests are all welcome — a typo fix as much as a feature. This page is the short version of [`CONTRIBUTING.md`](https://github.com/arkorlab/upwind/blob/main/CONTRIBUTING.md), with what you need to set up, check and send a change, and how to work on these docs.

## Ways to help

| Time             | What helps most                                                                                                                                                                                                                                                                                 |
| ---------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **5 minutes**    | Read [what the adapter reads](https://github.com/arkorlab/upwind/blob/main/packages/adapter/README.md) from Next.js, and [open an issue](https://github.com/arkorlab/upwind/issues/new) about anything wrong, missing, or true of your app and not of the document. Or fix a page of these docs |
| **An afternoon** | Pick up a [`good first issue`](https://github.com/arkorlab/upwind/labels/good%20first%20issue), or send a small pull request — a clearer error message, a comment that names the failure it exists for, a doc fix                                                                               |
| **Ongoing**      | Tell the project what your Next.js app does that Upwind does not serve. A build it has never seen is the most useful thing you have                                                                                                                                                             |

## Report a bug

[Open an issue on GitHub](https://github.com/arkorlab/upwind/issues/new). What makes a report easy to act on:

- your Upwind version (`upwind --version`) and your Next.js version;
- the relevant `next.config`;
- the command, its complete output, and what was served instead of what you expected.

A one-line "this is broken" still beats not reporting it. If a bug cannot be reproduced, the maintainers ask on the issue — most stalled bugs are waiting on context only the reporter has. [Troubleshooting](/docs/resources/troubleshooting) may already explain the message you see.

## Report a security issue

**Do not open a public issue.** Report it privately, as [`SECURITY.md`](https://github.com/arkorlab/upwind/blob/main/SECURITY.md) describes.

## Before you begin

To work on the code you need:

| Requirement    | Why                                                                                                                                                                                                       |
| -------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Node.js 26** | The repository names `26.15.1` (an LTS release). Development and ordinary CI run on it, while the published packages and generated apps keep supporting Node.js 24                                        |
| **pnpm 12**    | You do not install it yourself: the root `package.json`'s `packageManager` names the exact version, and Corepack fetches it. On Node.js 26, Corepack is installed separately and enabled once per machine |
| **Git**        | To clone and to send a pull request                                                                                                                                                                       |

Some checks need more: `pnpm check:matrix` downloads every Next.js version it builds with, the Rust and Go fixtures need their toolchains, and `pnpm lint` takes more than ten minutes and up to 8 GB of memory. None is in your way on an ordinary change.

:::prompt{title="Set up the Upwind repository and run its checks" description="An agent clones Upwind, installs it with the right toolchain, and runs the checks CI runs, reporting what passed."}
Set up a development checkout of Upwind (https://github.com/arkorlab/upwind) and run the checks its CI runs.

1. Check `node --version`. The repository uses Node.js 26 (it names 26.15.1). If this machine has an older major version, stop and tell me instead of installing Node.js.
2. If `pnpm` is not available, run `npm install -g corepack@latest` and then `corepack enable`. Do not install pnpm any other way: the repository's `packageManager` field names the exact version Corepack fetches.
3. Clone https://github.com/arkorlab/upwind.git (unless I point you to an existing checkout), `cd` into it, and run `pnpm install`.
4. Run, in this order, stopping at the first failure: `pnpm build`, `pnpm typecheck`, `pnpm lint:fast --type-aware`, `pnpm lint`, `pnpm format`, `pnpm knip`, `pnpm oxlint-config:check`, `pnpm check:patches`, `pnpm check:deploy-tests`, `pnpm check:durable-objects`, `pnpm check:cloudflare-workflows`, `pnpm check:workflow-world`, `pnpm check:ai`, `pnpm check:agent-rules`, `pnpm check:vocabulary`, then `pnpm test`.

Do not change any file, commit, or push. Do not run `pnpm check:matrix`, `pnpm test:deploy`, or any release or publish command. Report the Node.js and pnpm versions, and for each command whether it passed, with the end of its output if it failed.
:::

## Set up the repository

```sh
npm install -g corepack@latest
corepack enable          # once per machine; `pnpm` does not exist until this runs
git clone https://github.com/arkorlab/upwind.git
cd upwind
pnpm install
```

Then build every package once. Most other commands need the `dist` directories `pnpm build` writes:

```sh
pnpm build
```

### What is where

| Path                                                     | What it holds                                                                                                                 |
| -------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------- |
| `packages/core/`                                         | `@stayingupwind/core`: the bundle contract, the cache's terms, request classification, the protocol between a host and an app |
| `packages/adapter/`                                      | `@stayingupwind/adapter`: runs inside `next build`, writes the bundle, builds the Functions                                   |
| `packages/runtime/`                                      | `@stayingupwind/runtime`: what a deployment's Function runs                                                                   |
| `packages/sdk/`                                          | `@stayingupwind/sdk`: how an app reads its storage                                                                            |
| `packages/auth/`                                         | `@stayingupwind/auth`: Better Auth with nothing to configure                                                                  |
| `packages/upwind/`                                       | `upwind`, the CLI                                                                                                             |
| `packages/create-upwind/`                                | `create-upwind`, and the app it writes                                                                                        |
| `packages/telemetry/`                                    | The anonymous usage data both commands send. Private: bundled into each, never published on its own                           |
| `packages/host/`, `deploy/`, `cache/`, `edge/`, `local/` | The edge, the runtime cache, deploying, and serving a build on one machine. Private: not published to npm yet                 |
| `fixtures/`                                              | Apps built against every supported Next.js, one per feature — see [Examples](/docs/resources/examples#fixtures)               |
| `examples/`                                              | Apps written to be read and run                                                                                               |
| `web-site/`                                              | [upwind.surf](https://upwind.surf), including these docs                                                                      |
| `tools/`                                                 | The Next.js matrix, the deploy tests, the vocabulary check, the benchmark, and scripts CI runs                                |
| `docs/`                                                  | Notes that belong to no one package, such as [Node.js 26](#nodejs-26)                                                         |

`fixtures/`, `examples/` and `web-site/` are deliberately outside the pnpm workspace. The fixtures must be buildable with Next.js versions other than the workspace's one; the site depends on the **published** packages, so that what serves upwind.surf is a release. Each has its own install.

## Run the checks

These are the commands CI's `check` requires, run in this order on your machine. CI spreads them over jobs that run side by side — `build` first in each job that needs it — and runs `pnpm test` as a job of its own beside them:

| Command                           | What it checks                                                                        |
| --------------------------------- | ------------------------------------------------------------------------------------- |
| `pnpm build`                      | Bundles every `dist` a release ships, in dependency order                             |
| `pnpm typecheck`                  | `tsc` across every package, then the root config                                      |
| `pnpm lint:fast --type-aware`     | oxlint, across every package in seconds: a subset of the ESLint rules                 |
| `pnpm lint`                       | ESLint, type-aware, across every package                                              |
| `pnpm format`                     | `oxfmt --check`. `pnpm format:write` fixes the formatting                             |
| `pnpm knip`                       | Unused files and unused dependencies                                                  |
| `pnpm oxlint-config:check`        | `.oxlintrc.json` is still what `eslint.config.ts` makes of it                         |
| `pnpm check:patches`              | The adapter's rewrites of Next.js's published package still find what they look for   |
| `pnpm check:deploy-tests`         | The deploy-mode hooks, against a host that is not one                                 |
| `pnpm check:durable-objects`      | Durable Object namespaces, SQLite storage and source isolation, without a build       |
| `pnpm check:cloudflare-workflows` | Cloudflare Workflows on the local engine, without credentials or a build              |
| `pnpm check:workflow-world`       | The Workflow SDK's own suite, on the World a deployment keeps its runs in. A download |
| `pnpm check:ai`                   | The Workers AI contract and local AI isolation, without a remote call                 |
| `pnpm check:agent-rules`          | The agent rules `create-upwind` writes are still Next.js's own, byte for byte         |
| `pnpm check:vocabulary`           | The packages that serve and deploy a deployment name no host's own parts              |
| `pnpm test`                       | Every suite a package or tool keeps, under one Vitest runner                          |

CI also runs `pnpm audit --audit-level low` over both lockfiles — the repository's and the site's — so a pull request can be stopped by an advisory against code neither of you wrote.

What to know when you run them:

- **`pnpm build` comes first, and the order matters.** `@stayingupwind/sdk` and `@stayingupwind/auth` are read through their built `dist`, because an app's own bundler reads them. A package that imports one resolves to declarations that do not exist until `build` has run.
- **`pnpm lint` is slow**: it lints in three processes, one after another, each with a heap of up to 8 GB, because the whole workspace does not fit in one. Lint what you changed with `pnpm lint packages/<name>`.
- **`pnpm lint:fast` gives a first answer**: it runs oxlint over the whole workspace in seconds. It covers a subset of the rules, so ESLint still decides. `.oxlintrc.json` is generated: change `eslint.config.ts`, then run `pnpm oxlint-config:generate`.
- **A suite lives under its package's `test/`**, as `*.test.ts`. `pnpm test` stops at one kept anywhere else, which nothing would run. `pnpm test packages/adapter` runs one package's suites.

### Checks against Next.js itself

What the repository matches against Next.js by text goes stale silently when Next.js changes, so it is checked against Next.js itself:

| Command                     | What it does                                                                                                                                   | When                                                                                |
| --------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------- |
| `pnpm check:patches`        | Applies the adapter's rewrites to the installed Next.js. No network, a second or two                                                           | Every pull request                                                                  |
| `pnpm check:patches:range`  | The same, for every release in the supported range                                                                                             | Daily                                                                               |
| `pnpm check:patches:canary` | The same, for the Next.js canary, as a forecast                                                                                                | Daily, allowed to fail                                                              |
| `pnpm check:agent-rules`    | Has the installed Next.js write its agent files into an empty directory, and compares them with what `create-upwind` writes                    | Every pull request                                                                  |
| `pnpm check:matrix`         | Builds `fixtures/` with several Next.js versions and checks the bundles — the only check that reaches the rewrites of what `next build` writes | Daily, and some fixtures on every pull request; minutes, and a download per version |

You only need `check:matrix` if you touched `packages/adapter/src/patches/`.

### Node.js 26

Development and ordinary CI run on Node.js 26.15.1, while the published packages keep `engines` of Node.js 24 and generated apps keep Node.js 24's type definitions. The integration and native-Function CI lanes run on both 24.24.0 and 26.15.1. [`docs/node26.md`](https://github.com/arkorlab/upwind/blob/main/docs/node26.md) records what moving to Node.js 26 involved: Corepack installed separately, the Node.js versions reviewed for the fixed initialization profiles (24.22.1, 24.22.3, 24.24.0, 26.13.0, 26.13.1, 26.15.0 and 26.15.1), and the compatibility shims — such as for `buffer.SlowBuffer`, which Node.js 26 removed.

### GitHub Actions dependencies

Every workflow's action dependencies, direct and transitive, are locked at full commit SHAs in `.github/workflows/actions.lock`. If you add or remove a workflow or change an action reference, keep the existing SHA references and version comments, and regenerate the lockfile with the official GitHub CLI extension:

```sh
gh extension install github/gh-actions-lock --pin v0.4.1
gh actions-lock --no-interactive --no-narrow
gh actions-lock --verify
```

Commit the generated file with the workflow change; do not edit it by hand. `gh actions-lock --verify-local` checks coverage without a network connection.

## Send a pull request

The project would rather read a rough pull request than not see one:

- **Size does not matter.** A large diff is fine; the maintainers would rather split it themselves than have you sit on it.
- **A sparse description is fine.** Follow-up questions come in review.
- **A test is welcome, not required.** Where the package has suites, a test that fails without your change says it best. Otherwise, say how to see the fix: the `next build` that produced the problem, the route, and what was served instead.
- **Breaking changes are allowed before 1.0**, including to the bundle. Say so in the description: hosts read these fields, and an honest release note is worth more than a compatibility shim.

**Open an issue first** for a change to one of the three contracts with readers outside the repository — a field of the deployment bundle, the project manifest an edge reads, or the `x-arkor-*` protocol between an edge and a Function — so the shape can be agreed before you write it.

### Your name on the community page

When your pull request is merged, or a bug you reported is fixed, you are added to the [community page](https://upwind.surf/community): your name and picture as they are public on GitHub, and one line about what you did. Your picture also appears in the preview image shown when somebody shares a link to the page. If you would rather not be listed, feel free to say so in the pull request or the issue, or to reach out on [Discord](https://discord.gg/CvcmbJRmD7) at any time.

### Code style

- **oxfmt formats everything**, at 100 columns for code. Comments and Markdown may run longer where the prose reads better; do not reflow them to fit.
- **Comments say why, not what.** The repository is comment-heavy on purpose: a line naming the failure a workaround exists for outlives the code under it.
- **Say what the code does, not whose platform runs it.** The packages that serve and deploy a deployment are held to neutral words by `pnpm check:vocabulary`, which names each word it refuses and why.
- **The em dash is house style**, as are whole sentences.
- **`knip` fails on unused files and dependencies.** Unused exports are not checked: the packages are libraries whose readers are hosts' own code.

### License

By opening a pull request, you agree that your contribution is published under the repository's terms: the [MIT License](https://github.com/arkorlab/upwind/blob/main/LICENSE-MIT) or the [Apache License 2.0](https://github.com/arkorlab/upwind/blob/main/LICENSE-APACHE), at the recipient's option, with the [NOTICE](https://github.com/arkorlab/upwind/blob/main/NOTICE) that Apache 2.0 asks to be passed along.

### Code of conduct

Be kind, assume good faith, and keep technical disagreement technical. Harassment, personal attacks and exclusionary behaviour are grounds for being asked to leave; the maintainers' call is final.

## Write documentation

These docs are Markdown files in the repository, one per page and language, under [`web-site/src/content/docs/`](https://github.com/arkorlab/upwind/tree/main/web-site/src/content/docs). The file's path is the page's address: `develop/websockets.md` is `/docs/develop/websockets`, and `index.md` is `/docs`. Every page has an **Edit this page** link at the bottom that opens its file on GitHub, which is the quickest way to fix a typo.

The full authoring guide is [`web-site/scripts/docs/README.md`](https://github.com/arkorlab/upwind/blob/main/web-site/scripts/docs/README.md). The essentials follow.

:::prompt{title="Fix or extend a page of the Upwind docs" description="An agent edits one documentation page in an Upwind checkout, checks it with the docs checker, and previews it."}
In this checkout of the Upwind repository, I want to change the documentation page I name below. The docs are Markdown under `web-site/src/content/docs/`; the authoring rules are in `web-site/scripts/docs/README.md` — read it before editing.

1. Edit only the page I name. Keep the Japanese translation under `ja/` in sync, with the same heading order and levels. Keep its frontmatter (`title`, `description`, optional `sidebar` and `status`). Do not add a `#` heading; the body starts at `##`.
2. Every statement must be true of the code: check flags, options, defaults and messages against `packages/*/src` before writing them. Anything that is on `main` but not in the npm release gets `:badge[Next release]{tone="next"}` at the end of its heading, or a sentence saying so.
3. Link other pages as `/docs/<slug>`, never by relative path. Use `::pm` for commands run with a package manager, and give code blocks of file contents a `title="path"`.
4. If the page is new, add both imports to `web-site/src/lib/docs/registry.ts` and its slug to `web-site/src/lib/docs/nav.ts`, and nothing else in those files.
5. In `web-site/`, run `node scripts/docs/check.mjs` and fix every problem it reports in the page. If `web-site/node_modules` is missing, run `pnpm install --frozen-lockfile` there first.

Do not change components, other pages, or any file outside `web-site/src/content/docs/` (apart from step 4). Do not commit. Report the diff and the checker's output.
:::

### A page

```md title="web-site/src/content/docs/develop/example.md"
---
title: The page's title
description: One sentence that says what the page gets the reader.
sidebar: Short label # optional
status: next-release # optional: next-release | experimental | beta
---

The first paragraph says what the page is for, and for whom.

## The first section
```

- **No `#` heading.** The title comes from the frontmatter. `##` and `###` headings make the page's "On this page" list.
- **A new page needs both languages:** the English file and its translation under `ja/`, both imports in `web-site/src/lib/docs/registry.ts`, and its slug in `web-site/src/lib/docs/nav.ts`. The order in `nav.ts` is the sidebar's, and that of "Previous" and "Next".
- **Mark what is not released.** `status: next-release` marks a page about something on `main` but not on npm; `:badge[Next release]{tone="next"}` at the end of a heading marks one section.
- **Links** between pages are `/docs/<slug>` or `/docs/<slug>#<heading-id>`, where the id is GitHub's slug of the English heading in both languages. Source code links are `https://github.com/arkorlab/upwind/blob/main/<path>`.

### What you can write

Besides GitHub-flavored Markdown, pages use a few directives:

| Write                                            | Get                                                                                                                                  |
| ------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------ |
| `:::note`, `:::tip`, `:::caution`, `:::danger`   | A callout. `:::caution[A title]` gives it a title                                                                                    |
| `:::prompt{title="…" description="…"}`           | A prompt for the reader's coding agent, with a **Copy prompt** button                                                                |
| `:::steps` around an ordered list                | Numbered steps                                                                                                                       |
| `::::tabs` around `:::tab[Label]` blocks         | Tabs; `::::tabs{sync="key"}` keeps groups with that key in step                                                                      |
| `:::details[Summary]`                            | A disclosure, for what most readers can skip                                                                                         |
| `::::cards` around `:::card{title="…" href="…"}` | Link cards                                                                                                                           |
| `:::actions` around `::button[Label]{href="…"}`  | A row of link buttons                                                                                                                |
| `::diagram{name="architecture" alt="…"}`         | A drawn diagram: `architecture`, `request` or `development`                                                                          |
| `:badge[Text]{tone="next"}`                      | A small label; tones `neutral`, `next`, `caution`                                                                                    |
| `::pm{type="install" pkg="…"}`                   | A command with a tab for each of pnpm, npm, Yarn and Bun. Types: `install` (add `dev` for a dev dependency), `create`, `run`, `exec` |

A container inside a container takes one more colon than its parent: `::::cards` around `:::card`, `:::::steps` around `::::tabs`.

In code blocks, `title="…"` names the file, `{3-5}` highlights lines, and `nocopy` drops the copy button. A ` ```console ` block is a terminal session: lines starting with `$ ` are commands, and the copy button copies only those.

### Prompts

Every page where the reader is about to do something has a `:::prompt`, placed where they are ready to act. Write it for an agent that sees only the prompt and the page: name the commands, files and values; adapt to the project's package manager; say what not to touch; and end with how to check that it worked. Do not add a line telling the agent to read the docs — the site appends one, with the page's Markdown address. See [Coding agents](/docs/get-started/agents) for how prompts reach an agent.

### Check and preview

The site is its own project, outside the workspace, with its own install:

```sh
cd web-site
pnpm install
node scripts/docs/check.mjs
```

The checker compiles every page as the build does, and fails on an unknown directive, a link to a page or heading that does not exist, a diagram nobody draws, and a page missing from the registry or the sidebar.

To see a page as it will look, run the site with Next.js's own dev server:

```sh
pnpm exec next dev
```

The site's `pnpm dev` is `upwind dev` from npm; the site reads no storage, so `next dev` serves it as it is too. Open `http://localhost:3000/docs/<slug>`. A page recompiles the moment you save it. `/docs/<slug>.md` shows its Markdown copy — the text agents, `/llms.txt` and `/llms-full.txt` get — and `/ja/docs/<slug>` shows the translation. Its Markdown is `/docs/<slug>.ja.md`, also used by `/llms.ja.txt` and `/llms-full.ja.txt`.

`pnpm format`, from the repository root, also checks the formatting of the site's files; `pnpm format:write` fixes it.

## How releases work

Releases are made by maintainers from a signed tag, through npm's trusted publishing with provenance. You do not need to do anything for your change to ship: once it is on `main`, it is in the next release. [Release status](/docs/resources/release-status#how-a-release-is-made) describes the process, and what is on `main` but not yet on npm.

## Related

::::cards
:::card{title="Release status" href="/docs/resources/release-status"}
What is in the npm release, and how to try `main`.
:::

:::card{title="Examples" href="/docs/resources/examples"}
The example apps and the test fixtures.
:::

:::card{title="Packages" href="/docs/reference/packages"}
What each package in the repository does.
:::

:::card{title="Protocol" href="/docs/reference/protocol"}
The contracts a change to the bundle or the protocol touches.
:::
::::
