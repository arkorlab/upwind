---
title: Large applications
sidebar: Large apps
description: How to check the 64 MiB Cloudflare Worker limit, reduce the size of a Function, estimate build memory and prepare for automatic splitting in the next release.
---

By default, all of your app's server code is one Function, `app`: one Cloudflare Worker that can answer every route. A Worker may hold 64 MiB, and most apps are far inside that. :badge[Next release]{tone="next"} Where yours is not, `upwind deploy` builds it as several Workers instead, each holding the routes that share their code, and sends every request to the one its route is in. **You normally configure nothing**: your code, your `next.config` and your URLs stay as they are.

This page explains when an app is split, what a split costs, what cannot be split, and how to choose the sizes yourself.

## Before you begin

- **Know which version you have.** What is marked :badge[Next release]{tone="next"} is not in 0.10.0. Up to 0.10.0, `upwind deploy` always makes one `app` Function of your JavaScript routes, and a build over the limit fails.
- **Know how big your Function is.** Run your build and read `.arkor/dependencies.json` (below). Most apps never need this page.
- **Know who serves your build.** Upwind decides for the builds it serves itself, with `upwind deploy` and `upwind preview`. A host that builds with its own adapter configuration [decides for itself](#splitting-on-another-host).

:::prompt{title="Find out why the app Function is large" description="Paste into a coding agent in your Upwind project. It builds the app, reads the size record, and reports what makes the Function large, with suggestions. It changes nothing."}
Find out how large this app's Upwind Functions are and what makes them large.

1. Build the app with `upwind build`, using the package manager this project already uses: run the project's `build` script if that is what it runs, and `upwind build` itself if it is not, since a plain `next build` does not split an app by size. If the build fails, copy its error into the report: every line of one that begins with `@stayingupwind/adapter:`, which names what is too large. Then go on with step 4, because a build that fails writes no `.arkor/dependencies.json`.
2. If the build succeeds, open `.arkor/dependencies.json`. For each Function (`app`, `middleware`, and `app-2` and on if present), report its uncompressed size and its gzipped size in MiB, and its ten largest packages and files by bytes.
3. If the bundle is split (more than one app Function), copy the `plan` section: which routes each Function holds and the MiB it was expected to weigh.
4. Look at what every Function carries: `proxy.ts`/`middleware.ts` and `instrumentation.ts` and everything they import. List any large package they import.
5. Suggest concrete ways to shrink the largest Function: a heavy package imported by middleware or instrumentation, a library imported for one helper, large prerendered pages, data files read with `node:fs`.

Do not change any code, dependency or configuration: report only.
:::

## Automatic splitting :badge[Next release]{tone="next"}

The app is always built as one Function first, exactly as it would be otherwise, and weighed. What it weighs decides the rest:

| The app in one Function                                                            | What is built                                                                         |
| ---------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------- |
| Within 64 MiB                                                                      | That one Function. Nothing about the build changes.                                   |
| Over, until its [largest prerendered pages](#large-prerendered-pages) are left out | One Function. Those pages are read from storage.                                      |
| Over, whichever pages are left out                                                 | Several Functions, each with some of the routes.                                      |
| Over, and one route, or what every Function carries, is over the limit by itself   | Nothing: the build fails and says [what is in the way](#when-an-app-cannot-be-split). |

The [files your packages read](/docs/develop/npm-packages#files-a-package-reads), such as a dictionary, count as well. They are left out last, and only where a split makes no room for them.

A build that splits says why, how many Functions it makes, and what each came to:

```text nocopy
@stayingupwind/adapter: with every route in it, the app server bundle would be 69.3 MiB, over the 64.0 MiB limit. Building 4 app Functions instead, each with some of the routes (functions.split).
…
@stayingupwind/adapter: the routes are split across 4 app Functions
  app: 19.3 MiB, 19.2 MiB of it code
  app-2: 19.4 MiB, 19.2 MiB of it code
  app-3: 19.6 MiB, 19.5 MiB of it code
  app-4: 19.2 MiB, 19.0 MiB of it code
```

The plan `upwind deploy` prints, and `upwind deploy --dry-run` before anything is deployed, lists the same Workers with their names and sizes.

This applies to every build Upwind serves itself: `upwind deploy`, with `--build-only` and `--dry-run` as well, and `upwind build`, so `upwind preview` runs what a deploy would. It does not apply to `--target=node`, which has no such limit, or to a [static export](/docs/develop/static-export), whose Function holds no routes.

### What each Function aims for

The Functions of a split aim for 40 MiB, of which 20 MiB is code, rather than for the limit. A Worker has one second to start in, and compiling its code is what most of a start is; and a plan is made from estimates, so it needs some room.

Where most routes share a lot of code, that code is in every Function that holds any of them. Upwind then raises both numbers, so that several routes still fit beside it. It never raises the total, which the code is part of, past 95% of the limit.

### What a split costs

- **More Workers.** Every app Function is a Worker of its own, in every deployment that is kept. A project holds at most `functions × (keep + 2) + 5`: 61 for an app split into 8, with the default `deploy.keep` of 5. An account may hold 500 on Workers Paid and 100 on Workers Free. The plan prints the number, and a lower [`deploy.keep`](/docs/deploy/deployments) brings it down.
- **More starts, each a shorter one.** Each Worker starts on its own, so the first request to a route can wait for a start even when another Worker of the app is running. It compiles less code when it does.
- **Some code more than once.** What the routes of two Functions share is in both.

## How big is a Function?

| Limit                       | Value               | Where it comes from                                                                                           |
| --------------------------- | ------------------- | ------------------------------------------------------------------------------------------------------------- |
| One Function, uncompressed  | **64 MiB**          | Cloudflare's Worker size limit, on every plan.                                                                |
| Compressed size             | no limit            | Cloudflare removed its 3 MB and 10 MB compressed limits on 2026-09-04. It is still recorded, for reference.   |
| Starting a Function         | **1 second** of CPU | Cloudflare's limit on what a Worker does before its first request. It is checked at upload, not by the build. |
| App Functions in one bundle | **32**              | Upwind's own ceiling on a split.                                                                              |

A build writes `.arkor/dependencies.json`, which records each Function's size uncompressed and gzipped, the packages and files that went into it with their bytes, and, for a split build, the plan. It is meant to be read in review: a dependency that grows a Function shows up in the diff.

**Size matters below the limit too.** Every byte of code is compiled when an isolate starts, so a smaller Function answers its first request sooner. On one Linux machine, `workerd` spent about 15 ms of CPU on each MiB of code before a Function was ready. The same app, built both ways, on that machine:

| One app with 60 MiB of code                   | Until the Function was ready | Until a route's first answer |
| --------------------------------------------- | ---------------------------- | ---------------------------- |
| In one Function                               | 0.89 s                       | 1.08 s                       |
| In four, with `functions.split` set to `true` | 0.31 s                       | 0.52 s                       |

Each number is the median of five starts, with builds made on 2026-12-27. Cloudflare's machines give other numbers, in the same direction.

An app within 64 MiB can still need more than the second Cloudflare gives a start. Cloudflare then refuses the deploy with `Script startup exceeded CPU time limit`, and [`functions.split: true`](#choosing-the-sizes-yourself) gives each Worker less to compile :badge[Next release]{tone="next"}. Up to 0.10.0, [make the Function smaller](#making-a-function-smaller) instead.

## How much memory does a build take?

`next build` compiles your app, and Upwind then bundles the server code it wrote. The two follow each other, so a build needs as much memory as the larger of them takes:

| Server code | `next build` | Upwind 0.9.0 | Change included in 0.10.0 |
| ----------- | ------------ | ------------ | ------------------------- |
| 33 MiB      | 1.9 GiB      | 3.4 GiB      | 1.6 GiB                   |
| 64 MiB      | 3.4 GiB      | 6.0 GiB      | 1.6 GiB                   |
| 126 MiB     | 6.1 GiB      | 10.5 GiB     | 1.7 GiB                   |

In 0.9.0, a large app can run out of memory in Upwind's part, before the build knows what its Functions weigh. Upwind 0.10.0 compiles the code a few megabytes at a time, and most of what a large build takes is then `next build`'s own. A single file is still compiled whole, so one very large file, such as code that every route shares, takes more.

We measured these builds on 2026-12-26 using generated apps with Next.js 16.5 and Turbopack. The last column shows the results for the adapter change that shipped in 0.10.0. The apps consist almost entirely of functions and expressions. Code with many long strings takes less. [The report](https://github.com/arkorlab/upwind/blob/main/benchmarks/large-app/REPORT.md) has the machine, how far apart the runs were, and how to repeat them.

:badge[Next release]{tone="next"} Splitting the app takes time, but no more memory, because its Functions are bundled one at a time. For the app of 126 MiB, Upwind's part of the build took 40 seconds, where it took 15 to find that the app was too large for one.

## Choosing the sizes yourself

`functions.split` in your project's configuration file (`upwind.jsonc`, `upwind.config.ts` or `upwind.json`, never `vercel.json`) says when the app is split, and into Functions of what size. For the builds Upwind serves itself :badge[Next release]{tone="next"}:

| Value                              | Effect                                                                                                                                                                   |
| ---------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| absent                             | Split only an app that does not fit one Function. This is right for most apps.                                                                                           |
| `true`                             | Split as soon as the app is over 40 MiB, or has over 20 MiB of code. For shorter starts, at the cost of more Workers.                                                    |
| `{ "maxMiB": n, "maxCodeMiB": n }` | The same, with sizes of your own, smaller or larger. Each is a positive number. One you leave out is Upwind's, and a `maxMiB` over the 64 MiB limit counts as the limit. |
| `false`                            | Never split. An app over the limit fails to build. It also keeps [Rust](/docs/develop/rust) and [Go](/docs/develop/go) Route Handlers in the Function of the others.     |

```jsonc title="upwind.jsonc"
{
  // Smaller Functions start faster: split at 24 MiB, or 16 MiB of code
  "functions": { "split": { "maxMiB": 24, "maxCodeMiB": 16 } },
}
```

[Project configuration](/docs/develop/configuration#functionssplit) covers the file itself.

## When an app cannot be split

Three things are never divided:

- **A route**, with everything it imports.
- **The Pages Router.** `res.revalidate()` can render any of its pages, so they all stay in one Function.
- **What every Function carries**: Next.js's own server, `proxy.ts` or `middleware.ts`, `instrumentation.ts`, the error pages with the root layout around them, and the files of `public/` that are 256 KiB or smaller.

Where one of them is over the limit by itself, no split helps, and the build fails. After 0.10.0, it builds only the smallest Function that shows it, to be sure, and fails before it builds the rest. The error counts the routes that do not fit and names the 20 largest, with the largest files they need and what every Worker carries :badge[Next release]{tone="next"}:

```text nocopy
@stayingupwind/adapter: /api/report does not fit in a Worker. With what every Worker of this application carries, it comes to about 73.8 MiB, over the 64.0 MiB limit, and a route is not divided between Workers.
It needs about 72.0 MiB by itself. The largest files:
  .next/server/chunks/app_api_report_route_0rgb2066r3odw.js: 71.7 MiB
  next/dist/compiled/next-server/app-route-turbo.runtime.prod.js: 0.2 MiB, which 2 routes share
  …
About 1.8 MiB is in every Worker of this application, whatever its routes: Next.js's server, the instrumentation hook, the middleware, the error pages and the small files of public/.
How to make a Function smaller, and when its routes can be split: https://upwind.surf/docs/develop/large-apps
```

| What it says                                                                          | What to do                                                                                                                                                                                                         |
| ------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `<route> does not fit in a Worker`, or `<n> of the <n> routes do not fit in a Worker` | Make those routes smaller, starting with the files the error names ([Making a Function smaller](#making-a-function-smaller)). A file that several of them share is worth the most. Or divide a route into several. |
| `the Pages Router with all of its pages … does not fit in a Worker`                   | Move the heaviest pages to the App Router, whose routes are split one by one.                                                                                                                                      |
| `no split of the routes brings this application within the … limit`                   | Make what every Worker carries smaller. The error says how much of it is the instrumentation hook, the middleware and the not-found page with its layout: take the large imports out of those.                     |
| `the routes of this application do not fit in 32 Workers`                             | Make the largest routes smaller. The error lists them by size.                                                                                                                                                     |
| `the <function> server bundle is … MiB`, then `It holds <routes>`                     | The plan expected that Function to fit, and it came out over the limit. Start with the files the error names.                                                                                                      |
| `functions.split is false in <file>`                                                  | Remove the setting, and the routes are split.                                                                                                                                                                      |

An error about one Function names its five heaviest modules. Your app's code is bundled into one or a few of those, such as `app.cjs`, so the error also names the five heaviest of the built files and packages in that code. Where many small modules weigh more together than any one of these, it says how many and how much: your [prerendered pages](#large-prerendered-pages) and the small files of `public/`, or the files of one name.

**Workflows have one Function of their own**, which is not divided either :badge[Next release]{tone="next"}. With the [Workflow SDK](/docs/storage/workflow-sdk), it holds every workflow and every step of the app, with what they import. Past 64 MiB, the build fails with `the workflow server bundle is … MiB` and names the largest files. Make what your steps import smaller. A route that starts a workflow holds that workflow's steps too.

## Large prerendered pages

Prerendered pages travel inside the Function that answers them, so a site with large generated pages can grow a Function past 64 MiB with little code. A build run by `upwind build` or `upwind deploy` handles that case without a split:

- The build lays the Functions out with every page body in them first. **A build within 64 MiB is exactly that build.**
- Only when an app Function would be over the limit does it lay them out again, without its largest **completed** page bodies (HTML and whole RSC payloads of App Router pages on the Node.js runtime). It leaves out **the largest first, and only as many as it takes** for every Function to fit. The build log says how many bodies and bytes were left out.
- When a Function has to answer with a body that was left out, it reads the body from the bundle's storage, one read per answer. A `HEAD` request reads nothing.
- Only bodies from **16 KiB to 32 MiB** can be left out. Smaller bodies, Partial Prerendering shells, error pages, Pages Router and edge-runtime outputs always stay in the Function.
- Where leaving all of those out is not enough, the app is [split](#automatic-splitting) instead, and the bodies stay in its Functions :badge[Next release]{tone="next"}. If one of those is over the limit with them, the largest are left out there in the same way. Up to 0.10.0, the build fails.

`UPWIND_UNSHIPPED_PRERENDER_BODIES` changes this for one build:

| Value            | Effect                                                                                                      |
| ---------------- | ----------------------------------------------------------------------------------------------------------- |
| `auto` (default) | Leave the largest bodies out, as many as it takes, only of a build that would otherwise be over the limit.  |
| `large`          | Leave every body from 1 MiB to 32 MiB out of every build.                                                   |
| `none`           | Ship every body. A build over the limit is split :badge[Next release]{tone="next"}; up to 0.10.0, it fails. |

```sh
UPWIND_UNSHIPPED_PRERENDER_BODIES=large pnpm build
```

A project whose `next.config` names an adapter module of its own configures this there, and the variable does not apply to it.

## How a split build is made

### How routes are placed

- **The unit is a module.** Routes built into one entry file go together. Routes that only import the same code need not: each Function that holds one of them has a copy of it.
- **The Pages Router goes whole.** `res.revalidate()` can render any of its pages, so they all stay in one Function. When it asks for an App Router page held by another Function, that page is invalidated instead, as `revalidatePath` would, and its own Function renders it for the next request.
- **Every Function carries the same base**: the middleware, the instrumentation hook, the not-found page, the Pages Router's error pages, the manifests every route reads, the files outside `/_next/` of at most 256 KiB, and the routing table, so each routes a request as Next.js would and knows where every route is.
- **Units are merged two at a time**, always the pair whose union adds the least code to the larger of them — routes that share a layout and its libraries first, routes that share nothing last — while the result stays within both sizes. The result is few Functions, each holding routes that share code. Few, not the fewest: the merge is greedy, because finding the fewest is bin packing, which no build should wait on.
- **Everything is weighed** as the one Function measured it: code, WebAssembly (both against both sizes), and prerendered bodies, files a route reads and a route's own manifests (against the total alone). The [files a package reads](/docs/develop/npm-packages#files-a-package-reads) do not count where a Function with that route alone has no room for them either, since it is built without them.

Three rules keep a plan from being worse than not splitting:

1. **A size no Function could meet gives way.** If the base and the smallest unit are already over `maxMiB`, routes share a Function up to the limit instead :badge[Next release]{tone="next"}; if they are over `maxCodeMiB`, code is not counted. Otherwise every route would be alone in its own Function.
2. **An oversized unit stands alone**, as small as it can be, but takes in a unit whose code it mostly shares, since splitting them would carry that code twice.
3. **At most 32 app Functions.** Past that, the cheapest merges go on whatever the two sizes say, within the limit as long as that is enough.

[Rust](/docs/develop/rust) and [Go](/docs/develop/go) Route Handlers go in Functions of their own whatever the app weighs. That separation is by language, not by size. In an app without JavaScript routes, one of the two languages is in `app`.

### What is built

- The Function holding the most documents is `app`, as always. The others are `app-2`, `app-3` and on.
- Each Function's code modules are named after it (`app-2.cjs`, `edge-2.cjs`), and so are its source maps (`app-2/app-2.cjs`), so a stack frame says which Function it came from.
- `dependencies.json` records each Function and the `plan`: its routes and what it was expected to weigh, and what the app weighed in one Function :badge[Next release]{tone="next"}.

### How requests reach the right Function

The host sends each request to the Function its route is in, reading the bundle's routing the way Next.js routes (rewrites before the file system, exact paths, then dynamic routes). Where that table cannot decide, the request goes to `app`. On Cloudflare the edge reaches each Worker through a service binding, and the Workers have no URL of their own.

A Function handed a request for a route it does not hold answers `421 Misdirected Request` with the Function that does in `x-arkor-function`, the request's body unread, and the routing it already did in `x-arkor-routed`. The host sends the request on once; a second `421` is not followed. The response the visitor gets is the one a single Function would have given. [The protocol reference](/docs/reference/protocol) has the details for host implementers.

## Making a Function smaller

Look at what makes the Function heavy first. `.arkor/dependencies.json` lists every package by bytes.

- **See what a chunk is made of.** The errors name the files Turbopack wrote, such as `.next/server/chunks/….js`. `npx next experimental-analyze` (`next analyze` from Next.js 16.4) opens Next.js's [bundle analyzer](https://nextjs.org/docs/app/guides/package-bundling), which shows the server modules of each route and what imports them.
- **Watch what middleware and instrumentation import.** `proxy.ts`, `middleware.ts` and `instrumentation.ts` are in every app Function of a split build, and in the `middleware` Function too. A large SDK imported there is paid for everywhere.
- **Import what you use.** A library imported for one helper can bring its whole graph into the bundle.
- **Keep large data out of code.** A JSON file imported into a module is code; the same file read with `node:fs` is data, which counts against the size but not against startup compilation.
- **WebAssembly is counted where it is used.** A `.wasm` file travels only to the Functions whose routes import it.
- **Keep large sets of small files out of `public/`.** A file of 256 KiB or less there is in every app Function, because a middleware rewrite can land on it. An image that a component imports (`import logo from './logo.png'`) is served from `/_next/static/`, and is in none.

## Splitting on another host

A host that runs the build with its own adapter configuration, rather than with `upwind deploy`, offers the split itself and sets the sizes. It has to be able to send each request to the right Function. It configures the adapter with `createAdapter({ functions: { split } })`:

| Option       | Type                                              | What it does                                                                                                                                                                                               |
| ------------ | ------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `maxMiB`     | number, more than 0, at most 64                   | What one Function may weigh in all.                                                                                                                                                                        |
| `maxCodeMiB` | number, more than 0                               | How much of that may be code: what an isolate's start is spent compiling.                                                                                                                                  |
| `projects`   | `'all'` (default), `'opted-in'` or `'over-limit'` | Split every app past those sizes, or only apps whose own configuration asks with `functions.split`. :badge[Next release]{tone="next"} `'over-limit'` is what `upwind deploy` does, as this page describes. |
| `limitBytes` | integer, at most 67108864                         | :badge[Next release]{tone="next"} The most the host takes a Function at, where that is less than 64 MiB.                                                                                                   |

A bad value fails when the adapter is created, before any build output is written: for example `@stayingupwind/adapter: functions.split.maxMiB must be more than 0 and at most 64, got 80`.

There, the sizes are the host's to insist on. Without `functions.split`, `'all'` splits an app past either size, and `'opted-in'` does not. `false` turns the split off, and `true` asks for it on the host's sizes. An object can only make a size smaller: the smaller of yours and the host's wins. (With `'over-limit'`, `functions.split` means what the table [above](#choosing-the-sizes-yourself) says, with the host's sizes in place of Upwind's.)

An app that stays past the sizes, because its routes are one unit or its plan comes to one Function, is built as one, and the build says so:

```text nocopy
@stayingupwind/adapter: this application is past the budgets for one Function, and its routes cannot be split any further: they stay in one
```

When you ask for a split and the host offers none, nothing is split, and the build says that too:

```text nocopy
@stayingupwind/adapter: upwind.jsonc asks for functions.split, but this host has no size-based split budgets
```

## Related

::::cards
:::card{title="Runtimes and compatibility" href="/docs/develop/runtimes"}
The size limit and the other build-time audits.
:::

:::card{title="Project configuration" href="/docs/develop/configuration"}
Where `functions.split` goes.
:::

:::card{title="Build performance" href="/docs/develop/build-performance"}
What a build reuses of the one before it, and what it takes in time, CPU and memory.
:::

:::card{title="Build output" href="/docs/concepts/build-output"}
`bundle.json`, `dependencies.json` and the Functions.
:::

:::card{title="Adapter reference" href="/docs/reference/adapter"}
`createAdapter` options for hosts, `functions.split` included.
:::
::::
