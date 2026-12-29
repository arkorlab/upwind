---
title: Upwind vs OpenNext vs vinext
description: Three ways to run Next.js on Cloudflare Workers, what does the building in each, what we saw of Cache Components and build times, what you gain over Vercel, and how to choose.
sidebar: Compared with OpenNext and vinext
---

All three run a Next.js app on Cloudflare Workers. What sets them apart is what does the building:

- **Upwind** runs your own `next build`, and Next.js hands it the output through its Adapter API.
- **OpenNext** runs your own `next build`, and then converts the standalone output for Workers.
- **vinext** does not run `next build`. It reimplements the Next.js API on Vite.

**We have withdrawn our counts of Next.js's own deployment tests for the three,** and the ranking that rested on them. [What was wrong](#nextjss-own-tests)

Upwind is ours. Facts about the other projects come from their own packages and documentation, [linked below](#sources), as they were on 2026-12-26.

## OpenNext or vinext?

Between those two, OpenNext keeps your own `next build` and also takes Next.js 15. vinext replaces `next build` with its own implementation on Vite. It built [the one small app we measured](#build-time-and-upload-size) in half the time, and uploads less.

**Upwind does not make you pick one half.** It keeps your own `next build`, as OpenNext does, and built that app faster than vinext. For an app on Next.js 16.2 or later, [`upwind try`](#try-upwind-beside-what-you-have) says whether yours works with it.

## Which one to choose

| Your situation                                                                       | Start with                                                                                                         |
| ------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------ |
| You are on Vercel, and want to pay less or to serve from Cloudflare's larger network | Upwind. [What you gain](#from-vercel-to-cloudflare)                                                                |
| You want one app for Workers and for a Node.js server of your own                    | Upwind. [The Node.js target](/docs/deploy/node)                                                                    |
| You are on Next.js 15 and cannot upgrade yet                                         | [OpenNext](https://opennext.js.org/cloudflare)                                                                     |
| You want to build with Vite rather than with `next build`                            | [vinext](https://developers.cloudflare.com/workers/framework-guides/web-apps/nextjs/), which Cloudflare recommends |

Upwind takes Next.js 16.2 and later 16.x. It binds [the KV namespaces, R2 buckets and D1 databases you have](/docs/deploy/cloudflare#stores-you-already-have), with their data.

## From Vercel to Cloudflare

Upwind takes the Next.js app you run on Vercel to Cloudflare Workers, with your own `next build`. You gain on two counts:

- **A lower price to start from, and no charge for data transfer.** [Workers Paid](https://developers.cloudflare.com/workers/platform/pricing/), which Upwind deploys to, starts at $5 a month for the whole account. [Vercel Pro](https://vercel.com/docs/plans/pro-plan) starts at $20 a month, adds $20 for each additional paid seat, and charges for data transfer beyond what the plan includes.
- **A larger network.** Cloudflare's is in [more than 330 cities](https://www.cloudflare.com/network/). Vercel's CDN is in [94](https://vercel.com/docs/regions).

[One project can deploy to both](/docs/get-started/existing-app#deploy-on-vercel-too), so your site stays on Vercel until you switch your domain. Prices and city counts are as of 2026-12-25.

## Side by side

|                            | Upwind 0.10.0                                                       | OpenNext (`@opennextjs/cloudflare` 1.21.2)                                                                                         | vinext 1.4.9                                                                                                            |
| -------------------------- | ------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------- |
| **Build**                  | Your `next build`                                                   | Your `next build`, then a conversion step                                                                                          | Vite. `next` need not be installed                                                                                      |
| **Connects to Next.js by** | The Adapter API                                                     | The standalone output                                                                                                              | Its own implementation of the API                                                                                       |
| **Next.js versions**       | `>=16.2.0 <17`                                                      | `>=15.5.31 <16` or `>=16.5.2`                                                                                                      | Targets 16.x                                                                                                            |
| **Bundler**                | Turbopack. Webpack is experimental for server-rendered routes       | That of your `next build`                                                                                                          | Vite 8                                                                                                                  |
| **Cache Components**       | Supported. [An example to run](/docs/deploy/cache-components)       | Its build warns that they are "not fully supported on Cloudflare yet"; Cloudflare's guide lists PPR and `"use cache"` as supported | Incomplete, by its own README: `"use cache"` is "partially implemented"                                                 |
| **Storage in your code**   | `@stayingupwind/sdk` for D1, KV and R2, which `upwind deploy` makes | `getCloudflareContext()`                                                                                                           | `import { env } from 'cloudflare:workers'`                                                                              |
| **Existing KV, R2 and D1** | Bound through `deploy.bindings`                                     | Bound through your Wrangler configuration                                                                                          | Bound through your Cloudflare configuration                                                                             |
| **Runs on**                | Cloudflare Workers, Node.js, and hosts that take the bundle         | Cloudflare Workers. OpenNext has separate adapters for other platforms                                                             | Cloudflare Workers and Node.js; others through Nitro                                                                    |
| **Made by**                | Arkor                                                               | The OpenNext project                                                                                                               | Cloudflare                                                                                                              |
| **Release**                | 0.x                                                                 | 1.x                                                                                                                                | 1.x, and "in beta" in [Cloudflare's guide](https://developers.cloudflare.com/workers/framework-guides/web-apps/nextjs/) |
| **License**                | MIT or Apache-2.0                                                   | MIT                                                                                                                                | MIT                                                                                                                     |

## What we measured

### Next.js's own tests

**We withdrew the results that stood here on 2026-12-29.** Next.js keeps a suite that checks in detail whether an app builds and behaves in a deployment as it should. We ran the one of Next.js 16.5.3 against all three, each in its own local preview, and published how many cases each passed and failed. Those counts support neither a ranking of the three nor the claim that Upwind fails none:

- **Some failures of OpenNext and vinext came from our setup.** This page named one, of vinext's. There were more, and of both.
- **Upwind was credited with a case it fails.** Asked for `/_error`, `next start` answers 404, and Upwind 200. Next.js expects an adapter to fail that case, so Upwind's wrong answer was reported as a pass, and the right one of the other two as a failure.
- **Cases were left out unevenly.** The reasons for leaving one out had been written from Upwind's failures. Of the 119 cases left out for Upwind, 34 were counted as failures of OpenNext, and 34 as failures of vinext.
- **Failed cases are not separate faults.** An app that a tool could not build or serve failed many cases at once, whatever they were about.

[The record of the withdrawn results](https://github.com/arkorlab/upwind/blob/main/tools/deploy-tests/CORRECTIONS.md) has the runs, what was wrong, and what is still open. We will give results for the three again once the setup of each, and the counting, have been checked.

We still run the suite against Upwind [every night](https://github.com/arkorlab/upwind/actions/workflows/deploy-tests.yaml), and fix what it finds.

### Cache Components

**All three sent the static shell first, and streamed the rest.** They differed in who makes the shell, and in whether a tag replaces it. We built a small app with Cache Components on 2026-12-29, and served it locally:

| What we saw                                       | Upwind 0.10.0 | OpenNext 1.21.2 ¹ | vinext 1.4.9 |
| ------------------------------------------------- | ------------- | ----------------- | ------------ |
| The shell arrives before the dynamic content      | yes           | yes               | yes          |
| The shell is made in the build                    | yes           | yes               | no ²         |
| Dynamic content streams                           | yes           | yes               | yes          |
| `"use cache"` entries are reused                  | yes           | yes               | yes          |
| A tag replaces an entry that is read on a request | yes           | yes               | yes          |
| A tag replaces an entry in the shell              | yes           | no ³              | yes          |

- ¹ With `experimental.maxPostponedStateSize: '25mb'` in `next.config`. Without it, the dynamic parts did not arrive.
- ² The running Worker makes vinext's shell, and keeps the cached entry in it.
- ³ With `revalidateTag(tag, 'max')`, the old shell was still served after 20 s. With `{ expire: 0 }`, the page answered 500.

`next start` does all six. Upwind was the slowest of those that replaced the shell: 1.3 s after `revalidateTag(tag, 'max')`, where `next start` and vinext took 0.3 s.

This is one page on one machine, and no score of Cache Components. We did not measure a deployment, where an invalidation also has to reach other locations. [The report](https://github.com/arkorlab/upwind/blob/main/benchmarks/build-comparison/REPORT.md#cache-components-checked-again) has the times, the results with Upwind 0.9.0, and how to run it yourself.

**Corrected on 2026-12-29.** This page had counted four checks, and said that the shell did not arrive first with vinext. It does: after 13 ms, with the dynamic parts after 409 ms and 1,610 ms. That check had also asked that the build make the shell.

### Build time and upload size

**Upwind built in a third of OpenNext's time, and two thirds of vinext's.** These are builds of a small app without Cache Components, the median of five on one Linux machine, on 2026-12-26. All three passed every check on that app.

| Tool                          | Clean build | After one file changed | Peak memory | Worker modules to upload    |
| ----------------------------- | ----------- | ---------------------- | ----------- | --------------------------- |
| `next build`, with no adapter | 2.0 s       | 0.7 s                  | 574 MiB     | none                        |
| Upwind 0.9.0                  | 2.9 s       | 1.7 s                  | 861 MiB     | 5.66 MiB                    |
| vinext 1.4.9                  | 4.4 s       | 3.1 s                  | 1,069 MiB   | 3.28 MiB                    |
| OpenNext 1.21.2 ³             | 9.0 s       | 7.7 s                  | 1,253 MiB   | 6.28 MiB, 4.30 MiB minified |

- ³ Including the Wrangler step that makes its Worker, 1.2 s.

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
3. Read https://upwind.surf/docs/resources/comparison.md for how the three differ, and what was seen of Cache Components and build times, and each project's own current documentation for the versions and features this app needs.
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
