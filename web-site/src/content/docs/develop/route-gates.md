---
title: Route gates
description: Put a route behind a gate — a service the edge asks about every request of the route, prerendered pages included, before it serves the request anything.
---

A route gate is a service that decides, request by request, whether a visitor may have a route. You name the routes and their gates when you build; the edge then asks the route's gate about every request of that route — a document, a router payload, a prefetch, a `HEAD`, a Server Action's `POST` — before it serves the request anything, a prerendered page or a cached one included. The gate answers "pass", and the request is served as it would be with no gate; or it answers with anything else — a redirect to sign in, a `403`, a page of its own — and that is what the visitor gets. This page is for anyone who wants a sign-in wall, a paywall or an allow-list on part of a Next.js app without giving up prerendering, and for hosts that bind gates.

:::caution[Not deployable with the `upwind` CLI yet]
A gated build needs a host that binds its gates: `upwind deploy` refuses one — "the build declares route gates, which `upwind deploy` does not bind yet; deploy it with a host that binds those gates" — and `upwind rollback` refuses to bring one back. `upwind preview` binds no gate, so every gated route answers `503` there. To serve a gated build on your machine, use the repository's local stack — [Try it locally](#try-it-locally).
:::

## When to use one

A gate is for a decision that has to be made **now, for this visitor**, about a route whose content can still be kept — prerendered, cached at the edge, served from storage:

- **Sign-in walls** on prerendered pages: `/dashboard/[team]` stays static, and the gate checks the session cookie.
- **Paywalls and entitlements**: the article is prerendered once; the gate decides who reads it.
- **Allow-lists**: staff-only pages, a beta for some accounts, a region the content is licensed for.

Because the edge asks the gate before anything kept is served, nothing of a gated route reaches a visitor the gate did not admit — and nothing the gate admitted one visitor to is kept for another: every answer of a gated route is made private.

A gate is not a substitute for checks inside the route's own code. What the Function does once the request is let through is still the application's: a Server Action must still check who calls it.

## Before you begin

- **The Workers target.** The `node` target refuses a build that declares gates: `native Node deployments do not provide host cron jobs, route gates, Cloudflare storage bindings, or edge CSP nonces`.
- **No Proxy (middleware) and no `i18n`.** A build with `proxy.ts`, `middleware.ts`, a [Go Proxy](/docs/develop/go-proxy) or `i18n` cannot declare a gate ([below](#what-the-build-refuses)).
- **A gate service** for each gate name — usually a Worker, bound to the edge by the host.
- **A host that binds gates**, to deploy to. Until you have one, the local stack serves a gated build on your machine.

:::prompt{title="Declare route gates" description="Paste into a coding agent at the root of a Next.js app that uses Upwind."}
Declare a route gate for this Next.js app, which is built with Upwind.

1. Check the prerequisites and stop with what is missing: `src/gates.ts` exists in the adapter this app builds with — `node_modules/@stayingupwind/adapter/`, or the Upwind checkout that `adapterPath` in `next.config` (or `NEXT_ADAPTER_PATH`) points into (otherwise the adapter has no route gates); there is no `proxy.ts`, `proxy.js`, `middleware.ts`, `middleware.js` or `proxy.go` at the project root or in `src/`; `next.config` sets no `i18n`.
2. Build once with the project's build script, and list the `pathname` of every entry in `.arkor/bundle.json`'s `entrypoints` array. These are the only names a gate can be declared for.
3. Ask me which of those routes to gate and under which gate names, unless I already said. A gate name is a lowercase letter followed by lowercase letters, digits or hyphens.
4. Build again with the environment variable `UPWIND_ROUTE_GATES` set to a JSON object of each route to its gate's name, for example `UPWIND_ROUTE_GATES='{"/dashboard/[team]":"members"}'`. If the build fails, report each line of the error that mentions `gates` and stop.
5. Confirm that `.arkor/bundle.json` has a `gates` object equal to what you set.
6. Add the same `UPWIND_ROUTE_GATES` value to wherever this project's production build gets its environment (its CI workflow or its host's build settings), and say where you put it.

Do not change any page, route, component or `next.config`, and do not try `upwind deploy`: it does not deploy gated builds. Report the routes and gate names declared and the files you changed.
:::

## Declare gates

Gates are declared at build time, in the `UPWIND_ROUTE_GATES` environment variable: a JSON object of each route to the name of its gate.

```sh
UPWIND_ROUTE_GATES='{"/dashboard/[team]":"members","/articles/[slug]":"subscribers"}' upwind build
```

| Part                       | Rule                                                                                                                                                                                                                                                                          |
| -------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Route** (each key)       | A route as Next.js names it: an entrypoint's `pathname` — `/`, then printable ASCII. Dynamic segments as written (`/posts/[slug]`, `/docs/[[...path]]`), under the `basePath` if there is one. Route groups (`(marketing)`) and parallel slots (`@modal`) are not part of it. |
| **Gate name** (each value) | A lowercase letter, then lowercase letters, digits and `-`: `members`, `content-rules`. Several routes can share one gate.                                                                                                                                                    |
| **None**                   | Unset, blank, or `{}`: no gates, and the build is exactly what it would be without the variable.                                                                                                                                                                              |

The surest way to find a route's name is the build's own: each `pathname` under `entrypoints` in `.arkor/bundle.json`. The adapter writes the declaration into the bundle as `gates`; it is not in the Functions' own manifest, since nothing in a Function reads it.

A value that is not such an object fails the build rather than being read as "no gates" — a build that meant to gate a route and silently did not would serve it to everyone:

| Error                                                                                                     | Cause                                                                                                                                                                                                                                                |
| --------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `@stayingupwind/adapter: UPWIND_ROUTE_GATES is not JSON: …`                                               | The value does not parse. Mind the shell's quoting.                                                                                                                                                                                                  |
| `@stayingupwind/adapter: UPWIND_ROUTE_GATES is to be an object of each route to the name of its gate (…)` | Not an object, a key that does not start with `/` or holds something other than printable ASCII (`expected a route: /, then printable ASCII`), or a gate name that breaks the rule (`expected a gate name: a lowercase letter, then a-z, 0-9 or -`). |

### What the build refuses

Once the build knows its routes, it refuses any declaration under which some request of a gated route would be served with no gate asked, or answered by another route's gate. The build fails with each problem listed under `gates`:

| Message                                                                                                                                         | What to do                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| ----------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `gates names <route>, which is no route of this build`                                                                                          | The name is misspelt, or is not an entrypoint: copy it from `.arkor/bundle.json`.                                                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| `gates names <route>, which the build ships as a file, served before any gate`                                                                  | Files under `public/` and other shipped files are served from storage before any route is looked for. They cannot be gated.                                                                                                                                                                                                                                                                                                                                                                                                                              |
| `gates names <route>, the image optimizer's path, answered as the optimizer's before any gate`                                                  | `/_next/image` is not a route of yours.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| `a build with i18n may declare no gate: the edge leaves its dynamic routes to its Function`                                                     | Remove `i18n`, or do without gates.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| `a build with a middleware may declare no gate: …`                                                                                              | The edge runs a Proxy only for the documents it serves itself; any other request runs it in the Function, where a rewrite onto a gated route would reach it with no gate asked. Remove the Proxy, or do without gates.                                                                                                                                                                                                                                                                                                                                   |
| `a build whose router reads a Pages Router data URL as the page it names (shouldNormalizeNextData) may declare no gate: …`                      | Comes with a middleware, as above.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| `gates names <route>, which the rewrite of <source> to <destination> may send a request to, served there with no gate asked`                    | A rewrite in `next.config` can land on the gated route. A rewrite that puts in what its source captured (`/:path*` to `/$1`) reaches every route; narrow it, or point it elsewhere. Redirects and rewrites to another origin reach none. :badge[Next release]{tone="next"} A rewrite to a file of more than 256 KiB whose path the gated route also matches is refused too: the `app` Function carries no file that large, so any request for it the edge does not answer, such as a `POST`, lands on the route. Move the file out from under the route. |
| `gates names <route>, which the rewrite of <source> to <destination> may have the image optimizer fetch as its source, with no gate asked`      | A rewrite onto `/_next/image` could fetch the gated route as an image source.                                                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| `a build that declares a gate may judge no route on what its router is not handed as the visitor sent it: the rule of <source> asks for <what>` | A routing rule's `has` or `missing` tests a header the edge removes or rewrites before the Function sees it — a forwarding header, `host`, `via`, a hop-by-hop or platform header — or the edge's own bypass cookie. The edge and the Function would judge the rule differently.                                                                                                                                                                                                                                                                         |
| `gates names <route>, and <pathname> may be served as <route> or <route>: …`                                                                    | One prerendered path can be served as two routes, one of them gated, and one gate would answer for both.                                                                                                                                                                                                                                                                                                                                                                                                                                                 |

## What the edge does

### Which requests are asked

The edge finds the route a request lands on, as the router does, and if that route has a gate, asks it before serving anything. **Every method is asked**, because the Function answers a gated route whatever the method, and an App Router page renders for a `POST` as for a `GET`:

| Request                                                        | How the gate is asked                                                                                                                                                                                                                                                                                                                                                                                      |
| -------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `GET`, `HEAD`                                                  | As itself: same method, same headers. A navigation `GET` (a document, not a router payload) also carries `x-upwind-gate-accept: shell`.                                                                                                                                                                                                                                                                    |
| Any other method — `POST`, `PUT`, `DELETE`, `PATCH`, `OPTIONS` | By a **probe**: a `GET` of the same URL with the visitor's other headers, and `x-upwind-gate-method` naming the method it stands for. The probe has no body and none of the headers that describe one or a stored copy: no `content-*`, `transfer-encoding`, `trailer`, `expect`, `digest`, `repr-digest`, `if-match`, `if-none-match`, `if-modified-since`, `if-unmodified-since`, `if-range` or `range`. |

The visitor's body is never read, copied or held for the gate. When the gate passes a probe, the original request goes to the Function as it came, body and all.

:badge[Next release]{tone="next"} A file the build ships at a path a gated route also matches — `public/docs/logo.png` beside `/docs/[...slug]` — is read with no gate asked, as the edge answers a `GET` or a `HEAD` of it from storage. Any other method at that path is asked of the route's gate: the Function carries only some of the files, and lands a request for the rest on the route.

A gate with no reason to tell methods apart can answer a probe as it answers a `GET` of the route; that admits no one a read would not.

**CORS preflights are asked too.** An `OPTIONS` reaches the route (a route handler's own `OPTIONS`, or the page), so it cannot go unasked — and nothing tells a browser's preflight from one a client made up. A preflight carries no cookies or credentials, so a gate that admits by session refuses it, and the cross-origin request it was for is never sent. To admit those, pass a probe whose `x-upwind-gate-method` is `OPTIONS` and that carries `access-control-request-method`, judging it by its `origin`. Same-origin requests are never preflighted.

### How the gate answers

| The gate's answer                                                | What the visitor gets                                                                                                                                                                                                                                                                                                                                                                                                               |
| ---------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `x-upwind-gate: pass`                                            | The request is served as if there were no gate — from what is kept, or by the Function. The gate's body is discarded. The response is made private (below).                                                                                                                                                                                                                                                                         |
| `x-upwind-gate: pass` and `x-upwind-gate-scope: documents`       | As a pass. The edge also remembers, for up to an hour (at most 1,024 such entries per edge isolate), that this gate decides only this route's documents: later `GET` and `HEAD` requests of the route that are not navigations — router payloads, prefetches — go on unasked, **for every visitor**. Navigations, probes and captures are still asked every time. Use it only when the route's data needs no protection of its own. |
| `x-upwind-gate: pass` and `x-upwind-gate-capture: 1`, on a `GET` | As a pass, with the request handed to the Function as a capture of the route — a host feature.                                                                                                                                                                                                                                                                                                                                      |
| `x-upwind-gate: shell`                                           | The gate's own prerendered shell of the page, completed by the Function — a host feature ([Shell answers](#shell-answers)).                                                                                                                                                                                                                                                                                                         |
| Anything else                                                    | **That answer is the response**: a `302` to `/login`, a `403`, a page the gate rendered. The headers of `next.config`'s `headers()` rules that match are laid over it (but never `Location`), every `x-upwind-gate*` header is removed, it is made private, and it carries `x-arkor-edge: gate;name=<gate>`.                                                                                                                        |

**Private.** Whatever a gated route answers, no shared cache keeps it, even when the application says `public`: the gate admitted one visitor. With no `Cache-Control`, it gets `private, no-store`. Otherwise `s-maxage` is removed, `public` becomes `private`, and `CDN-Cache-Control`, `Cloudflare-CDN-Cache-Control` and `Surrogate-Control` are removed. The browser's own directives (`max-age`) stay.

### When the gate cannot answer

| Condition                                                                                                 | Response                                                       |
| --------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------- |
| The gate takes more than 20 seconds                                                                       | `503`                                                          |
| The deployment's edge has no binding for the gate                                                         | `503`                                                          |
| The gate answers `101` or with a WebSocket                                                                | `503`                                                          |
| A `shell` answer that is malformed, too large, of another route, or answered to a request that takes none | `503` (`reason=gate-shell-malformed` or `gate-shell-unserved`) |
| The route cannot be found within the edge's budget for matching the app's patterns                        | `503` (`reason=gate-pattern-budget`)                           |

The `503` is a small HTML page ("Temporarily unavailable"), with `Cache-Control: private, no-store` and `x-arkor-edge: error;reason=gate-unavailable` unless another reason is named. It is never what was kept of the route: a gate that is down does not open the route.

### Images

`/_next/image` refuses a source that is a gated route with `400` (`"url" parameter is valid but internal response is invalid`) before fetching anything: what the optimizer makes is kept for every visitor. Give `next/image` the `unoptimized` prop for an image of a gated route, so the browser asks for it at its route, through its gate.

### Development

`upwind dev` and `next dev` ask no gate: gates belong to the edge, which the development server does not run.

## Write a gate

A gate is any service that answers HTTP. Each request it is handed is the visitor's — the method (or the probe's `GET`), the URL's path and query, the cookies and other headers, with the edge's forwarding headers (`x-forwarded-for`, `x-forwarded-host`, `x-forwarded-proto`) — plus these:

| Header                     | Value                                                                                                                                                                            |
| -------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `x-upwind-gate-route`      | The route, as declared: `/dashboard/[team]`.                                                                                                                                     |
| `x-upwind-gate-method`     | On a probe only: the method it stands for. Never on a `GET` or `HEAD` asked as itself.                                                                                           |
| `x-upwind-gate-accept`     | `shell`, on a navigation `GET`: the edge would serve a shell answer.                                                                                                             |
| `x-upwind-gate-deployment` | The deployment's ID, when the build has one. An answer made for another deployment is no answer to this one.                                                                     |
| `x-upwind-gate-url`        | The URL the visitor asked for, when the host reaches the gate at an address of its own (as the local stack does) rather than over a binding. Prefer it to the request's own URL. |

Every header the visitor sent whose name starts with `x-upwind-gate` is removed first, so these come from the edge alone.

This Worker admits visitors with a session it knows, sends anyone else who asks for a page to sign in, refuses other methods, and lets the app's own origin through CORS preflights:

```ts title="gate/src/index.ts"
interface Env {
  SESSIONS: KVNamespace;
}

const APP_ORIGIN = 'https://app.example.com';

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    // A probe is a GET standing for another method.
    const method = request.headers.get('x-upwind-gate-method') ?? request.method;
    const url = new URL(request.headers.get('x-upwind-gate-url') ?? request.url);

    // A CORS preflight carries no cookies: judge it by its origin.
    if (method === 'OPTIONS' && request.headers.has('access-control-request-method')) {
      return request.headers.get('origin') === APP_ORIGIN ? pass() : refuse(403);
    }
    if (await isSignedIn(request, env)) {
      return pass();
    }
    if (method === 'GET' || method === 'HEAD') {
      const next = encodeURIComponent(url.pathname + url.search);
      return new Response(null, {
        status: 303,
        headers: { location: `/login?next=${next}`, 'cache-control': 'private, no-store' },
      });
    }
    return refuse(401);
  },
};

function pass(): Response {
  return new Response(null, { headers: { 'x-upwind-gate': 'pass' } });
}

function refuse(status: number): Response {
  return new Response(null, { status, headers: { 'cache-control': 'private, no-store' } });
}

async function isSignedIn(request: Request, env: Env): Promise<boolean> {
  const token = /(?:^|;\s*)session=([^;]+)/u.exec(request.headers.get('cookie') ?? '')?.[1];
  return token !== undefined && (await env.SESSIONS.get(`session:${token}`)) !== null;
}
```

The redirect is relative: over a binding, the gate's request URL is the deployment's own address, which need not be the hostname the visitor used.

### Shell answers

A host can have its gate answer a navigation with a prerendered shell of the page that the route's Function then completes — a partial prerender made by the gate rather than by the build. Only a request carrying `x-upwind-gate-accept: shell` takes one. The answer is `x-upwind-gate: shell`, `Content-Type: application/vnd.upwind.shell`, in no content coding, laid out as:

```txt nocopy
"UPSH" | version (u8, 1) | header length (u32, little-endian) | header (JSON, UTF-8) | html | postponed
```

The JSON header holds `status` (only `200` is served), `headers` (lower-case names), `route` (the route the Function resumes it as, which must be the gated route), `htmlLength`, `postponedLength` (never `0`), `resume` (optional, a printable token handed to the Function), `seq` and `id`. A shell is at most 8 MiB, its header at most 64 KiB. `encodeGateShell` and `decodeGateShell` in [`packages/host/src/bindings/gate-shell.ts`](https://github.com/arkorlab/upwind/blob/main/packages/host/src/bindings/gate-shell.ts) write and read the format.

## For hosts

A host that serves gated builds has the edge bound to each gate, and publishes the deployment so that older readers cannot serve it without its gates:

- **Bindings.** The standalone edge reaches a gate over the service binding `GATE__<NAME>`: the gate's name upper-cased, each `-` an `_` (`GATE__CONTENT_RULES` for `content-rules`). An edge without the binding answers the gate's routes `503`; deploy the edge with every gate its deployments name.
- **The pointer.** A gated deployment's pointer carries `hasGates: true` with version `2`; an ungated pointer stays version `1`. A reader that knows only version 1 refuses a gated pointer whole, and a new reader refuses version 2 without the marker or version 1 with it. During a rollout, deploy gate-capable readers first: an old reader serves none of a newly gated deployment. A legacy version 1 pointer with `requiresGate` keeps its meaning.
- **Without the manifest.** When a gated deployment's routing manifest cannot be read, every request is answered `503`: without the routing table, the edge cannot prove a request is of an ungated route.
- **Cost.** Only a deployment that declares a gate pays. For an ungated deployment the edge waits for nothing it did not wait for before.
- **Validation.** A request the edge accepted as a deployment validation is served without asking the gate; it does not make the route an image source.

The protocol's names are exported from `@stayingupwind/host/bindings` ([source](https://github.com/arkorlab/upwind/blob/main/packages/host/src/bindings/index.ts)); the edge's side is [`packages/edge/src/handlers/gate.ts`](https://github.com/arkorlab/upwind/blob/main/packages/edge/src/handlers/gate.ts).

## Try it locally

The repository's local stack runs a build as it is deployed — edge, Functions, cache — on one machine, and can bind each gate to a URL. It needs Node.js 24.10 or later and a checkout of the repository:

:::steps
1. Build the app with its gates declared

   ```sh
   UPWIND_ROUTE_GATES='{"/dashboard/[team]":"members"}' upwind build
   ```

2. Start your gate on a port of its own

   Any HTTP server will do — `wrangler dev` of the Worker above, say, listening on `http://localhost:8787`.

3. Serve the build, with the gate bound

   ```sh
   cd /path/to/upwind
   pnpm install --frozen-lockfile
   pnpm local:serve --dir /path/to/app --port 3000 --gate members=http://localhost:8787
   ```

   Each request the edge asks is sent to exactly that URL — not to the visitor's path under it — with its method and the visitor's headers, and with `x-upwind-gate-url` naming the URL the visitor asked for. That is why the gate reads the path from `x-upwind-gate-url`.

4. Ask for a gated page

   ```sh
   curl -sI http://localhost:3000/dashboard/acme
   ```

   Without a session, the answer is the gate's `303` to `/login`. With a session cookie the gate knows, the same request is served the page.
:::

`--gate` is given once per gate. The stack refuses to start with a name that is no gate name (`<name> is no gate's name: a lowercase letter, then a-z, 0-9 or -`), a gate the loaded build does not declare (`the gate <name> is not declared by the loaded build`), a URL that is not `http(s)` (`the gate <name> is to answer at an http(s) URL, not at <url>`), or one with a user name or password in it (`… at an http(s) URL without credentials`). A gate it cannot reach answers `503`, as a deployed one would.

## Troubleshooting

| Symptom                                                         | Cause and fix                                                                                                                   |
| --------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------- |
| The build ignores `UPWIND_ROUTE_GATES`                          | The adapter is too old to read it. Upgrade `@stayingupwind/adapter`.                                                            |
| `gates names …, which is no route of this build`                | Copy the route from `.arkor/bundle.json`'s `entrypoints`; group folders and slots are not in it.                                |
| `a build with a middleware may declare no gate`                 | The app has a Proxy. Move its logic into the gate, or into the routes.                                                          |
| `upwind deploy` refuses the build                               | It does not bind gates yet. Deploy with a host that does.                                                                       |
| Every gated route answers `503` under `upwind preview`          | Preview binds no gates. Use the local stack with `--gate`.                                                                      |
| Every gated route answers `503` with `reason=gate-unavailable`  | The gate is unbound, timed out (20 s), or failed. Check the gate's own logs.                                                    |
| A gated page's images answer `400` from `/_next/image`          | Gated sources cannot be optimized. Use `unoptimized` on those images.                                                           |
| Cross-origin calls to a gated route fail before they are sent   | The gate refused the CORS preflight. Pass `OPTIONS` probes that carry `access-control-request-method` from an allowed `origin`. |
| Router payloads of a gated route go out without asking the gate | The gate answered `x-upwind-gate-scope: documents`. Drop it if the route's data needs the gate too.                             |

## Related

::::cards
:::card{title="Caching" href="/docs/concepts/caching"}
What the edge keeps, and why a gated route's answers are private.
:::

:::card{title="How a request is served" href="/docs/concepts/requests"}
The edge, the Functions, and where a gate's question comes in.
:::

:::card{title="Other hosts" href="/docs/deploy/other-hosts"}
Deploying a bundle with a host of your own.
:::

:::card{title="Host protocol" href="/docs/reference/protocol"}
What a host reads from a build and how it serves one.
:::
::::
