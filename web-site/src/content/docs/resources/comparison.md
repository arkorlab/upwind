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
| You are on Vercel, and want to pay less or to serve from Cloudflare's larger network             | Upwind, on Next.js 16.2 or later. [What the move changes](#from-vercel-to-cloudflare)                                                           |
| You want to stay on Vercel                                                                       | Vercel. It runs your `next build` as it is, and Upwind adds nothing to a deployment there                                                       |
| One Node.js server is enough                                                                     | [`next start`](https://nextjs.org/docs/app/getting-started/deploying), which supports every Next.js feature                                     |
| You are on Next.js 16.2 or later, want to keep `next build`, and use Cache Components on Workers | Upwind                                                                                                                                          |

Whichever you pick, try it on your own app before you decide. You can do that with any of them on a branch, while your current hosting stays as it is.

## From Vercel to Cloudflare

Two reasons to move an app that already works on Vercel, taken from both companies' own pages as they were on 2026-12-25:

- **Price.** [Workers Paid](https://developers.cloudflare.com/workers/platform/pricing/) starts at $5 a month for the whole account and has no charge for data transfer. [Vercel Pro](https://vercel.com/docs/plans/pro-plan) starts at $20 a month, with $20 more for each additional paid seat. Both include some usage, and both charge for what goes past it.
- **Network.** Cloudflare's [network](https://www.cloudflare.com/network/) is in more than 330 cities. Vercel's [CDN](https://vercel.com/docs/regions) is in 94.

What you save depends on your team and your traffic, so work it out from your own usage. Vercel Pro includes 1 TB of data transfer, for example, and Vercel's Hobby plan is free, while Upwind needs Workers Paid. More cities put a server closer to more of your visitors, but we have not measured one against the other.

Both advantages are Cloudflare's, so OpenNext and vinext give you them too. What sets Upwind apart is how it gets there: it takes the output of your own `next build` through Next.js's Adapter API, rather than converting or reimplementing it. You can try it without leaving Vercel: [one project can deploy to both](/docs/get-started/existing-app#deploy-on-vercel-too).

## Side by side

|                            | Upwind 0.8.0                                                    | OpenNext (`@opennextjs/cloudflare` 1.21.2)                                                                                         | vinext 1.4.9                                                            |
| -------------------------- | --------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------- |
| **Build**                  | Your `next build`                                               | Your `next build`, then a conversion step                                                                                          | Vite. `next` need not be installed                                      |
| **Connects to Next.js by** | The Adapter API                                                 | The standalone output                                                                                                              | Its own implementation of the API                                       |
| **Next.js versions**       | `>=16.2.0 <17`                                                  | `>=15.5.31 <16` or `>=16.5.2`                                                                                                      | Targets 16.x                                                            |
| **Bundler**                | Turbopack. Webpack is experimental for server-rendered routes   | That of your `next build`                                                                                                          | Vite 8                                                                  |
| **Cache Components**       | Supported. See [what we checked](/docs/deploy/cache-components) | Its build warns that they are "not fully supported on Cloudflare yet"; Cloudflare's guide lists PPR and `"use cache"` as supported | Incomplete, by its own README: `"use cache"` is "partially implemented" |
| **Bindings in your code**  | `@stayingupwind/sdk` for D1, KV and R2                          | `getCloudflareContext()`                                                                                                           | `import { env } from 'cloudflare:workers'`                              |
| **Existing KV, R2 and D1** | Not adopted                                                     | Bound through your Wrangler configuration                                                                                          | Bound through your Cloudflare configuration                             |
| **Runs on**                | Cloudflare Workers, Node.js, and hosts that take the bundle     | Cloudflare Workers. OpenNext has separate adapters for other platforms                                                             | Cloudflare Workers and Node.js; others through Nitro                    |
| **Made by**                | Arkor                                                           | The OpenNext project                                                                                                               | Cloudflare                                                              |
| **Maturity**               | Before 1.0                                                      | 1.x                                                                                                                                | 1.x. Its README says it is not yet a drop-in replacement for every app  |
| **License**                | MIT or Apache-2.0                                               | MIT                                                                                                                                | MIT                                                                     |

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

**Next.js's own tests.** On 2026-12-25 we ran the deployment test suite of Next.js 16.5.3 against all three: 1,288 test files, 4,905 cases once those that Next.js itself skips for deployments are left out. Where a tool could build the app, its own local runtime served it, on Node.js 24 and workerd, with no Cloudflare account.

| Result of a case      | Upwind | OpenNext 1.21.2 | vinext 1.4.9 |
| --------------------- | ------ | --------------- | ------------ |
| Passed                | 4,785  | 3,715           | 3,674        |
| Failed                | 0      | 1,109           | 1,147        |
| Not counted as either | 120    | 81              | 84           |

Before you read it as a ranking:

- **We are not neutral here.** We develop Upwind against this suite and run it every night, and we fix what it finds. The setup for the other two is ours, and neither project has checked it. One of vinext's failures came from that setup, and passes now that we have corrected it.
- **It measures likeness to `next build` and Vercel's deployment, in detail.** Some cases read the messages `next build` prints, which vinext never runs, and some test one behavior in dozens of variations. An app can work well on a tool that fails them.
- **The failures gather in a few places.** OpenNext [does not support the Edge runtime yet](https://opennext.js.org/cloudflare/get-started), and an app that a tool cannot build or serve fails every case written for it: that happened to 108 test files with OpenNext and 38 with vinext. For both, many are Cache Components and prefetching, which vinext's README calls incomplete.
- **"Not counted" is our reading.** Those cases ask for something only Vercel's infrastructure does, or that the environment or the test itself prevents. [The list, with reasons](https://github.com/arkorlab/upwind/blob/main/tools/deploy-tests/REVIEWED.md), was written while testing Upwind, and applies to another tool only where it fails in the same way.
- **"Passed" includes a few that Next.js marks as expected to fail when deployed.** Where such a case completes all the same, we count it as passed: 10 for Upwind, 6 for OpenNext and 7 for vinext.
- **Nothing ran on Cloudflare's network.** Local runs do not show several locations, real KV, R2 or D1, or speed.

The runs are public: [Upwind](https://github.com/arkorlab/upwind/actions/runs/51758240320) (built from source, [`96e79f1`](https://github.com/arkorlab/upwind/commit/96e79f1c), after 0.8.1), [OpenNext](https://github.com/arkorlab/upwind/actions/runs/51734164043) and [vinext](https://github.com/arkorlab/upwind/actions/runs/51748103096). [The tool that ran them](https://github.com/arkorlab/upwind/tree/main/tools/deploy-tests#to-compare-with) is in our repository, and [the results we publish for Upwind](https://www.arkor.dev/adapter-api) have a page of their own.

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
- Vercel: [Pro plan](https://vercel.com/docs/plans/pro-plan), [Flat Rate CDN](https://vercel.com/docs/pricing/flat-rate-cdn) and [Regions](https://vercel.com/docs/regions)
- Cloudflare: [Workers pricing](https://developers.cloudflare.com/workers/platform/pricing/) and [Network](https://www.cloudflare.com/network/)
- Upwind: [Next.js support](/docs/concepts/nextjs-support) and [Release status](/docs/resources/release-status)

Something here out of date, or unfair to another project? [Open an issue](https://github.com/arkorlab/upwind/issues/new).
