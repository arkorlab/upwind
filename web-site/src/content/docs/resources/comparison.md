---
title: Upwind, OpenNext and vinext compared
description: Three ways to run Next.js on Cloudflare Workers, with the results of Next.js's own deployment tests, Cache Components checks and build times for each, what you gain over Vercel, and how to choose.
sidebar: Compared with OpenNext and vinext
---

We tested three ways to run Next.js on Workers using local workerd. Read the [test verdicts](#nextjss-own-tests), [cache observations](#cache-components) and [build boundaries](#build-time-and-upload-size) in light of how each tool works.

- **Upwind** runs your own `next build`, and Next.js hands it the output through its Adapter API.
- **OpenNext** runs your own `next build`, and then converts the standalone output for Workers.
- **vinext** does not run `next build`. It reimplements the Next.js API on Vite.

Upwind is ours. Facts about the other projects come from their own packages and documentation, [linked below](#sources), as they were on 2026-12-26.

## Which one to choose

| Your situation                                                                       | Start with                                                                                                         |
| ------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------ |
| You are on Vercel, and want to pay less or to serve from Cloudflare's larger network | Upwind. [What you gain](#from-vercel-to-cloudflare)                                                                |
| You want one app for Workers and for a Node.js server of your own                    | Upwind. [The Node.js target](/docs/deploy/node)                                                                    |
| You are on Next.js 15 and cannot upgrade yet                                         | [OpenNext](https://opennext.js.org/cloudflare)                                                                     |
| You want to build with Vite rather than with `next build`                            | [vinext](https://developers.cloudflare.com/workers/framework-guides/web-apps/nextjs/), which Cloudflare recommends |

Upwind takes Next.js 16.2 and later 16.x. Data you already have in KV, R2 or D1 is [copied into the stores a deploy makes, or reached over a service binding](/docs/resources/faq#can-i-connect-my-existing-kv-namespace-r2-bucket-or-d1-database).

## From Vercel to Cloudflare

Upwind takes the Next.js app you run on Vercel to Cloudflare Workers, with your own `next build`. You gain on two counts:

- **A lower price to start from, and no charge for data transfer.** [Workers Paid](https://developers.cloudflare.com/workers/platform/pricing/), which Upwind deploys to, starts at $5 a month for the whole account. [Vercel Pro](https://vercel.com/docs/plans/pro-plan) starts at $20 a month, adds $20 for each additional paid seat, and charges for data transfer beyond what the plan includes.
- **A larger network.** Cloudflare's is in [more than 330 cities](https://www.cloudflare.com/network/). Vercel's CDN is in [94](https://vercel.com/docs/regions).

[One project can deploy to both](/docs/get-started/existing-app#deploy-on-vercel-too), so your site stays on Vercel until you switch your domain. Prices and city counts are as of 2026-12-25.

## Side by side

|                            | Upwind 0.9.0                                                                                 | OpenNext (`@opennextjs/cloudflare` 1.21.2)                                                                                         | vinext 1.4.9                                                                                                            |
| -------------------------- | -------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------- |
| **Build**                  | Your `next build`                                                                            | Your `next build`, then a conversion step                                                                                          | Vite. `next` need not be installed                                                                                      |
| **Connects to Next.js by** | The Adapter API                                                                              | The standalone output                                                                                                              | Its own implementation of the API                                                                                       |
| **Next.js versions**       | `>=16.2.0 <17`                                                                               | `>=15.5.31 <16` or `>=16.5.2`                                                                                                      | Targets 16.x                                                                                                            |
| **Bundler**                | Turbopack. Webpack is experimental for server-rendered routes                                | That of your `next build`                                                                                                          | Vite 8                                                                                                                  |
| **Cache Components**       | [Tested example](/docs/deploy/cache-components). Resume-cache inflation is capped at 128 MiB | Its build warns that they are "not fully supported on Cloudflare yet"; Cloudflare's guide lists PPR and `"use cache"` as supported | Incomplete, by its own README: `"use cache"` is "partially implemented"                                                 |
| **Storage in your code**   | `@stayingupwind/sdk` for D1, KV and R2, which `upwind deploy` makes                          | `getCloudflareContext()`                                                                                                           | `import { env } from 'cloudflare:workers'`                                                                              |
| **Existing KV, R2 and D1** | Copied in, or reached over a service binding                                                 | Bound through your Wrangler configuration                                                                                          | Bound through your Cloudflare configuration                                                                             |
| **Runs on**                | Cloudflare Workers, Node.js, and hosts that take the bundle                                  | Cloudflare Workers. OpenNext has separate adapters for other platforms                                                             | Cloudflare Workers and Node.js; others through Nitro                                                                    |
| **Made by**                | Arkor                                                                                        | The OpenNext project                                                                                                               | Cloudflare                                                                                                              |
| **Release**                | 0.x                                                                                          | 1.x                                                                                                                                | 1.x, and "in beta" in [Cloudflare's guide](https://developers.cloudflare.com/workers/framework-guides/web-apps/nextjs/) |
| **License**                | MIT or Apache-2.0                                                                            | MIT                                                                                                                                | MIT                                                                                                                     |

## What we measured

### Next.js's own tests

On December 27, 2026 we ran Next.js 16.5.3 with the [same corrected harness](https://github.com/arkorlab/upwind/commit/17267acfeb73877ad9fbe8416f14d63c8ca59eaa) on Node 24.24.0. All three registered the same 4,905 non-pending cases. Our Form synchronization patch was common to all three. Local workerd was 1.20261208.1 for Upwind and 1.20261217.1 for the other two. These are the raw Jest statuses. They cannot establish a product ranking.

| Jest    | Upwind 0.9.0 | OpenNext 1.21.2 | vinext 1.4.9 |
| ------- | -----------: | --------------: | -----------: |
| passed  |        4,777 |           3,766 |        3,707 |
| failed  |          128 |           1,139 |        1,198 |
| pending |        6,161 |           6,161 |        6,161 |

[Upwind](https://github.com/arkorlab/upwind/actions/runs/52062472549) · [OpenNext](https://github.com/arkorlab/upwind/actions/runs/52062476253) · [vinext](https://github.com/arkorlab/upwind/actions/runs/52062479394)

We withdrew the zero-failure claim. Our old scoring credited Upwind for failing the `/_error` 404 assertion and counted OpenNext and vinext as failures for satisfying it. The new CI judge records one Upwind failure. Jest passes still include failed bodies and empty tests. Respectively 4, 539 and 174 cases were blocked at build or startup, including one OpenNext port conflict. A single build error can prevent hundreds of assertions.

We develop Upwind against these tests and configured all three products ourselves. We corrected OpenNext's type checking, asset routing and nested output paths, vinext's preview environment and prerendering for an immutable application, and the shared Form wait. The [audit, including previous results and case IDs](https://github.com/arkorlab/upwind/blob/a5a69c769f2b58001922fb8e2209aa958ac3ff75/benchmarks/compatibility-audit/REPORT.md) separates changes we could explain from unresolved failures.

### Cache Components

These observations cover one small app on December 26, 2026. They establish no general compatibility guarantee.

| Check                                        | Upwind 0.9.0 | OpenNext 1.21.2      | vinext 1.4.9 |
| -------------------------------------------- | ------------ | -------------------- | ------------ |
| Shell arrives before dynamic content         | pass         | pass ²               | pass ³       |
| Dynamic content streams                      | pass         | pass ²               | pass         |
| `"use cache"` holds                          | pass         | pass ²               | pass         |
| Runtime value changed after tag revalidation | yes          | yes (290 ms)         | yes          |
| Shell changed after tag revalidation         | yes          | unseen in about 20 s | yes          |

- ² With `experimental.maxPostponedStateSize: '25mb'` in `next.config`. In a separate control at the default limit, the shell arrived but neither delayed marker appeared. We could not test tag refresh in that run.
- ³ On vinext the shell arrived at 12 ms and the dynamic parts at 409 and 1,610 ms. A cached value’s timestamp cannot establish when HTML was generated.

The original probe stopped reading responses early. The 20 seconds were an observation window chosen for this probe.

The [December 27 controls](https://github.com/arkorlab/upwind/blob/a5a69c769f2b58001922fb8e2209aa958ac3ff75/benchmarks/compatibility-audit/reproductions/build/ci/README.md) observed an early warm shell and runtime tag refresh in all six trials per product. The OpenNext shell remained stale in all six observation windows with the override. Production behavior is unverified.

### Build time and upload size

In the December 27 [build audit](https://github.com/arkorlab/upwind/blob/a5a69c769f2b58001922fb8e2209aa958ac3ff75/benchmarks/compatibility-audit/reproductions/build/ci/README.md), the clean medians on the core app were 3.07 s for Upwind’s offline deployment build, 8.71 s for OpenNext including Wrangler (7.53 s before it), and 4.25 s for vinext. Each had five clean trials. Deployment and validation steps differ.

Historical medians of five runs on a small Linux fixture. Upwind produced a preview build. Only OpenNext included a Wrangler dry run. These timings cannot establish which deploys fastest.

| Tool                          | Clean build | After one file changed | Peak memory | Worker modules to upload |
| ----------------------------- | ----------- | ---------------------- | ----------- | ------------------------ |
| `next build`, with no adapter | 2.0 s       | 0.7 s                  | 574 MiB     | none                     |
| Upwind 0.9.0                  | 2.872 s     | 1.7 s                  | 861 MiB     | 5.66 MiB                 |
| vinext 1.4.9                  | 4.355 s     | 3.1 s                  | 1,069 MiB   | 3.28 MiB                 |
| OpenNext 1.21.2 ⁴             | 9.048 s     | 7.7 s                  | 1,253 MiB   | 6.28 MiB                 |

- ⁴ Including the Wrangler step that makes its Worker, 1.2 s.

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
