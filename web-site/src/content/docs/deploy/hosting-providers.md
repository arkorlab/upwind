---
title: Offer Next.js on your hosting platform
sidebar: For hosting providers
description: For teams that run their customers' Next.js apps on their own infrastructure — a read-only review prompt for your platform's code, what Upwind provides and what you build, and a first trial with one app.
---

Your customers keep their own `next build`. Upwind uses the Next.js Adapter API to package an app's routes, static files, prerendered pages and Functions into one directory, `.arkor/`, for your platform to serve. This page is for the engineers who would build that. To move one app, whoever owns it, start with [Add Upwind to an existing app](/docs/get-started/existing-app) instead.

:::prompt{title="Review our hosting platform" description="Paste into a coding agent in your platform's repository, not in a customer's app. It reads the code, runs nothing, changes nothing and deploys nothing."}
Review this hosting platform's code and tell me what it would take to serve Next.js apps built with Upwind (the open-source Next.js adapter, https://github.com/arkorlab/upwind). This is a read-only review. Do not run commands, change files, read secrets or `.env` files, call cloud APIs, deploy, or send messages. The one exception to staying offline is two public pages, which you may fetch: https://upwind.surf/docs/deploy/other-hosts.md, which says what a host implements, and the page whose address ends this prompt. Put nothing about this platform in the requests. If you cannot fetch them, say so and stop.

Compare what a host implements with what this platform has, in five areas: build, routing and delivery, cache, bindings, and releases. For each, cite the files that show it, and mark it as present, missing or unknown. Do not guess: what the code does not show is unknown.

Then propose one first test on an isolated preview URL with test data: what to serve, what to observe, and what would count as a failure.
:::

One line of what comes back might read: "Cache invalidation: unknown. Can a price update reach a second instance without touching another tenant's cache?"

## What your platform builds

| Area         | Upwind provides                                                                                                                                               | Your platform builds                                                |
| ------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------- |
| **Build**    | The adapter, and a [versioned bundle schema](/docs/concepts/build-output)                                                                                     | Isolated builds, and a check of each bundle against the schema      |
| **Delivery** | Route metadata, static files, prerendered pages and the app's Functions                                                                                       | Storage, compute that can run the Functions, routing and streaming  |
| **State**    | The [cache interface](/docs/deploy/other-hosts#give-it-a-runtime-cache), and how storage is named                                                             | The cache itself, invalidation, bindings, and keeping tenants apart |
| **Releases** | An identity for each deployment, and the [test harness](https://github.com/arkorlab/upwind/tree/main/tools/deploy-tests) that runs Next.js's own deploy tests | Preview URLs, rollout, rollback and monitoring                      |

[What a host implements](/docs/deploy/other-hosts#what-a-host-implements) has the contract in full, and the [protocol reference](/docs/reference/protocol) has the headers between an edge and a Function. [Arkor](https://www.arkor.dev/) is one host that builds its customers' apps this way.

## Try one app on your own URL

Take a storefront with a cached price, a Server Action and an image. Serve it on an isolated preview URL, with test data.

1. **Open a product page.** Trace which requests your storage answers and which call a Function.
2. **Change the price.** Measure how long a second instance takes to show it. Confirm that another tenant's price has not changed.
3. **Switch to a new build, then back.** Navigate from a tab opened before the switch, and confirm that its images and scripts still load. Going back to old code does not bring old data back.

## Before you integrate

### Can we use our own cache?

Yes, on the Workers build, by implementing the cache interface. You name your cache host module when the app is built, and it reaches your store when the app runs. A bundle that is only uploaded, with no cache behind it, serves what the build produced and never revalidates it.

### Which packages can we install?

`@stayingupwind/adapter`, `@stayingupwind/core` and `@stayingupwind/runtime` are on npm. The host, edge, cache and deploy packages are in the repository as source, and are not versioned for outside use. Upwind is before 1.0, and the bundle's format can change between minor versions: pin the version you evaluate, and test an upgrade before you roll it out. See [Host-facing packages](/docs/deploy/other-hosts#host-facing-packages).

### Can we run apps as Node.js servers?

Yes, with a separate build, `upwind build --target=node`. Its cache belongs to one server and cannot be replaced with your cache host module, so a tag invalidated on one is not invalidated on the others. See [Deploy on Node.js](/docs/deploy/node#what-this-target-does-not-provide).

## Ask about an integration

[Open an issue](https://github.com/arkorlab/upwind/issues/new) that says where you run code, how you route requests, and the first Next.js behavior you need to verify. A few sentences are enough. Issues are public: leave out credentials, customer data and source code.
