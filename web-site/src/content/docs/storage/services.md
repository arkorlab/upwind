---
title: Private services
sidebar: Private services
status: next-release
description: Call a private service your host publishes to the app — `service(name)` from `@stayingupwind/sdk/service`, a native `Fetcher` reached without the public Internet.
---

A private service is another application — an internal API, a backend in another language, a team's service — that your host connects to your app directly. Your app calls it with `fetch`, and the request goes over a service binding: it never leaves the platform, and the service needs no public hostname or token of its own. `@stayingupwind/sdk/service` gives you the binding by name. This page is for app developers whose host publishes services, and for hosts that do.

```ts title="app/api/orders/route.ts"
import { service } from '@stayingupwind/sdk/service';

export async function GET(request: Request) {
  const orders = service('ORDERS');
  if (orders === undefined) return new Response('Service unavailable', { status: 503 });
  const response = await orders.fetch(new URL('/orders', request.url).href);
  // Cloudflare's Response type is not the DOM's that `next build` checks a Route Handler against.
  return response as unknown as Response;
}
```

This is in the next release: the published `@stayingupwind/sdk` 0.4.0 has neither `service()` nor the `@stayingupwind/sdk/service` subpath. To try it now, build the packages from the repository as described in [Contributing](/docs/resources/contributing).

## Before you begin

- **A host that publishes services**, and the binding name it publishes each under. Which services exist, who may call them, and which version answers are the host's to decide; read its documentation.
- **`@stayingupwind/sdk`** from a build that has `service()`:

  ::pm{type="install" pkg="@stayingupwind/sdk"}

- **Nothing is published locally.** `upwind dev` and `upwind build` publish no services, so your code must work when `service()` answers `undefined`.

:::prompt{title="Call a private service" description="Paste into a coding agent in an Upwind app whose host publishes a service. It adds a Route Handler that calls the service by its binding name and degrades cleanly where the service is not published."}
Add a Route Handler to this Upwind app that calls a private service the host publishes as `ORDERS` (replace with the binding name I give you if different).

1. Confirm `@stayingupwind/sdk` is installed and that `@stayingupwind/sdk/service` resolves; stop and tell me if it does not (it is not in the 0.4.0 release).
2. Create `app/api/orders/route.ts` with a `GET` that calls `service('ORDERS')` from `@stayingupwind/sdk/service`. When it is `undefined`, answer 503 with a JSON body `{ "error": "orders service unavailable" }`. Otherwise call `orders.fetch(new URL('/orders' + new URL(request.url).search, request.url).href)` and return its response as it is, cast `as unknown as Response` (Cloudflare's `Response` type is not the DOM's that `next build` checks a Route Handler against).
3. Keep the URL passed to `fetch` fully qualified, and send no credentials of your own to the service.
4. Start the dev script in the background, wait for `http://localhost:3000/__upwind/health` to answer 200, fetch `http://localhost:3000/api/orders`, and confirm it answers 503 (no service is published locally). Stop the server.

Do not change any other route, page or configuration. Report the file you created and the answer you got.
:::

## Call a service

| Import                                                                                | What you get                                                                                                                                                         |
| ------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `import { service } from '@stayingupwind/sdk/service'` or `from '@stayingupwind/sdk'` | `service(name: string): Fetcher \| undefined` — the service published under that name, or `undefined` when nothing is, or when that name is another kind of binding. |

- **There is no default export.** A service is always chosen by name: an app that happens to have one service has not said which it means.
- **Lookup makes no request.** `service('ORDERS')` returns the binding or `undefined`; only `fetch` reaches the service.
- **It is Cloudflare's own `Fetcher`**, not wrapped: requests, responses and their streams pass through unchanged. See Cloudflare's [service binding HTTP API](https://developers.cloudflare.com/workers/runtime-apis/bindings/service-bindings/http/).
- **Its types are Cloudflare's.** `fetch` takes and returns `@cloudflare/workers-types`' `Request` and `Response`, which TypeScript does not accept as the DOM's: pass a URL string rather than your Route Handler's `request`, and cast what you return (`as unknown as Response`), or `next build` fails its type check. At run time they are the same objects.

### The URL

The URL you pass to `fetch` must be fully qualified, but its hostname is not looked up: the binding has already chosen the service. Use any hostname — your own request's, as above, is convenient — and the path and query the service expects:

```ts title="lib/orders.ts"
import { service } from '@stayingupwind/sdk/service';

export async function createOrder(order: { sku: string; quantity: number }) {
  const orders = service('ORDERS');
  if (orders === undefined) throw new Error('The orders service is not published here');
  const response = await orders.fetch('https://orders.internal/orders', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(order),
  });
  if (!response.ok) throw new Error(`orders answered ${response.status}`);
  return (await response.json()) as { id: string };
}
```

### Stream through

A response's body is a stream, so a Route Handler can hand it on without reading it:

```ts title="app/api/reports/[id]/route.ts"
import { service } from '@stayingupwind/sdk/service';

export async function GET(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const reports = service('REPORTS');
  if (reports === undefined) return new Response('Reports unavailable', { status: 503 });
  const { id } = await params;
  const response = await reports.fetch(
    new URL(`/reports/${encodeURIComponent(id)}`, request.url).href,
    { headers: { accept: request.headers.get('accept') ?? '*/*' } },
  );
  return response as unknown as Response;
}
```

### Not Next.js's `fetch`

A service's `fetch` is the binding's own. Next.js's caching options (`next: { revalidate }`, `cache: 'force-cache'`) do not apply to it. To cache what a service answers, read it inside a `"use cache"` function and tag it with `cacheTag`; see [Caching](/docs/concepts/caching).

## See what is published

`published()` from `@stayingupwind/sdk` lists every binding of the run, services with `type: 'service'`:

```ts
import { published } from '@stayingupwind/sdk';

const services = Object.entries(published()?.resources ?? {})
  .filter(([, resource]) => resource.type === 'service')
  .map(([name]) => name);
```

See [Storage and services](/docs/storage/overview) for what `published()` returns.

## Where services exist

| Where                                       | Services                                                                                                                                                           |
| ------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `upwind dev`, `upwind build`                | None. `service()` answers `undefined`.                                                                                                                             |
| `upwind preview`                            | None.                                                                                                                                                              |
| `upwind deploy`                             | None: it binds only the D1, KV and R2 stores `deploy.storage` names.                                                                                               |
| A host that publishes services              | The services it publishes, under the names it gives them.                                                                                                          |
| A Node.js Container Function on such a host | The same names, as an object with only `fetch`, which accepts only `http:` and `https:` URLs (`invalid Node service URL` otherwise) and does not follow redirects. |

## What a host does

A host publishes a service the way it publishes storage: an entry `{ type: 'service', binding }` in the run's published resources, whose binding is a native service binding (a `Fetcher`). Registration, permissions, which deployment version of the service answers, and any local configuration of services are the host's. Only what the host publishes is reachable through `service()`: a name it did not publish answers `undefined`, never another service. See [Build output](/docs/concepts/build-output) and the [protocol reference](/docs/reference/protocol).

## Troubleshooting

| You see                                           | Why                                                                                                                         | Fix                                                                        |
| ------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------- |
| `service('ORDERS')` is `undefined`                | Nothing is published under that name here: local development, `upwind deploy`, a typo, or a host that has not published it. | Check the name with your host, and keep a fallback for where it is absent. |
| `Cannot find module '@stayingupwind/sdk/service'` | The installed SDK is 0.4.0.                                                                                                 | Build the packages from the repository, or wait for the next release.      |
| `TypeError` about an invalid URL from `fetch`     | A relative URL was passed.                                                                                                  | Pass an absolute URL, such as `new URL('/path', request.url).href`.        |
| `invalid Node service URL`                        | A non-HTTP URL in a Node.js Container Function.                                                                             | Use an `http:` or `https:` URL.                                            |

## Related

::::cards
:::card{title="Storage and services" href="/docs/storage/overview"}
What the SDK reads, and `published()`.
:::

:::card{title="SDK reference" href="/docs/reference/sdk"}
`service` and every other export.
:::

:::card{title="Protocol reference" href="/docs/reference/protocol"}
How a host publishes bindings to a Function.
:::

:::card{title="Other hosts" href="/docs/deploy/other-hosts"}
What a host provides to run an Upwind build.
:::
::::
