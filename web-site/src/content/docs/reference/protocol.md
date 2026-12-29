---
title: Edge ↔ Function protocol
description: The headers, requests and answers between a host's edge and an app's Functions — request classification, middleware, PPR resume, regeneration, capture, misdirected requests, error recovery and the manifest — precise enough to implement a host.
sidebar: Protocol
---

A deployment has two halves. The **edge** is a Worker in front of every request: it serves static files and prerendered shells from storage, runs the middleware first where it can, and decides what to hand on. The **Functions** are the app's own Workers, built by the [adapter](/docs/reference/adapter) and running `@stayingupwind/runtime`. This page is the contract between them. The constants live in [`packages/core/src/paas/protocol.ts`](https://github.com/arkorlab/upwind/blob/main/packages/core/src/paas/protocol.ts) and [`packages/core/src/request`](https://github.com/arkorlab/upwind/blob/main/packages/core/src/request/constants.ts); both sides import them. For the picture before the details, read [Requests](/docs/concepts/requests) and [Caching](/docs/concepts/caching).

:::note
Every name below is the platform's. Nothing here is an API for app code: the edge strips every client-sent header that starts with `x-arkor-`, `x-upwind-`, `x-middleware-`, `x-nextjs-`, `x-next-internal-`, `x-invoke-`, `cf-` or `x-forwarded-` (except `x-middleware-prefetch`, which Next.js's Pages Router sends and which is left on). It also strips these headers of Next.js's own by name: `x-prerender-revalidate`, `x-prerender-revalidate-if-generated`, `x-next-cache-tags`, `x-next-prelude-metadata`, `x-next-resume-state-length`, `x-next-revalidate-tag-token` and `x-next-revalidated-tags`. Any other `x-prerender-*` or `x-next-*` header is the app's own, and is left on. The edge then writes `x-forwarded-host`, `x-forwarded-proto` and, with [the visitor's address](/docs/concepts/requests#the-visitors-address), `x-forwarded-for` itself; :badge[Next release]{tone="next"} `cf-connecting-ip` holds that address too. The runtime strips the request headers below before Next.js sees the request.
:::

## Request headers

Sent by the edge to a Function. All are in `PLATFORM_REQUEST_HEADERS` and removed by the runtime before the app sees the request.

| Header                              | Value                                      | Meaning                                                                                                                                                       |
| ----------------------------------- | ------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `x-arkor-middleware`                | `1`                                        | Run only the middleware and return its raw answer. See [Middleware](#middleware).                                                                             |
| `x-arkor-middleware-done`           | `1`                                        | The edge already ran the middleware; do not run it again                                                                                                      |
| `x-arkor-middleware-rewrite-status` | an HTTP status other than `200`            | The status the middleware gave its rewrite. Read only when the runtime routes a request whole.                                                                |
| `x-arkor-header-rules-judged`       | `1`                                        | Beside `-done`: the edge judged `next.config` header rules on the request as the client sent it, and lays them itself                                         |
| `x-arkor-redirects-judged`          | `1`                                        | Beside `-done`: the edge asked the redirects of `next.config` already; ask none of a rewritten path. :badge[Next release]{tone="next"}                        |
| `x-arkor-original-url`              | absolute URL                               | The URL the client asked for, when the request's URL is a rewrite of it                                                                                       |
| `x-arkor-prerender`                 | prerender id                               | Resume this prerender: render only what its postponed state left out                                                                                          |
| `x-arkor-prerender-escaped`         | prerender id, escaped                      | The same, safe for any id. See [Path values](#path-values).                                                                                                   |
| `x-arkor-resume-state`              | `body`                                     | The resume state of a runtime generation is the request body                                                                                                  |
| `x-arkor-resume-state-length`       | decimal bytes                              | How much of the body is resume state                                                                                                                          |
| `x-arkor-regenerate`                | `background` \| `foreground` \| `detached` | Regenerate the entry the request names. See [Regeneration](#regeneration).                                                                                    |
| `x-arkor-capture`                   | `1`                                        | Render statically and answer with the render instead of the page. See [Capture](#capture).                                                                    |
| `x-arkor-cache-scope`               | scope id                                   | The cache scope the request concerns                                                                                                                          |
| `x-arkor-cache-entry`               | entry id                                   | The cache entry the request concerns                                                                                                                          |
| `x-arkor-cache-route`               | route                                      | The route whose entry it is (`/blog/[slug]`)                                                                                                                  |
| `x-arkor-cache-route-escaped`       | route, escaped                             | The same, safe for any route                                                                                                                                  |
| `x-arkor-cache-upgrade`             | `1`                                        | Regenerate the concrete member's pathname, not the class shell                                                                                                |
| `x-arkor-generation`                | generation id                              | The generation the edge served: the base a regeneration replaces                                                                                              |
| `x-arkor-generation-seq`            | decimal                                    | That generation's sequence number                                                                                                                             |
| `x-arkor-served`                    | `<generationId>[;colo=<colo>];at=<ms>`     | What the edge observed when it asked for a regeneration. `at` is whole milliseconds, in decimal digits only.                                                  |
| `x-arkor-scope-revision`            | `<revision>;<invalidatedAt ms \| ->`       | Where the scope's tags stood when the edge last heard. A Function behind catches up before it judges anything. Whole numbers; `-` for never invalidated.      |
| `x-arkor-routed`                    | opaque                                     | Routing already done by another Function; copied from a `421`. See [Misdirected requests](#misdirected-requests).                                             |
| `x-arkor-test-clock`                | ms                                         | Only under a test binding: the clock the cache handlers use                                                                                                   |
| `x-arkor-metadata-withheld`         | `1`                                        | The stored document went out without its metadata (`x-next-prelude-metadata: 0`), and the visitor is a crawler `htmlLimitedBots` names: render the page whole |
| `x-arkor-document-asked`            | `1`                                        | The edge has a nonce for the page this may ask for: say how the page was made (`x-arkor-document-made`). :badge[Next release]{tone="next"}                    |
| `x-arkor-log-request-id`            | UUID v4, lower case                        | Set by the edge after sanitizing, on requests to hosted Workers; ties logs to one request                                                                     |

These headers are left on the request for the app:

| Header                    | Value                        | Meaning                                                                                             |
| ------------------------- | ---------------------------- | --------------------------------------------------------------------------------------------------- |
| `x-arkor-ip-country`      | country code                 | The visitor's country, as the platform observed it (Vercel's `x-vercel-ip-country`)                 |
| `x-middleware-set-cookie` | cookies                      | Beside `x-arkor-middleware-done`: the cookies the middleware set, for the render to read            |
| `content-security-policy` | `script-src 'nonce-<nonce>'` | With `deploy.cspNonce`: the nonce Next.js names its scripts with. :badge[Next release]{tone="next"} |

The edge also writes the headers a proxy writes, for the app to read: `x-forwarded-for` (the visitor's address), `x-forwarded-host`, `x-forwarded-proto` and `via`. The request's URL is under the same host and scheme. :badge[Next release]{tone="next"} The scheme is the one the visitor came over, `http` or `https`; up to 0.11.0 it is always `https`.

### Path values

A prerender id or route can hold characters a header cannot carry. The sender writes two headers:

- `<name>-escaped`: always. Every character outside `!`–`$` and `&`–`~` (visible ASCII except `%`) is percent-encoded.
- `<name>`: only when the value has no NUL, CR, LF or character above U+00FF.

The reader prefers `-escaped` and decodes it with `decodeURIComponent`; an undecodable value is used as it is.

## Response headers

Sent by a Function to the edge. The edge removes every `x-arkor-*` header before the answer reaches a client.

| Header                               | Value                                          | Meaning                                                                                                                                                                                                                                                                                                                                                        |
| ------------------------------------ | ---------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `x-arkor-cache-outcome`              | `accepted`, `skipped`, or another outcome kind | What came of the regeneration the request asked for. For metrics; only `accepted` means one was taken on.                                                                                                                                                                                                                                                      |
| `x-arkor-kept`                       | `1`                                            | The answer is a generation past its expiry, kept because its regeneration failed. The runtime sends it `private, no-store`, and the edge keeps it so after laying its own headers.                                                                                                                                                                             |
| `x-arkor-document-made`              | `stored`, `stored=<bytes>` or `rendered`       | Answer to `x-arkor-document-asked`, on a page alone. Its bytes, or the first `<bytes>` of them, were stored before the request, and the edge names their scripts; or Next.js rendered it for the request, and named its own. Without it the edge adds no nonce. :badge[Next release]{tone="next"}                                                              |
| `x-arkor-invalidated-tags`           | comma-separated URI-encoded tags, or `*`       | Tags the request invalidated at once (`updateTag`, `revalidateTag` with no window), so the edge stops serving what carries them. `*` is escaped as `%2A` in a tag; `*` alone means every tag, also sent when the value would pass 8192 characters or a tag has a lone surrogate.                                                                               |
| `x-arkor-invalidated-revision`       | decimal                                        | Beside the tags: the scope revision the host recorded them at. A record written at or after it is untouched.                                                                                                                                                                                                                                                   |
| `x-arkor-windowed-tags`              | comma-separated URI-encoded tags, or `*`       | Tags the request invalidated with a window (`revalidateTag(tag, profile)`), written as `x-arkor-invalidated-tags` is. The edge lets go of the records it holds that carry them, so the next request reads the stored one, is served it stale, and has it regenerated behind.                                                                                   |
| `x-arkor-windowed-revision`          | decimal                                        | Beside the windowed tags: the scope revision the host recorded them at. A record written at or after it is untouched.                                                                                                                                                                                                                                          |
| `x-arkor-function`                   | Function name                                  | On a `421` only. See [Misdirected requests](#misdirected-requests).                                                                                                                                                                                                                                                                                            |
| `x-arkor-routed`                     | opaque                                         | On a `421`, where the request was routed before the Function found the route elsewhere                                                                                                                                                                                                                                                                         |
| `x-arkor-header-rules-left`          | `1`                                            | Answer to `x-arkor-header-rules-judged`: the runtime laid none of the earlier header rules, so the edge lays the ones it judged. A runtime that does not send it laid them itself.                                                                                                                                                                             |
| `x-arkor-header-rules-after`         | field names                                    | Beside `-left`: response fields routing set after those rules; the edge keeps them above its earlier rules and the middleware's. Always written by the runtime, even empty.                                                                                                                                                                                    |
| `x-arkor-header-rules-after-cookies` | decimal                                        | How many cookies those later fields append; the edge puts earlier cookies before that block                                                                                                                                                                                                                                                                    |
| `x-arkor-proxied-answer`             | `1`, then field names, comma-separated         | Beside `x-arkor-middleware-done`: the answer is another origin's, fetched for an external rewrite. The names are the fields routing laid on it; any other is the origin's own. The edge lays its rules and the middleware's headers only where the origin named none, with the middleware's in place of a rule's. Cookies are not named: both sides' are sent. |

The edge also writes one header to clients, for debugging: `x-arkor-edge`. On a request it handed on, its value is `passthrough;reason=<reason>`, with `;m=`, `;policy=` and `;scope=` for a foreground regeneration (`reason=regenerate`), and `;fn=<Function>` for a validated request to a split deployment. `x-arkor-edge-validated: 1` says a validation request (`x-arkor-validation`, removed by the edge) was accepted.

## Request classification

The edge classifies each request with `classifyRequest({ method, url, headers, manifest, deployment })` from `@stayingupwind/core/request`. The class decides whether the edge serves it from storage or hands it to a Function.

| Class                       | Served by                                                                  |
| --------------------------- | -------------------------------------------------------------------------- |
| `static-file`               | Storage. A file the manifest holds by content.                             |
| `immutable-asset-candidate` | Storage, if it exists: `/_next/static/` with a content hash or build id    |
| `document`                  | The edge: a prerendered shell, then a [resume](#ppr-resume) for the rest   |
| `segment-prefetch`          | The edge, from the route's stored segments where it has them               |
| `rsc-payload`               | The edge, from the build or a cached generation                            |
| `pages-data`                | The edge, for a page whose props the build wrote                           |
| `rsc`                       | A Function                                                                 |
| `action`                    | A Function (`POST` with `next-action`)                                     |
| `route-body`                | The edge, from a trusted cache record of a complete non-HTML body          |
| `static-page`               | The edge, for an exact static Pages Router document with a versioned proof |
| `pages-fallback`            | The edge, for a Pages Router `fallback: true` member                       |
| `passthrough`               | A Function, whole, with a reason                                           |

The checks run in this order; the first that decides wins:

:::steps
1. **A static file** of the manifest, for `GET` or `HEAD`. More than one `dpl` query value, or one that does not match, is `dpl-mismatch`.
2. **Method.** `POST` with `next-action` is `action`. Anything but `GET` and `HEAD` is `method`.
3. **`service-worker` or `range` header**: `service-worker`, `range`.
4. **Pages Router fallback and `_next/data`** requests.
5. **Path.** `/.well-known/` is `well-known`. `/_next/static/` is an `immutable-asset-candidate` when the name is hashed, else `next-internal`. Any other `/_next/` is `next-internal`.
6. **Router headers.** `rsc: 1` without a segment prefetch is `rsc` (or `rsc-payload` where the edge can answer it). Any of `next-router-state-tree`, `next-router-prefetch`, `next-router-segment-prefetch` without `rsc: 1`, or `next-action`, is `router-header`.
7. **Route bodies and static pages**, with their own bypass checks.
8. **Internal headers** on a document request: `internal-header`.
9. **Pins.** A bypass cookie (`__prerender_bypass`, `__next_preview_data`, `next-instant-navigation-testing`, `__arkor_edge_bypass`) is `bypass-cookie`; a `__vdpl` cookie of another deployment is `vdpl-mismatch`. A bypass query (`__nextDataReq`, `__prerender_bypass`, keys starting `nxtP` or `nxtI`, `_rsc` without `rsc: 1`) is `bypass-query`. A `dpl` or router `x-deployment-id` of another deployment is `dpl-mismatch`.
10. **Navigation hints.** `sec-fetch-dest` other than `document` is `sec-fetch-dest`; `sec-fetch-mode` other than `navigate` is `sec-fetch-mode`; an `accept` without HTML is `accept`. Crawler fetches and resource prefetches are judged by `accept` alone.
11. **No manifest**: `no-manifest`. **A `//` in the path**: `repeated-slash`.
12. **A segment prefetch**: `segment-prefetch`, with the route if the build proved one.
13. **Bots.** A crawler the `htmlLimitedBots` list names is `bot`, and so is every crawler on a Next.js 16.2 build. Under a list the edge cannot run, every visitor that names a user agent is `html-limited-bots`, and the Function judges the list. A page the build finished is never passed on for this. Where the manifest has `htmlLimitedBotPrerenders` (Next.js 16.5), the list is not asked here but later, and only of a stored document that went out without its metadata. See [Crawlers](/docs/concepts/requests#crawlers).
14. **A route the build proved** is a `document`; otherwise `route-not-proved`.
:::

Passthrough reasons: `method`, `service-worker`, `range`, `well-known`, `next-internal`, `router-header`, `internal-header`, `bot`, `html-limited-bots`, `bypass-cookie`, `vdpl-mismatch`, `bypass-query`, `dpl-mismatch`, `sec-fetch-dest`, `sec-fetch-mode`, `accept`, `no-manifest`, `repeated-slash`, `route-not-proved`, `route-body-bypass` and `static-page-bypass`. The type also names `cookie`, which the classifier never returns. A route pathname may be at most 2048 characters.

## Middleware

Where the manifest's middleware matchers cover a request the edge serves itself, the edge runs the middleware first, in the middleware Function, within the host's middleware budget (CPU time, subrequests, timeout). Every Function of a deployment answers `x-arkor-middleware: 1`, so when the middleware Function fails for something only the edge can serve (a file, an image), the edge asks the app Function to run the middleware instead.

**The request.** The client's method and URL, its headers forwarded as for any upstream request, plus `x-arkor-middleware: 1`, with `redirect: 'manual'` and no body.

**The answer.** The runtime runs the middleware alone and returns its raw response:

| The middleware…                                   | The runtime answers                                                                                                                                                |
| ------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| returned nothing                                  | `200` with `x-middleware-next: 1`                                                                                                                                  |
| redirected with no body (`NextResponse.redirect`) | The redirect, given Next.js's own body (its destination) and, for a permanent one, `Refresh`                                                                       |
| anything else                                     | Its response as it is: `x-middleware-rewrite`, `x-middleware-next`, `x-middleware-override-headers`, `x-middleware-request-<name>`, `set-cookie` and a body if any |

A middleware Function answers any other request `404` with the body `middleware function`.

**After the middleware.** The edge applies the answer. When it hands the request on, it sends the request as the middleware left it (rewritten URL, changed request headers) with `x-arkor-middleware-done: 1`, plus `x-arkor-header-rules-judged`, `x-arkor-redirects-judged`, `x-arkor-middleware-rewrite-status`, `x-arkor-original-url` (after a rewrite) and `x-middleware-set-cookie` as they apply. A Function seeing `-done` does not run the middleware again.
**The redirects of `next.config` come first.** :badge[Next release]{tone="next"} Next.js asks them once, of the request as the client sent it, and answers one that holds before it runs the middleware. So where a rule of the manifest's `reservedRoutes` says `beforeMiddleware` and claims the request, the edge hands it on without running the middleware. Any other request it hands on afterwards says `x-arkor-redirects-judged: 1`, and the Function asks no redirect of the path the middleware left.

## PPR resume

For a `document` whose prerender has a postponed shell, the edge streams the shell from storage and asks a Function for the rest:

| Kind of generation | Request                                                                                                                                                                                        |
| ------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| From the build     | `GET` of the client's URL with sanitized headers, `next-resume: 1`, `x-arkor-prerender` and `-escaped` naming the prerender, `x-arkor-original-url` after a rewrite                            |
| Made at run time   | `POST`, body = the resume state, `content-type: application/octet-stream`, `next-resume: 1`, `x-arkor-resume-state: body`, `x-arkor-resume-state-length`, `x-arkor-cache-route` and `-escaped` |

The edge stitches the Function's stream after the shell. An edge-runtime route never resumes: it renders whole.

**When the continuation fails after the shell was sent**, the edge appends `<!--arkor-edge:recovery-->` and a script. The script sets the cookie `__arkor_edge_bypass` and reloads the page once, guarded by `sessionStorage`. The bypass cookie makes the next request a `passthrough`, rendered whole by the Function.

## Regeneration

The edge asks a Function to regenerate a stored generation with `x-arkor-regenerate` plus `x-arkor-cache-route` (and `-escaped`), `x-arkor-cache-entry`, `x-arkor-generation`, `x-arkor-generation-seq`, `x-arkor-served`, and `x-arkor-cache-upgrade: 1` when the member, not the class, is to be rendered.

| Mode         | When the edge uses it         | What the runtime does                                                                                                  |
| ------------ | ----------------------------- | ---------------------------------------------------------------------------------------------------------------------- |
| `background` | A stale generation was served | Answers the request, then regenerates in `waitUntil`                                                                   |
| `foreground` | No valid generation exists    | The render is the response; the commit follows. Falls back to full handling if it cannot.                              |
| `detached`   | A page nothing resumes        | Answers `202` at once, with `x-arkor-cache-outcome: accepted` (scheduled) or `skipped`, and regenerates in `waitUntil` |

When a foreground regeneration fails (the render throws or answers a server error) and the entry still has an expired generation, the runtime answers with that generation, marked `x-arkor-kept: 1`. It publishes nothing from the failed render.

## Capture

`x-arkor-capture: 1` on a `GET` of a page's own path (query ignored), with `x-arkor-cache-route` naming its route, asks the Function to render the page as a regeneration would and answer with the render instead of the page. Nothing is kept: no lease, upload, record, data-cache value or invalidation.

The answer is `application/vnd.upwind.capture+json`:

```ts
interface CaptureAnswer {
  v: 1;
  status: number;
  headers: Record<string, string>; // lower-case names a shell may replay
  html: string;
  postponed: string | null; // state that resumes it, if any
  rsc: string | null;
  segments: [key: string, base64: string][];
  cacheControl: { revalidate: number | false; expire: number | null };
}
```

`422` with a line of plain text when the request cannot be captured: not a `GET`, no App Router page for the route, a page answered dynamically, or a render that answered other than 2xx. `413` when the outputs are larger than a delivery record carries.

## Misdirected requests

A deployment split across app Functions (`functions.split`) needs the host to pick the Function that holds a request's route. The manifest's `functionFor` answers from its tables, or `undefined` for the first Function.

A Function handed a request for a route it does not hold answers:

- status `421`;
- `x-arkor-function`: the name of the Function that holds the route;
- `x-arkor-routed`, where it routed the request before finding that out;
- the request's own body, unread.

The host sends the request on **once**, to that Function, with the body of the `421` as it is and `x-arkor-routed` copied onto it. Never pair that header with a copy of the body the host kept: with it, an upload is framed so that the next Function knows whether all of it came. :badge[Next release]{tone="next"} A second `421` is not followed. A `421` without `x-arkor-function` is the app's own answer and is passed through. For a capture, a misdirected answer is also marked so that nothing keeps it.

## How the runtime routes a request

Before routing, the runtime removes `nxtP…` and `nxtI…` query keys and catches up with `x-arkor-scope-revision`. Then, in order:

| Step | Condition                                      | Handling                                                                                        |
| ---- | ---------------------------------------------- | ----------------------------------------------------------------------------------------------- |
| 1    | `x-arkor-middleware: 1`                        | Middleware only                                                                                 |
| 2    | This is a middleware Function                  | `404 middleware function`                                                                       |
| 3    | A WebSocket upgrade                            | Full handling                                                                                   |
| 4    | The route is in another Function               | `421` ([above](#misdirected-requests))                                                          |
| 5    | `x-arkor-capture: 1`                           | Capture                                                                                         |
| 6    | `x-arkor-regenerate: detached`                 | Detached regeneration                                                                           |
| 7    | `x-arkor-regenerate: foreground`               | Foreground regeneration                                                                         |
| 8    | A prerender id or `x-arkor-resume-state: body` | Resume                                                                                          |
| 9    | Anything else                                  | Full handling: routing, middleware (unless done), render. `background` regeneration rides here. |

## Errors

| Situation                                        | What happens                                                                              |
| ------------------------------------------------ | ----------------------------------------------------------------------------------------- |
| A continuation fails after the shell was flushed | Recovery marker and script; one reload with `__arkor_edge_bypass`                         |
| A Function answers `421` twice                   | The second is returned as it is                                                           |
| No manifest can be read                          | Every request is `passthrough` (`no-manifest`); with route gates, `503` for every request |
| A route gate cannot be reached                   | `503`, never a kept answer                                                                |
| A capture cannot be made                         | `422` or `413` with a plain-text reason                                                   |

## The Function's environment

What a host binds to each app Function, and what the runtime publishes from it:

| Binding                                                   | Kind       | Purpose                                                                                                                                                                                                                                |
| --------------------------------------------------------- | ---------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `ARKOR_CACHE`, `ARKOR_CACHE_READ`                         | service    | The cache gateway, for writes and reads (origins `https://cache.upwind.internal`, `https://cache-read.upwind.internal`)                                                                                                                |
| `ARKOR_CACHE_GATEWAY_URL`, `ARKOR_CACHE_READ_GATEWAY_URL` | text       | The same, by URL                                                                                                                                                                                                                       |
| `ARKOR_CACHE_TOKEN`                                       | secret     | The scope's cache token                                                                                                                                                                                                                |
| `ARKOR_PREFETCH`                                          | service    | Blob reads (`https://prefetch.upwind.internal/v1/blobs/<sha256>`)                                                                                                                                                                      |
| `ARKOR_RESOURCES`                                         | text, JSON | `[{ name, type }]`, the storage and services bound; published to the app at `globalThis[Symbol.for('upwind.resources')]` as `{ version: 1, resources }` (see [SDK reference](/docs/reference/sdk#where-bindings-come-from))            |
| `ARKOR_RESOURCE_CHANGES`                                  | service    | Resource change notifications (`ResourceChangesEntrypoint`)                                                                                                                                                                            |
| `UPWIND_GO_PROXY`                                         | service    | The Go Proxy's own Function, on every other Function of a deployment that has one (see [Go Proxy](/docs/develop/go-proxy))                                                                                                             |
| `UPWIND_PYTHON`                                           | service    | The server that runs the deployment's [Python Functions](/docs/develop/runtimes#python-functions), on the first app Function alone. That Function names the route in `x-upwind-python-entry`, its pathname encoded as `encodeURI` does |
| `ARKOR_RUNTIME`                                           | text       | `workerd`                                                                                                                                                                                                                              |
| `NEXT_DEPLOYMENT_ID`                                      | text       | The deployment id                                                                                                                                                                                                                      |
| `NEXT_PRIVATE_RESPONSE_CACHE_TTL`                         | text       | `1`                                                                                                                                                                                                                                    |

A Node.js Function is configured through one variable instead, `ARKOR_NODE_RUNTIME`, from which the runtime builds these entries over the process's own environment: `ARKOR_RUNTIME` is `node-container`, `ARKOR_RESOURCES` lists only services, and the cache, prefetch, `ARKOR_MONITOR`, `ARKOR_MONITOR_TOKEN` and `ARKOR_OIDC` entries appear where the configuration names those capabilities (`ARKOR_CACHE_TOKEN` then reads `delegated`).

A request on `UPWIND_PYTHON` whose upload has no known length also carries `x-upwind-python-body: chunked`: the Function put the upload in chunks itself, inside the ones HTTP sends it in, and the server takes it out of them. The host passes the header and the body on as they are. :badge[Next release]{tone="next"}

The Function's modules are `arkor:app`, `arkor:edge`, `arkor:wasm` and `arkor:cache-host`, and the build defines `__ARKOR_FUNCTION_KIND__` (`'app'`, `'middleware'` or `'workflow'`), `__ARKOR_FUNCTION_NAME__`, `__ARKOR_WORKFLOW_SDK__` (whether any Function of the deployment carries the Workflow SDK), `__ARKOR_BUNDLE_ROOT__`, `__UPWIND_GO_ROUTES__`, `__UPWIND_GO_PROXY__`, `__UPWIND_PYTHON_ROUTES__` and `__UPWIND_RUST_STATUS_FILES__`. Each Function has compatibility date `2026-09-15` and flags `nodejs_compat` and `global_fetch_strictly_public`, and `fetch_redirect_error` and `enable_request_signal` :badge[Next release]{tone="next"}; a Go Proxy adds `request_signal_passthrough`. In 0.11.0 and earlier, only Go routes and a Go Proxy add `enable_request_signal`.

## The manifest

The edge reads a project manifest per deployment, built from the bundle, and reads every `schemaVersion` below:

| Version                              | Adds                                     | Written     |
| ------------------------------------ | ---------------------------------------- | ----------- |
| 3, 4                                 | Earlier formats                          | —           |
| 5                                    | `routerReferences`                       | —           |
| 6                                    | Shared `tables`                          | default     |
| 7                                    | Static-file keys that are request URLs   | when needed |
| 8                                    | Paired Pages members and loading classes | when needed |
| 9                                    | Compact tables                           | when needed |
| 10                                   | Exact routing                            | when needed |
| 11 :badge[Next release]{tone="next"} | `localeRouting`, for an app with `i18n`  | when needed |

Fields the edge routes by include `middleware`, `dynamicRoutes`, `trailingSlash`, `reservedRoutes`, `exactPathnames`, `exactFunctions`, `filesystemPages`, `headerRules`, `foldedHeaderRules`, `headersAsRendered` :badge[Next release]{tone="next"}, `localeRouting` :badge[Next release]{tone="next"}, `routerReferences`, `routesAsWritten` :badge[Next release]{tone="next"}, `images`, `htmlLimitedBots`, `htmlLimitedBotPrerenders`, `crawlersStreamed`, the `staticFile*` settings, `spelledPrefix`, `pagesDataPrefix`, `pagesDataBasePath`, `rootRewriteHint`, `documentRewriteHint`, `documentRewriteHints`, `gates` and `gatedPathnames`. The schema is `@stayingupwind/core/manifest`.

A field without a version of its own is one an edge may leave unread. :badge[Next release]{tone="next"} `headersAsRendered` says that a page's entry records only the headers its render set, so that every rule of `next.config` is judged for the path asked for. `routesAsWritten` says that the deployment's Functions read a path as it is written, and match matchers and dynamic routes with case, as `next start` does.

:badge[Next release]{tone="next"} **Update an edge before it takes an app with `i18n`.** One that does not know version 11 does not read the manifest: it passes every request to the Function, which does not hold the files under `/_next/static/`. `upwind deploy` updates the edge with each deployment.

In an app with `i18n`, the rules in `reservedRoutes` and `headerRules` are not tried on the path a request asks for. Next.js's router puts the default locale, or the domain's own, in front of a path that names none, and a rule of `next.config` is tried on that. A rule marked `internal`, one `next build` wrote itself, is tried with that locale taken out again. :badge[Next release]{tone="next"} `localeRouting` holds what this takes: the locales, their domains and the base path. With `detectsLocale`, a request for `/` that names no locale may be redirected to the one its visitor prefers, and the edge hands such a request on without running the middleware. 0.10.0 and 0.11.0 write the locales, their domains and the base path as `i18n`, in a manifest of an earlier version, and an edge reads both.

### Route gate headers

Between the edge and a host's gate service, for routes the build declared in `UPWIND_ROUTE_GATES`. Every name starts `x-upwind-gate`, and no visitor's header of that prefix reaches a gate.

| Header                     | Direction       | Value             | Meaning                                                                                                                                                             |
| -------------------------- | --------------- | ----------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `x-upwind-gate-route`      | edge → gate     | route             | The route the request is of, as the build declared it                                                                                                               |
| `x-upwind-gate-deployment` | edge → gate     | `dpl_…`           | The deployment, where the manifest names one                                                                                                                        |
| `x-upwind-gate-method`     | edge → gate     | method            | On a probe: the method a non-`GET`/`HEAD` request stands for. The probe is a `GET` with no body, `content-*`, validators or range.                                  |
| `x-upwind-gate-accept`     | edge → gate     | `shell`           | The host would serve a gate's shell for this request                                                                                                                |
| `x-upwind-gate-url`        | edge → gate     | URL               | The visitor's URL, when the gate is reached at its own address                                                                                                      |
| `x-upwind-gate-capture`    | both            | `1`               | On the request: it is to be captured. On a pass: hand the `GET` to the Function as a capture.                                                                       |
| `x-upwind-gate`            | gate → edge     | `pass` \| `shell` | `pass`: serve as though there were no gate, kept from shared caches. `shell`: serve the gate's shell, completed by the Function. Any other answer is the visitor's. |
| `x-upwind-gate-scope`      | gate → edge     | `documents`       | Beside a pass: the gate decides documents only                                                                                                                      |
| `x-arkor-gate-resume`      | edge → Function | token             | The token a gate handed with its shell, for the resume that completes it                                                                                            |

The gates are bound as `GATE__<NAME>` (upper-cased, `-` as `_`). A gated deployment's pointer is version 2 with `hasGates: true`.

## Headers outside this contract

These `x-arkor-*` names are used between the runtime or edge and the host's cache gateway or the edge's own cache. They never reach the app or a client.

| Header                                                                                                                 | Where                                                                             |
| ---------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------- |
| `x-arkor-cache-scope`, `x-arkor-artifact-role`, `x-arkor-artifact-encoding`, `x-arkor-sha256`, `x-arkor-fencing-token` | Cache gateway requests (the scope repeated so a token is checked against its URL) |
| `x-arkor-seq`, `x-arkor-record-revision`                                                                               | Copies of cache records the Function keeps in the Cache API                       |
| `x-arkor-claimed-at`, `x-arkor-kept-at`, `x-arkor-revision`                                                            | The edge's and Function's cached copies of a scope's revision                     |
| `x-arkor-image-max-age`, `x-arkor-image-service-failed`                                                                | The edge's image cache entries                                                    |
| `x-arkor-rewrite-<table>-<rule>`, `x-arkor-rewrite-repeated-<table>-<rule>`, `x-arkor-rewrite-added-<table>-<rule>`    | The runtime's marks of each rewrite's path and query, settled before it is sent   |

## Related

::::cards
:::card{title="Requests" href="/docs/concepts/requests"}
How a request travels, in prose.
:::

:::card{title="Caching" href="/docs/concepts/caching"}
Generations, regeneration and invalidation.
:::

:::card{title="Adapter reference" href="/docs/reference/adapter"}
What builds the Functions and the bundle.
:::

:::card{title="Build output" href="/docs/concepts/build-output"}
The bundle the manifest is made from.
:::
::::
