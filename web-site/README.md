# web-site

[www.stayingupwind.com](https://www.stayingupwind.com) serves the homepage and documentation
in English at `/` and `/docs`, and in Japanese at `/ja` and `/ja/docs`.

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

| Path                 | What it holds                                                                                                                                 |
| -------------------- | --------------------------------------------------------------------------------------------------------------------------------------------- |
| `src/app/[locale]/`  | The root layout and the page. The segment is the language, and `generateStaticParams` prerenders both of them                                 |
| `src/middleware.ts`  | The only Function that runs per request: `/en/…` → the bare path (recording the choice), `/ja/…` as it stands, and a bare path to one of them |
| `src/content/`       | Every word on the screen: one interface, two dictionaries the type holds to each other                                                        |
| `src/i18n/`          | The locales, `Accept-Language` negotiation, and the narrowing of the `[locale]` segment                                                       |
| `src/lib/`           | The site's own facts (`site.ts`), locale paths, and the metadata every page is built from                                                     |
| `src/components/`    | The header, the footer, the language switch, and the backtick-to-`<code>` renderer                                                            |
| `src/app/sitemap.ts` | Both pages with their hreflang alternates; `robots.ts` beside it names the sitemap absolutely                                                 |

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

The package table is `PACKAGES` in `src/lib/site.ts`, and it follows **npm**, not `packages/`: this
site is deployed when a change lands on `main`, and a package the repository has but a release has
not published yet would be a row linking to a 404. The row goes in after that release has published
it — not in the version bump that precedes it, which lands on `main` first — and that is the whole
edit: no sentence counts the packages.

## Deployment

Arkor builds `main` from GitHub — root directory `web-site`, `pnpm install --frozen-lockfile`,
`pnpm build`, and the bundle it serves is `.arkor/`, the name `@stayingupwind/adapter` exports as
`OUT_DIR_NAME`. Those are settings on Arkor's side, not in this repository: there are no credentials
here and no workflow that deploys.

Use `pnpm build` for the Upwind bundle. The CLI supplies the cache host that
[`scripts/site-adapter.mjs`](scripts/site-adapter.mjs) uses to serve prerendered pages from
bundle storage. Both languages together exceed the Function size limit, so the site lowers
the threshold for storing page bodies separately from 1 MiB to 128 KiB when needed.
Run `pnpm exec upwind preview --check` to test the resulting bundle locally.

The canonical host is `www.stayingupwind.com` and the apex redirects to it, so every absolute URL the
site emits — canonical, hreflang, the sitemap, the Open Graph card — names `www` (`src/lib/site.ts`).

### And on Vercel

The same commit deploys there too. An adapter named in a build takes the deployment over: the build
writes a bundle Vercel does not read, and — on Next.js 16.3 — stops writing
the file traces Vercel's own build does (`next-server.js.nft.json`). `next.config.ts` is what notices `VERCEL`,
because a config that names an adapter outranks anything the environment says.

**Set Vercel's build command to `next build`.** This project's `pnpm build` is `upwind build`, which
names the adapter in the environment unless `VERCEL` is set — the published release has that
guard, so `pnpm build` writes no bundle there either. `next build` is the command that means what it
says on Vercel either way.
