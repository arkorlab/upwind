# Writing the documentation

The documentation at [stayingupwind.com/docs](https://www.stayingupwind.com/docs) is Markdown under
`web-site/src/content/docs/`, one file per page and language. This file is how to write a page.

## A page

```md
---
title: Quick start
description: One sentence that says what the page gets the reader. `code` is allowed.
sidebar: Quick start # optional: a shorter label for the sidebar
status: next-release # optional: next-release | experimental | beta
---

The first paragraph says what the page is for, and for whom.

## The first section
```

- **No `#` heading.** The title is the frontmatter's; the body starts at `##`. `##` and `###` make
  the page's "On this page"; `####` is allowed and is left out of it.
- **The slug is the path.** `src/content/docs/develop/websockets.md` is `/docs/develop/websockets`;
  `index.md` is `/docs`.
- **A new page** needs an English file and its Japanese translation under `ja/`, both imports in `src/lib/docs/registry.ts`, and its slug in
  `src/lib/docs/nav.ts`, whose order is the sidebar's and that of "Previous" and "Next".
- **`status: next-release`** marks a page about something that is in the repository but not in the
  npm release yet. The page says so under its title, and the sidebar marks it. For one section of
  an otherwise released page, put `:badge[Next release]{tone="next"}` at the end of its heading.
  Once the release that has it is out, the pull request that follows the release lists every mark
  the release carries, to be taken off
  ([After a release](../../../CONTRIBUTING.md#after-a-release)).

## Japanese translations

Keep the same slug, status, heading order and heading levels as the English page.
For example, `ja/develop/websockets.md` is the source of `/ja/docs/develop/websockets`.
Translate prose, labels, diagrams and prompts. Preserve command output, API names and URLs.
Keep final long vowels in loanwords and compounds, including words ending in -y
(リポジトリー, ディレクトリー, ライブラリー, プロキシー, クエリー, セキュリティー).
Keep exact third-party UI labels as written.

Keep each line where the English page has it, as every page does: the two files of a page have the
same number of lines. `scripts/release.mjs` leans on that. It reads a version on a Japanese line by
what the English line of the same number says of it. On a page that has lost step it moves only
what reads the same in any language, such as what the CLI prints, and lists the rest.

## Links

- Between pages: `/docs/<slug>` and `/docs/<slug>#<heading-id>`, never a relative path. They are
  kept in the reader's language (`/ja/docs/…` on the Japanese side) and made absolute in the
  Markdown copy of the page.
- Both languages use GitHub's slug of the English heading: `## Why is there no start script?` is
  `#why-is-there-no-start-script`.
- Source code: `https://github.com/arkorlab/upwind/blob/main/<path>`.

## Code

````md
```ts title="next.config.ts" {3-5}
import type { NextConfig } from 'next';

const config: NextConfig = {
  adapterPath: '…',
};
```
````

- `title="…"` names the file above the block. `sh`/`bash` blocks are titled "Terminal" by
  themselves.
- `{3-5}` highlights lines. `nocopy` drops the copy button (for output nobody runs).
- ` ```console ` is a terminal session: lines starting with `$ ` are the commands, and the copy
  button copies those alone.
- A command a reader installs or runs with a package manager is `::pm`, which shows a tab for each
  of pnpm, npm, Yarn and Bun — and the tab a reader picks is the one every page shows them:

```md
::pm{type="install" pkg="@stayingupwind/sdk"}
::pm{type="install" pkg="upwind @stayingupwind/adapter" dev}
::pm{type="install" pkg="next@16.4.5" exact}
::pm{type="create" pkg="upwind" args="my-app"}
::pm{type="run" script="build" args="--target=node"}
::pm{type="exec" cmd="upwind deploy --dry-run"}
```

## Directives

| Write                                                 | Get                                                                   |
| ----------------------------------------------------- | --------------------------------------------------------------------- |
| `:::note` / `:::tip` / `:::caution` / `:::danger`     | A callout. `:::caution[A title]` gives it a title of its own.         |
| `:::prompt{title="…" description="…"}`                | A prompt for the reader's coding agent, with a "Copy prompt" button.  |
| `:::steps` around an ordered list                     | Numbered steps; each item's first line is the step's name.            |
| `::::tabs` around `:::tab[Label]` blocks              | Tabs. `::::tabs{sync="key"}` keeps every group with that key in step. |
| `:::details[Summary]`                                 | A disclosure: what most readers can skip.                             |
| `::::cards` around `:::card{title="…" href="…"}`      | Link cards. `badge="Next release"` labels one.                        |
| `:::actions` around `::button[Label]{href="…"}` lines | A row of link buttons; `variant="primary"` on the one that matters.   |
| `::diagram{name="architecture" alt="…"}`              | A drawn diagram: `architecture`, `request` or `development`.          |
| `:badge[Text]{tone="next"}`                           | A small label in running text. Tones: `neutral`, `next`, `caution`.   |

A container inside a container takes one more colon than what it is in: `::::cards` around
`:::card`, `::::tabs` around `:::tab`, `:::::steps` around a `::::tabs` …

### Prompts

Every page where the reader is about to _do_ something — install, configure, write code, deploy —
has a `:::prompt`, placed where the reader is ready to act (after "Before you begin"). The prompt
is what a reader would otherwise have to turn the page into themselves:

- **Self-contained and concrete.** Name the commands, the files, the settings and the values. An
  agent reads only the prompt and the page.
- **Says how to check.** End with what to run or fetch to confirm it worked.
- **Says what not to touch.** "Do not change any page or component."
- **Adapts to the project.** "With the package manager this project already uses."

The build appends a line asking the agent to read the page's own Markdown before it starts, so the
caveats on the page reach the agent too. Do not write that line yourself.

## Checking

```sh
cd web-site
node scripts/docs/check.mjs
```

It compiles every page as the build does, and fails on a directive it does not know, a link to a
page or heading that does not exist, a diagram nobody draws, and a page missing from the registry
or the sidebar. `pnpm exec next dev` shows a page as it will look; `/docs/<slug>.md` shows its Markdown copy.

## What the build makes of a page

`scripts/docs/loader.cjs` runs `scripts/docs/compile.mjs` when a page is imported, so `next dev`
recompiles a page the moment it is saved. One page becomes:

- the HTML of `/docs/<slug>` and `/ja/docs/<slug>` (one translation per locale);
- `/docs/<slug>.md` and `/docs/<slug>.ja.md`, the page as plain Markdown with every directive written out;
- its part of `/docs/search-index.json`, `/llms.txt` and `/llms-full.txt`, or
  `/docs/search-index.ja.json`, `/llms.ja.txt` and `/llms-full.ja.txt` in Japanese.

Code is highlighted at build time by Shiki, in GitHub's light and dark themes, so no highlighter
ships to a browser or a Function.
