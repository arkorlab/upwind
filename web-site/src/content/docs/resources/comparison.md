---
title: Upwind vs OpenNext vs vinext
description: Three ways to run Next.js on Cloudflare Workers, with the results of Next.js's own deployment tests, Cache Components checks and build times for each, what you gain over Vercel, and how to choose.
sidebar: Compared with OpenNext and vinext
---

All three run a Next.js app on Cloudflare Workers. **Upwind stays closest to Next.js:** it fails none of Next.js's own deployment tests, it is the only one that passes all four of our Cache Components checks, and its build is the shortest.

|                                                                  | Upwind     | OpenNext 1.21.2 | vinext 1.4.9 |
| ---------------------------------------------------------------- | ---------- | --------------- | ------------ |
| [Next.js's own deployment tests](#nextjss-own-tests), failed     | **0**      | 1,109           | 1,147        |
| [Cache Components](#cache-components), checks passed             | **4 of 4** | 3 of 4          | 3 of 4       |
| [Clean build](#build-time-and-upload-size) of the same small app | **2.9 s**  | 9.1 s           | 4.4 s        |

The difference comes from what does the building:

- **Upwind** runs your own `next build`, and Next.js hands it the output through its Adapter API.
- **OpenNext** runs your own `next build`, and then converts the standalone output for Workers.
- **vinext** does not run `next build`. It reimplements the Next.js API on Vite.

Upwind is ours. Facts about the other projects come from their own packages and documentation, [linked below](#sources), as they were on 2026-12-26.

## OpenNext or vinext?

Between those two, OpenNext keeps your own `next build` and also takes Next.js 15. vinext builds in half the time and uploads less, and replaces `next build` with its own implementation on Vite. On Next.js's own tests they are close: 1,109 failures and 1,147.

**Upwind does not make you pick one half.** It keeps your own `next build`, as OpenNext does, it builds faster than vinext, and it fails none of those tests. For an app on Next.js 16.2 or later, start with Upwind.

## Which one to choose

| Your situation                                                                       | Start with                                                                                                         |
| ------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------ |
| You want your app to do on Workers what it does with Next.js                         | Upwind. [No failure in Next.js's own tests](#nextjss-own-tests)                                                    |
| You use Cache Components, or are about to                                            | Upwind. [The only one that passes every check](#cache-components)                                                  |
| You are on Vercel, and want to pay less or to serve from Cloudflare's larger network | Upwind. [What you gain](#from-vercel-to-cloudflare)                                                                |
| You want one app for Workers and for a Node.js server of your own                    | Upwind. [The Node.js target](/docs/deploy/node)                                                                    |
| You are on Next.js 15 and cannot upgrade yet                                         | [OpenNext](https://opennext.js.org/cloudflare)                                                                     |
| You want to build with Vite rather than with `next build`                            | [vinext](https://developers.cloudflare.com/workers/framework-guides/web-apps/nextjs/), which Cloudflare recommends |

Upwind takes Next.js 16.2 and later 16.x. :badge[Next release]{tone="next"} It binds [the KV namespaces, R2 buckets and D1 databases you have](/docs/deploy/cloudflare#stores-you-already-have), with their data. With 0.9.0, that data is [copied into the stores a deploy makes, or reached over a service binding](/docs/resources/faq#can-i-connect-my-existing-kv-namespace-r2-bucket-or-d1-database).

## From Vercel to Cloudflare

Upwind takes the Next.js app you run on Vercel to Cloudflare Workers, with your own `next build`. You gain on two counts:

- **A lower price to start from, and no charge for data transfer.** [Workers Paid](https://developers.cloudflare.com/workers/platform/pricing/), which Upwind deploys to, starts at $5 a month for the whole account. [Vercel Pro](https://vercel.com/docs/plans/pro-plan) starts at $20 a month, adds $20 for each additional paid seat, and charges for data transfer beyond what the plan includes.
- **A larger network.** Cloudflare's is in [more than 330 cities](https://www.cloudflare.com/network/). Vercel's CDN is in [94](https://vercel.com/docs/regions).

[One project can deploy to both](/docs/get-started/existing-app#deploy-on-vercel-too), so your site stays on Vercel until you switch your domain. Prices and city counts are as of 2026-12-25.

## Side by side

|                            | Upwind 0.9.0                                                                                                    | OpenNext (`@opennextjs/cloudflare` 1.21.2)                                                                                         | vinext 1.4.9                                                                                                            |
| -------------------------- | --------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------- |
| **Build**                  | Your `next build`                                                                                               | Your `next build`, then a conversion step                                                                                          | Vite. `next` need not be installed                                                                                      |
| **Connects to Next.js by** | The Adapter API                                                                                                 | The standalone output                                                                                                              | Its own implementation of the API                                                                                       |
| **Next.js versions**       | `>=16.2.0 <17`                                                                                                  | `>=15.5.31 <16` or `>=16.5.2`                                                                                                      | Targets 16.x                                                                                                            |
| **Bundler**                | Turbopack. Webpack is experimental for server-rendered routes                                                   | That of your `next build`                                                                                                          | Vite 8                                                                                                                  |
| **Cache Components**       | Supported. [An example to run](/docs/deploy/cache-components)                                                   | Its build warns that they are "not fully supported on Cloudflare yet"; Cloudflare's guide lists PPR and `"use cache"` as supported | Incomplete, by its own README: `"use cache"` is "partially implemented"                                                 |
| **Storage in your code**   | `@stayingupwind/sdk` for D1, KV and R2, which `upwind deploy` makes                                             | `getCloudflareContext()`                                                                                                           | `import { env } from 'cloudflare:workers'`                                                                              |
| **Existing KV, R2 and D1** | Copied in, or reached over a service binding. :badge[Next release]{tone="next"} Bound through `deploy.bindings` | Bound through your Wrangler configuration                                                                                          | Bound through your Cloudflare configuration                                                                             |
| **Runs on**                | Cloudflare Workers, Node.js, and hosts that take the bundle                                                     | Cloudflare Workers. OpenNext has separate adapters for other platforms                                                             | Cloudflare Workers and Node.js; others through Nitro                                                                    |
| **Made by**                | Arkor                                                                                                           | The OpenNext project                                                                                                               | Cloudflare                                                                                                              |
| **Release**                | 0.x                                                                                                             | 1.x                                                                                                                                | 1.x, and "in beta" in [Cloudflare's guide](https://developers.cloudflare.com/workers/framework-guides/web-apps/nextjs/) |
| **License**                | MIT or Apache-2.0                                                                                               | MIT                                                                                                                                | MIT                                                                                                                     |

## What we measured

### Next.js's own tests

**Upwind failed none of them.** Next.js keeps a suite that checks in detail whether an app builds and behaves in a deployment as it should. On 2026-12-25 and 2026-12-26 we ran the one of Next.js 16.5.3 against all three: 1,288 test files, and 4,905 cases after those that Next.js itself skips for deployments.

| Result of a case      | Upwind 0.9.0 | OpenNext 1.21.2 | vinext 1.4.9 |
| --------------------- | ------------ | --------------- | ------------ |
| Passed                | 4,786        | 3,715           | 3,674        |
| Failed                | 0            | 1,109           | 1,147 ¹      |
| Not counted as either | 119          | 81              | 84           |

- ¹ One of these came from our setup, and passes now that we have corrected it.

We run the suite against Upwind every night, and fix what it finds. Many failures of the other two are in Cache Components and prefetching and, for OpenNext, in the Edge runtime, which it [does not support yet](https://opennext.js.org/cloudflare/get-started). They include every case of an app that the tool could not build or serve: 108 test files with OpenNext, and 38 with vinext.

**How we ran it.** We set up all three ourselves, and each tool's own local runtime served the apps, on Node.js 24 and workerd. "Not counted" are cases that need Vercel's infrastructure, or that the environment or the test itself prevents: [the list, with reasons](https://github.com/arkorlab/upwind/blob/main/tools/deploy-tests/REVIEWED.md). "Passed" includes the cases that Next.js expects to fail when deployed and that passed all the same: 10 for Upwind, 6 for OpenNext and 7 for vinext. The runs are public: [Upwind](https://github.com/arkorlab/upwind/actions/runs/51968340983), [OpenNext](https://github.com/arkorlab/upwind/actions/runs/51734164043) and [vinext](https://github.com/arkorlab/upwind/actions/runs/51748103096). [The tool that ran them](https://github.com/arkorlab/upwind/tree/main/tools/deploy-tests#to-compare-with) is in our repository.

### Cache Components

**Upwind is the only one of the three that passed all four checks.** We built a small app with Cache Components on 2026-12-26, and served it locally:

| Check                      | Upwind 0.9.0 | OpenNext 1.21.2 | vinext 1.4.9 |
| -------------------------- | ------------ | --------------- | ------------ |
| Static shell arrives first | pass         | pass ²          | fail ³       |
| Dynamic content streams    | pass         | pass ²          | pass         |
| `"use cache"` holds        | pass         | pass ²          | pass         |
| Revalidation by tag        | pass         | fail            | pass         |

- ² With `experimental.maxPostponedStateSize: '25mb'` in `next.config`. Without it, all four checks failed.
- ³ vinext renders the shell on request, not in the build.

### Build time and upload size

**Upwind built in a third of OpenNext's time, and two thirds of vinext's.** These are builds of a small app without Cache Components, the median of five on one Linux machine, on 2026-12-26. All three passed every check on that app.

| Tool                          | Clean build | After one file changed | Peak memory | Worker modules to upload    |
| ----------------------------- | ----------- | ---------------------- | ----------- | --------------------------- |
| `next build`, with no adapter | 2.0 s       | 0.7 s                  | 574 MiB     | none                        |
| Upwind 0.9.0                  | 2.9 s       | 1.7 s                  | 861 MiB     | 5.66 MiB                    |
| vinext 1.4.9                  | 4.4 s       | 3.1 s                  | 1,069 MiB   | 3.28 MiB                    |
| OpenNext 1.21.2 ⁴             | 9.1 s       | 7.7 s                  | 1,253 MiB   | 6.28 MiB, 4.30 MiB minified |

- ⁴ Including the Wrangler step that makes its Worker, 1.2 s.

[The full report](https://github.com/arkorlab/upwind/blob/main/benchmarks/build-comparison/REPORT.md) has the method, every range, and how to run it yourself.

## Try Upwind beside what you have

`upwind try` says whether your app works with Upwind. It builds and checks a temporary copy, and changes nothing in the app:

```sh
npx upwind@latest try
```

If you use one of the others today, see [Move from OpenNext](/docs/get-started/from-opennext) or [Move from vinext](/docs/get-started/from-vinext). If you are on Vercel, you can [keep deploying there](/docs/deploy/vercel) from the same repository while you test.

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
