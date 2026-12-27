# @stayingupwind/edge

The edge in front of a deployment, as a host runs it. Where a route has a shell the edge can serve,
a document goes out from that shell first, and its continuation is spliced in as the deployment's
Function renders it; any other document, and one whose shell cannot be read in time, is the
Function's to answer whole. Around that, the edge serves:

- the build's files and optimized images;
- prefetch segments;
- the application's middleware, run where Next.js runs it;
- the runtime cache's reads, for a page whose record is already rendered.

A pointer names what a site serves: a manifest, a delivery policy, the Functions behind them, and
whether the edge serves from its shells at all.

A request begins its cache scope check when it reads a generation or dispatches to the deployment's
Function, as a whole request or a shell's continuation. Neither waits for the check. Documents keep
their generation-read timing, so a cold build shell can be read beside its record while the scope
authority is still answering. A document with no generation starts its check when it dispatches
its continuation, after its shell read has begun. Pages Router data handed to the Function checks
too; shipped-file and image responses do not.
The existing scope hold and background refresh cadence are unchanged.

A host hands the edge what is its own. `EdgeHost` carries the names the edge keeps things under,
the domains it serves, the credentials it keeps for itself, how a Function that is gone is told
apart, and an observer that is told what each answer cost. `EdgeRuntime` is how the edge reaches
what is outside it: a Function, the image transformer, the blob Worker, the clock, the isolate's
memory, and whatever takes its reports. Everything else is the edge's.

An image source named by a URL of the site is the site's own path, read or asked for as one named by
its path is, and never fetched. The edge takes the hostname a request came in on for the site's; a
host whose edge serves one site at several names them all in `EdgeHost.siteHostnames`.

Hosts can supply `EdgeHost.tieredRecordCopies` alongside `recordCopies` for deployments that select
`cacheApiRetention: "extended"`. On an anonymous HTML navigation, the edge waits for the selected
public route and a regional miss before allowing a shared copy to compete with KV. It verifies the
copy's bytes, freshness, and current published revision. A ready prediction or regional hit serves
directly. When a prediction falls through to ordinary KV, the shared lookup can use the remaining
capacity once the prediction and local reads finish. If KV fails before a shared copy is ready,
the existing regional and application fallbacks take over immediately after the local check.
An unhinted KV miss can recover a previously verified shared revision within the original read budget.
A delivered document from ordinary KV can
populate the shared cache in the background after pending reads and copy confirmations finish.

`./standalone/worker` is the edge as a Worker of its own, for a host with no deployment service of
its own. It serves one site, with its pointer pinned on the Worker or kept in `EDGE_STATE`, and its
Functions reached over service bindings. The other entry points are its parts, for a host that
composes its own.

A Worker that holds the edge needs Node.js compatibility. The module that compresses live answers
imports `node:zlib` as it loads, whether or not a request needs compressing, so a Worker without it
does not load. Set the `nodejs_compat` flag, or a compatibility date of 2026-08-04 or later, from
which it is the default.

Set `global_fetch_strictly_public` as well, as the adapter does for every Function. The edge fetches
two things itself: a remote image, and what a middleware rewrites to another origin. Without the
flag, one of them on a hostname of the edge's own zone is asked of that hostname's origin, past the
Workers and the security it has. What the edge asks of a binding is the same with it or without.

Not on npm: `upwind` bundles it into the `dist` it ships. The package is TypeScript sources:
`exports` names `.ts` files, and there is no build step. Its suites run inside workerd
(`@cloudflare/vitest-plugin`).

## Entry points

| Subpath                                            | What it holds                                                                                                                            |
| -------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------- |
| `./standalone`, `./standalone/worker`              | The edge on its own, serving one site, and the Worker a host deploys it as                                                               |
| `./blob-worker`                                    | The Worker the edge reads a deployment's blobs and manifests through, by content                                                         |
| `./route`                                          | A request whose site is known, from the reads its pointer names to the answer                                                            |
| `./pattern-budget`                                 | The one allowance every routing test of a request spends, kept across its awaits, for a host that routes beside the edge                 |
| `./edge-host`, `./edge-runtime`, `./bindings`      | What a host hands the edge, what reaches a Function for it, and what it reads of its environment                                         |
| `./preview/{pointer,manifest,state,storage}`       | The pointer and the manifest as the edge reads them, and what it knows of a site for a request                                           |
| `./memory/caches`                                  | What an isolate keeps between requests, and the budget it keeps it within                                                                |
| `./reports`                                        | What the edge reports of a route as it serves it, for a host to act on                                                                   |
| `./observability/{logger,metrics}`                 | Structured logging, and the measurements of each answer an observer is told                                                              |
| `./handlers/{csp-nonce,layered-clients,responses}` | A document's CSP nonce, the clients sent a second brotli layer, and the edge's own responses                                             |
| `./handlers/app-dispatch`                          | A request sent to the deployment's own app Function, and on to the one that holds its route where the build split them                   |
| `./strategies/{asset-upstream,context}`            | How an asset is fetched and kept, and what every strategy is handed for a request                                                        |
| `./request-context`                                | Request forwarding facts and the routing reason for a passthrough response                                                               |
| `./internal/*`                                     | Every module by its file path, `.ts` included (`./internal/cache/decision.ts`), for suites and for a host that composes the parts itself |
