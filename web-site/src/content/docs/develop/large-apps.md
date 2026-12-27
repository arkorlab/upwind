---
title: Large applications
sidebar: Large apps
description: What happens when an app outgrows one Function — the 64 MiB limit, splitting routes across several Functions where a host offers it, and what you control with `functions.split`.
---

By default, all of your app's server code is one Function, `app`: one Cloudflare Worker that can answer every route. A Worker has a size limit, and every byte of its code is compiled when an isolate starts. An app whose routes between them outgrow one Function can be built as several instead, each holding the routes that share their code. This page explains when that happens, how routes are placed, what decides it, and what you control.

## Before you begin

- **Know how big your Function is.** Run your build and read `.arkor/dependencies.json` (below). Most apps are far inside the limit and never need this page.
- **Know who builds and serves your bundle.** Splitting is something the **host** offers. `upwind build` offers no size budgets, so it never splits an app by size. A host that builds with its own adapter configuration can.

:::prompt{title="Find out why the app Function is large" description="Paste into a coding agent in your Upwind project. It builds the app, reads the size record, and reports what makes the Function large, with suggestions. It changes nothing."}
Find out how large this app's Upwind Functions are and what makes them large.

1. Run the project's `build` script with the package manager this project already uses. If it fails with `@stayingupwind/adapter: the app server bundle is … MiB, over the 64.0 MiB limit; its largest modules are …`, copy that line into the report.
2. Otherwise open `.arkor/dependencies.json`. For each Function (`app`, `middleware`, and `app-2` and on if present), report its uncompressed size and its gzipped size in MiB, and its ten largest packages and files by bytes.
3. If the bundle is split (more than one app Function), copy the `plan` section: which routes each Function holds and the MiB it was expected to weigh.
4. Look at what every Function carries: `proxy.ts`/`middleware.ts` and `instrumentation.ts` and everything they import. List any large package they import.
5. Suggest concrete ways to shrink the largest Function: a heavy package imported by middleware or instrumentation, a library imported for one helper, large prerendered pages, data files read with `node:fs`.

Do not change any code, dependency or configuration: report only.
:::

## How big is a Function?

| Limit                       | Value      | Where it comes from                                                                                         |
| --------------------------- | ---------- | ----------------------------------------------------------------------------------------------------------- |
| One Function, uncompressed  | **64 MiB** | Cloudflare's Worker size limit, on every plan.                                                              |
| Compressed size             | no limit   | Cloudflare removed its 3 MB and 10 MB compressed limits on 2026-09-04. It is still recorded, for reference. |
| App Functions in one bundle | **32**     | Upwind's own ceiling on a split.                                                                            |

The build weighs each Function after bundling it. Over the limit, it fails and names the five heaviest modules:

```text nocopy
@stayingupwind/adapter: the app server bundle is 71.3 MiB, over the 64.0 MiB limit; its largest modules are …
```

:badge[Next release]{tone="next"} Your app's code is bundled into one or a few of those modules, such as `app.cjs`, so the message also names the five heaviest of the built files and packages in that code. Where many small modules weigh more together than any one of these, it says how many and how much: your [prerendered pages](#large-prerendered-pages) and the small files of `public/`, or the files of one name.

A build that fits writes `.arkor/dependencies.json`, which records each Function's size uncompressed and gzipped, the packages and files that went into it with their bytes, and, for a split build, the plan. It is meant to be read in review: a dependency that grows a Function shows up in the diff.

Size matters below the limit too. Every byte of code is compiled when an isolate starts, so a smaller Function answers its first request sooner.

## How much memory does a build take?

`next build` compiles your app, and Upwind then bundles the server code it wrote. The two follow each other, so a build needs as much memory as the larger of them takes:

| Server code | `next build` | Upwind 0.9.0 | Upwind :badge[Next release]{tone="next"} |
| ----------- | ------------ | ------------ | ---------------------------------------- |
| 33 MiB      | 1.9 GiB      | 3.4 GiB      | 1.6 GiB                                  |
| 64 MiB      | 3.4 GiB      | 6.0 GiB      | 1.6 GiB                                  |
| 126 MiB     | 6.1 GiB      | 10.5 GiB     | 1.7 GiB                                  |

In 0.9.0, a large app can run out of memory in Upwind's part, before the build knows what its Functions weigh. The next release compiles the code a few megabytes at a time, and most of what a large build takes is then `next build`'s own. A single file is still compiled whole, so one very large file, such as code that every route shares, takes more.

These were measured with generated apps, built with Next.js 16.5 and Turbopack, whose code is nearly all functions and expressions. Code with many long strings takes less. [The report](https://github.com/arkorlab/upwind/blob/main/benchmarks/large-app/REPORT.md) has the machine, how far apart the runs were, and how to repeat them.

## What decides whether routes are split

Two parties have a say. The **host** offers the split and sets the budgets. The **project** can turn it off or tighten it.

| Host                                                       | Budgets                                | Your app                                                                                                                                            |
| ---------------------------------------------------------- | -------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------- |
| `upwind build`, `upwind deploy`                            | None                                   | Always one `app` Function for JavaScript routes. Over 64 MiB, the build fails if [leaving large pages out](#large-prerendered-pages) is not enough. |
| A host that sets `createAdapter({ functions: { split } })` | `maxMiB` (at most 64) and `maxCodeMiB` | Split when past either budget, on the host's terms and yours.                                                                                       |

`upwind build` also places [Rust](/docs/develop/rust) and [Go](/docs/develop/go) Route Handlers in Functions of their own, apart from your JavaScript routes. That separation is by language, not by size, and needs no budgets.

### What the host sets

A host that can route each request to the right Function configures its adapter with:

| Option       | Type                              | What it does                                                                                        |
| ------------ | --------------------------------- | --------------------------------------------------------------------------------------------------- |
| `maxMiB`     | number, more than 0, at most 64   | What one Function may weigh in all.                                                                 |
| `maxCodeMiB` | number, more than 0               | How much of that may be code: what an isolate's start is spent compiling.                           |
| `projects`   | `'all'` (default) or `'opted-in'` | Split every app past the budgets, or only apps whose own configuration asks with `functions.split`. |

A bad value fails when the adapter is created, before any build output is written: for example `@stayingupwind/adapter: functions.split.maxMiB must be more than 0 and at most 64, got 80`.

### What you set

`functions.split` in your project's configuration file (`upwind.jsonc`, `upwind.config.ts` or `upwind.json`, never `vercel.json`):

| Value                              | Effect                                                                                                                                                       |
| ---------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| absent                             | The host's budgets, if it splits every project (`projects: 'all'`). No split under `'opted-in'`.                                                             |
| `false`                            | Never split: every route stays in one Function, whatever it weighs.                                                                                          |
| `true`                             | Split on the host's budgets. Under `'opted-in'`, this is the opt-in.                                                                                         |
| `{ "maxMiB": n, "maxCodeMiB": n }` | Split on tighter budgets of your own. Each is a positive number. The smaller of yours and the host's wins, so you can tighten a budget but never loosen one. |

```jsonc title="upwind.jsonc"
{
  // Smaller Functions start faster: split at 24 MiB, or 16 MiB of code
  "functions": { "split": { "maxMiB": 24, "maxCodeMiB": 16 } },
}
```

When you ask for a split and the host offers no budgets, nothing is split, and the build says so:

```text nocopy
@stayingupwind/adapter: upwind.jsonc asks for functions.split, but this host has no size-based split budgets
```

[Project configuration](/docs/develop/configuration#functionssplit) covers the file itself.

## How a split build is made

### When

The app is built as one Function first, exactly as it would be otherwise, and weighed. Within both budgets, that one Function is the build, and the bundle is what it would have been without the option. Past either budget, the routes are split, where they can be. An app whose routes are one unit, or whose plan comes to one Function, stays one Function over the budgets, and the build says so:

```text nocopy
@stayingupwind/adapter: this application is past the budgets for one Function, and its routes cannot be split any further: they stay in one
```

### How routes are placed

- **The unit is a module.** Routes that share a built file go together.
- **The Pages Router goes whole.** `res.revalidate()` can render any of its pages, so they all stay in one Function. When it asks for an App Router page held by another Function, that page is invalidated instead, as `revalidatePath` would, and its own Function renders it for the next request.
- **Every Function carries the same base**: the middleware, the instrumentation hook, the not-found page, the Pages Router's error pages, the manifests every route reads, and the routing table, so each routes a request as Next.js would and knows where every route is.
- **Units are merged two at a time**, always the pair whose union adds the least code to the larger of them — routes that share a layout and its libraries first, routes that share nothing last — while the result stays within both budgets. The result is few Functions, each holding routes that share code. Few, not the fewest: the merge is greedy, because finding the fewest is bin packing, which no build should wait on.
- **Everything is weighed** as the one Function measured it: code, WebAssembly (both against both budgets), and prerendered bodies, files a route reads and a route's own manifests (against the size budget).

Three rules keep a plan from being worse than not splitting:

1. **A budget no Function could meet is dropped.** If the base and the smallest unit already exceed it, the budget is ignored rather than leave every route alone in its own Function.
2. **An oversized unit stands alone**, as small as it can be, but takes in a unit whose code it mostly shares, since splitting them would carry that code twice.
3. **At most 32 app Functions.** Past that, the cheapest merges go on whatever the budgets say.

### What is built

- The Function holding the most documents is `app`, as always. The others are `app-2`, `app-3` and on.
- Each Function's code modules are named after it (`app-2.cjs`, `edge-2.cjs`), and so are its source maps (`app-2/app-2.cjs`), so a stack frame says which Function it came from.
- `dependencies.json` records each Function and the `plan`: its routes and what it was expected to weigh.
- The build prints the result:

```text nocopy
@stayingupwind/adapter: the routes are split across 3 app Functions: app (21.4 MiB, 15.2 MiB of code), app-2 (18.9 MiB, 12.0 MiB of code), app-3 (9.1 MiB, 6.3 MiB of code)
```

### How requests reach the right Function

The host sends each request to the Function its route is in, reading the bundle's routing the way Next.js routes (rewrites before the file system, exact paths, then dynamic routes). Where that table cannot decide, the request goes to `app`.

A Function handed a request for a route it does not hold answers `421 Misdirected Request` with the Function that does in `x-arkor-function`, the request's body unread, and the routing it already did in `x-arkor-routed`. The host sends the request on once; a second `421` is not followed. The response the visitor gets is the one a single Function would have given. [The protocol reference](/docs/reference/protocol) has the details for host implementers.

## Large prerendered pages

Prerendered pages travel inside the Function that answers them, so a site with large generated pages can grow a Function past 64 MiB with little code. A build run by `upwind build` or `upwind deploy` handles that case without a split:

- The build lays the Functions out with every page body in them first. **A build within 64 MiB is exactly that build.**
- Only when an app Function would be over the limit does it lay them out again, without its largest **completed** page bodies (HTML and whole RSC payloads of App Router pages on the Node.js runtime). It leaves out **the largest first, and only as many as it takes** for every Function to fit. The build log says how many bodies and bytes were left out.
- When a Function has to answer with a body that was left out, it reads the body from the bundle's storage, one read per answer. A `HEAD` request reads nothing.
- Only bodies from **16 KiB to 32 MiB** can be left out. Smaller bodies, Partial Prerendering shells, error pages, Pages Router and edge-runtime outputs always stay in the Function.
- A build that would still be over the limit without all of those bodies fails as it would have.

`UPWIND_UNSHIPPED_PRERENDER_BODIES` changes this for one build:

| Value            | Effect                                                                                                     |
| ---------------- | ---------------------------------------------------------------------------------------------------------- |
| `auto` (default) | Leave the largest bodies out, as many as it takes, only of a build that would otherwise be over the limit. |
| `large`          | Leave every body from 1 MiB to 32 MiB out of every build.                                                  |
| `none`           | Ship every body. A build over the limit fails.                                                             |

```sh
UPWIND_UNSHIPPED_PRERENDER_BODIES=large pnpm build
```

A project whose `next.config` names an adapter module of its own configures this there, and the variable does not apply to it.

## Making a Function smaller

Before splitting, look at what makes the Function heavy. `.arkor/dependencies.json` lists every package by bytes.

- **Watch what middleware and instrumentation import.** `proxy.ts`, `middleware.ts` and `instrumentation.ts` are in every app Function of a split build, and in the `middleware` Function too. A large SDK imported there is paid for everywhere.
- **Import what you use.** A library imported for one helper can bring its whole graph into the bundle.
- **Keep large data out of code.** A JSON file imported into a module is code; the same file read with `node:fs` is data, which counts against the size but not against startup compilation.
- **WebAssembly is counted where it is used.** A `.wasm` file travels only to the Functions whose routes import it.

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
