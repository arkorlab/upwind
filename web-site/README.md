# web-site

[upwind.surf](https://upwind.surf) serves the homepage, the community page and the documentation
in English at `/`, `/community` and `/docs`, and in Japanese at `/ja`, `/ja/community` and `/ja/docs`.

A Next.js application of its own: written by `create-upwind`, built by `upwind build`, and served
from the deployment bundle that build writes. That is the point of it being here — the adapter the
page describes is the adapter that shipped the page.

```bash
pnpm install
pnpm dev        # upwind dev, on http://localhost:3000
pnpm build      # upwind build, writes the deployment bundle
pnpm typecheck  # tsc; `next build` type-checks too
```

## Not a workspace package

This directory is deliberately outside the repository's pnpm workspace, as `fixtures/` is. It
depends on the **published** `upwind` and `@stayingupwind/adapter`, so the site is built by a release
rather than by whatever is uncommitted next door, and `pnpm-workspace.yaml` here is what makes pnpm
treat it as its own project — its own lockfile, its own `node_modules`.

What follows from that: the repository's `pnpm lint`, `pnpm knip` and `pnpm typecheck` do not reach
this directory (its own `tsc` and `next build` are what check it), and `pnpm format` does — oxfmt
formats these files with the repository's settings, and sorts the Tailwind classes against
`src/app/globals.css`.

## What is where

| Path                 | What it holds                                                                                                                                                                                                            |
| -------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `src/app/[locale]/`  | The root layout, the landing page, the community page (`community/`) and the documentation (`docs/`). The segment is the language, and `generateStaticParams` prerenders both of them                                    |
| `scripts/avatars.ts` | Writes community pictures to `public/community/` during the build. An unavailable picture gets a local fallback. The dev server generates local identicons. All pictures are served as static files and left out of Git. |
| `src/app/docs/`      | What the documentation serves beside its pages: each page's Markdown copy, and the search index of each language                                                                                                         |
| `src/app/llms*.txt/` | The index of the documentation and the whole of it as one text, for coding agents, in each language                                                                                                                      |
| `src/middleware.ts`  | The Function that runs for every page request: `/en/…` → the bare path (recording the choice), `/ja/…` as it stands, and a bare path to one of them                                                                      |
| `src/lib/analytics/` | PostHog: who is measured, the events and their names, and the browser side that starts it (see [Analytics](#analytics))                                                                                                  |
| `src/app/wind/`      | The analytics relay to PostHog, and the region check the browser asks before starting anything                                                                                                                           |
| `src/content/`       | Every word on the screen: one interface, two dictionaries the type holds to each other, the people on the community page (`community.ts`), and the documentation's Markdown in `docs/`                                   |
| `src/i18n/`          | The locales, `Accept-Language` negotiation, and the narrowing of the `[locale]` segment                                                                                                                                  |
| `src/lib/`           | The site's own facts (`site.ts`), locale paths, the metadata every page is built from, and what draws the Open Graph cards (`share-card.ts`)                                                                             |
| `src/brand/`         | The design: its rules (`README.md`), the tokens, and what is Upwind's own (`upwind/`): the mark, the boundary, the sand, the card                                                                                        |
| `src/lib/docs/`      | The documentation's pages, their order in the sidebar, their paths, and the search                                                                                                                                       |
| `src/components/`    | The header, the footer, the language switch, and the backtick-to-`<code>` renderer; the documentation's own parts in `docs/`                                                                                             |
| `src/app/sitemap.ts` | The landing page, the community page and every documentation page with their hreflang alternates; `robots.ts` beside it names the sitemap absolutely                                                                     |
| `public/`            | The Agent Skill at `/SKILL.md` and the index an installer finds it by: copies of `skills/` at the repository's root, written by `scripts/skill.mjs`                                                                      |
| `scripts/`           | The adapter the build uses (`site-adapter.mjs`), CI's checks of it and of the built middleware, in `docs/` what compiles and checks the Markdown, and in `brand/` what draws the pictures and checks the design          |

## Locale routing

The locale handler uses Next.js's Edge middleware convention. Next.js 16.4's `proxy.ts` is
Node.js-only; `middleware.ts` retains the documented Edge path, despite its deprecated name.
The handler still uses Next.js's request, response, cookie and instrumentation contracts.
CI installs this directory's frozen published dependencies, builds it and checks the compiled
middleware's locale negotiation, redirects, query preservation and cookie behavior in workerd.
These functional checks do not measure production latency.

## Changing the copy

Documentation pages are Markdown under `src/content/docs/`, with Japanese translations in
`ja/`. See [Writing the documentation](scripts/docs/README.md) for the translation conventions
and run `node scripts/docs/check.mjs` to check both languages together.

`src/content/copy.ts` is the interface and `en.ts` / `ja.ts` are the two objects that satisfy it, so
a string added to one and forgotten in the other is a type error rather than a page that quietly
falls back to English. Backticks are inline code (`src/components/prose.tsx`); names a reader types —
`next build`, `.arkor/` — stay in the dictionary in both languages, because they are the same name
in both.

Tailwind finds the utilities it must generate by reading these files as text. Write whole class
names: a name assembled with interpolation is one it cannot see, and the rule is silently never
emitted.

The people on the community page are `PEOPLE` in `src/content/community.ts`, which says who belongs
there. An entry is all it takes to add somebody: the build fetches the picture, for the page and for
the card a link to it unfurls into. Deleting the entry takes the person off both, so do it the day
somebody asks. An app where the link was posted earlier may go on showing its copy of the card.

The package table is `PACKAGES` in `src/lib/site.ts`, and it follows **npm**, not `packages/`: this
site is deployed when a change lands on `main`, and a package the repository has but a release has
not published yet would be a row linking to a 404. The row goes in after that release has published
it — not in the version bump that precedes it, which lands on `main` first — and that is the whole
edit: no sentence counts the packages.

The release the pages name follows npm as well, and so does the `upwind` this project installs.
`node scripts/release.mjs` moves both once a release is out: `package.json`, and every mention that
names the release, in the documentation, in `src/lib/docs/` and in the READMEs at the repository's
root. What takes a sentence it lists instead: a `Next release` mark, a list of releases. A workflow
runs it when a release is published and opens the pull request:
[After a release](../CONTRIBUTING.md#after-a-release).

## Analytics

The landing page, the community page and the documentation are measured with [PostHog](https://posthog.com), following
its [product analytics best practices](https://posthog.com/docs/product-analytics/best-practices).
Everything is under `src/lib/analytics/`, started from `src/instrumentation-client.ts`.

**Nobody in the European Union is measured** — nor in the rest of the EEA, the United Kingdom or
Switzerland. The site shows no consent banner, so a visitor whose law would require one gets no
analytics at all: PostHog is never started, nothing is sent to it and nothing is stored. A
visitor is measured only when two signals both say yes (`src/lib/analytics/region.ts`): the country
the host saw for the request (`x-arkor-ip-country` on Arkor, `x-vercel-ip-country` on Vercel, and
only the serving host's own), asked once per document from `GET /wind`, and the time zone the browser
reports. A request the host names no country for is not measured either, nor one served anywhere
else, except under `upwind dev`. The relay asks again on every request it would forward, and
forwards nothing on a build without the variables below.

**Unset, it measures nothing.** It needs two variables at build time — `NEXT_PUBLIC_*` values are
written into the code by `next build` — on the host that serves `upwind.surf`, which is
Arkor. A build anywhere else, such as Vercel's of the same commit, needs neither: without them it
measures nothing, and with them its visitors would only be marked as internal traffic.

| Variable                            | Value                                                                  |
| ----------------------------------- | ---------------------------------------------------------------------- |
| `NEXT_PUBLIC_POSTHOG_PROJECT_TOKEN` | The project's `phc_…` token (public by design: it can only send)       |
| `NEXT_PUBLIC_POSTHOG_HOST`          | `https://us.i.posthog.com` (the default) or `https://eu.i.posthog.com` |

**Questions from the page for agencies.** `/docs/get-started/client-projects` ends in a form only
where the build and the server are given `CLIENT_QUESTIONS_URL`: an address that takes a JSON `POST`
of `{ email, question, locale, stack }` and answers 2xx itself once it has it: a redirect is not
followed and counts as not received, so an address behind a sign-in page will not do. `src/app/ask.json/route.ts` sends a
question there and nowhere else, and no event holds a word of one. Unset, the page has no form.

How it is wired:

- **A reverse proxy.** The browser sends everything to this site's own `/wind/…`, and
  `src/app/wind/[...path]/route.ts` forwards it to PostHog, so blockers that refuse PostHog's hosts
  by name let it through. `skipTrailingSlashRedirect` is on so that PostHog's `/e/` and `/flags/`
  are not redirected; pages keep their trailing-slash redirect in `src/middleware.ts`, whose matcher
  leaves `/wind` alone.
- **One anonymous identity per visitor.** The site has no sign-in, so nothing calls `identify`,
  `alias` or `reset`; the visitor keeps the ID the SDK gave them, in the first-party cookie shared
  across `upwind.surf`. Events are anonymous (`person_profiles: 'identified_only'`). A cookie stays
  with its domain, and nothing here carries the ID from one to another: someone who read the site
  at `stayingupwind.com`, where it was before, is a new visitor at this one.
- **Fixed event names**, `category:object_action` (`src/lib/analytics/events.ts`, which describes
  each one). Links are measured by region (`data-track-placement`) rather than one by one: a link
  added to the header, a landing section, the sidebar or the pager is measured with nothing to add.
- **Nothing a visitor typed, pasted or was sent leaves the browser.** Every event passes
  `src/lib/analytics/sanitize.ts`, a list of what may be sent: an event or a property it does not
  name is dropped. An address keeps its path, only where that is a page of this site, and never its
  query; a referrer keeps its origin; a campaign's source, medium and name
  are kept where they are shaped like names, its content and term never; an error keeps its kind and its place in this site's scripts, not its message; a clicked
  element keeps its tag and classes, not its words or attributes. Copied text, session recording,
  feature flags and remote settings are off, whatever the project's settings say.
  `scripts/check-analytics.mjs` runs the real SDK in a real browser, with a marked word everywhere a
  visitor's text can be, and fails if it arrives.
- **Internal traffic is marked.** A visitor on any host but the site's own — `localhost`,
  a preview — is an internal or test user, which "Filter out internal and test users" leaves out.
  The site's own are `upwind.surf` and `stayingupwind.com`, the domain it had before, each with and
  without `www` (`TEST_HOSTNAME` in `src/lib/analytics/config.ts`): a reader who still arrives by
  an old address is a reader. That is only who is counted, and no word on which address is the
  site's (`src/lib/site.ts`).

What is captured:

| Event                                                                                                                             | What it answers                                                                                                                 |
| --------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------- |
| `$pageview`, `$pageleave` (with scroll depth), `$autocapture`, `$rageclick`, `$dead_click`, `$web_vitals`, `$exception`, heatmaps | PostHog's own: traffic, paths, bounce, frustration, performance                                                                 |
| `landing:section_view_v2`                                                                                                         | How far down the landing page readers get, section by section                                                                   |
| `landing:create_command_copy`                                                                                                     | Who copied `pnpm create upwind`                                                                                                 |
| `landing:agent_prompt_copy`, `landing:agent_command_copy`                                                                         | Which task readers hand to an agent or run themselves, and whether a copy worked                                                |
| `landing:prompt_view`                                                                                                             | Who reads the first screen's prompt before taking it                                                                            |
| `landing:example_report_view`, `landing:example_report_select`, `landing:example_report_detail_view`                              | Who opens the example results, for which outcome, and whether they look at the changes, at what was not tested or at the output |
| `landing:agent_goal_select`                                                                                                       | Which job readers choose in the list of prompts                                                                                 |
| `landing:faq_toggle`                                                                                                              | Which of the landing page's questions are opened, by their fixed ids                                                            |
| `site:check_mode_switch`                                                                                                          | Who turns the check panel to the commands or back, on the landing page or in the documentation                                  |
| `site:agent_link_click`                                                                                                           | Which agent a prompt was opened in, and from where; not whether it opened or was sent                                           |
| `site:outbound_link_click`                                                                                                        | Who left for GitHub, Discord, npm or an assistant, and from where                                                               |
| `site:internal_link_click`                                                                                                        | Which control readers navigate with: header, sidebar, pager, TOC                                                                |
| `site:language_switch_click`, `site:not_found_view`                                                                               | Language changes; broken links                                                                                                  |
| `docs:search_*`                                                                                                                   | How much readers search, how often it finds nothing, the result chosen                                                          |
| `docs:page_copy`, `docs:code_block_copy`, `docs:prompt_copy`, `docs:heading_link_copy`                                            | What is taken away from a page                                                                                                  |
| `docs:article_end_view`                                                                                                           | Whether a page is read to the end                                                                                               |
| `docs:tab_click`, `docs:theme_toggle_click`, `docs:mobile_nav_view`, `docs:page_actions_view`                                     | How the documentation's controls are used                                                                                       |

Every event also carries `site_area` (`landing`, `community`, `docs`, `other`), `site_locale` and, on a
documentation page, `docs_slug`.

A copy on the landing page says where it was made, in `prompt_source`: `hero` for the panel, its
commands included, `example_report` and `agents`. Only the command further down the page has none.
`goal_name` says which prompt it was. Of its values, `try_app` is `upwind try` on a copy of the app,
and `check_app` the diagnosis that only reads. None of these events holds what was copied, and a
copy is not a run: the site cannot know whether a prompt was pasted. `site:check_mode_switch` with
`inspect` is a reader who chose not to have the app's code run.

Whether the example results lead to more copies is two numbers: of the visits with
`landing:example_report_view`, the share that has a later `landing:agent_prompt_copy` with
`is_success`, against the same share of the visits that did not open them. Who opens them is already
curious, so the difference is not their effect alone: compare the copies of all visits before and after
the release as well. The hero's link to what is tested is a `site:internal_link_click` with the
placement `hero`.

### The example results

`src/content/example-reports.json` holds what the released `upwind try` said about three example apps.
`node scripts/example-report.mjs` makes the apps, runs it and writes the file again, in about two
minutes. Run it after moving this project to another `upwind`, and read what changed: a test fails where
the reports hold a step, a file or a reason that `src/lib/example-report.ts` has no words for.

```bash
node --test scripts/*.test.mjs          # the same tests as the website job in CI
node scripts/check-analytics.mjs        # what a browser really sends; CHROME_PATH names one that is not Chrome
node scripts/check-pages.mjs            # the built pages in a browser, after `pnpm build`: widths, refused and late copies
```

To see it working, add `?__posthog_debug=true` to a page's URL and watch the console and the
`/wind/` requests in the network panel.

## Deployment

Arkor builds `main` from GitHub — root directory `web-site`, `pnpm install --frozen-lockfile`,
`pnpm build`, and the bundle it serves is `.arkor/`, the name `@stayingupwind/adapter` exports as
`OUT_DIR_NAME`. Those are settings on Arkor's side, not in this repository: there are no credentials
here and no workflow that deploys.

Use `pnpm build` for the Upwind bundle. The CLI supplies the cache host that
[`scripts/site-adapter.mjs`](scripts/site-adapter.mjs) uses to serve prerendered pages from
bundle storage. Both languages together exceed the Function size limit, so a build that
is past it leaves out of the Function as many page bodies of 128 KiB to 32 MiB as it takes to fit.
Run `pnpm exec upwind preview --check` to test the resulting bundle locally.

The canonical host is `upwind.surf`, without `www`, so every absolute URL the site emits —
canonical, hreflang, the sitemap, the Open Graph cards — names it (`src/lib/site.ts`). Sending the
site's other names there — `www.upwind.surf`, and `stayingupwind.com`, where it was before — is the
host's to do: nothing in this application redirects by host name.

### And on Vercel

The same commit deploys there too. An adapter named in a build takes the deployment over: the build
writes a bundle Vercel does not read, and — on Next.js 16.3 — stops writing
the file traces Vercel's own build does (`next-server.js.nft.json`). `next.config.ts` is what notices `VERCEL`,
because a config that names an adapter outranks anything the environment says.

**Set Vercel's build command to `next build`.** This project's `pnpm build` is `upwind build`, which
names the adapter in the environment unless `VERCEL` is set — the published release has that
guard, so `pnpm build` writes no bundle there either. `next build` is the command that means what it
says on Vercel either way.
