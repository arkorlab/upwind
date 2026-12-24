---
title: Large applications
sidebar: Large apps
description: What happens when an app outgrows one Function — the 64 MiB limit, splitting routes across several Functions where a host offers it, and what you control with `functions.split`.
---

**With the default adapter, neither `upwind build` nor `upwind deploy` splits an app by size.** JavaScript routes that run on Workers share one app Function, `app`. If it would exceed 64 MiB uncompressed, the build first tries [leaving large prerendered page bodies in bundle storage](#large-prerendered-pages). If it still exceeds the limit, the build fails.

## Before you begin

- **Know how big your Function is.** Run your build and read `.arkor/dependencies.json` (below). Most apps are far inside the limit and never need this page.
- **Check who builds and serves your bundle.** Splitting by size requires a host that [sets size budgets](#what-the-host-sets) and routes requests between Workers. Your project's `functions.split` setting alone cannot enable it.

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

The adapter checks the final size of each Function. If any Function exceeds 64 MiB, the build fails and the error names up to five of its largest modules.

```text nocopy
@stayingupwind/adapter: the app server bundle is 71.3 MiB, over the 64.0 MiB limit; its largest modules are …
```

`upwind deploy` also checks the finished bundle before upload, including with `--prebuilt`. It refuses an oversized Function with `the <name> Function is <bytes> bytes, over the 67108864 a Worker may be`.

A build that fits writes `.arkor/dependencies.json`, which records each Function's size uncompressed and gzipped, the packages and files that went into it with their bytes, and, for a split build, the plan. It is meant to be read in review: a dependency that grows a Function shows up in the diff.

Size matters below the limit too. Every byte of code is compiled when an isolate starts, so a smaller Function answers its first request sooner.

## What decides whether routes are split

The **host** sets the budgets that trigger a split. The **project** can opt in, opt out or lower those budgets. A split can still leave a Function over the 64 MiB limit.

| Host                                                        | Budgets                   | Your app                                                                                |
| ----------------------------------------------------------- | ------------------------- | --------------------------------------------------------------------------------------- |
| `upwind build` and `upwind deploy` with the default adapter | None                      | JavaScript routes that run on Workers stay together, even with `functions.split: true`. |
| A host that sets `createAdapter({ functions: { split } })`  | `maxMiB` and `maxCodeMiB` | The adapter tries to split eligible projects by route when either budget is exceeded.   |

Both commands enable `functions.splitRouting` with the default adapter. In a mixed app, [Rust](/docs/develop/rust) and [Go](/docs/develop/go) Route Handlers can therefore get their own Functions regardless of size. Set `functions.split` to `false` in your project to keep them with the JavaScript routes.

### What the host sets

Since `@stayingupwind/adapter` **0.4.0**, a host that can [route between Functions](#how-requests-reach-the-right-function) can set `functions.split` in its [adapter module](/docs/deploy/other-hosts#build-options-for-hosts). Both budgets are required and have no defaults. This example asks the adapter to split above 24 MiB in total or 16 MiB of code.

```js title="host-adapter.mjs"
import { createAdapter } from '@stayingupwind/adapter';

export default createAdapter({
  functions: { split: { maxMiB: 24, maxCodeMiB: 16 } },
});
```

| Option       | Type                              | What it does                                                                              |
| ------------ | --------------------------------- | ----------------------------------------------------------------------------------------- |
| `maxMiB`     | number, more than 0, at most 64   | Total size in MiB. Must also fit the host's `unshippedPrerenderBodies.limitBytes` if set. |
| `maxCodeMiB` | number, more than 0               | Size in MiB of the code an isolate compiles at startup.                                   |
| `projects`   | `'all'` (default) or `'opted-in'` | `'all'` includes projects unless they opt out. `'opted-in'` requires `true` or an object. |

A bad value fails when the adapter is created, before any build output is written: for example `@stayingupwind/adapter: functions.split.maxMiB must be more than 0 and at most 64, got 80`.

### What you set

Set `functions.split` in `upwind.config.ts`, `upwind.jsonc` or `upwind.json`. The adapter ignores `functions` in `vercel.json`.

| Value                              | Effect                                                                                                                      |
| ---------------------------------- | --------------------------------------------------------------------------------------------------------------------------- |
| absent                             | Use the host's budgets under `projects: 'all'`. Under `'opted-in'`, skip size-based splitting.                              |
| `false`                            | Disable size-based splitting. Rust and Go routes also stay in the main app Function.                                        |
| `true`                             | Opt in with the host's budgets.                                                                                             |
| `{ "maxMiB": n, "maxCodeMiB": n }` | Opt in and lower either budget. Both fields are optional and must be positive if set. The lower value wins for each budget. |

With no host budgets, `true` or an object produces a warning. The build continues without splitting by size.

```text nocopy
@stayingupwind/adapter: upwind.jsonc asks for functions.split, but this host has no size-based split budgets
```

[Project configuration](/docs/develop/configuration#functionssplit) covers the file itself.

## How a split build is made

### When

When a host sets budgets and the project is eligible, the adapter first builds the JavaScript routes together. If the Function exceeds either budget, the adapter tries to group the routes into smaller Functions. If the routes form a single unit or the plan still calls for one Function, the adapter keeps them together and warns.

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

Prerendered pages travel inside the Function that answers them, so a site with large generated pages can grow a Function past 64 MiB with little code. By default, `upwind build` and `upwind deploy` handle this with a cache host that can read page bodies from bundle storage.

- The build first includes every page body. If each Function fits within 64 MiB, the bodies stay there.
- If an app Function would exceed the limit, the adapter leaves eligible **completed** page bodies in bundle storage, **largest first**, until the Functions fit. These bodies include HTML and whole RSC payloads of App Router pages on the Node.js runtime. The build log reports the number of bodies and bytes left out.
- When a Function has to answer with a body that was left out, it reads the body from the bundle's storage, one read per answer. A `HEAD` request reads nothing.
- Only bodies from **16 KiB to 32 MiB** can be left out. Smaller bodies, Partial Prerendering shells, error pages, Pages Router and edge-runtime outputs always stay in the Function.
- If a Function still exceeds 64 MiB after the adapter excludes all eligible bodies, the build fails.

The CLI normally sets [`UPWIND_CACHE_HOST_MODULE`](/docs/reference/adapter#the-default-export) for the build process, even if you leave it unset or empty in your shell. `upwind build` supplies Upwind's cache host when it selects the default Workers adapter, the CLI and adapter versions match, and you haven't named another cache host. `upwind deploy` supplies the cache host when it builds.

The default adapter reads `UPWIND_UNSHIPPED_PRERENDER_BODIES` and `UPWIND_FUNCTION_LIMIT_BYTES` only if `UPWIND_CACHE_HOST_MODULE` names a cache host **in the adapter process**. If it's unset or empty there, the adapter keeps the page bodies in the Function and issues no warning about the host's limit. The 64 MiB limit still applies.

To keep all page bodies in the Function with the default CLI build, set `UPWIND_UNSHIPPED_PRERENDER_BODIES=none`.

| Value            | Effect                                                                                                     |
| ---------------- | ---------------------------------------------------------------------------------------------------------- |
| `auto` (default) | Leave the largest bodies out, as many as it takes, only of a build that would otherwise be over the limit. |
| `large`          | Leave every body from 1 MiB to 32 MiB out of every build.                                                  |
| `none`           | Ship every body. A build over the limit fails.                                                             |

```sh
UPWIND_UNSHIPPED_PRERENDER_BODIES=large pnpm build
```

With `auto`, a host can set [`UPWIND_FUNCTION_LIMIT_BYTES`](/docs/reference/environment-variables) to start leaving bodies out at a lower size. This sets no split budgets. If the Function still exceeds the host's limit but fits within 64 MiB, the adapter warns and leaves the decision to the host.

A host with its own adapter module configures [`unshippedPrerenderBodies`](/docs/reference/adapter#createadapteroptions) in that module.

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

:::card{title="Build output" href="/docs/concepts/build-output"}
`bundle.json`, `dependencies.json` and the Functions.
:::

:::card{title="Adapter reference" href="/docs/reference/adapter"}
`createAdapter` options for hosts, `functions.split` included.
:::
::::
