---
title: Upwind, OpenNext and vinext compared
description: Three ways to run Next.js on Cloudflare Workers, with the results of Next.js's own deployment tests, what Cache Components do and the build times of each, what you gain over Vercel, and how to choose.
sidebar: Compared with OpenNext and vinext
---

All three run a Next.js app on Cloudflare Workers. **In Next.js's own deployment tests, Upwind is the closest of the three to `next start`:** of the 4,778 cases that `next start` passes, it fails 20. We make Upwind, and develop it against these tests.

|                                                                                                                         | Upwind | OpenNext 1.21.2 | vinext 1.4.9 |
| ----------------------------------------------------------------------------------------------------------------------- | ------ | --------------- | ------------ |
| [Next.js's own deployment tests](#nextjss-own-tests), failed of 4,778                                                   | **20** | 948             | 1,109        |
| … stopped by something the tool documents as unsupported or incomplete                                                  | 4      | 544             | 489          |
| [Cache Components](#cache-components): the static shell is made by the build                                            | yes    | yes             | no           |
| [Cache Components](#cache-components): a tag replaces a prerendered page                                                | yes    | no              | yes          |
| [Clean build](#build-time-and-upload-size) of five apps, with prerendering in all three: time as a multiple of Upwind's | 1      | 2.3 to 3.3      | 1.1 to 1.5   |

The difference comes from what does the building:

- **Upwind** runs your own `next build`, and Next.js hands it the output through its Adapter API.
- **OpenNext** runs your own `next build`, and then converts the standalone output for Workers.
- **vinext** does not run `next build`. It reimplements the Next.js API on Vite.

Facts about the other projects come from their own packages and documentation, [linked below](#sources), as they were on 2026-12-26.

## Which one to choose

| Your situation                                                                              | Start with                                                                                                         |
| ------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------ |
| You want your app to do on Workers what it does with Next.js                                | Upwind. [The fewest failures in Next.js's own tests](#nextjss-own-tests)                                           |
| You use Cache Components, or are about to                                                   | Upwind. [The build makes the shell, and a tag replaces it](#cache-components)                                      |
| You are on Vercel, and want to pay less or to serve from Cloudflare's larger network        | Upwind. [What you gain](#from-vercel-to-cloudflare)                                                                |
| You want one app for Workers and for a Node.js server of your own                           | Upwind. [The Node.js target](/docs/deploy/node)                                                                    |
| You are on Next.js 15 and cannot upgrade yet                                                | [OpenNext](https://opennext.js.org/cloudflare)                                                                     |
| You want to build with Vite rather than with `next build`, or to upload the smallest Worker | [vinext](https://developers.cloudflare.com/workers/framework-guides/web-apps/nextjs/), which Cloudflare recommends |

Upwind takes Next.js 16.2 and later 16.x. Data you already have in KV, R2 or D1 is [copied into the stores a deploy makes, or reached over a service binding](/docs/resources/faq#can-i-connect-my-existing-kv-namespace-r2-bucket-or-d1-database).

## From Vercel to Cloudflare

Upwind takes the Next.js app you run on Vercel to Cloudflare Workers, with your own `next build`. You gain on two counts:

- **A lower price to start from, and no charge for data transfer.** [Workers Paid](https://developers.cloudflare.com/workers/platform/pricing/), which Upwind deploys to, starts at $5 a month for the whole account. [Vercel Pro](https://vercel.com/docs/plans/pro-plan) starts at $20 a month, adds $20 for each additional paid seat, and charges for data transfer beyond what the plan includes.
- **A larger network.** Cloudflare's is in [more than 330 cities](https://www.cloudflare.com/network/). Vercel's CDN is in [94](https://vercel.com/docs/regions).

[One project can deploy to both](/docs/get-started/existing-app#deploy-on-vercel-too), so your site stays on Vercel until you switch your domain. Prices and city counts are as of 2026-12-25.

## Side by side

|                            | Upwind 0.9.0                                                        | OpenNext (`@opennextjs/cloudflare` 1.21.2)                                                                                         | vinext 1.4.9                                                                                                            |
| -------------------------- | ------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------- |
| **Build**                  | Your `next build`                                                   | Your `next build`, then a conversion step                                                                                          | Vite. `next` need not be installed                                                                                      |
| **Connects to Next.js by** | The Adapter API                                                     | The standalone output                                                                                                              | Its own implementation of the API                                                                                       |
| **Next.js versions**       | `>=16.2.0 <17`                                                      | `>=15.5.31 <16` or `>=16.5.2`                                                                                                      | Targets 16.x                                                                                                            |
| **Bundler**                | Turbopack. Webpack is experimental for server-rendered routes       | That of your `next build`                                                                                                          | Vite 8                                                                                                                  |
| **Cache Components**       | Supported. [An example to run](/docs/deploy/cache-components)       | Its build warns that they are "not fully supported on Cloudflare yet"; Cloudflare's guide lists PPR and `"use cache"` as supported | Incomplete, by its own README: `"use cache"` is "partially implemented"                                                 |
| **Storage in your code**   | `@stayingupwind/sdk` for D1, KV and R2, which `upwind deploy` makes | `getCloudflareContext()`                                                                                                           | `import { env } from 'cloudflare:workers'`                                                                              |
| **Existing KV, R2 and D1** | Copied in, or reached over a service binding                        | Bound through your Wrangler configuration                                                                                          | Bound through your Cloudflare configuration                                                                             |
| **Runs on**                | Cloudflare Workers, Node.js, and hosts that take the bundle         | Cloudflare Workers. OpenNext has separate adapters for other platforms                                                             | Cloudflare Workers and Node.js; others through Nitro                                                                    |
| **Made by**                | Arkor                                                               | The OpenNext project                                                                                                               | Cloudflare                                                                                                              |
| **Release**                | 0.x                                                                 | 1.x                                                                                                                                | 1.x, and "in beta" in [Cloudflare's guide](https://developers.cloudflare.com/workers/framework-guides/web-apps/nextjs/) |
| **License**                | MIT or Apache-2.0                                                   | MIT                                                                                                                                | MIT                                                                                                                     |

## What we measured

### Next.js's own tests

**Of 4,778 cases, Upwind fails 20, OpenNext 948 and vinext 1,109.** Next.js keeps a suite that checks in detail whether an app builds and behaves in a deployment as it should. On 2026-12-27 we ran the one of Next.js 16.5.3 against all three, and against `next build` and `next start` with no adapter. A case counts when `next start` passes it, and then it counts for all three.

| Cases                                                                    | Upwind 0.9.0 | OpenNext 1.21.2 | vinext 1.4.9 |
| ------------------------------------------------------------------------ | ------------ | --------------- | ------------ |
| Passed                                                                   | 4,758        | 3,830           | 3,669        |
| Failed                                                                   | 20           | 948             | 1,109        |
| … stopped by something the tool documents as unsupported or incomplete ¹ | 4            | 544             | 489          |
| … on Next.js's internals, or for what a local preview lacks ²            | 12           | 27              | 164          |
| … for other reasons                                                      | 4            | 377             | 456          |
| Test files with a failed case, of 958                                    | 6            | 165             | 319          |

- ¹ Upwind: native addons. OpenNext: the [Edge runtime](https://opennext.js.org/cloudflare/get-started). One Edge route stops the build of a whole app, so 394 of these cases are about something else, and 293 of those pass once the route runs on Node.js. vinext: partial shells, prefetching by segment and the other gaps its README lists.
- ² Such as the wording of `next build`, a private header, or compression, which Cloudflare's network does. Also pictures with a broken EXIF, on which the local stand-in for Cloudflare Images hangs with all three. Next.js cleans such a file first, and we have not tried them on Cloudflare. We judged which cases these are.

**They change a little from run to run.** We ran the files with unsteady cases five more times. With those results, Upwind fails 20 to 22, OpenNext 946 to 948 and vinext 1,106 to 1,109. The run in the table has the fewest of Upwind's failures, and the most of the other two's.

**What the numbers do not say.** Everything ran in each tool's own local preview, on Node.js 24 and workerd. Nothing was deployed to Cloudflare. The one time all three were, on 2026-12-25 with Upwind 0.8.1 and our older count, Upwind failed 307 cases, OpenNext 1,338 and vinext 1,307 ([the run](https://github.com/arkorlab/upwind/actions/runs/51728524661)). We work against this suite every night, and the other two projects have priorities of their own. Between the other two, OpenNext passes more of the test files whole (793 against 639 of 958), while the difference in cases hangs on a few large files.

**A correction.** Until 2026-12-27 this page said that Upwind failed none of these tests, OpenNext 1,109 and vinext 1,147. Failures of Upwind that we could explain had been left out of its count, and in some tests we had set the other two up wrongly. [The audit](https://github.com/arkorlab/upwind/tree/main/benchmarks/compatibility-audit) has what was wrong, the public runs, and every failure, with its cause as far as we know it. [The tool that ran them](https://github.com/arkorlab/upwind/tree/main/tools/deploy-tests#to-compare-with) is in our repository.

### Cache Components

**All three send the static shell first and stream the rest. OpenNext does not replace a prerendered page by its tag, and vinext does not make the shell in the build.** We built a small app with Cache Components on 2026-12-27, and served it locally:

| What it does                                          | Upwind 0.9.0 | OpenNext 1.21.2 | vinext 1.4.9 |
| ----------------------------------------------------- | ------------ | --------------- | ------------ |
| The static shell is sent before dynamic content       | yes          | yes ³           | yes          |
| The static shell is made by the build                 | yes          | yes             | no ⁴         |
| Dynamic content streams                               | yes          | yes ³           | yes          |
| `"use cache"` is reused                               | yes          | yes ³           | yes          |
| Revalidating a tag replaces data read at request time | yes          | yes ³           | yes          |
| Revalidating a tag replaces a prerendered page        | yes          | no ⁵            | yes          |

- ³ With `experimental.maxPostponedStateSize: '25mb'` in `next.config`, which OpenNext's documentation does not mention. Without it, nothing dynamic follows the shell in the document. The tests above ran without it.
- ⁴ vinext makes the shell on the first request, and reuses what is cached in it.
- ⁵ [A pull request](https://github.com/opennextjs/opennextjs-cloudflare/pull/1318) that was open on 2026-12-27 makes it work.

These are six things one app does, and not all of Cache Components.

### Build time and upload size

**With prerendering in all three, OpenNext took 2.3 to 3.3 times as long as Upwind to build the five apps we tried, and vinext 1.1 to 1.5 times.** The widest gap is with the smallest app, which is the one below: no Cache Components, the median of ten builds on one Linux machine, on 2026-12-27. All three passed every check on it. vinext prerenders only where it is told to, and we told it to.

| Tool                          | Clean build | After one file changed | Peak memory | Worker modules to upload    |
| ----------------------------- | ----------- | ---------------------- | ----------- | --------------------------- |
| `next build`, with no adapter | 3.0 s       | 1.1 s                  | 564 MiB     | none                        |
| Upwind 0.9.0                  | 4.3 s       | 2.6 s                  | 874 MiB     | 5.66 MiB                    |
| vinext 1.4.9                  | 6.5 s       | 5.0 s                  | 1,059 MiB   | 3.28 MiB                    |
| OpenNext 1.21.2 ⁶             | 14.1 s      | 12.2 s                 | 1,264 MiB   | 6.28 MiB, 4.30 MiB minified |

- ⁶ Including the Wrangler step that makes its Worker, 2.0 s.

**For the other four apps vinext took 1.1 to 1.2 times as long, which is too little for us to call a difference. As it is by default, it prerenders nothing, and is then faster than Upwind for some apps:** 4.6 s against 6.4 s for one of 510 static pages.

Gzipped, Upwind's upload is the largest of the three: 1.72 MiB, against 1.61 MiB for OpenNext and 1.20 MiB for vinext.

[The full report](https://github.com/arkorlab/upwind/blob/main/benchmarks/build-comparison/REPORT.md) has the method, every range, and how to run it yourself.

## Try Upwind beside what you have

`upwind try` says whether your app works with Upwind. It builds and checks a temporary copy, and changes nothing in the app:

```sh
npx upwind@latest try
```

If you use OpenNext today, see [Move from OpenNext](/docs/get-started/from-opennext). If you are on Vercel, you can [keep deploying there](/docs/deploy/vercel) from the same repository while you test.

:::prompt{title="Compare the options for this app" description="Paste into a coding agent in your Next.js app. It reads the app, tries it with Upwind on a temporary copy, and recommends one of the options, without changing anything."}
Tell me which way of running this Next.js app on Cloudflare Workers fits it best: Upwind, OpenNext (`@opennextjs/cloudflare`) or vinext. Do not change any file of the app, install anything into it or deploy.

1. Read the installed Next.js version, the bundler the build uses, whether `cacheComponents` is on, every Cloudflare binding and whether it points at a resource that already exists, and where the app is deployed today.
2. If the installed Next.js is 16.2 or a later 16.x, run `npx upwind@latest try` in the app's directory. It builds and checks a temporary copy, and changes nothing in the app. Keep what it prints.
3. Read https://upwind.surf/docs/resources/comparison.md for the results of Next.js's own deployment tests, the Cache Components checks and the build times of all three, and each project's own current documentation for the versions and features this app needs.
4. Recommend one for this app. Say what the app would gain, what has to change in it, and the first command to run. Where a tool cannot run this app, say why.

Link the source of every claim about a tool.
:::

## Sources

- OpenNext: the [`@opennextjs/cloudflare` package](https://www.npmjs.com/package/@opennextjs/cloudflare) (its `peerDependencies`, and the warning its build prints) and [Cloudflare's OpenNext guide](https://developers.cloudflare.com/workers/framework-guides/web-apps/opennext/)
- vinext: the [`vinext` package's README](https://www.npmjs.com/package/vinext) and [Cloudflare's Next.js guide](https://developers.cloudflare.com/workers/framework-guides/web-apps/nextjs/)
- Vercel: [Pro plan](https://vercel.com/docs/plans/pro-plan) and [Regions](https://vercel.com/docs/regions)
- Cloudflare: [Workers pricing](https://developers.cloudflare.com/workers/platform/pricing/) and [Network](https://www.cloudflare.com/network/)
- Upwind: [Next.js support](/docs/concepts/nextjs-support) and [Release status](/docs/resources/release-status)

Something here out of date? [Open an issue](https://github.com/arkorlab/upwind/issues/new).
