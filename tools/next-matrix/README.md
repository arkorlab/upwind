# `@upwind-tools/next-matrix`

Builds `fixtures/next-minimal`, `fixtures/next-edge`, `fixtures/next-workflow`,
`fixtures/next-external-output`, `fixtures/next-webpack`, `fixtures/next-websocket`,
`fixtures/next-use-cache-concurrency`, `fixtures/next-prerender-on-demand`, `fixtures/next-parity`,
`fixtures/next-ssh2` and the instrumentation fixtures with each Next.js it is given, and holds each
build to what the adapter promises: the bundle parses against `deploymentBundleSchema`, every patch the
fixture was written to reach appears in `.arkor/dependencies.json`, and the outputs that fixture exists
to produce are there.

Other applications are proofs of one feature, each held to the Next.js releases it was written for
(`proofVersions` in `src/coverage.ts`). A run builds one only when `--fixture` names it, and refuses
any other version:

| `--fixture`                                                               | What it proves                                                                                   | Next.js                    | Where it runs                                                     |
| ------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------ | -------------------------- | ----------------------------------------------------------------- |
| `next-go-routes`, `next-go-routes-single`                                 | Go Route Handlers, in a Function of their own and beside the JavaScript routes                   | 16.5.0-rc.5, 16.5.0–16.5.3 | the `go-route-handlers` workflow; needs Go                        |
| `next-go-proxy`                                                           | a Go Proxy with conditions, in its own Function                                                  | 16.5.0-rc.6, 16.5.0–16.5.3 | the same                                                          |
| `next-go-proxy-path`                                                      | a Go Proxy that matches on paths alone, in the middleware Function                               | 16.5.0-rc.5, 16.5.0–16.5.3 | the same                                                          |
| `next-rust-routes`, `next-rust-routes-single`, `next-rust-routes-webpack` | Rust Route Handlers: in a Function of their own, beside the JavaScript routes, and under Webpack | 16.5.0–16.5.3              | the `rust-route-handlers` workflow; needs Rust and `wasm-bindgen` |
| `next-large-prerender-bodies`                                             | prerendered page bodies left to the host's bundle storage                                        | 16.4.5                     | `ci.yaml`                                                         |
| `next-twoslash`                                                           | the type declarations a Function carries for `twoslash`                                          | 16.4.5                     | `ci.yaml`                                                         |

The external-output fixture also starts the built Function in Miniflare and requests its dynamic
App Router page. Its client component requires the carried client-reference manifest, so this
checks the lazy entry, bundled code and VFS mount together.

The `next-webpack` fixture builds with `next build --webpack`. Miniflare requests a Pages SSR page,
an App Router handler and a Pages API handler that each load a lazy server chunk, and a PPR page.
Two visitors receive the build's shell bytes followed by HTML containing their own request header.
During the first request, the dynamic component waits for a fetch that the test intercepts.
The test reads the complete shell from the response stream before letting the fetch return.
It then asks for an image from `next/og`, which has to come back as a PNG: Webpack writes the
library's import into the route's own file and traces one of its two WebAssembly modules.

The `next-websocket` fixture answers upgrades from Route Handlers — `WebSocketPair`, `ws`, Socket.IO
and a Durable Object — behind a `proxy.js` and a rewrite. The checks open each socket in Miniflare
and exchange messages with it, and an upgrade the proxy refuses has to be refused. With
`UPWIND_WEBSOCKET_DEV_CHECK=1` they do the same under `upwind dev` and under `next dev` with the
development preload.

Pull-request CI builds the external-output and `next-webpack` fixtures with the installed Next.js
version, and `next-websocket` with 16.2.0 and that version, development checks included.

The `next-prerender-on-demand` fixture has a page and two Route Handlers under Cache Components.
Miniflare asks the built Function for parameters the build did not prerender, so the Function
prerenders each itself, in workerd, and every one has to be answered 200 with its own content. So does
the page whose parameter is spelled as its own placeholder (`/page/[id]`).
Pull-request CI builds it with 16.2.0 and the installed version.

The `next-parity` fixture is one application under five settings: none, a base path with a slash at the
end of each path, and `i18n` alone, with such a slash, and with both. Each is built three times — for
Cloudflare, for Node.js and for `next start` — and every request `asks.js` lists is asked of all three
servers with `node:http`, since the edge answers a stored page to a browser alone and `fetch` cannot
send what a browser does. A deployment is held to what `next start` answers of the status, the
redirect, the page, its cookies and the headers a browser or the client's router goes by; then
`upwind preview --check` is run on the Cloudflare build, for a project with a nonce and for one
without. What is left out of the comparison is written where it is, with the reason. Releases before
16.5, whose `next start` reads a path with a locale another way, are compared without `i18n`.
Pull-request CI builds it with the installed version, which takes some minutes.

The `next-ssh2` fixture runs a command over SSH from a Route Handler. The checks start ssh2's own
server on this machine and have the built Function connect to it from Miniflare. ssh2 has two native
addons that it goes on without, and a Function has neither, whatever the install has: the Turbopack
build is of an install that compiled both, and `next-ssh2-webpack` of one that ran no install script.
The first is then built for Node.js as well, where ssh2 has to have its addon.
Pull-request CI builds both with the installed version.

The `next-workflow` fixture is an application with a workflow of Vercel's Workflow SDK, whose engine
has to be found where the SDK keeps it. It is built with the release it pins (5.5) and, as
`next-workflow-latest`, with the newest one on npm. Miniflare delivers a run to the workflow Function
of each, with a World held in memory, and the run has to finish: a Function without the engine
builds, starts and answers, and fails every run.

The instrumentation fixtures compile Edge middleware, an Edge route and a Node route with host
hooks, both with and without the project's own hook. Miniflare verifies awaited, once-only
registration, host-first error hooks, preserved arguments and receivers, isolated host failures,
and zero outbound requests. The own hook value-imports `next/server` to exercise early Edge
globals, while a conditional-export package verifies that added host imports use the Edge
target. CI builds these fixtures with the installed Next.js version and retains each completed
or failed case as JSON under `UPWIND_MATRIX_PROOF_DIR`.
Error-hook composition is checked where Next.js dispatches it: middleware and the Node route.
The Edge route retains Next.js 16.4.2's thrown-handler result, HTTP 500 without either error hook,
while still proving registration composition.
The separate baseline fixture builds the same sources with only Node host configuration and no
Edge opt-in. Its Edge route must show the same HTTP 500/no-error-hook result, with only the
project's registration. CI requires all 30 opt-in cases and this independent baseline case.

The `"use cache"` concurrency fixture is built with a cache host of its own, and its app Function is
started in Miniflare with a binding that host tells of every read through, naming the request the
read is for; a read goes on only once the matrix answers. One request fills a cached entry. Then
reads are held: a first request is sent, and once its read has begun a second, whose own read of the
same key has to begin while the first's is still held. Only then are both let go on, and both have
to be answered from the entry. From 16.3 Next.js has the second join the first's read instead and
tee a body of the first request, which workerd refuses — the `use-cache-cross-request` patch is what
keeps the two apart, and without it the second reads nothing of its own and is answered 500. No
step waits on a delay: a run that cannot show the two reads overlapping fails, and every wait is
bounded, so a broken one says what it was waiting for.

```console
$ pnpm --filter @stayingupwind/adapter build     # the matrix builds against dist, as a user would
$ pnpm --filter @stayingupwind/sdk build         # so does the `next-websocket` fixture, against the SDK's
$ pnpm check:matrix --versions 16.3.0,latest,canary
```

`--versions` takes release numbers and registry tags (`latest`, `canary`, `beta`, `rc`) in any
mixture; it defaults to `latest,canary`. `--fixture <name>` builds one of them, or one of the proofs
above, which has to be given versions it was written for. `--keep` leaves the temporary application
in place and prints where, for when a failure needs looking at rather than reading about.

Each version gets a copy of the fixture in a directory of its own, with `npm` rather than `pnpm`:
the fixtures are deliberately not workspace packages, since a workspace package would be pinned to
the catalog's single Next.js — the one thing the matrix exists to look past.

## What this catches that `check-patches` does not

`packages/adapter/scripts/check-patches.ts` applies every rewrite to the files of a published
package, which is far cheaper and covers most of the same ground. Two things are only reachable
from a real build:

- the eight patches that rewrite what `next build` **writes** rather than what Next.js ships —
  `turbopack-runtime`, `webpack-runtime`, `turbopack-root`, `vercel-og`, `vercel-og-webpack` (the
  same import where webpack writes it, in a route's own file), the two that are the
  Turbopack WebAssembly loader in the two shapes a supported version can hold it (`wasm-loader`
  from 16.3, `runtime-wasm-loader` in 16.2), and `workflow-quickjs-modules`, which hands the
  Workflow SDK its engine where the SDK reads it from files (5.12 and later). No reading of a
  tarball produces a Turbopack runtime.
- that a patch still finds its file **in a bundle**. A rewrite can apply perfectly to a module no
  build ever loads, which is what the `instrumentation` patch's target did until this was written:
  it claimed Next.js's ESM copy too, and no Function has ever bundled that.
