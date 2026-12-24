---
title: Upwind, OpenNext and vinext compared
description: Three ways to run Next.js on Cloudflare Workers, beside Vercel and `next start` — how each one builds, which Next.js it takes, Cache Components, bindings, maturity, and when to choose something other than Upwind.
sidebar: Compared with OpenNext and vinext
---

All three run a Next.js app on Cloudflare Workers. They differ in what does the building:

- **Upwind** runs your own `next build` and receives its output through Next.js's Adapter API.
- **OpenNext** runs your own `next build` and then converts the standalone output for Workers.
- **vinext** does not run `next build`. It reimplements the Next.js API on Vite.

We make Upwind, so read this page with that in mind. Facts about the other projects come from their own packages and documentation, linked below, as they were on 2026-12-24.

## Which one to choose

| Your situation                                                                                   | Start with                                                                                                                                      |
| ------------------------------------------------------------------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------- |
| You want what Cloudflare recommends for a new app, and Vite suits you                            | [vinext](https://developers.cloudflare.com/workers/framework-guides/web-apps/nextjs/)                                                           |
| You are on Next.js 15, or need the longer track record on Workers                                | [OpenNext](https://opennext.js.org/cloudflare)                                                                                                  |
| Your app uses KV, R2 or D1 resources that already exist on your Cloudflare account               | OpenNext or vinext. `upwind deploy` creates new, empty stores and does not adopt existing ones                                                  |
| You need a promise of stability                                                                  | Not Upwind yet. It is before 1.0, and its bundle format can change between minor versions                                                       |
| You build on Windows                                                                             | Try your app on each. Upwind [needs 0.8.0 or later, and has had little testing there](/docs/resources/common-questions#does-it-work-on-windows) |
| You are on Vercel and happy there                                                                | Vercel. Upwind adds nothing to a deployment there                                                                                               |
| One Node.js server is enough                                                                     | [`next start`](https://nextjs.org/docs/app/getting-started/deploying), which supports every Next.js feature                                     |
| You are on Next.js 16.2 or later, want to keep `next build`, and use Cache Components on Workers | Upwind                                                                                                                                          |

Whichever you pick, try it on your own app before you decide. You can do that with any of them on a branch, while your current hosting stays as it is.

## Side by side

|                            | Upwind 0.8.0                                                                                                              | OpenNext (`@opennextjs/cloudflare` 1.21.2)                                                                                         | vinext 1.4.9                                                            |
| -------------------------- | ------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------- |
| **Build**                  | Your `next build`                                                                                                         | Your `next build`, then a conversion step                                                                                          | Vite. `next` need not be installed                                      |
| **Connects to Next.js by** | The Adapter API                                                                                                           | The standalone output                                                                                                              | Its own implementation of the API                                       |
| **Next.js versions**       | `>=16.2.0 <17`                                                                                                            | `>=15.5.31 <16` or `>=16.5.2`                                                                                                      | Targets 16.x                                                            |
| **Bundler**                | Turbopack. Webpack is experimental for server-rendered routes                                                             | That of your `next build`                                                                                                          | Vite 8                                                                  |
| **Cache Components**       | Supported. See [what we checked](/docs/deploy/cache-components)                                                           | Its build warns that they are "not fully supported on Cloudflare yet"; Cloudflare's guide lists PPR and `"use cache"` as supported | Incomplete, by its own README: `"use cache"` is "partially implemented" |
| **Bindings in your code**  | `@stayingupwind/sdk` for D1, KV and R2; `cloudflare:workers` for [others](/docs/deploy/cloudflare#read-them-in-your-code) | `getCloudflareContext()`                                                                                                           | `import { env } from 'cloudflare:workers'`                              |
| **Existing KV, R2 and D1** | Not adopted                                                                                                               | Bound through your Wrangler configuration                                                                                          | Bound through your Cloudflare configuration                             |
| **Runs on**                | Cloudflare Workers, Node.js, and hosts that take the bundle                                                               | Cloudflare Workers. OpenNext has separate adapters for other platforms                                                             | Cloudflare Workers and Node.js; others through Nitro                    |
| **Made by**                | Arkor                                                                                                                     | The OpenNext project                                                                                                               | Cloudflare                                                              |
| **Maturity**               | Before 1.0                                                                                                                | 1.x                                                                                                                                | 1.x. Its README says it is not yet a drop-in replacement for every app  |
| **License**                | MIT or Apache-2.0                                                                                                         | MIT                                                                                                                                | MIT                                                                     |

**None of the three is a verified adapter.** Next.js lists Vercel and Bun as [verified adapters](https://nextjs.org/docs/app/getting-started/deploying#verified-adapters), and says that Cloudflare and Netlify are working on theirs. Using the Adapter API, as Upwind does, is not the same as being verified. Cloudflare does not recommend Upwind, either: its documentation recommends vinext.

## What we measured

We built two small apps with each tool on one Linux machine on 2026-12-23, and served every build locally. The tools were Upwind 0.7.0, `@opennextjs/cloudflare` 1.21.2 and vinext 1.4.9; we have not timed 0.8.0. [The full report](https://github.com/arkorlab/upwind/blob/main/benchmarks/build-comparison/REPORT.md) has the method and a long list of what the numbers do not support.

**Features.** All three passed every check on an app with a static page, a cookie-dependent page and an Open Graph image. On an app with Cache Components:

| Check                      | Upwind | OpenNext | vinext |
| -------------------------- | ------ | -------- | ------ |
| Static shell arrives first | pass   | pass ¹   | fail ² |
| Dynamic content streams    | pass   | pass ¹   | pass   |
| `"use cache"` holds        | pass   | pass ¹   | pass   |
| Revalidation by tag        | pass   | fail     | pass   |

- ¹ Only with `experimental.maxPostponedStateSize: '25mb'` in `next.config`, which OpenNext's setup guide does not mention. Without it, all four checks failed.
- ² vinext renders the shell on request, not in the build.

**Build time.** vinext was the fastest of the three. Clean builds of the first app, median of five:

| Tool                          | Clean build |
| ----------------------------- | ----------- |
| `next build`, with no adapter | 3.3 s       |
| vinext                        | 6.7 s       |
| Upwind 0.7.0                  | 12.1 s      |
| OpenNext                      | 14.5 s      |

Do not read the gap between Upwind and OpenNext as a win: it is about as large as one step that only OpenNext's timing includes, and smaller than we trust between runs.

**Upload size.** vinext uploads the least, 3.28 MiB of Worker modules. OpenNext uploads 6.28 MiB as it is set up by default, or 4.30 MiB minified, and Upwind 6.83 MiB.

None of this says how fast a deployed app answers. Nothing was deployed.

**Next.js's own tests.** We run Next.js's deployment test suite against Upwind, and [publish the results](https://www.arkor.dev/adapter-api), with how they are counted. We have not run that suite against OpenNext or vinext, so it does not rank the three.

## Try Upwind beside what you have

`upwind migrate --dry-run` reports what would change in your app, and changes no file in it:

```sh
npx upwind@latest migrate --dry-run
```

If you use OpenNext today, see [Move from OpenNext](/docs/get-started/from-opennext). If you are on Vercel, you can [keep deploying there](/docs/deploy/vercel) from the same repository while you test.

:::prompt{title="Compare the options for this app" description="Paste into a coding agent in your Next.js app. It reads the app and recommends one of the options, without changing anything."}
Tell me which way of running this Next.js app on Cloudflare Workers fits it best: OpenNext (`@opennextjs/cloudflare`), vinext or Upwind, or staying where it is hosted now. Research only: do not change, install or deploy anything.

1. Read the installed Next.js version, the bundler the build uses, whether `cacheComponents` is on, every Cloudflare binding and whether it points at a resource that already exists, and where the app is deployed today.
2. Check each option's own current documentation for the versions and features this app needs. Do not rely on one project's description of another.
3. Rule out the options that cannot run this app, and say why. Upwind needs Next.js 16.2 or a later 16.x, is before 1.0, and does not adopt existing KV, R2 or D1 resources.
4. Recommend one, with the reason, the main risk, and the first local command to try. If staying put is the best choice, say so.

Link the source of every claim about a tool.
:::

## Sources

- OpenNext: the [`@opennextjs/cloudflare` package](https://www.npmjs.com/package/@opennextjs/cloudflare) (its `peerDependencies`, and the warning its build prints) and [Cloudflare's OpenNext guide](https://developers.cloudflare.com/workers/framework-guides/web-apps/opennext/)
- vinext: the [`vinext` package's README](https://www.npmjs.com/package/vinext) and [Cloudflare's Next.js guide](https://developers.cloudflare.com/workers/framework-guides/web-apps/nextjs/)
- Next.js: [Deploying](https://nextjs.org/docs/app/getting-started/deploying)
- Upwind: [Next.js support](/docs/concepts/nextjs-support) and [Release status](/docs/resources/release-status)

Something here out of date, or unfair to another project? [Open an issue](https://github.com/arkorlab/upwind/issues/new).
