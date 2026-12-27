# @stayingupwind/runtime

The code a deployment's Function is: it answers a request out of what `next build` produced, through
the routing tables, the middleware and the prerenders the bundle carries. It holds the parts of serving a Next.js
application that are the same whoever hosts it. On Workers the deployment runtime requires `nodejs_compat`, and the adapter builds every Function — the application's and its middleware's — to run with `global_fetch_strictly_public` as well, so that a `fetch()` to a hostname of the zone it is served from goes out the front door and reaches whatever answers there, the application itself included, with `fetch_redirect_error`, so that `redirect: 'error'` fails only a request that a redirect answers, and with `enable_request_signal`, so that `request.signal` aborts when the client leaves before the answer. A `workerd` older than 1.20261201.1 does not know `fetch_redirect_error`, and does not start the Function. The opt-in [native Node.js target](https://upwind.surf/docs/deploy/node) selects its transport and bootstrap at build time and needs no Cloudflare runtime.

You do not install this to use it. `@stayingupwind/adapter` resolves it to a path and bundles it into
each Function it builds, which is why it is published as TypeScript sources with no build step of its
own, and why it must stay a package on disk rather than be inlined into the adapter.

| Subpath                                                    | What it is                                                                                                                                             |
| ---------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `./function`                                               | The entry: one default export with `fetch` for the deployment runtime                                                                                  |
| `./cache-host`                                             | `CacheHost` — the interface a host implements so that the Function has a cache, and the `CacheHostError` one raises. Nothing here implements it        |
| `./database-pools`                                         | What the adapter hands an application in place of the clients of databases and mail servers it makes at module scope: the same, served one per request |
| `./bundle-blobs`                                           | The type of what a host's cache module exports to read a blob of the bundle that the build left out of the Function (`BundleBlobReader`)               |
| `./native`                                                 | What the native Node server is made of: the bridge that calls a Next.js handler, and the group its background tasks run in                             |
| `./node-{bindings,container}`                              | What an app Function built to run in a container starts from: its configuration and capabilities, and the server it runs                               |
| `./node-{environment,http-bridge,resources,rewrite-fetch}` | What the adapter puts in the place of four Workers modules of `./function` in such a Function                                                          |

## What the adapter has to supply

The runtime imports four modules it does not contain, which the adapter resolves for it, and reads one
constant the adapter defines:

| Name                      | What it is                                                                                                                                                                                                                                      |
| ------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `arkor:app`               | The application's bundle: a table of thunks, one per entrypoint, evaluated on the first request for it                                                                                                                                          |
| `arkor:edge`              | The same for entrypoints on the deprecated edge runtime; an empty table where a build produced none                                                                                                                                             |
| `arkor:wasm`              | Publishes each compiled WebAssembly module under the global its code reads it from, and one that a package carries in its own code, or reads from a file, by its sha256; empty where a build reached none                                       |
| `arkor:cache-host`        | `createCacheHost(env)` — the one of the four that comes from outside the build, and the whole of how a host gives its cache to a deployment. A build that names none resolves to a stub returning nothing, and the Function then caches nothing |
| `__ARKOR_FUNCTION_KIND__` | `'app'` or `'middleware'` — which of a deployment's two Functions this bundle became. The middleware one runs the middleware and answers everything else `404`                                                                                  |
| `__ARKOR_FUNCTION_NAME__` | The Function's own name: `app`, or `app-2`, `app-3`… in a deployment whose routes the build split across app Functions, and `middleware` for the middleware one; what a request for another Function's route is told apart by                   |

An app Function reads the deployment's manifest from the bundle as well: `runtime.json`, the
deployment bundle without what only its host needs, parsed whole on the first request. The
middleware Function's is the head of it alone, with no routes or prerenders. The prerenders are
packed (`packPrerenders` in `@stayingupwind/core/bundle`): a field whose values repeat from record
to record is written once for each value it takes, where that comes to fewer bytes than writing it
in every record, and each record holds the place of its value; an id that is its prerender's
pathname is left out. The runtime puts them back as they were before it reads any, and refuses
prerenders written as a plain list, since the adapter writes the manifest and the runtime into a
Function together. A manifest of a few thousand prerenders is less than half the bytes that way, and
reads in about three fifths of the time.

Module order matters at the top of `./function`: the scheduler a prerender's tasks run on, and the
hooks Next.js reads off the global at its first request, are installed before any Next.js module is
evaluated — whichever module asks for one first.

## What it does with a request

`@next/routing` walks the bundle's tables, as Next.js's own router would, and the runtime serves what
each phase decides: the middleware where it matches, a document or an RSC payload from the build's
prerenders, a resume of a shell the edge already sent, a route handler, a Pages Router data URL, an
image the edge could not serve. A rewrite to somewhere else is fetched; a redirect is answered.

Two things it does not do. It keeps **no cache of its own**: it derives an entry's identity, judges
what it reads against the tags it has synced, renders a generation and says what that generation is
made of — and hands every read and write to a `CacheHost`. A deployment whose Function was given no
host runs as it did before any cache existed, answering every read a miss. And it holds **no
knowledge of the host** in front of it: what arrives is the wire protocol in `@stayingupwind/core`'s
`./paas`, and nothing more.

A `"use cache"` value is served for as long as the handler kind it was written under says. The
`default` kind's is a miss once its `revalidate` has passed, as Next.js's own default handler has
it under `next start`. The `remote` kind's is served stale from its `revalidate` until its
`expire`, as the remote handler of a deployment on Vercel serves it: Next.js computes it again
behind the response, which the request is kept going for, and a regeneration never reads it. Before
a render is served one, the host is asked whether its data center holds a later value
(`getNewerData` with `data-center`), for 50 ms at most. That takes Next.js 16.4 or later, whose wrapper revalidates a stale entry apart from the response; on
16.2 and 16.3 the `remote` kind's is a miss past `revalidate` as well. So a host keeps a value, and
answers `getData` with it, until its `expire` rather than its `revalidate`.

Hosts that seed build outputs into the cache must give reusable terminal shells the same shared
identity as runtime generations. For each eligible App Router page, append its shared-shell tag
to the seed's existing tags:

```ts
import { sharedShellPathname } from '@stayingupwind/core/bundle';
import { deriveEntry, sharedShellTagOf } from '@stayingupwind/core/cache';

const pathname = sharedShellPathname(prerender);
if (kind === 'app-page' && pathname !== undefined) {
  const { entryId } = await deriveEntry(scopeId, {
    kind: 'app-page',
    route: prerender.route,
    pathname,
  });
  tags.push({ kind: 'next-implicit', value: sharedShellTagOf(entryId) });
}
```

Keep the complete seeded tag list within the existing per-entry quota. Cross-Function manual
revalidation uses this identity to invalidate the selected shell without expiring unrelated
classes of the same page. Deploy the host's seed support first, then deploy the application into
a new immutable deployment and cache scope. Do not replace the runtime inside an existing
deployment or reuse another deployment's cache scope.

A host whose reads are cached can answer with a generation a later one replaced, or with none, for
as long as its cache keeps that answer — after another isolate of the same Function published the
later one. A host that keeps the later one nearer, a copy in the Function's own data center say,
offers it through `readNewerRecord`, which the runtime asks only of an entry it found missing or no
longer fresh, and `getNewerData`, which it asks only of a value it found no longer fresh — a value it
found missing is `getData`'s to answer from what the host keeps nearer — never of one it is about to
serve fresh, and with `data-center` where nothing past the Function's own is to be asked, nor for the bytes of a value too large to travel inline (`readArtifact`); and it can hand back the record a commit wrote (`CommitOutcome.record`), which the
isolate that published answers the entry's next request from. A regeneration whose lease finds a later generation standing than
the one it judged (`AttemptOutcome.current`) gives the lease back rather than replace it with a
render of the same thing, and an answer made from a regeneration ends once its publish has landed,
as it does for the request's other cache writes. A lease is asked for with the generation the
request judged (`AttemptRequest.replaces`), and a host may answer it, handed out or turned away,
with the record of the later generation that stands (`AttemptOutcome.record`): an isolate that
holds nothing of that generation — another published it, and the host's reads are behind it —
answers the request with that record, as with one read, where its view of the tags says it is
fresh, rather than with a render of its own that no other request is answered with.

An invalidation made in one isolate reaches the others through their reads of the tags, which such a
host may also cache. Where the scope's tags stand can come sooner: on the request, from an edge that
hears of it sooner (`SCOPE_REVISION_HEADER`, `<revision>;<invalidatedAt>`), or, where the request
says nothing, from a host that keeps it nearby (`scopeRevision`). A Function whose view of the tags
is behind a recent invalidation — ten minutes, past which what it did is in what the Function reads
anyway — pulls the tags' delta before the request is judged, or joins a pull that is out, and waits
for it a second at the most (`catchUpWithScope`): past that, or where the pull fails, the request is
judged with the view as it stands, and a pull still out goes on behind it for the requests after.

In a deployment whose routes the build split across app Functions, every Function routes every
request — each carries the whole `runtime.json` — and answers only its own routes. A request that
lands on another's, after the middleware and every rewrite, is answered `421` with that Function's
name, the routing it came to, and the request's body (`placement.ts`, `handoff.ts`); a
resume or a regeneration naming another's route is answered so before anything is read. Handed the
routing back, the Function that holds the route serves it without routing it again: the middleware
has run, and what it decided travels with the request.

A Worker ends a request, or an answer, whose body is a stream of the Function's own as a whole one,
even where the stream failed: whoever reads it next would take what came of an upload the client
broke off for all of it. So where routing replaced the client's own stream (`request-body.ts`), an
upload that goes on is framed again. One with a length has it once more (`upload-length.ts`), to a
Python Function or to another origin; one without aborts the request to another origin where it
fails. So does the middleware's side to the Function of a Go Proxy, whatever length the client
declared, for that side may end at the middleware's limit. To another app Function, and to a Python
Function where it has no length, it goes in chunks of the Function's own, whose last says that all of
it came (`upload-chunks.ts`).

Two exchanges are worth naming here. In a resume, the edge serves the build's shell and asks the
Function for the rest of the document, which comes back as the postponed part alone — so the visitor
is not sent the shell twice. A route that cannot resume one (an entrypoint on the edge runtime never
can) is not among the shells an edge is told it may serve.

In a capture (`x-arkor-capture`, `capture-invoke.ts`), the edge names an App Router page's route as
a regeneration does, and the page is rendered as a regeneration renders it — statically, handed
nothing of the visitor's — but the Function answers with what the render made, as JSON
(`CaptureAnswer` in `@stayingupwind/core`'s `./paas`), rather than with the page, and keeps none of
it: no lease, no upload, no record, no value of the data cache, no invalidation. The render runs
within the request, so what the application reads of the request for itself — its headers, through
the request context below — is that request's own.

## Functions bound to an async context

workerd ties a function bound with `AsyncResource`, or with `bind` and `snapshot` of
`AsyncLocalStorage`, to the request that bound it, and refuses it in any other. A library that binds
one as it loads, as `redis` 6.4 does for its command timeouts, loads within a request here, and
would answer that request alone. The runtime wraps what binds a function (`bound-functions.ts`): one
that workerd refuses runs in the request that calls it instead, outside the stores of the
application, and never in those of the request that bound it.

## Requests an application makes with `node:http`

workerd makes a request of `node:http` or `node:https` with a `fetch`, and tells the application less of
it than Node.js does. The runtime completes it (`client-requests.ts`), for the packages that call other
servers' APIs count on each part:

- **The request's socket.** Whoever listens for `socket` is given one, a tick later, which is open
  already. Stripe's client writes its request then, up to its version 22, and `follow-redirects`, which
  `axios` asks through, starts the clock of a `timeout`. A timeout set on it is the request's own, and to
  destroy it is to give up the request.
- **Leave to send its body**, where the request asks for it first (`Expect: 100-continue`), as the AWS
  SDK's do ahead of a file. Whoever listens for `continue` is told a tick later: the whole request is
  sent at once, so there is no server to wait for.
- **Headers given as lists**, as `node-fetch` 2 gives every one of them, ahead of a body. workerd reads a
  property of the request there that it leaves null.
- **`abort()`** ends a request that has no answer yet with the error "socket hang up", which `urllib` 2
  waits for.
- **The answer's `rawHeaders`**, which `node-fetch` 3 reads every header from, with the names in
  lowercase; **its `req`** and **its `socket`**, the request it answers, which `follow-redirects` reads
  at a redirect, and that request's socket; and **its `set-cookie`** as a list, which cookie jars take
  one by one.
- **The way past Next.js's data cache** (`client-fetches.ts`). The global `fetch` is Next.js's own while a
  route is served, and with `fetchCache` it kept what `axios` was answered as well.
- **A WebSocket**, which `ws` asks for with a request of its own. `fetch` opens it, and the request is handed
  a stream on which each message is a frame (`websocket-frames.ts`).

## Event handlers of an application's classes

`dispatchEvent` of workerd calls the listeners of an object, and besides them the function it has as
`on<type>`. A class that extends `EventTarget` adds that function as a listener, as Node.js has it done, so
workerd called it twice: the clients of MCP, which listen through the package `eventsource`, were given
every message two times. The runtime has workerd pass over the property of a class that is not its own
(`event-handlers.ts`).

## Debug lines of an application's packages

Packages write for whoever debugs them with `util.debuglog`. Node.js prints the lines of those the
`NODE_DEBUG` variable names, and workerd prints them all: `readable-stream` wrote every chunk of a file
into the application's logs, and `needle` the headers of every request. The runtime prints those that
`NODE_DEBUG` names, as Node.js reads it (`debug-lines.ts`).

## What libraries find on the global

Two things an application's libraries look for on the global, answered from the request being
served, since a Function isolate serves many at once:

- `Symbol.for('@vercel/request-context')`: the request's headers, its URL and `waitUntil`, which
  `track()` from `@vercel/analytics/server` reads (`request-context.ts`).
- `Symbol.for('__SENTRY_SAFE_RANDOM_ID_WRAPPER__')`: what Sentry's Next.js SDK runs its reads of
  random values and of the clock through, so that a read made while Next.js prerenders runs outside
  the prerender's store — Next.js aborts a prerender that makes one in it. The SDK's own runner
  keeps one snapshot of the async context for the whole isolate, which workerd refuses outside the
  request that took it, and what it falls back to runs the read in whichever render is under way.
  Here each read runs in the context the current request entered the Function in, outside anything
  Next.js has entered since (`random-safe-context.ts`).
