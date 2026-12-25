---
title: Upwind, OpenNext and vinext compared
description: Three ways to run Next.js on Cloudflare Workers, beside Vercel and `next start` — how each one builds, which Next.js it takes, Cache Components, bindings, test results, build times, and how to choose.
sidebar: Compared with OpenNext and vinext
---

All three run a Next.js app on Cloudflare Workers. They differ in what does the building:

- **Upwind** runs your own `next build` and receives its output through Next.js's Adapter API.
- **OpenNext** runs your own `next build` and then converts the standalone output for Workers.
- **vinext** does not run `next build`. It reimplements the Next.js API on Vite.

Upwind is ours. Facts about the other projects come from their own packages and documentation, [linked below](#sources), as they were on 2026-12-24.

## Which one to choose

| Your situation                                                                                | Start with                                                                            |
| --------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------- |
| You want to keep `next build` and use Cache Components on Workers                             | Upwind                                                                                |
| You want the tool that fails the fewest of Next.js's own deployment tests                     | Upwind. [The results](#nextjss-own-tests)                                             |
| You are on Vercel, and want to pay less or to serve from Cloudflare's larger network          | Upwind. [What you gain](#from-vercel-to-cloudflare)                                   |
| You want to keep `next build`, on Workers or on a Node.js server of your own                  | Upwind. [The Node.js target](/docs/deploy/node)                                       |
| You want what Cloudflare recommends for a new app, and Vite suits you                         | [vinext](https://developers.cloudflare.com/workers/framework-guides/web-apps/nextjs/) |
| You are on Next.js 15, or need a 1.x release                                                  | [OpenNext](https://opennext.js.org/cloudflare)                                        |
| Your app must keep using KV, R2 or D1 resources that already exist on your Cloudflare account | OpenNext or vinext. `upwind deploy` creates new stores                                |
| You want to stay on Vercel                                                                    | Vercel, which runs your `next build` as it is                                         |
| One Node.js server is enough                                                                  | [`next start`](https://nextjs.org/docs/app/getting-started/deploying)                 |

Upwind needs Next.js 16.2 or a later 16.x.

## From Vercel to Cloudflare

Upwind takes the Next.js app you run on Vercel to Cloudflare Workers, with your own `next build`. You gain on two counts:

- **A lower price to start from, and no charge for data transfer.** [Workers Paid](https://developers.cloudflare.com/workers/platform/pricing/), which Upwind deploys to, starts at $5 a month for the whole account. [Vercel Pro](https://vercel.com/docs/plans/pro-plan) starts at $20 a month, adds $20 for each additional paid seat, and charges for data transfer beyond what the plan includes.
- **A larger network.** Cloudflare's is in [more than 330 cities](https://www.cloudflare.com/network/). Vercel's CDN is in [94](https://vercel.com/docs/regions).

[One project can deploy to both](/docs/get-started/existing-app#deploy-on-vercel-too), so your site stays on Vercel until you switch your domain. Prices and city counts are as of 2026-12-25.

## Side by side

|                                                                                                                   | Upwind 0.9.0                                                    | OpenNext (`@opennextjs/cloudflare` 1.21.2)                                                                                         | vinext 1.4.9                                                            |
| ----------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------- |
| **Build**                                                                                                         | Your `next build`                                               | Your `next build`, then a conversion step                                                                                          | Vite. `next` need not be installed                                      |
| **Connects to Next.js by**                                                                                        | The Adapter API                                                 | The standalone output                                                                                                              | Its own implementation of the API                                       |
| **Next.js versions**                                                                                              | `>=16.2.0 <17`                                                  | `>=15.5.31 <16` or `>=16.5.2`                                                                                                      | Targets 16.x                                                            |
| **Bundler**                                                                                                       | Turbopack. Webpack is experimental for server-rendered routes   | That of your `next build`                                                                                                          | Vite 8                                                                  |
| **Cache Components**                                                                                              | Supported. See [what we checked](/docs/deploy/cache-components) | Its build warns that they are "not fully supported on Cloudflare yet"; Cloudflare's guide lists PPR and `"use cache"` as supported | Incomplete, by its own README: `"use cache"` is "partially implemented" |
| **Bindings in your code**                                                                                         | `@stayingupwind/sdk` for D1, KV and R2                          | `getCloudflareContext()`                                                                                                           | `import { env } from 'cloudflare:workers'`                              |
| **Existing KV, R2 and D1**                                                                                        | Not adopted                                                     | Bound through your Wrangler configuration                                                                                          | Bound through your Cloudflare configuration                             |
| **Runs on**                                                                                                       | Cloudflare Workers, Node.js, and hosts that take the bundle     | Cloudflare Workers. OpenNext has separate adapters for other platforms                                                             | Cloudflare Workers and Node.js; others through Nitro                    |
| **On Next.js's [verified adapter](https://nextjs.org/docs/app/getting-started/deploying#verified-adapters) list** | No                                                              | No                                                                                                                                 | No                                                                      |
| **Made by**                                                                                                       | Arkor                                                           | The OpenNext project                                                                                                               | Cloudflare                                                              |
| **Release**                                                                                                       | Before 1.0                                                      | 1.x                                                                                                                                | 1.x                                                                     |
| **License**                                                                                                       | MIT or Apache-2.0                                               | MIT                                                                                                                                | MIT                                                                     |

## What we measured

### Next.js's own tests

**Upwind failed none of them.** On 2026-12-25 we ran the deployment test suite of Next.js 16.5.3 against all three: 1,288 test files, and 4,905 cases after those that Next.js itself skips for deployments.

| Result of a case      | Upwind | OpenNext 1.21.2 | vinext 1.4.9 |
| --------------------- | ------ | --------------- | ------------ |
| Passed                | 4,785  | 3,715           | 3,674        |
| Failed                | 0      | 1,109           | 1,147 ¹      |
| Not counted as either | 120    | 81              | 84           |

- ¹ One of these came from our setup, and passes now that we have corrected it.

The suite checks in detail that an app builds and behaves as it does with `next build` and a deployment on Vercel. We run it against Upwind every night and fix what it finds. Many failures of the other two are in Cache Components and prefetching and, for OpenNext, in the Edge runtime, which it [does not support yet](https://opennext.js.org/cloudflare/get-started). They include every case of an app that the tool could not build or serve: 108 test files with OpenNext, and 38 with vinext.

**How we ran it.** We set up all three ourselves, and each tool's own local runtime served the apps, on Node.js 24 and workerd. "Not counted" are cases that need Vercel's infrastructure, or that the environment or the test itself prevents: [the list, with reasons](https://github.com/arkorlab/upwind/blob/main/tools/deploy-tests/REVIEWED.md). "Passed" includes the cases that Next.js expects to fail when deployed and that passed all the same: 10 for Upwind, 6 for OpenNext and 7 for vinext. The runs are public: [Upwind](https://github.com/arkorlab/upwind/actions/runs/51758240320) (built from source, [`96e79f1`](https://github.com/arkorlab/upwind/commit/96e79f1c), after 0.8.1), [OpenNext](https://github.com/arkorlab/upwind/actions/runs/51734164043) and [vinext](https://github.com/arkorlab/upwind/actions/runs/51748103096). [The tool that ran them](https://github.com/arkorlab/upwind/tree/main/tools/deploy-tests#to-compare-with) is in our repository.

### Cache Components

**Upwind is the only one of the three that passed all four checks.** We built a small app with Cache Components on 2026-12-23, and served it locally:

| Check                      | Upwind 0.7.0 | OpenNext 1.21.2 | vinext 1.4.9 |
| -------------------------- | ------------ | --------------- | ------------ |
| Static shell arrives first | pass         | pass ²          | fail ³       |
| Dynamic content streams    | pass         | pass ²          | pass         |
| `"use cache"` holds        | pass         | pass ²          | pass         |
| Revalidation by tag        | pass         | fail            | pass         |

- ² With `experimental.maxPostponedStateSize: '25mb'` in `next.config`. Without it, all four checks failed.
- ³ vinext renders the shell on request, not in the build.

### Build time and upload size

**Upwind built in about a third of OpenNext's time.** These are clean builds of a small app without Cache Components, the median of five on one Linux machine, on 2026-12-23. All three passed every check on that app.

| Tool                          | Clean build | Worker modules to upload    |
| ----------------------------- | ----------- | --------------------------- |
| `next build`, with no adapter | 3.3 s       | none                        |
| Upwind ⁴                      | 5.2 s       | 5.65 MiB                    |
| vinext 1.4.9                  | 6.7 s       | 3.28 MiB                    |
| OpenNext 1.21.2               | 14.5 s ⁵    | 6.28 MiB, 4.30 MiB minified |

- ⁴ Built from [#801](https://github.com/arkorlab/upwind/pull/801), the change that 0.8.0 released. Upwind 0.7.0 took 12.1 s and uploaded 6.83 MiB.
- ⁵ Including the Wrangler step that makes its Worker, 1.9 s.

[The full report](https://github.com/arkorlab/upwind/blob/main/benchmarks/build-comparison/REPORT.md) has the method, the spread of the results and what they apply to.

## Try Upwind beside what you have

`upwind try` says whether your app works with Upwind. It builds and checks a temporary copy, and changes nothing in the app:

```sh
npx upwind@latest try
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
- Vercel: [Pro plan](https://vercel.com/docs/plans/pro-plan) and [Regions](https://vercel.com/docs/regions)
- Cloudflare: [Workers pricing](https://developers.cloudflare.com/workers/platform/pricing/) and [Network](https://www.cloudflare.com/network/)
- Upwind: [Next.js support](/docs/concepts/nextjs-support) and [Release status](/docs/resources/release-status)

Something here out of date? [Open an issue](https://github.com/arkorlab/upwind/issues/new).
