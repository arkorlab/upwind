# @stayingupwind/adapter

The Next.js deployment adapter behind [Upwind](https://upwind.surf): it turns the output of your own
`next build` into a deployment for Cloudflare Workers or for Node.js, through Next.js's official
Adapter API. [Next.js's own deployment tests](https://upwind.surf/docs/resources/comparison) pass on it
without a failure.

**To run an app, start with [`upwind`](https://www.npmjs.com/package/upwind).** `npx upwind@latest try`
tries your app on a copy, and `npx upwind@latest migrate` adds this package and names it for you. This
page is for a host that builds applications, and for whoever wants to know what the adapter reads and
writes.

`next build` calls this adapter with a description of the application, and it writes a deployment
bundle under `<projectDir>/.arkor/` — `bundle.json`, the blobs it names, and the Functions (`app`,
`middleware`, and `workflow` for a build that uses the Workflow SDK) that run the application's code
under `@stayingupwind/runtime`. A build needs no credentials or service calls, and uploading the
bundle is the host's job.

Name the adapter in `next.config`:

```ts
import { createRequire } from 'node:module';

export default {
  adapterPath: createRequire(import.meta.url).resolve('@stayingupwind/adapter'),
};
```

or by environment, which is how a host builds an application without touching its config:

```bash
NEXT_ADAPTER_PATH=$(node -e "console.log(require.resolve('@stayingupwind/adapter'))") next build
```

The adapter is built for Turbopack, Next.js's default bundler, and takes `next build --webpack` as
well. The webpack matrix covers SSR and PPR pages using Next.js's default Node.js route runtime, including
serving a prerendered shell and resuming its dynamic content. Static exports also accept webpack.
If you customize webpack's server `output.chunkFilename`, use a canonical relative `.js` path under
Next.js's `server/chunks` directory, for example `lazy/[name].js`. The adapter rejects emitted chunk
names containing `.` or `..` path segments because the Worker's lookup table uses the traced filenames.

## How it reads a build

The adapter uses the stable [Next.js Adapter API](https://nextjs.org/docs/app/api-reference/adapters)
(`modifyConfig`, `onBuildComplete`), whose shape changes only in a major release. This file is
the record of what it reads from that API, what it makes of it, and where it reaches past the
API into Next.js's own output. The tests under `test/` hold each row to its word.

`distDir` may be outside the project, as in a workspace's `../../dist/apps/web/.next` or
`../.next`. The physical files stay there for the bundler. The Function carries their manifests and
data under `.upwind-build/`, and its lazy route entries and Turbopack roots resolve to that same
mount. In-project outputs retain their own names. Nothing copies an ancestor directory into the
bundle or adds a request-time file lookup. The external mount's name is reserved in the project;
an output that is the project or its ancestor, overlaps `.arkor/`, or supplies data through a
symlink escaping its output is refused before deployment.

An output that is `public/`, or inside it, however it is spelled or linked, is refused before Next.js
writes to it, on every supported release: the files of `public/` are served, and the build's server
code and keys would be with them. A static export is not asked this, as its `distDir` is where the
finished site goes. A file of a build that holds its keys (`server-reference-manifest.json`,
`prerender-manifest.json`, `middleware-manifest.json`, and what the build's cache keeps of them) is
refused wherever it would be served from, as when an earlier `distDir` left a build in `public/`.

A file of `public/` whose own name starts with a dot (`.env`, `.DS_Store`) is not served, and the
build says which those are: Next.js's own server refuses to send one. It asks that of the file's name
alone, so `.well-known/security.txt` is served. A static export copies `public/` into its `out/`,
and what it copied is left out likewise; a file a route of the application was exported to stays.

The Pages API template keeps its route module private in Next.js 16.4.2. For external outputs alone,
the adapter rewrites that runtime's constructor to use the mount before any manifest is read;
ordinary outputs skip this rewrite and its record. The build refuses an unknown constructor shape or
a Pages API bundle that never applied it. A module at `pages/api.js` is one of those unless its
trace names a Pages page runtime and no Pages API runtime: webpack builds a page file at `pages/api`
into a Pages API route, Turbopack into a page. The installed-version checker validates the
conditional patch with an external-output context, and the matrix serves a real Pages API route.

Bundles declare `staticPagesPrivacy: 3`. Complete static Node.js Pages HTML with no time-based
revalidation retains its version 1 build proof. Exact literal Node.js Pages ISR routes can earn
version 2, including a regenerated primary HTML output checked against the immutable build manifest
and the runtime's own synthetic request. Captured Next metadata is a consistency check, never
permission by itself. Version 3 separately admits supported `fallback: true` Pages members with
paired HTML and build-scoped data JSON. Both outputs must earn their own version 3 proof in the
same generation. A loading class is published separately as immutable loading bytes, with no
entry ID or complete-generation marker. The initial scope is canonical unencoded named single
segments, without a base path, locale routing, export, catch-all or optional parameters. Every
other loading/PPR shell, JSON output, dynamic route and older bundle grants no new permission.
The host must verify each generation before sharing; a runtime proof retains the
Function's existing private delivery policy.
The [core contract](../core/README.md#complete-static-pages-documents) defines the host's remaining
identity, privacy and request checks.

Bundles declare `aiInference: 1` at the top level when their runtime supports publishing inference-only
AI service bindings. The marker is independent of the bundle version and resource manifest version.
A host must require it before publishing an AI-enabled deployment, including an uploaded bundle.
The marker itself does not bind AI or include a host's AI service code in application Functions.

## Native Node.js deployments

`upwind build --target=node` selects a native Node.js deployment instead of the default Cloudflare
deployment. A project can also export `createAdapter({ target: 'node' })` from its adapter module.
An explicit adapter target that conflicts with `UPWIND_BUILD_TARGET` fails the build.

The resulting `.arkor/node/` directory contains `server.mjs`, a dedicated `manifest.json`, the
shared routing/runtime code, build outputs and traced Node dependencies. Run it with `upwind start`
or `node .arkor/node/server.mjs`. The directory can be moved independently of the application's
source and installed packages, on the same operating system and architecture as its native addons.
It requires neither Cloudflare bindings nor a Workers emulator. Environment files are not copied;
give secrets to the server at runtime.

The native build retains Node's module loader and native addons. It does not apply Workers-only
module stubs, task-scheduler rewrites or upload-size limits. Static files still pass through the
shared router and middleware. PPR, RSC, Server Actions and revalidation use the same runtime
contracts as the Cloudflare build. `/_next/image` resizes and re-encodes with the `sharp` installed
beside the project's Next.js, which the build copies into the artifact; without one, an image is
served as its source is. Answers are compressed as `next start` compresses them — with `gzip` or
`deflate`, whichever the client's `Accept-Encoding` prefers — unless `next.config` sets
`compress: false`.

Native deployments use one process and a persistent local cache. Cloudflare Durable Objects,
Containers, Workflows and storage bindings, host route gates, scheduled jobs and edge CSP nonces
are not emulated. A build that requires those capabilities fails with a diagnostic. Host-added
instrumentation and a host Workflow World are currently unsupported; the application's own
Next.js instrumentation is preserved.
`cacheHostModule` is rejected for the native target, whose persistent local cache is configured by
the server's cache-directory option. Function split budgets apply to Cloudflare deployments;
every native route runs in the same process.

## WebSocket route handlers

A dynamic App Router `GET` can return a native Cloudflare `Response` with status `101` and a
`webSocket`, either from `WebSocketPair` or a Durable Object's `fetch()`. The runtime preserves the
socket through Next.js's cookie merge, routing headers and the Node HTTP bridge. Middleware and
rewrites run before the route accepts the connection; a normal HTTP response rejects the handshake.
Upgrade requests invoke the route directly rather than reading a prerender or response generation.
Application data caching and revalidation retain their existing semantics.

Make the route dynamic by reading its request headers or using `await connection()`. An upgrade
cannot be prerendered or cached as an HTTP response. Native Workers manage the accepted connection;
there is no Node server `upgrade` event or TCP socket exposed by this integration. For opt-in `ws`
and Socket.IO compatibility, see the [SDK WebSocket helper](../sdk/README.md#websockets-in-route-handlers).

`upwind dev` provides the same route transport locally. Direct `next dev` needs the explicit
development preload described in the [CLI documentation](../upwind/README.md#websocket-development).

## What the adapter reads

From `onBuildComplete`'s context, and where each thing ends up. "Recorded" means the field is
carried into the bundle and nothing reads it yet — it is there so a later reader has it, and so
a diff of two bundles shows a change in it. A field that is neither read nor recorded is not in
the bundle at all, so no consumer can come to depend on it by accident.

| Context field                                                                                                                                    | Bundle field                                                                                                                         | Read by                                                                                                                                                                                                       |
| ------------------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `nextVersion`, `buildId`                                                                                                                         | `nextVersion`, `buildId`                                                                                                             | control (deployment summary); runtime (`buildId` on a resume)                                                                                                                                                 |
| `projectDir`, `repoRoot`                                                                                                                         | `projectDir` (relative)                                                                                                              | recorded                                                                                                                                                                                                      |
| `distDir`                                                                                                                                        | —                                                                                                                                    | the adapter itself: manifests, chunks, the instrumentation hook, `images-manifest.json`; on a Windows build, `immutable-static-hashes.json` (below)                                                           |
| `config.output`                                                                                                                                  | —                                                                                                                                    | the adapter itself: `'export'` is a build with no server, bundled as described below                                                                                                                          |
| `config.basePath`, `trailingSlash`, `skipTrailingSlashRedirect`, `skipProxyUrlNormalize`, `poweredByHeader`, `i18n`                              | `config.*`                                                                                                                           | runtime (`basePath`, `i18n` for routing); control (`basePath` and `i18n` decide whether a dynamic shell is served from the edge)                                                                              |
| `config.images`, as `<distDir>/images-manifest.json` has it (source patterns compiled to regular expressions), when the default loader is in use | `config.images`                                                                                                                      | edge (what `/_next/image` enforces); control (carried to the manifest); runtime (the source, when the edge has nothing to serve)                                                                              |
| `routing.*` (every phase, `shouldNormalizeNextData`, `rsc`)                                                                                      | `routing.*`, verbatim                                                                                                                | runtime (`@next/routing`, RSC headers); control (dynamic route matchers, reserved routes, header rules); the adapter itself (`rsc`'s prefetch segment suffixes, to read a segment output's own pathname back) |
| `outputs.appPages`, `appRoutes`, `pages`, `pagesApi`: `pathname`, `filePath`, `assets`, `runtime`                                                | `entrypoints[]` (`id`, `kind`, `pathname`, `runtime` when it is `'edge'`); the module and its traced chunks go into the app Function | runtime (which module answers a route); control (an edge route's shell is not served from the edge, and the cache holds no generation of it)                                                                  |
| `outputs.appPages`, `appRoutes`, `pages`, `pagesApi`: `sourcePage`                                                                               | `sourcePages[]` (`id`, `sourcePage`), verbatim; left out of the Function's runtime manifest                                          | the inspector (the application's own folders: a pathname keeps no route group or parallel slot)                                                                                                               |
| `outputs.*[].config.maxDuration`, `preferredRegion`                                                                                              | —                                                                                                                                    | Neither target applies one: the build names the routes that set it (`route-config-not-applied.ts`)                                                                                                            |
| `outputs.*[].edgeRuntime` (`modulePath`, `entryKey`, `handlerExport`), `assets`, `config.env`, for an output on the edge runtime                 | —                                                                                                                                    | the adapter itself: the Function's edge bundle is built from them (see below)                                                                                                                                 |
| `outputs.*[].wasmAssets`, for an output on the edge runtime                                                                                      | —                                                                                                                                    | the adapter itself: each module travels as a `CompiledWasm` module of the Function, published under the global its key names                                                                                  |
| a `.wasm` among `outputs.*[].assets`, for an output on the Node.js runtime                                                                       | —                                                                                                                                    | the adapter itself: Next.js says nothing about it, so it is looked for; the `wasm-loader` patch reads it from the Function                                                                                    |
| `outputs.middleware`: `filePath`, `assets`, `runtime`, `config.matchers`                                                                         | `middleware.matchers[]`; the module goes into both Functions                                                                         | edge (when to run the middleware); runtime. On the edge runtime (`middleware.ts`) it goes into both Functions' edge bundles instead                                                                           |
| `outputs.prerenders[]`: `id`, `pathname`, `route`, `routeType`, `response`, `compute`                                                            | same names                                                                                                                           | runtime (which shell answers a route); control (which prerenders the edge may serve)                                                                                                                          |
| `outputs.prerenders[].fallback.filePath`, `postponedState`                                                                                       | `body`, `postponed` (blobs)                                                                                                          | runtime and control (shell and resume)                                                                                                                                                                        |
| `outputs.prerenders[].pathname`, read against `routing.rsc.prefetchSegmentDirSuffix` and `prefetchSegmentSuffix`                                 | `segmentPath`                                                                                                                        | the host (which router prefetches it can answer from its own storage, `prefetchSegments`)                                                                                                                     |
| `outputs.prerenders[].fallback.initialStatus`, `initialHeaders`                                                                                  | same names                                                                                                                           | runtime and control (the shell's status and headers)                                                                                                                                                          |
| `outputs.prerenders[].parentOutputId`, `groupId`                                                                                                 | same names                                                                                                                           | runtime and control (which outputs are one page's)                                                                                                                                                            |
| `outputs.prerenders[].config.renderingMode`, `allowQuery`, `partialFallback`                                                                     | same names                                                                                                                           | runtime and control (which shells are completed for the parameters asked for, and which parameters those are: `partialFallbackUpgradeOf`, `@stayingupwind/core/bundle`)                                       |
| `outputs.prerenders[].htmlSize`, `pprChain`                                                                                                      | same names                                                                                                                           | recorded                                                                                                                                                                                                      |
| `outputs.prerenders[].config.bypassFor`                                                                                                          | `bypassFor`; a condition on the request's method left out (below)                                                                    | edge and runtime (a request any one holds for is rendered, not answered from the prerender); control (carried to the manifest)                                                                                |
| `outputs.prerenders[].parentFallbackMode`                                                                                                        | same name                                                                                                                            | runtime (a member of a `fallback: false` route is resolved by its own name, since its dynamic matcher fires only for a draft)                                                                                 |
| `outputs.prerenders[].fallback.initialRevalidate`, `initialExpiration`; `config.allowHeader`                                                     | same names                                                                                                                           | the host (the lifetime it seeds a build's generation with); runtime (the headers a regeneration may see)                                                                                                      |
| `outputs.prerenders[].config.bypassToken`                                                                                                        | `bypassToken`, once for the build                                                                                                    | runtime (a request whose `__prerender_bypass` carries it is in draft mode, and is rendered rather than answered from the build or the cache)                                                                  |
| `config.cacheComponents`, `partialPrefetching` (as resolved)                                                                                     | `config.*`                                                                                                                           | runtime and control (how a shell is resumed and completed); the inspector shows them                                                                                                                          |
| `config.expireTime`, `cacheLife` (as resolved)                                                                                                   | `config.*`                                                                                                                           | recorded (what a runtime lifetime by name means); the inspector shows them                                                                                                                                    |
| `config.cacheHandler`, `cacheHandlers` (as `required-server-files.json` records them)                                                            | —                                                                                                                                    | each module bundled into the Function, not a static export's, and loaded by the `cache-handlers` patch; the build warns (`cache-handlers.ts`, and below)                                                      |
| `outputs.staticFiles[]`: `pathname`, `filePath`, `immutableHash`                                                                                 | `staticFiles[]` (`pathname`, `blob`, `immutable`); the one named `/index` is offered under `/` too                                   | edge and control (served from storage); runtime (the small ones the Function carries)                                                                                                                         |
| `public/` (from `projectDir`), without the files whose own names start with a dot                                                                | `staticFiles[]`, URL-encoded pathnames under the `basePath`                                                                          | as above; not walked for a static export, whose `out/` already holds it                                                                                                                                       |
| `UPWIND_ROUTE_GATES` in the build's environment: a JSON object of each route, as an entrypoint's `pathname`, to its gate's name                  | `gates`; a route the build does not have, a file, a rewrite's possible target, or a build with `i18n` or a middleware is refused     | the host (carried to the manifest, beside the pathnames and dynamic routes of each gated route); edge (asks the route's gate before it serves a request of it)                                                |

Both routers are built the same way. What the Pages Router adds is `_next/data`: `next build`
emits a data output per page whose props come from `getServerSideProps` (an entrypoint of its
own, named `/_next/data/<buildId>/…json`) or from `getStaticProps` (a prerender under the same
name), and the runtime serves those from the name the client asks for. Its home page is the one
output whose name is not its URL — `normalizePagePath` spells it `/index` — so the file is
offered under the application's root as well.

`modifyConfig` sets `supportsImmutableAssets` (content-addressed `/_next/static/immutable/*`), unless
the project's own config says `false`: its assets then keep the deployment id in their query. Before
16.4 Next.js turns it off again for a static export, in `finalizeConfig`, after the hook has run,
and such an export's hashed names are read off the rule its own server answers them by.
`next/image` is left as the application configured it: the edge optimizes `/_next/image`. The build
names what `next.config` sets of it that has no effect on the target (`image-options.ts`): on
Cloudflare the `experimental.imgOpt*` that drive `sharp`, and an `images.maximumResponseBody` above the
20 MiB a source may have there; on Node.js `imgOptSafeMode`.

The deployment id is what Next.js took from `NEXT_DEPLOYMENT_ID` or, without one, from the project's
`deploymentId`. In a build for Cloudflare it is the deployment's own (`dpl_…`): a host sets the
variable, and where nobody does, `modifyConfig` puts an id of that form in place of another that the
project names, before Next.js writes it into anything, and says so. A build for Node.js keeps the id
it was given, and has one of its own beside it, new with every build, that its server keeps the cache
under (`deployment-id.ts`).

A Windows build hands two kinds of output name over `\`-separated, since Next.js joins them with
the platform's separator: a static file's `id` and the part of its `pathname` under
`/_next/static`, and a prefetch segment's `id` and `pathname`. The adapter reads them with `/`
before anything else does (`output-names.ts`), and puts the `basePath` in front of a segment's
pathname, which Next.js prefixes only where it starts with `/`. The same `\` costs each static
file its `immutableHash`, which Next.js looks up by the file's `id` among hashes written with `/`;
so on such a build, and only when it offers immutable assets, the hash is read from
`<distDir>/immutable-static-hashes.json` under the file's `/` name. A build on any other platform
is read as it was handed over.

For production Turbopack builds using Next.js's default browser targets, the adapter replaces
the built-in client polyfills with a fallback for `URL.canParse`. The supported browsers already
implement the other methods. This applies to both routers and both deployment targets. The
adapter checks the installed Next.js polyfill and browser floor before adding the browser alias.
A production Browserslist configuration takes precedence, as does a project alias that matches
the bootstrap import (`../build/polyfills/polyfill-module`) or its generated destination
(`./.arkor/browser-polyfills.mjs`). An unrecognized Next.js implementation keeps its own polyfills.

The route table goes into the bundle as the build wrote it, collapsed or not. 16.4 collapses it by
default (`experimental.collapseAdapterRoutes`): a dynamic page and its `.rsc` and per-segment forms
become one entry whose destination ends in the suffix that matched (`/blog/[slug]$2`), and a run of
fallback shells one entry whose destination begins with the prefix that matched (`/$1/[slug]`).
The Functions route with it as it is. Where a page has to be named — the edge's shell for a dynamic
route, the Function a split route is in — `@stayingupwind/core` reads each such entry back into the
ones it replaced (`pageRoutes`), which name their pages as every release before 16.4 did.

## Capabilities declared to Next.js

From 16.5, `next build` asks the adapter what the deployment supports (`getCapabilities`), once,
before it writes the outputs; an earlier release never asks, and builds as it always has. The
adapter answers the same on both targets:

- `supportsPrerenderMethodBypass`. An App Router page's prerender is then bypassed on
  `{ type: 'method', value: 'POST' }` in place of the two conditions that say a request is a
  Server Action's (a `next-action` header, a `multipart/form-data` body); a route handler's keeps
  the two. The adapter leaves that condition out of the bundle rather than carry it, and a
  prerender left with none carries no `bypassFor`. Nothing here serves a prerender to a request of
  any method but `GET` and `HEAD`: the edge hands every other one to the Function before it looks a
  route up, and the Function hands it to the route's handler. A condition on `POST` would never
  hold where `bypassFor` is asked, and carried, it would be a condition type a host or edge from
  before it refuses. A `GET` that carries either header is served the prerender, as Next.js serves
  it once it writes the method. A condition on `GET` or `HEAD` would bypass the prerender for every
  request it is served to, and a build that writes one is refused.
- `supportsHtmlLimitedBotPrerenders`, under three conditions: Cache Components is on
  (`cacheComponents`), the list Next.js writes the user-agent condition from — the application's
  `htmlLimitedBots`, or Next.js's own where it names none — is at most 4096 bytes in UTF-8, and the
  edge runs that list itself (`judgesHtmlLimitedBotsPattern`, of `@stayingupwind/core/request`): a
  pattern the bundle accepts whose simplified form is of a shape bounded by the agent's length.
  Otherwise it answers `false`, and the build keeps the condition. With it, `next build` leaves
  that condition out of every App Router page's prerender, and a visitor the list names is served
  the stored document like anyone else — unless the document went out without its metadata
  (`x-next-prelude-metadata: 0`, on a shell rendered while the metadata was dynamic and on the
  shell Cache Components recovers an error with), and then the page is rendered whole for it and
  nothing of that render is kept. A payload or a segment is never withheld. The edge judges the
  record it would serve — a member's own beside its class's shell, say — and tells the Function when
  it withheld one (`x-arkor-metadata-withheld`, which no client can send), so that the Function
  renders the page whole for that visitor whichever record it would itself have answered from, after
  judging the agent as Next.js does. `onBuildComplete` holds the answer to the outputs: the bundle
  says `config.htmlLimitedBotPrerenders: true` only where the capability was declared for the build
  and no prerender still carries the condition, and warns where Next.js kept one all the same. The
  host carries the field to the manifest, where the edge reads it; the runtime reads it off its own
  bundle.

  Each part decides on what it knows, so any order of deploying them holds. A build before 16.5,
  or one under a list the edge does not run, keeps the condition and says nothing: the edge passes
  every such visitor on, and the Function renders the page whole for it, as before. A host from
  before the field drops it from the manifest, and an edge from before it never reads it: such a visitor is passed on then too, and the Function, which reads its own bundle, serves it
  the stored document where nothing withholds it — the condition its routes no longer carry asks
  nothing of it either.

## The development server

`modifyConfig` is called for every phase, and in `phase-development-server` it does one thing: it
reserves `/__upwind` inside the dev server's own routing (`src/dev-prefix.ts`). `upwind dev` is the
front door and has already answered that prefix before Next.js is asked, so this is for the paths back
in — a middleware that rewrites to `/__upwind/…`, a request Next.js makes of itself — where a
catch-all route of the project's would otherwise answer for it. Two rules go at the head of
`beforeFiles`, ahead of the filesystem, pointing at the address `UPWIND_DEV_ADDRESS` names; a
project's own `rewrites` keep the list they were declared in.

Without that variable — a plain `next dev`, with no upwind in front — nothing is changed at all. There
would be no server to send the prefix to, and a rewrite to a port nothing listens on is worse than no
reservation.

## What the project declares beside `next.config`

One thing the Adapter API has no notion of is a schedule, so the adapter reads it from a file of
the project's own (`src/project-config.ts`). Four names are looked for directly under
`projectDir` — `upwind.config.ts`, `upwind.jsonc`, `upwind.json`, `vercel.json` — and
**the first that exists is the whole of the configuration**; they are not merged, because merging
means deciding which file wins a key neither meant to share.

| Read                   | Bundle field             | Held to                                                                                                                                                                                                                                  |
| ---------------------- | ------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `crons[]`              | `crons`                  | Vercel's dialect, at build time: a path, and a five-field UTC expression (`@stayingupwind/core/cron`)                                                                                                                                    |
| `functions.split`      | (how the bundle is made) | `false`, `true`, or `{ maxMiB?, maxCodeMiB? }`, which can only tighten the host's budgets, except on one that splits only what is over the limit (below). Never read from `vercel.json`, where `functions` is Vercel's per-file settings |
| `rootRewriteHint`      | `rootRewriteHint`        | A single concrete non-root pathname in the project’s own configuration, such as `/welcome`                                                                                                                                               |
| `documentRewriteHint`  | `documentRewriteHint`    | A pair of literal path prefixes for a document rewrite                                                                                                                                                                                   |
| `documentRewriteHints` | `documentRewriteHints`   | Up to 16 literal document rewrite prefix pairs                                                                                                                                                                                           |
| anything else          | —                        | ignored, so a `vercel.json` full of Vercel's own deployment configuration is not read twice, differently                                                                                                                                 |

When middleware commonly rewrites `/` to a partially prerendered page, set
`"rootRewriteHint": "/welcome"` in `upwind.json` to let the edge prepare that page while
middleware runs. The pathname must match the published page exactly, including any base path or
trailing slash. A concrete page generated from a dynamic route qualifies. Publication omits the
hint if this build has no resumable page at that pathname. Middleware still chooses the response
on each request, including redirects and rewrites to other pages.

When middleware commonly rewrites a group of pages, set
`"documentRewriteHint": { "fromPrefix": "/guides", "toPrefix": "/en/guides" }`.
Use two distinct, concrete, non-root path prefixes in request URL spelling, each without a trailing
slash. They match whole segments and preserve the remaining path. For example, a browser opening
`/guides/setup` can start reading the generated document for `/en/guides/setup` while middleware
runs. Only anonymous HTML `GET` navigations qualify. The edge skips prefetches and requests carrying
cookies, authorization headers, or a host-defined credential header. The destination must be a
concrete, resumable page in the build. When the source
already resolves to a generated page, including through a dynamic route, the edge uses its existing
document read. Middleware still determines the response, including redirects.

For several rewrites, use `documentRewriteHints` in place of the singular option. Supply one
to sixteen pairs with distinct source prefixes. Only the longest matching published prefix is
tried. The edge starts at most one predicted record read, even for overlapping prefixes.

```json
{
  "documentRewriteHints": [
    { "fromPrefix": "/guides", "toPrefix": "/en/guides" },
    { "fromPrefix": "/guides/api", "toPrefix": "/reference" }
  ]
}
```

An `upwind.config.ts` is evaluated by Node itself — type stripping, no build step, erasable syntax
only — and may export a function, so what a project declares can be computed. A file that will not
parse, a key whose shape is wrong, or a schedule that cannot be run fails the build with the file
named: the alternative is a deployment whose jobs quietly never fire.

Build tools can import `findProjectConfigFile` and `readProjectConfigFile` from
`@stayingupwind/adapter/project-config`. Both use this same filename order and accept additional
host filenames before `vercel.json`. The finder returns the selected filename without executing
it. The reader returns `{ file, value }`, preserving settings for the caller to validate; an absent
file returns `{ file: undefined, value: {} }`. TypeScript evaluation runs project code, so callers
must provide the same isolation and time limits they use for a build.
The published subpath includes standalone type declarations; `value` remains `unknown` until
the caller validates it. The main entry publishes standalone declarations as well (`UpwindConfig`,
`createAdapter`, `AdapterOptions` and the rest of its exports), written by hand in `types/index.d.ts`
because the sources build on `@stayingupwind/core`, which is bundled and not published as
declarations; `test/published-types.ts` and `test/published-types-names.test.ts` fail when they drift
from the sources.

## A large application, split across Functions

A Function has a size limit, and every byte of its code is compiled when it starts. An application
whose routes between them outgrow one Function can be built as several instead, each holding some of
the routes — **only where the host asks for it** (`createAdapter({ functions: { split } })`), since
a host then has to send each request to the Function its route is in.

**When.** The application is built as one Function first, exactly as it would be otherwise, and
weighed. Within the budgets — `maxMiB`, what a Function may weigh, and `maxCodeMiB`, how much of
that may be code — that Function is the build, and the bundle is the version-1 bundle it always
was. Past either, the routes are split — where they can be: an application whose routes are one
unit (see below), or whose plan comes to one Function, stays one Function over the budgets, and the
build says so. A host can split every application that is past the budgets
(`projects: 'all'`, the default) or only those whose own configuration asks
(`projects: 'opted-in'`); a project can turn the split off with `functions.split: false`, or tighten
the budgets, never loosen them.

`projects: 'over-limit'` takes what makes a build split apart from what its Functions then weigh. An
application whose configuration says nothing stays one Function, past the budgets or not, as long as
that Function can be uploaded: it is within the limit — 64 MiB, or the host's own `limitBytes` — or
the page bodies a host lets a build leave out (`unshippedPrerenderBodies`, below) bring it within.
They come first, since a body left out costs a read to a request for that page, where a split costs
every request that finds its Function not yet started. Only an application that is over the limit
whichever of them go is split. The files its packages read ("Packages as they are installed", below)
go last: a route that reads one fails without it, so an application those bring over the limit is
split, and only a Function that is still over it goes without the largest. The build log says so,
with what the one Function would have weighed and how many it builds instead, and nothing is bundled
twice to find out: the one Function is what every route is weighed by. The budgets are then what the
Functions of the split aim for. Where most routes share so much code that less than half of a budget
is left beside it, the budget is raised, `maxMiB` to 95% of the limit at most: that code is in every
Function whatever the plan is, and a Function for every route or two would carry it as often. On
such a host a project's own `functions.split` is taken as it is written, up to the limit: `true`
splits past the budgets, an object past its own, and `false` never.

That is how `upwind deploy` and `upwind build` split what they serve themselves, at 40 MiB in all
and 20 MiB of code, or the host's `UPWIND_FUNCTION_LIMIT_BYTES` where that is less than 40. The
default export takes it from `UPWIND_BUILD_SPLIT_BY_SIZE=1` beside `UPWIND_BUILD_SPLIT_ROUTING=1`,
which those commands set for a build of theirs and no other.

**How the routes are placed** (`plan.ts`). The unit is a module — entrypoints that share a built
file go together — except the Pages Router, which goes whole, since `res.revalidate()` renders any
of its pages in the Function that calls it. (An App Router page it asks for may be in another
Function, which the one asking can neither render nor reach; that page is invalidated instead, as
`revalidatePath` invalidates one, and its own Function renders it for the next request.) Every app
Function carries the same base: the middleware, the instrumentation hook, the not-found page and
the Pages Router's error pages, the manifests every route reads, and the same `runtime.json`, so
that each routes a request as Next.js would and knows where every route is. A route's own manifests
— its client reference manifest and its React Loadable manifest, which Next.js reads in that
route's module alone — go with the route, as Next.js's trace of the route names them; one that no
route's trace names (`_global-error`'s, in a build with no output for that page) is in the base.
The units are then merged two at a time, always the pair whose union adds the least code to the
larger of them — routes that share a layout and its libraries first, routes that share nothing last
— while the result stays within both budgets. What remains is the plan: few Functions within the
budgets, each holding routes that share their code. Few, not the fewest: the merge is greedy, and a
pair taken early can leave two units that would each have fitted beside another without a partner
— finding the fewest is bin packing, which no build should wait on. Each piece is weighed with what
the one Function measured: a chunk at the bytes it put into that Function's code (the bundler's
per-module figures, scaled to the module they went into), a package linked from `.next/node_modules`
with the routes whose chunks import it, a prerendered body, a file a route reads, a route's own
manifest, a WebAssembly module at its size. Code and WebAssembly count against both budgets; the
rest against the size alone. What the middleware and the instrumentation hook reach — their code,
their WebAssembly, the files they read — is in every Function, and is weighed there, whichever
routes reach it too. Where a route's trace names every file of `node_modules`, as that of one that
imports a `.wasm` does ("Type declarations a Function carries", below), it is weighed with the
packages its code can load alone: those linked from `.next/node_modules`, Next.js, and what each of
them requires (`swept-traces.ts`).

Three rules keep a plan from being worse than not splitting. A budget the base and the smallest unit
already pass is one no Function could meet, and is dropped rather than leave every route in a
Function of its own; what a Function may weigh at all still holds. A unit past a budget the others
meet stands alone, as small as it can be — but takes in a unit whose code it mostly has, one that
adds no more code than the two share, since leaving them apart would carry that code twice. And a
plan is never more than `MAX_APP_FUNCTIONS` Functions: past that, the cheapest merges go on whatever
the budgets say.

A Function without the room for all the files its packages read is built without the largest
("Packages as they are installed", below), and a route that reads one of those fails there. So a
route is planned with every such file that a Function of its own has room for, the hook's and the
middleware's included, and shares a Function only where they still fit (`plan-room.ts`). The page
bodies a build may leave out go before any of those files, so there is room where they are, and none
where a body has to stay. A file the route has no room for even by itself does not count: the route
is planned as it will be built, not as one that fits nowhere. Only an application of more routes than
Functions, some of which would be together that do not fit without a single such file, is planned as
if there were none.

**What is built.** Each Function of the plan with its own routes' chunks, WebAssembly, files,
manifests and prerendered bodies, and the base. The first — the one holding the most documents — is
`app`, as always; the others are `app-2`, `app-3`…, carried in `functions.split`, each route placed
in its Function on its entrypoint (`function`), and the bundle is version 2
(`SPLIT_BUNDLE_VERSION`), which a reader of version 1 refuses rather than taking `app` for the whole
application. A Function's code modules are named after it — `app-2.cjs`, `edge-2.cjs` — and so are
its source maps (`app-2/app-2.cjs`), so a stack frame says which Function it came from.
`dependencies.json` records each Function and the `plan`: what the one Function weighed that it was
made from (`asOne`), the budgets, and each Function's routes and what it was expected to weigh.

**What cannot be split.** A route is not divided, nor the Pages Router, nor the base. Where one of
them is over the limit by itself, or the routes come to more Functions than a deployment may have,
the build is refused before the Functions of the plan are built (`plan-refusal.ts`), once the
smallest one that shows it has been: the error names the routes, and what weighs the most of what
they need and of what every Function carries. A Function the plan expected to fit and that does not
is refused by the size audit, which says the same of the routes in it. Where a project's own
`functions.split: false` is what keeps the routes together, it says that instead.

**What a host does with it.** It sends each request to the Function its route is in. The manifest
says which, as far as a table can: `functionFor` reads the request the way Next.js routes — a
rewrite ahead of the filesystem, the exact pathnames, the dynamic routes — and answers `undefined`
where it cannot, for the first Function to take. A Function handed a request for a route it does not
hold answers `421` (`MISDIRECTED_STATUS`) with the name of the Function that does
(`x-arkor-function`), the request's own body, unread, and — where it routed the request before it
found that out — the routing it came to (`x-arkor-routed`). The host sends the request on, once,
with the `421`'s body as it is and that header: an upload is in chunks of the Function's own there,
which the header says, so that one the client broke off does not reach the next Function as a whole
one. A resume or a regeneration, answered before any routing, goes on as
it was asked. The Function that receives it answers from where the routing left off, and the
response is the one a single Function would have given. A second `421` is the host's own mistake
and is not followed.

## A static export

With `output: 'export'`, `next build` writes `out/` and then hands the adapter that directory and
nothing else: `outputs.staticFiles` alone is populated, and `pages`, `appPages`, `pagesApi`,
`appRoutes`, `prerenders` and `middleware` are all empty (Next.js, "Output Types"). The bundle is
the same one, with the server parts empty, and three things are decided here.

**Where each file is served.** Next.js hands an exported file's path from `out/` with `.html` taken
off, so the root arrives as `/index` — a name no visitor types. What a visitor types is decided by
which file the build chose to write, and `trailingSlash` is what settles that. The root document is
`out/index.html` either way and is the site's root (`/`, or the spelling a `basePath` redirects the
other to). With `trailingSlash`, a page is its directory's index (`out/about/index.html` → `/about/`);
without it, a page sits beside its siblings (`out/about.html` → `/about`) and a nested
`index.html` is then not a directory index at all but a route whose own last segment is `index`
(`app/blog/index/page.tsx` → `out/blog/index.html` → `/blog/index`), which is kept as it is.
Everything that is not HTML — `_next/static`, the RSC payloads the client router fetches, `public/`
files — keeps the name it has.

**Which files may be cached forever.** A static export gets no `immutableHash`, so instead the rule
the build emits for its own `_next/static` (in `routing.onMatch`, naming the directories whose file
names carry a content hash or the build id) decides. Read as the edge reads a `cache-control`
(`isImmutableCacheControl`): the whole policy has to be long-lived, public and unwithheld, and
only a rule that holds for every request — the last unconditional one to set the header — can make
a file `immutable` at all. Without this every hashed chunk would go out `must-revalidate`.

**What the Function is.** It is still built, and it runs none of the application's code: no entry, no
Turbopack runtime to patch, no build manifest for one to read. It carries the error documents and
the routing tables, and the edge sends it only what is not a file — a miss, a redirect from
`next.config`, the trailing-slash normalization — which `@next/routing` answers as Next.js's own
router would. Every document is the edge's, from storage; which is also why a rewrite is not
followed, its destination being a file the Function does not carry (`output: 'export'` does not
support rewrites under Next.js either).

## What the adapter reaches into

Beyond the API, the Function build depends on these files of Next.js's output and package. Each
dependency is one module under `src/patches/`, held to every Next.js in the supported range by
the two checks described under "Which Next.js" below, and recorded per build in
`.arkor/dependencies.json`.

| Where                                                                                                                                                                      | What                                                                                                                                                                                                                                                                                                                                                                                                             | Why, and what guards it                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| -------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `.next/server/chunks/[turbopack]_runtime.js`, `.next/server/chunks/ssr/[turbopack]_runtime.js`                                                                             | the two `require(path.resolve(RUNTIME_ROOT, chunkPath))` sites become a static table (`turbopack-runtime` patch); a chunk whose code another chunk has is loaded from that one's file (`same-chunks.ts`)                                                                                                                                                                                                         | The deployment runtime resolves only the names in the bundle; a table is what Rolldown can follow. Exactly two sites per file, or the build fails. Turbopack writes the same chunk under several names, and the bundle carried each; two chunks are the same when their code is, once the map comment, the `debugId` and `chunkId` comments and the first-line statement recording that id are set aside                                                                                                                                                                                                                                                                                          |
| `.next/server/chunks/[turbopack]_runtime.js`, `.next/server/chunks/ssr/[turbopack]_runtime.js`                                                                             | `RUNTIME_ROOT` and `ABSOLUTE_ROOT`, both `path.resolve(__filename, …)`, are resolved from the runtime's own path under `/bundle` instead (`turbopack-root` patch)                                                                                                                                                                                                                                                | bundled into the Function's module, `__filename` is at the top of the module tree, so both roots were `/`: a file a server module refers to by URL (`new URL('./data.json', import.meta.url)`, which Turbopack copies to `server/assets` and the Function now carries) was read from `/server/assets/…`, where nothing is. One of each per file, and none left over, or the build fails                                                                                                                                                                                                                                                                                                           |
| `.next/server/webpack-runtime.js`, `.next/server/webpack-api-runtime.js`, in a `next build --webpack`                                                                      | the computed `require("./chunks/" + …)` of a chunk becomes a `switch` over the server chunks the Function's traces name (`webpack-runtime` patch)                                                                                                                                                                                                                                                                | for the reason above: the deployment runtime resolves only the names in the bundle. Webpack still chooses the filename and installs the chunk. One site, or the build fails; a runtime that needs only its initial chunks has none, and is left as it is                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| `next/dist/server/lib/router-utils/instrumentation-globals.external.js`                                                                                                    | the computed `require` of the hook becomes the hook's file, or an empty module when the app has none (`instrumentation` patch)                                                                                                                                                                                                                                                                                   | one site, or the build fails                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| `next/dist/compiled/next-server/{app-page,app-route,pages,pages-api}*.runtime.prod.js`                                                                                     | a route module waits for the instrumentation hook's `register` before it answers (`instrumentation-registration` patch)                                                                                                                                                                                                                                                                                          | Next.js 16.2 calls the registration and drops its promise, having awaited it as its own server started; a Function has no such server, so the first requests of an application instance were answered with an asynchronous `register` still running. From 16.3 Next.js awaits it there itself, and the runtime is left as it is. Neither found, and the build fails                                                                                                                                                                                                                                                                                                                               |
| `next/dist/compiled/next-server/{app-page,app-route,pages,pages-api}*.runtime.prod.js`                                                                                     | the two dynamic `import()`s of a cache handler `next.config` names, `cacheHandler` and `cacheHandlers`, become a `require` of the module the build wrote for them (`cache-handlers` patch)                                                                                                                                                                                                                       | a Function has no file to import by path. Where the application configured none, the `require` is an answer that says so, which Next.js never asks for. One site of each, or the build fails                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| `next/dist/compiled/next-server/pages-api*.runtime.prod.js`, in a build whose `distDir` is outside the project                                                             | the route module's `distDir` is set to where the Function mounts the build (`external-pages-api-dist` patch)                                                                                                                                                                                                                                                                                                     | a Pages API route keeps its route module to itself, so nothing outside can correct the relative path the build gave it. One site, or the build fails                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| `next/dist/server/load-manifest.external.js`                                                                                                                               | The Worker reads JSON produced by `evaluateManifestScript` at build time with the deployment id. The `load-manifest` patch replaces `vm.runInNewContext` or the `vm.compileFunction` loader in Next.js 16.5.                                                                                                                                                                                                     | four sites, no `vm` left, or the build fails. `test/manifests.test.ts` compares every manifest of every built app with Next.js's own `evalManifest`. A missing manifest still surfaces as Next.js's own invariant ("The manifests singleton was not initialized"), since Next.js swallows the read's failure                                                                                                                                                                                                                                                                                                                                                                                      |
| the Turbopack WebAssembly loader for the Node.js runtime, wherever the version keeps it: the server chunk it was moved into (16.3), or the Turbopack runtime itself (16.2) | its two entry points — `compileModule`/`instantiate` in the module, `loadWebAssemblyModule`/`loadWebAssembly` in the runtime — become reads of the module the Function carries, keyed by the `.wasm` path relative to `distDir` (`wasm-loader` and `runtime-wasm-loader`, both in `patches/wasm-loader.ts`)                                                                                                      | Turbopack's loader reads the file off disk with `createReadStream` and compiles it with `WebAssembly.compileStreaming`: a Function has no file, and would compile it in every application instance. Only the registration is rewritten — the read itself is a named declaration or an inlined expression depending on how many ways the build imports a `.wasm`, and what is left of it is unreferenced. Neither file has a fixed name, so each is found by what only it carries — the module by its two marks together, the runtime by assigning a _function_ to `contextPrototype.w` where 16.3 assigns the root — and the build asserts one of them fired when an entrypoint named WebAssembly |
| `next/dist/server/app-render/cache-signal.js`, and the copy inside each `next/dist/compiled/next-server/*.runtime.prod.js`                                                 | the signal arms its pending task through a generation guard, so cancelling it does not depend on the timer being cleared (`cache-signal-timers` patch)                                                                                                                                                                                                                                                           | under `cacheComponents` every dynamic `import()` is tracked on one signal per application instance, and a timer it scheduled in one request cannot be cleared from another ("Cannot perform I/O on behalf of a different request") — measured, and refused the same way whether or not that request has ended, so a timer that fires anyway would wake the listeners a round of the event loop early. With the guard the clear is only an optimization                                                                                                                                                                                                                                            |
| `next/dist/server/app-render/dynamic-rendering.js`, the ESM copy beside it, and the server chunk a build compiled it into                                                  | a prerender's last pass gives up on a `"use cache"` input on a `setTimeout` of no delay, where it was a `process.nextTick` (`hanging-input-abort` patch)                                                                                                                                                                                                                                                         | the deployment runtime's `nextTick` is a microtask of its own, so the wait ended in the middle of the promises it was waiting for: a cached function handed `params.then(…)` missed its entry, and the request that generated the page was answered `500`. Both waits of each copy, or the build fails                                                                                                                                                                                                                                                                                                                                                                                            |
| `next/dist/server/app-render/manifests-singleton.js`, and its copies: the ESM one, each `next-server/*.runtime.prod.js`, and the server chunks a build compiled it into    | the global key the client reference manifests are kept under becomes one of the Node.js graph's own (`graph-manifests` patch)                                                                                                                                                                                                                                                                                    | a Function can hold two copies of Next.js, one for each runtime, and under one key they shared one object: whichever registered a route first owned it, and every page of the other failed (`Cannot access "entryCSSFiles" without a work store`). Every copy, or the build fails                                                                                                                                                                                                                                                                                                                                                                                                                 |
| `next/dist/server/use-cache/use-cache-wrapper.js`, the ESM copy beside it, and the server chunk a build compiled it into                                                   | both places that read `skipCrossRequestDedupe` read `true`: a `"use cache"` invocation joins only an invocation of its own request, and registers itself for no other request to join (`use-cache-cross-request` patch)                                                                                                                                                                                          | from 16.3 a module-scope map lets a request join another request's invocation of the same key and tee the stream of its entry. An entry read from a cache handler is a body of the request that read it, and teeing it from another request throws ("Cannot perform I/O on behalf of a different request") and leaves it locked, so every fork after it fails as well — raced in workerd by `fixtures/next-use-cache-concurrency`. Each read is found by the debug message beside it, once to each copy of the wrapper, or the build fails; 16.2 deduplicates nothing and is left as it is                                                                                                        |
| `next/dist/server/use-cache/use-cache-wrapper.js`, `…/web/spec-extension/revalidate.js`, their ESM copies, and the server chunks a build compiled them into                | each copy registers its async storages and its `revalidateTag` with the runtime (`resource-cache-bridge` patch)                                                                                                                                                                                                                                                                                                  | a read of the project's D1 database inside a cached function tags the entry being filled, so that a write to the database can invalidate it, and the tag has to land in the storages Next.js itself reads rather than another copy's. Each place that opens one is counted, and one left unregistered fails the build                                                                                                                                                                                                                                                                                                                                                                             |
| `next/dist/server/lib/patch-fetch.js`, and its copies: the ESM one, each `next-server/*.runtime.prod.js`, and the server chunks a build compiled it into                   | the cache write that follows a `fetch` with a `revalidate` is handed to the request's `waitUntil` as it is registered (`fetch-cache-wait-until` patch)                                                                                                                                                                                                                                                           | Next.js registers the write once the response arrives, after what the render handed `waitUntil` was read, so a Function ended with the write still being sent, and the entry stayed stale for every request after. One registration to each copy, or the build fails                                                                                                                                                                                                                                                                                                                                                                                                                              |
| `next/dist/compiled/next-server/app-page*.runtime.prod.js`                                                                                                                 | the limit a resume cache is inflated to, five times the postponed state's and 500 MiB by default, is held to 128 MiB (`resume-cache-limit` patch)                                                                                                                                                                                                                                                                | the deployment runtime's `zlib` refuses a larger `maxOutputLength` before it reads a byte, so every resume cache was discarded. One site, or the build fails                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| `next/dist/compiled/@vercel/og`                                                                                                                                            | Turbopack's `externalImport` of `index.node.js` becomes an `import()` of `index.edge.js` — dynamic, so the library is evaluated by the first request that renders an image and not at the Function's start (`vercel-og` patch), and that build's fallback-font `fetch` a read of the font the Function carries (`vercel-og-font` patch); its `./resvg.wasm?module` imports resolve to the Function's own modules | the Node.js build is external — a module no bundler can follow and the Function does not have — and reads its font and `resvg.wasm` off disk before compiling the WebAssembly in every application instance. The edge build is the same library written for a runtime with neither, so `next/og` answers with an image instead of a 500                                                                                                                                                                                                                                                                                                                                                           |
| `next/dist/server/og/image-response.js`, which is what a project's own `import … from '@vercel/og'` resolves to                                                            | the import that picks the library's build by `NEXT_RUNTIME` names the edge build, and the Cache Components branch of 16.3 and later is taken out (`vercel-og-image-response` patch)                                                                                                                                                                                                                              | Turbopack keeps the module external, so the Function bundles it from the package: the Node.js build is the one the row above keeps out, and the branch requires two modules a Function has not got. One import and at most one branch, or the build fails                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| `next/dist/compiled/next-server/{app-page,app-route}*.runtime.prod.js`                                                                                                     | the one `setTimeout` a prerender's task group is scheduled with becomes the runtime's task scheduler, `setTimeout` staying as the fallback (`task-timers` patch); the warning that Cache Components "cannot be guaranteed" is silenced. So does the immediate that ends the wait for a Route Handler's body                                                                                                      | a prerender with `cacheComponents` is a sequence of `setTimeout(…, 0)` tasks between which React's `setImmediate` work is drained by Next.js's patch of `setImmediate` and `process.nextTick`; the deployment runtime fires the timers first and has no `nextTick` queue, so the render was aborted empty and hung when decoded. `packages/runtime/src/tasks.ts` runs each task once the immediates before it have run. A Route Handler's prerender is one too from 16.5, whose body's deadline has to come after its last task. One timer, one warning and, in a route runtime, one deadline, or the build fails                                                                                 |
| `next/dist/server/node-environment-extensions/fast-set-immediate.external.js`                                                                                              | a task of a prerender captures no immediates where the runtime's task scheduler is installed (`fast-immediates` patch); under `next build`, where none is, Next.js captures them as before                                                                                                                                                                                                                       | Next.js runs what a task captured once the task's microtasks are done, which it finds with a `process.nextTick` queued from a microtask; the deployment runtime's `nextTick` is a microtask of its own, so React's work ran two microtasks into the task. A prerender's server rendering started before the payload it renders had been read, reached a read of the time with the viewport unresolved, and failed. The scheduler already holds each task until the immediates scheduled before it have run. One site, or the build fails                                                                                                                                                          |
| `cloudflare:node` (`handleAsNodeRequest`)                                                                                                                                  | not a patch: the runtime hands each entrypoint the `IncomingMessage` and `ServerResponse` of a real `node:http` server the deployment runtime runs, as every official adapter does from Node's own                                                                                                                                                                                                               | requires workerd 1.20260917.1 or later: before it, the response emitted `close` when the request body ended, which Next.js's response pipe takes for a client that went away                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| `next/dist/server/send-response.js`, `…/route-modules/app-route/module.js`, and their copies: as `patch-fetch.js` has them, above                                          | a `Response` with status `101` and a `webSocket` keeps its socket where Next.js copies it to add cookies, and is handed to the runtime rather than written to the `ServerResponse` (`websocket-response` patch)                                                                                                                                                                                                  | a Node.js response has nowhere to carry a `WebSocket` (see [WebSocket route handlers](#websocket-route-handlers)). `upwind dev` makes the same rewrite (`webSocketResponseBridge`, `@stayingupwind/core/next`). A serializer or a cookie copy not written as this reads it fails the build                                                                                                                                                                                                                                                                                                                                                                                                        |
| `require-in-the-middle`, `import-in-the-middle`                                                                                                                            | resolved to an empty module                                                                                                                                                                                                                                                                                                                                                                                      | Node module-loader hooks (OpenTelemetry) with no loader to hook                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| the Turbopack runtime's `externalImport(id)`, the server runtime's `import(e)` (`next/dist/compiled/next-server/*.runtime.prod.js`)                                        | not a patch: left as they are, an `import()` of a module named at run time, and recorded                                                                                                                                                                                                                                                                                                                         | the loads Next.js makes with something other than one module's name, known to be reached only where they work: a Node built-in, or a package the build linked under `.next/node_modules`, which the Function carries as a module by the name the chunk imports — one imported whole as `<link>/index.mjs`, that import renamed to match (`linked-externals.ts`); a `require` or `import()` like it anywhere else fails the build                                                                                                                                                                                                                                                                  |
| `critters`                                                                                                                                                                 | resolved to a module whose constructor throws                                                                                                                                                                                                                                                                                                                                                                    | required by the Pages Router runtime for `experimental.optimizeCss`, which reads built stylesheets off disk; an app that turns it on fails its first render in so many words rather than the bundle                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| `next/dist/compiled/raw-body`                                                                                                                                              | resolved to the adapter's own copy (`patches/raw-body.ts`), which reads a size limit as the original does, but takes no body under one that starts with no digit (`unlimited`), where the original has no limit                                                                                                                                                                                                  | the compiled module bundles `depd`, which builds a function from a string; the deployment runtime refuses that at load, and the Pages Router's API body parser answered every request `400 Invalid body`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| `next/dist/compiled/next-server/app-page*.runtime.prod.js`, in the middleware Function                                                                                     | resolved to a module holding the React the runtime vendors for server components, `vendored["react-rsc"].React` — `next/dist/compiled/react*/react.react-server.js`, as the runtime hands it out — and nothing else (`page-runtime-react.ts`)                                                                                                                                                                    | a Node.js middleware reaches the runtime only for that React, through `NextResponse`, the cookies, `connection()` and the tracking of dynamic rendering, and carried and evaluated all 664 KB of it as it loaded. What the middleware's chunks read of the runtime is read off them once the bundle is built: a read of anything more, a require that is not a chunk's external, or a chunk not written as this reads it, and the Function is bundled again with the runtime itself                                                                                                                                                                                                               |
| `next/dist/compiled/ws`                                                                                                                                                    | resolved to a module that throws                                                                                                                                                                                                                                                                                                                                                                                 | Next.js requires it only from the `WebSocket` getter it installs where the runtime has none, and the deployment runtime has one                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| `next/dist/compiled/jsonwebtoken` and `next/dist/compiled/fast-jwt`, in a build with no Pages Router route                                                                 | resolved to a module that throws                                                                                                                                                                                                                                                                                                                                                                                 | it verifies the preview data a Pages Router route signs into a cookie, and is required only inside the `try` that reads the cookie back; with no route to sign any, a failure to load it comes to what a token that does not verify already does. Asked of the build, not of a Function: a cookie one Function sets is sent to all                                                                                                                                                                                                                                                                                                                                                                |
| `@opentelemetry/api`, `next/dist/compiled/@opentelemetry/api`                                                                                                              | each resolves to the app's own copy where it installed one, and to Next.js's where it did not (`vendoredOtelPlugin`); for Next.js's, the app's own is looked for from Next.js's package, whoever asks                                                                                                                                                                                                            | Next.js prefers the app's and falls back to its own inside a `try`, which a bundler cannot see: bundling both carried the API twice, and bundling only the app's left an external the Function cannot load. The page runtime's own require of Next.js's copy (16.4) keeps nothing of what it returns. The chunks below ask for Next.js's copy from the build's output, where a strict install that has the API only as Next.js's peer has none to find                                                                                                                                                                                                                                            |
| the OpenTelemetry API in `.next/server/chunks/**`: the copies Next.js's tracer, compiled into the chunks, requires in its `try` and its `catch`                            | each becomes an external of `next/dist/compiled/@opentelemetry/api`, as Turbopack writes one, where a chunk's table installs it under its id alone and it carries the key the API keeps its state under (`otel-chunks.ts`)                                                                                                                                                                                       | Turbopack compiles the tracer into the chunks of every layer that reaches it and bundles both requires there: each layer held a copy of each beside the one Next.js's server is bundled with, seven of the API in the minimal fixture's app Function. The API keeps its state on a global, so one copy answers as the copies did                                                                                                                                                                                                                                                                                                                                                                  |
| `next/dist/server/patch-error-inspect.js`                                                                                                                                  | its top-level `require` of `next/dist/compiled/source-map` becomes a read on first use (`lazy-source-map` patch)                                                                                                                                                                                                                                                                                                 | the library maps an error's frames through a source map, and the Function carries none of its maps, yet it was evaluated at every start. Every read of the library has to be of `SourceMapConsumer`, or the build fails                                                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| the `AsyncLocalStorage` banner                                                                                                                                             | `globalThis.AsyncLocalStorage ??= require('node:async_hooks').AsyncLocalStorage` runs before any module of `app.cjs`, and of `edge.cjs`                                                                                                                                                                                                                                                                          | Next.js's storages read the global once, at module evaluation, and settle for a fake without it; a bundle without the banner fails every render                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| `path.resolve` of a relative path, and `path.relative` and `url.pathToFileURL`, which ask it                                                                               | starts from `process.cwd()`: each bundle begins by replacing the method on `node:path`, unless one before it has, and an ES module the Function links takes the names it imports of `node:path` from that object (`working-directory.ts`)                                                                                                                                                                        | workerd starts from `/`, and has the project's files at `/bundle`, where its own `process.cwd()` and `node:fs` start: `readFileSync(path.resolve('content/a.md'))` read a path the Function has nothing at                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| `.next/server/edge/chunks/**`, the chunks of an entrypoint on the edge runtime                                                                                             | evaluated, in the order `assets` lists them, by the thunk in `edge.cjs` that the route's first request calls; the handler is then read from `globalThis._ENTRIES[entryKey]`                                                                                                                                                                                                                                      | the documented way to invoke one (Adapters, "Invoking Entrypoints"). Their chunk loader reads no file at run time (`loadChunkCached` throws), so evaluating the chunks is the whole of loading an entry; their Turbopack runtime's `import()`, `require.resolve` and kept loader are recorded and allowed                                                                                                                                                                                                                                                                                                                                                                                         |
| Node built-ins                                                                                                                                                             | `node:*` and the bare names are left to the deployment runtime; a built-in outside the list in `dependencies.ts` fails the build, but for `process`, which is outside it and allowed in the linked ES modules alone (`LINKED_ESM_BUILTINS`; `linked-externals.ts`)                                                                                                                                               | under `nodejs_compat` every built-in import resolves (the unimplemented ones as stubs that throw when used), so the list is what is known to be reached only where it works. `process` is not on it because the app bundle is handed the global instead and never leaves the import to the runtime; the linked ES modules are bundled without that, and the deployment runtime answers their `import` of it, and the `require` of a CommonJS module bundled into one, with the same global (`test/linked-process-audit.test.ts`)                                                                                                                                                                  |
| `*.json` under `.next/` and `.next/server/`, `BUILD_ID`, each route's `react-loadable-manifest.json` and `*_client-reference-manifest.js` (as `.json`)                     | shipped as text modules of the app Function under their `.next/...` names; the runtime mounts them at `/bundle/...`. The middleware Function carries none                                                                                                                                                                                                                                                        | excluded rather than listed (`*.nft.json` are the only files known to be of no use): a manifest Next.js reads without a fallback that a list left out fails every route. Only a route module reads one: the middleware module and its hook open none                                                                                                                                                                                                                                                                                                                                                                                                                                              |

The app module (`app.cjs`) is bundled by Rolldown, as one CommonJS module with the patches applied
as each file is loaded — 5% smaller than esbuild made it from the same graph, and built sooner.
What `next build` wrote for the server is compiled before that bundle, each file on its own and
8 MiB of them at a time, by the same plugins and with the same options (`compiled-files.ts`).
Rolldown holds the syntax tree of a whole bundle until it is written, and parses what it wrote once
more to minify it: about eighty bytes of memory for each byte of code. An application's own code is
most of a large Function, which had to be bundled whole before anything knew its size, to be split
or refused for it: at 127 MiB that took the adapter 11 GiB, and takes it 1.7 GiB this way. Such a
file is CommonJS, and shares with the rest of the Function only what it requires. So its text goes
into `app.cjs` as a function, in a list at the head of the module, and the bundle after the list
holds in its place a module that calls it, with a function for each module the file asks for:
Next.js's and React's files and the packages are bundled once for them all, as they were. An ES
module, a file Rolldown gives a helper to, one that begins with a hashbang and one that does not
compile are left to the bundle. So are the middleware's Function and the edge bundle, whole.

What such a file compiled to is kept for the builds after it (`kept-files.ts`), in
`<distDir>/cache/upwind/files`, beside what Next.js keeps of its own work. Next.js writes anew only
the files of what was edited, so the next build compiles those and takes the others as they are: the
parsing, the rewriting and the minifying of most of a Function are not done again, nor is the memory
for them asked for. An entry is found by everything its file was compiled from: its text and its
map, its name, the options, the versions of this package, of Rolldown and of Node.js, and what the
state of the patches decided. What a file requires is not in its text: each request is asked of the
resolver again, as compiling the file would ask it, and an entry one of whose requests is answered
otherwise than it was is compiled again. That is also what tells the build of the packages, the
WebAssembly and the externals the file brought, which the audits below read. A file that loads a
native addon is not kept: what becomes of it is read off the binaries beside it. An entry that
cannot be read, or written, costs a compilation and nothing else. The first Function of a build that
writes one drops the entries no build has asked for in the three days before the last one, and the
oldest past 1 GiB.

Two things more are in every Function and are none of the application's, and are kept there too. The
runtimes Next.js renders a route with (`next/dist/compiled/next-server/*.runtime.prod.js`), a
megabyte of a small Function, are compiled apart as the build's own files are (`route-runtimes.ts`);
those the Function's routes are rendered by are begun before its bundle has come to ask for them.
The runtime module (`index.mjs`, below) is kept whole (`kept-bundle.ts`), beside the hash of each
file it was bundled from, of the `package.json` above each, and what the resolver answered for each
module that a file does not name in full. A build that finds all of them as they were writes the
module it has, and any other bundles it again. It is bundled without the Function's own name and the
names of its modules, which are put in afterwards, so a build that splits its routes makes it once.

A new Git worktree has none of them, and may take another checkout's (`worktree-files.ts`): once,
before the first Function is built, where `next.config` has Next.js do so with Turbopack's cache
(`experimental.turbopackSeedCacheFromWorktree`). The files are linked, not copied, from the checkout
that compiled something last, and each is judged as above. It is no default. What a worktree
takes is code that goes into its Function as it is, and a checkout may hold the branch of somebody
whose code is not trusted with what another deploys.

The runtime module (`index.mjs`) is Rolldown's as well, for the `workerd` and
`worker` conditions, and so is the edge bundle (`edge.cjs`), where a build produced one. An import
that Rolldown cannot resolve, in the runtime or in the cache host it bundles, fails the build: the
Function would not have that module either. One inside a `try` — a `require()`, or an awaited
`import()` — is left to fail when it runs, for the fallback around it to catch. Rolldown
shakes the members of a namespace object a dependency builds, which esbuild keeps whole:
`import { z } from 'zod'` in a cache host kept all of zod in the runtime. All three are minified in
whitespace and syntax. The runtime's variables and parameters are renamed short as well, and so are
those of the CommonJS modules `app.cjs` bundles from Next.js's and React's own files — Next.js's
server, React, and React's server renderer (`react-dom`) — one module at a time
(`mangle-packages.ts`). No other package's code is renamed. Next.js and React are what the adapter's
tests and Next.js's deploy tests run, and nearly all of what renaming takes off. Any other package
would be renamed untested, where a mangler bug nobody has reported yet, or a package that reads its
own functions' parameter names, would break it unseen. No function or class is renamed anywhere, so
a stack trace names every frame as before, and nothing Turbopack or Next.js's own build minified is
renamed again: React reads a page's postponed state back by the names of the components that
rendered it, and with the whole of `app.cjs` renamed every resume fell back to client rendering. A
module's `/*#__PURE__*/` annotations, which the minifier drops as it prints, are put back before the
calls they mark. A module with code the pinned mangler renames wrongly — a catch parameter taken
apart, a direct `eval`, a function declared in a block of sloppy code (oxc-project/oxc#24331,
#26485) — or one that marks a function `#__NO_SIDE_EFFECTS__` is left as it was written, and so is a
runtime with any of that code. The runtime is renamed whole, the host's cache module among it
(below). In a fixture's app Function that took the runtime from 348,545 to 263,742 bytes and
`app.cjs` from 2,544,044 to 2,480,829; in its middleware Function, 141,809 to 109,476 and 550,583 to
489,274. A Pages Router fixture's pages render with the application's own `react-dom`, and its app
Function's `app.cjs` went from 2,447,874 to 2,163,473, 221,203 bytes of that `react-dom`'s.

A CommonJS module in `app.cjs` or `edge.cjs` is as strict as it says it is. Rolldown drops the
directives of the modules it bundles, and its `output.strict` is one answer for all of them: under
the default every one ran as sloppy code, and `true` would break a package that relies on being
sloppy. So a module that opens with `"use strict"` is given it back in the function it is wrapped in
(`strict-modules.ts`), at 13 bytes a module: Next.js's own, a package's, and under webpack the
application's, whose chunks open with it. Without it a write `next start` refuses was ignored in the
Function, and an assignment to an undeclared name made a global that later requests read. An ES
module in these bundles, which is strict without saying so, still runs as sloppy code: Rolldown takes
its functions out of their module's, where no directive reaches all of them. The linked ES modules
are the other way round: everything in one is strict, a CommonJS module that says nothing included.

Two things the build wrote are rewritten on their way into the app module, as the patches rewrite
Next.js's files. With `experimental.turbopackModuleFragments` (Next.js 16.4) Turbopack registers
every export of a module with a setter, a `const` export's among them — `e.s(["k",()=>b,e=>b=e])`,
which nothing calls. Node.js runs such a chunk, since the assignment is only an error if it is
made, but Rolldown refuses to bundle it (`ILLEGAL_REASSIGNMENT`). Such a setter's body becomes the
`TypeError` running it would throw, and nothing else changes (`const-export-setters.ts`): which
names are `const` is read scope by scope, and one that cannot be read is left for Rolldown to say
what it says of it.

And the copies of the OpenTelemetry API that Turbopack bundled into the chunks, each layer's own
beside Next.js's, which Next.js's tracer requires in its `try` and its `catch`, become externals of
`next/dist/compiled/@opentelemetry/api`, and so the one copy Next.js's server is bundled with
(`otel-chunks.ts`). Which modules those are is read off the tracer before any is rewritten: its
`try` and its `catch`, each the require of one module by its id, then the six members it takes of
what it got. A module is rewritten where a chunk's table installs it under that id alone and it
carries the key the API keeps its state under; a build whose tracer reads otherwise keeps its
copies.

`.arkor/dependencies.json` records, per Function — and under `edge`, for its edge bundle — the
files bundled from the build output and from each package (with the bytes each puts in the
bundle), the built-ins left external, the stubs, the patches applied with their edit counts,
every use of the loader the bundler could not follow — a `require` or `import()` made with
something other than one module's name, a method of the loader called or kept (`require.resolve`,
`require.call`, `require.bind`), the loader kept under another name for a call the record cannot
see — shown as the assignment that keeps it, or as the whole statement where it is part of none,
a minified module being one comma expression per statement — a module object's own loader
(`module.require`, which the object a module gets in the bundle does not have) — found in each
module as Rolldown rendered it into the bundle, once it had followed what it could, so a call
in code the bundle left out is not reported, and neither is a binding a module itself calls
`require`, which Rolldown renames in a CommonJS bundle and an ES module keeps
(`require-bindings.ts`) — of those, under `guardedRequires`, the ones whose
failure the code handles itself, a call that loads in the block of a `try` whose `catch` and
`finally` are plain code — no `throw`, `await`, `yield` or `try` of their own, no pattern taking
the error apart, nothing made and run where it stands, no `Promise.reject(…)` or `eval`, and calls
only of what they name, which are taken not to throw — with nothing between them that runs later: a function's body, unless the function is neither
`async` nor a generator and is called where it is made, or an instance field's initializer or a
constructor, unless the class is constructed where it is made (an `import()` too, where it, or a
promise chained from it, is awaited there, or where a `catch` of its own chain hands its rejection
to a function made there whose body is plain, and what the chain calls past that is plain as well,
unless such a `catch` further on takes what it throws) — the `.wasm` the bundler resolved itself, each with the global the Function publishes it under, and what was taken out of the code, each with the file it was in — and the Function's
modules, with what they weigh together before and after gzip.

The audit (`auditFunction`), which each of a Function's bundles goes through, looks for what would
fail there (`function-findings.ts`): a `require("vm")` or `runInNewContext` that survived in its
code — not in its text, so a page may say either — a built-in outside the list, a module the bundler
could not resolve, or a use of the loader outside Next.js's own that the code does not guard; a
guarded one fails in the Function into its own `catch`, as it does under Node.js with the module not
installed — which is how `@protobufjs/inquire` loads `protobufjs`'s optional modules, and how
TypeScript loads a compiler plugin.

It fails the build on what every request would meet: any of these in Next.js's own code, a module
the bundle imports as it starts and no Function has, a module-loader hook, and a chunk loader that
resolves paths. Elsewhere they are in a part of a package that the application may never come to:
jsdom runs a page's scripts with `node:vm`, and knex loads its migrations by name. So the build goes
on. It records each under `warnings` — the package, what it needs, the files (`at`) or the entries
that have it, and what to use instead where something is known to do the same — and prints them once
for the whole build, by package (`build-warnings.ts`). A package Turbopack bundled is in a chunk of
the build's own, and is named from that chunk's source map (`chunk-sources.ts`). A module asked for by
its name, as `node:vm` is, is one Turbopack made there, which has no source: whoever asks for it is
found by its id, in any of the chunks (`external-importers.ts`). A refusal names the files as well, up
to three of them.

`auditFunctionSize` fails the build on a server bundle over the 64 MiB limit, so that the build says
so rather than the upload, and names the five largest of its modules and of the files and packages
its code was bundled from. That limit applies to the uncompressed bundle. `auditModuleNames` fails
it on a Function one of whose modules is named as another's directory — a linked package imported as
`<link>/core` and as `<link>/core/deep` — because workerd also mounts every module of a Worker under
`/bundle` as a file system, which cannot hold a file that is a directory too, and then answers every
read there with an internal error, `runtime.json` among them. That is why a package imported whole
is carried as `<link>/index.mjs` and never as `<link>`, which its own subpaths would make a
directory of; one imported both whole and by an `index.mjs` of its own would be one module under two
names, and fails the build as well.

The former compressed limits — 3 MB and 10 MB — were removed on 2026-09-04, so the
gzipped figure in the record is informational. It is the sum of slices of 1 to 2 MiB, compressed side
by side, each of which is compressed again only once it has changed (`function-size.ts`). This
estimate was within 1% of a single gzip stream in the test application. The difference depends on
the contents, since each slice starts a new stream with its own header and dictionary. A server bundle
well inside the limit can still be worth making smaller: larger bundles can increase startup
time, which is a cost the audit does not measure and a first response pays.
A host that keeps the deployment's blobs can opt in to leaving large, completed Node App-page
HTML and whole RSC bodies out of the Function with
`unshippedPrerenderBodies: { minBytes: 1024 * 1024, maxBytes: 32 * 1024 * 1024 }`.
The range is inclusive and applies to each body independently. The default ships every body;
small bodies, reusable or postponed shells, error pages, Pages Router and edge-runtime outputs
stay shipped. The bundle still records and uploads every immutable blob, and a body shared with
an output that needs it stays in that output's Function.

`when: 'over-limit'` in the same option leaves bodies out only of a build that could not be uploaded
with them, and no more than it takes:
`unshippedPrerenderBodies: { minBytes, maxBytes, when: 'over-limit' }`. The build lays its app
Functions out with every body in them first, as if the option were unset, and a build within the
64 MiB limit is then exactly that build — the same modules, the same runtime, and no body left to
the host's reader. Only when an app Function of that layout is over the limit does the build lay them
out again, from the same `next build` output, without the largest bodies in the range: as many as
bring every Function within the limit, worked out from what the first layout weighed. A body is taken
only if a Function still too large would be lighter without it, so the rest of the range is shipped
as before. The second layout is audited again, and a build that the whole range does not bring within
the limit fails as it would have without the option, or is split instead where the host splits what
is over the limit (above). Where the first layout already shows that, there is no second one. A
split build is laid out again all the same, without any of the range, since its routes are divided
anew once its bodies are out; so is one split into as many Functions as a bundle may have. But where
only the files of packages ("Packages as they are installed", below) keep a Function over the limit,
it is made without the largest of those, and the other Functions keep their bodies. The build log
says when bodies were left out, and how many, of how many bytes. A split (`functions.split`) that
brings every Function within the limit leaves the bodies where they are.
The host module requirement below applies to either setting, since which builds will need the reader
is only known once each has been weighed.

A host that takes a Function only at less than 64 MiB names its own limit beside it, in bytes:
`unshippedPrerenderBodies: { minBytes, maxBytes, when: 'over-limit', limitBytes: 60 * 1024 * 1024 }`.
Which builds are past the limit, and how far bodies are left out of them, is then decided by that
size, and the build log names it. It is a positive integer of at most 64 MiB, the limit where it is
absent, and is refused without `when: 'over-limit'`, whose question it answers. A split's budget
(`functions.split.maxMiB`) may not be past it either. A host that leaves no body out names the same
limit for its split alone, in `functions.split.limitBytes`; where both are named, the lesser is the
limit. The size audit stays at 64 MiB, so the host's limit fails no build of its own: an app
Function that is past it even with the range left out is built without the bodies that help, with a
warning, for the host to take or refuse.

This option requires a nonempty `cacheHostModule` path whose module exports
`createBundleBlobReader`. A missing or blank module path is rejected when the adapter is created,
before a build writes output. The build requires a named runtime ESM export, including named or
star reexports; a CommonJS host can provide an explicit ESM facade. This links the export without
executing the host, and does not prove the factory's return value or backend availability.
Its reader receives the exact blob hash and an optional expected byte
length; older hash-only readers remain compatible. Set `maxBytes` to what that reader can return
within its own size and time bounds.
Shipped responses remain synchronous and edge delivery is unchanged. A Function missing an
eligible body waits for the reader and fails if the bytes are unavailable or have the wrong
length; it does not render a replacement. HEAD and bodyless statuses read no body. This reduces
Function size, while the latency and memory cost of that fallback depend on the host.

A build that `upwind build` or `upwind deploy` runs names upwind's own cache host, whose module
exports that reader, and so the default export applies `when: 'over-limit'` to it, with a range of
16 KiB to 32 MiB, unless told otherwise: a build within the limit is the build it was, and one that
could not be uploaded with all of its page bodies is uploaded without the largest of them. The range
starts that low because a body left out costs one read of the host's storage per answer whatever its
size, and a site can be over the limit on pages of some tens of KiB alone.
`UPWIND_UNSHIPPED_PRERENDER_BODIES` says otherwise: `large` leaves every body of 1 to 32 MiB out of
every build, `none` ships every body, and `auto` is the default spelled out. A cache host named
through `UPWIND_CACHE_HOST_MODULE` that exports no reader is built with `none`. A project that names
the adapter in its `next.config` configures it there, and none of this applies to it.

A host that builds through the default export and takes a Function only at less than 64 MiB names
its limit in `UPWIND_FUNCTION_LIMIT_BYTES`, in bytes: with `auto`, it is the range's
`limitBytes`, so bodies are left out until every app Function fits the host's size. A value that is
not a whole number of bytes from 1 to 64 MiB (67108864) fails the build:
`@stayingupwind/adapter: UPWIND_FUNCTION_LIMIT_BYTES must be a whole number of bytes from 1 to 67108864, not "<value>"`.
Like `UPWIND_UNSHIPPED_PRERENDER_BODIES`, it is read only where `UPWIND_CACHE_HOST_MODULE` names a
cache host, or where the build splits by size (`UPWIND_BUILD_SPLIT_BY_SIZE`), whose limit it is as
well. `large` and `none` leave no body to a limit, and go without it rather than fail: the
limit is the host's, the same for every build it makes, where either of those may be one build's
choice. A bad value fails those builds all the same. Unset or empty, the limit is 64 MiB, and the build is what it was. `upwind build` and
`upwind deploy` do not set it.

The middleware Function answers one request, which runs the middleware and hands back its response,
and carries what that path reads: its runtime manifest keeps the configuration and the `next.config`
rules without the entrypoints, prerenders, files and dynamic routes, it has no build manifest, and
its runtime is built without the host's cache module (`cacheHostModule`), since the cache handlers
are installed in the app Function alone. The instrumentation hook travels in both, as Next.js runs it
before either.

In the app Function the host's cache module, and what it imports, is bundled into the runtime and
renamed with it (above): its functions and classes keep their names, and its variables and
parameters are renamed short. A cache module that reads its own functions' parameter names, through
`Function.prototype.toString()`, would read renamed ones and not work.

### Native Node.js addons

Workers load no `.node` file
([`process.dlopen`](https://github.com/cloudflare/workerd/blob/d0c519786437b6b79dc79caddc35641762fbba57/src/node/internal/public_process.ts#L270-L275)
throws there), so in a Worker's bundle each addon is a module that throws, with the code Node.js
gives the error where an addon was never built, `ERR_DLOPEN_FAILED` (`native-stubs.ts`). Most
packages that have one run all the same: `ws`, `keccak` and `msgpackr` catch the failure and go on
with their JavaScript, and `knex` loads the driver of the one database it is told to use.

A package that is nothing without its addon stops the build, where some route would fail for certain
(`certainFailures` in `native-packages.ts`): the application loads it itself, nothing around the load
catches the failure, or a `catch` throws it on as those of `kerberos` and `@parcel/watcher` do, and an
entry that has it renders as a request comes in. The message names the package, the entries and what
to use instead (`native-remedies.ts`, whose every remedy was run on Workers):

```txt
@stayingupwind/adapter: the app Function loads native Node.js addons, which Workers cannot run:
  - bcrypt (/api/login): `npm install bcrypt@npm:bcryptjs` puts bcryptjs in its place, with the same functions and hashes
A Node.js server runs them: `upwind build --target=node` builds for one.
```

Of any other the build warns, as above: a package that another one brings, which may never come to
load it, and one whose addon is a package for each platform with a `try` around the load of every
one, as sharp's are. Nothing is said of a package that build tooling alone uses, or of one whose
entries were all made as the application was built, in Node.js, where the addon loads.

A prerendered response alone does not make an entry one of those. The Adapter API records
[bypass, revalidation and fallback conditions separately from static compute](https://nextjs.org/docs/app/api-reference/adapters/output-types),
so an entry counts only where every page of it was made for good and it has no Server Action
(`prerendered-entries.ts`). Where a path the build did not make can still be asked for, the build
warns. Draft Mode, which renders any page again, is not counted.

A host that runs Node.js Containers takes such a Function on instead, as
[native Functions](../../docs/native-functions.md) sets out, and that is the default. One that runs
none says so with `functions.nodeContainers: false`, or with `UPWIND_BUILD_NODE_CONTAINERS=0` in the
build's environment, which `upwind build` and `upwind deploy` set for themselves.

The artifact of such a Function carries the whole server output, as `next start` reads it, or, for a
few pages of the Pages Router alone, the closure the proofs of that document accept. What they refuse
does not fail the build: `plan.nativeFunctions` in `dependencies.json` records what a Function
`carries`, `server` or `proved`, and as `unproved` what the proofs refused.

## Packages as they are installed

A package the build leaves to the runtime — one in `serverExternalPackages`, or in the list Next.js
keeps — is bundled from its own files, and so is what Turbopack put in the chunks. Under Node.js such
a package is a directory: it loads the modules beside it, and reads its other files from there. In a
Function its modules are one bundle, and three things put the directory back.

- **Its modules know their place** (`package-paths.ts`). `__dirname`, `__filename`, the `url`,
  `dirname` and `filename` of `import.meta`, and `require.resolve()` of a module beside it, say where
  the module is in the project, beneath `/bundle`.
- **Its files are there** (`package-files.ts`): the style sheet jsdom gives a document, the
  WebAssembly `tiktoken` counts with. Next.js's traces list them, and where it cannot tell which file
  is read, they list the whole project. So a package's files go up where the Function's code has a
  path into that package. Code does not travel this way, and neither do programs, native libraries
  and what a package is published with for people, its README and licence. A package of more than
  64 MiB is left out. Where the Function is over the limit with the rest, the routes are split first,
  on a host that splits (`functions.split`, above); from a Function that still is, the largest are
  left out until it fits. The build warns of each.
- **Its loads are followed** (`package-loads.ts`): by a name put together around a fixed path
  (``require(`../idl/${name}.js`)`` in jsdom), by one kept in a variable (`import(this.workerSrc)`
  in pdf.js), and through a loader a module makes or has by another name (`createRequire`,
  `module.require`, `eval('require')`). A load that names a file only the application knows is left as
  it is, and the audit tells of it.

pdf.js before release 6 makes a `DOMMatrix` to draw with as it is loaded, which Node.js has from the
native addon of `@napi-rs/canvas`. Reading the text of a PDF needs none, so where there is no
`DOMMatrix` the statement makes nothing (`pdfjs.ts`).

## Type declarations a Function carries

A server module that runs TypeScript while it answers, such as Twoslash or a documentation renderer,
reads the `.d.ts` files the build traced for it (`outputFileTracingIncludes`). The Function holds
them in its in-memory file system under `/bundle`, the project's directory, where TypeScript runs
(`tracedFiles` in `src/traced-files.ts`, `packageLinks` in `src/package-links.ts`). Code is bundled
and does not travel this way. Only the declarations a trace lists do, with the `package.json` of a
package held under a link.

Not all of those are read. Next.js leaves a `.d.ts` out of a trace unless the project includes it, and
forgets `.d.mts` and `.d.cts`; and from 16.3, where Turbopack's WebAssembly loader became a module of
its own, the trace of a Node.js route that imports a `.wasm`, or of a Rust route, lists every file of
`node_modules`. So a package's `.d.mts` or `.d.cts` goes up only where a pattern of
`outputFileTracingIncludes` may have named it, or where the Function's code says the name of a
declaration file, as a route that opens one and TypeScript itself do
(`src/stray-declarations.ts`). Otherwise the Function of an application with six dependencies
carried 1,944 of them, among 1,979 modules.

The Function's file system has no links. pnpm keeps each package in its store and links it into
`node_modules`, so a declaration goes up under the name TypeScript finds its package by from
`/bundle`:

- **A package the project reaches through a link** is held at `node_modules/<name>`, whichever level
  of the repository the link is at, the nearest from the project deciding. A link is held only when
  it is what its path says: inside the repository, leading to a directory inside the real
  repository, onto the package its name says. A link that fails that, such as an npm alias or one
  out of the repository, holds nothing, and still hides farther packages of that name.
- **Its traced `package.json` goes with it,** so TypeScript reads the package's entry and its
  `typesVersions` (`@types/node` sends TypeScript 5.6 to `ts5.6/index.d.ts`).
- **What it depends on** is held where TypeScript's upward walk from the held package finds it. That
  means pnpm's links beside it in the store, under any `virtualStoreDir`, the store's own hoisted
  `node_modules`, and a workspace package's own `node_modules`, up to the project's chain of
  `node_modules` directories. A version other than the one the project's view holds goes inside the
  package that depends on it. Only what the trace lists is followed, so this ends.
- **A package in pnpm's store** drops its store path once it is held under a link. It is recognised
  by pnpm's layout, `<store>/<id>/node_modules/<name>`, where `<id>` is pnpm's id for the package
  (`@types+node@26.1.0`, `react-dom@18.3.1_react@18.3.1`). Any other package keeps its own path
  beside the one under the link.
- **Other traced links** keep their path from the repository, beside the declarations that name
  them: a workspace package's own `node_modules`, and an intermediate ancestor's that a traced
  declaration outside the project resolves through.
- **TypeScript's own package** keeps the names the trace gives it: `@typescript/vfs` reads its
  library from the one directory the build checked.

What this does not do, by decision. Each case is left as described; a review that raises one of
them again is answered by this list.

1. **npm installs.** A package an npm install keeps in a real directory travels under its own path,
   an alias (`"zod-v3": "npm:zod@^3"`) among them, so a nested npm app's own `node_modules` is not
   reached from `/bundle`.
2. **A linked alias, and a link out of the repository,** are never held. A `virtualStoreDir` outside
   the repository is such a case.
3. **TypeScript as a dependency.** A held package that imports `typescript` does not find it.
   `lib/typescript.d.ts` is in the library directory `@typescript/vfs` requires to be the only one,
   and a second mount of it is refused.
4. **Dependencies are found up to the project's chain.** Past it, the project's view decides. A
   linked workspace package, or a store package, that takes a root-level version the app shadows
   with its own finds the app's version.
5. **The repository root's `node_modules`** is the Function's `/bundle/node_modules`, which also
   holds what the project finds. A declaration that travels under its own path elsewhere in the
   repository and resolves through the root finds what the project finds there, even where the
   root holds another version.
6. **Intermediate ancestors.** An ancestor's `node_modules` goes up at its own path only when a
   traced declaration outside the project lies under that ancestor. A package found both there and
   by the project then goes up twice.
7. **Type references.** `/// <reference types>` resolves from the project's type roots, in the
   Function as on the build machine; only module imports resolve from a declaration's own place.
8. **Store detection** follows pnpm's ids. A store whose directories don't, such as a hand-made
   symlink farm, keeps both names.
9. **Hoisting.** A dependency placed beside a top-level package, or found in the store's hoisted
   `node_modules`, becomes visible to the project, as in an npm install.
10. **Cycles.** A cycle of alternating versions is cut; the innermost copy resolves the version
    above it.
11. **Workspace links to large directories.** A link to a directory holding other traced
    declarations, such as the repository root, names them again under the link.
12. **Shadowed and mixed layouts.** A workspace root's package the project shadows still ships under
    its store names, unreachable. A project link and a root real directory that claim one name fail
    the build with "one logical name identifies different physical files".
13. **`preserveSymlinks`.** Resolution from a link's own location, which the compiler option asks
    for, is not modelled: placement follows where each package really is.
14. **Relative references out of a relocated package.** A declaration inside a held package that
    names a file outside the package by a relative path (`../shared/types.d.ts`) points at nothing
    from its relocated copy. The original path, where it is kept, still resolves.
15. **Untraced nearer packages.** The project's view, and a held package's dependencies, look only
    at what the trace lists. A package that is on disk nearer, but untraced, does not hide a farther
    traced one, which can then be held at that name, or inside the package that depends on it.
16. **Another route's includes.** A `.d.mts` or `.d.cts` that is included for one route goes with each
    route whose trace lists it. Next.js looks for a key anywhere in the page's own name
    (`/(docs)/guide/page`), by a glob of Turbopack's own, and the trace does not say which include put
    a file there. One too many costs its bytes; one too few would fail a render.

## The edge runtime

A route with `export const runtime = 'edge'`, and the deprecated `middleware.ts`, are not modules
the Function can require: Turbopack builds them into chunks that register a Web handler in
`globalThis._ENTRIES` as they are evaluated. They go into a second bundle, `edge.cjs`, built like
`app.cjs` but with `process.env.NEXT_RUNTIME` pinned to `"edge"` — the test that code branches on,
and the reason the two cannot share a bundle. `edge.cjs` is a table of thunks, as `app.cjs` is, so
a Function loads at startup only the table and evaluates an entry's chunks on the first request that
needs it; a deployment with no such entrypoint has no `edge.cjs` at all, and its Function is byte
for byte what it was before.

The two bundles share the global object, where Next.js's own server gives the edge runtime one of its
own, so what Next.js keeps there for the render in hand is told apart. Both runtimes set the loaders
React takes a page's client components from (`__next_require__`, `__next_chunk_load__`) as each
render begins, and `edge.cjs` is built with names of its own for the two (`edge-loaders.ts`): a page
of each can be rendered at once. The client reference manifests are told apart by the key `app.cjs`
keeps them under (the `graph-manifests` patch).

Hosts may opt into Edge instrumentation with
`createAdapter({ edgeInstrumentationModules: [absoluteModulePath] })`. These modules must be
Edge-safe; their imports use the `edge-light` package condition. Their `register` and
`onRequestError` hooks run before the project's own Edge-compiled hook when Next.js dispatches
the hook. A host's load or hook
failure is logged and isolated, while the project's failure keeps Next.js's own behavior.
Registration is awaited once before the handler can answer. Builds without this option keep their
existing Edge load path: neither Node `instrumentationModules` nor a generated Workflow World
registration is inherited. A host needing both runtimes supplies each option explicitly.
Added host modules must bundle into the Function's single JavaScript module. Additional emitted
assets are refused rather than omitted; the exact requested source map is retained separately.
This option does not add raw host WebAssembly loading support.

The adapter installs this composition before Next.js can cache its instrumentation registry entry,
including when the project's hook imports `next/server`. It retains Next.js's compiled Edge hook
and checks the Turbopack instrumentation-file prefix and registration shape. An incompatible shape
fails instead of dropping observability. This does not add Edge support to a host's Node-only
Workflow World.
This preserves upstream error dispatch: Next.js 16.4.2's Edge route wrapper does not call either
`onRequestError` hook for a thrown route handler, while its middleware wrapper does.

Three consequences, all from Next.js's own templates:

- An edge entrypoint renders with `postponed: undefined` (`build/templates/edge-ssr-app.ts`), so
  it can never resume a shell. The bundle marks the route `runtime: 'edge'`, `edgeServablePrerenders`
  leaves its prerenders to the Function, and the runtime refuses a resume asked of one. A prerender
  that is complete at build time is still served from the build, as any route's is.
- Both edge templates render with `supportsDynamicResponse: true`, which makes
  `isStaticGeneration` false (`server/async-storage/work-store.js`): no response cache runs, so
  there is no cache entry to capture, no `cacheControl` reported, and no prerender emitted to
  seed. The runtime cache therefore holds no generation of such a route, and a `revalidate` of
  the route segment is read by nobody — as Next.js documents ("The Edge Runtime does not support
  Incremental Static Regeneration"). What its `revalidate` does still reach is the data cache:
  the incremental cache the edge adapter builds picks the platform's `FetchCache` off
  `Symbol.for('@next/cache-handlers')`, so a cached `fetch` of an edge route is the deployment's
  like any other. The runtime has to let both bundles patch the global `fetch` for that to hold
  (`packages/runtime/src/cache/fetch-patch.ts`).
- Next.js refuses the `runtime` route segment config in a build with `cacheComponents` on ("Route
  segment config \"runtime\" is not compatible with `nextConfig.cacheComponents`"), so an app
  cannot have both an edge route and the shells this platform serves from the edge. That is why
  the edge runtime has a fixture of its own, `fixtures/next-edge`, rather than a page in
  `fixtures/next-minimal`.

The middleware is the same handler either way: `proxy.ts` and `middleware.ts` come from one
template (`build/templates/middleware.ts`) and both export `handler(request, ctx)`. Only where its
code lives differs.

## WebAssembly

A Function carries each `.wasm` as a module of its own, `wasm/<sha256>.wasm`, uploaded as
`CompiledWasm` — compiled when the Function is uploaded. So what a route awaits at
request time is already a `WebAssembly.Module`: nothing is read, nothing is compiled, and no
request pays for WebAssembly it does not use. Shipping the bytes and calling
`WebAssembly.compile()` instead would compile it again in every application instance, on the first
request to reach one.

Reaching the module from the code is the awkward part, because `app.cjs` and `edge.cjs` are
CommonJS and a CommonJS module cannot statically import a compiled-WebAssembly module. A generated
ES module does it instead — `wasm.mjs`, imported by the runtime before any entrypoint is
evaluated — which imports each module once and publishes it under every name that reads it:

- `wasm_<hash>`, Turbopack's own, for an entrypoint on the edge runtime. Its chunks read the name
  as a bare global (`compileModule(path, () => wasm_<hash>)`), Next.js hands the adapter the same
  name in `wasmAssets`, and nothing else is needed.
- `__arkorWasm_<sha256>`, ours, for the Node.js runtime — where the `wasm-loader` patch turns
  Turbopack's file read into a read of this global — and for a `?module` import the app bundler
  resolved itself, as `@vercel/og`'s edge build writes them.

Where a trace merely mentioned a `.wasm` — and `@vercel/og` puts 1.4 MiB of it in the trace of every
page that imports anything of Next.js's metadata — the module itself does not travel unless
something was found to read it. `wasm.mjs` is in every Function, with nothing in it where the build
reached no WebAssembly: the runtime, which imports it, is bundled alongside the app bundle, and what
a package carries in its own code is known once that is done.

What this is checked against is Next.js's own `test/e2e/edge-can-use-wasm-files`, whose shape
`fixtures/next-edge` repeats: `import wasm from './add.wasm?module'` in a middleware and in a
route with `runtime = 'edge'`, called twice. `fixtures/next-minimal` does the same on the Node.js
runtime, in both of the forms Turbopack compiles — `?module`, which compiles, and the plain
import, which instantiates.

### In a package's own code

A package that has to run wherever it is installed often carries its WebAssembly in its JavaScript,
and has the bytes compiled as it runs: Prisma 7's query compiler, shiki's regular expression engine,
hash-wasm, xxhash-wasm, yoga-layout, libsodium-wrappers, the Workflow SDK's QuickJS. workerd refuses
that ("Wasm code generation disallowed by embedder"), so each such module is taken out of the code
and carried as any other `.wasm` is, and the package runs as it was published:

- **The Function's bundler** (`embedded-wasm.ts`) finds each module written whole in the code, in the
  build's own chunks and in the packages they leave to the runtime: a string of base64, bare or as a
  data URI, plain or gzipped; a string with a character for each byte; or a list of numbers. It gives
  the module to `wasm.mjs`, which publishes it by its sha256, and leaves a stand-in in its place: a
  small valid module whose one section holds that sha256. A module for browsers is served from
  `public/`; a route that sent one out of its own code would send the stand-in, which says so.
- **The runtime** (`@stayingupwind/runtime`) answers `new WebAssembly.Module`, `WebAssembly.compile`
  and `WebAssembly.instantiate` for a stand-in with the module it names, compiled already. The
  package decodes the stand-in with the decoder it brought, and gets its own module back.
- **A `.wasm` file a package reads**, as tiktoken does, goes up as it is with the package's other
  files (`package-files.ts`), since a route may as well send it to a browser. Its module goes up
  beside it, compiled, and the runtime knows the file's bytes by their sha256.
- **shiki decompresses its engine as its module is evaluated**, with a `DecompressionStream`, and
  workerd allows no I/O outside a request. That one expression decompresses with `node:zlib` instead,
  which is none.

`.arkor/dependencies.json` names each module and the file it was in, under the Function's
`compiledWasmModules`. A Function for Node.js is left as it is: Node.js compiles what it is handed.

## PostgreSQL clients

A connection on Workers belongs to the request that opened it: once that request is done, the next
request to reach it fails with "Cannot perform I/O on behalf of a different request". An
application written for Node.js makes its `postgres` (postgres.js) client or its `pg` `Pool` once,
at module scope, as both drivers document, and one isolate serves many requests, so such an
application would fail on its second request. A Function built for Cloudflare serves each request
from a client of its own instead:

- **`modifyConfig`** adds `postgres` and `@neondatabase/serverless` to `serverExternalPackages`,
  each where the project neither lists it already nor transpiles it (Next.js refuses a package
  listed both ways). `pg` is on Next.js's own list. Each chunk then names the package to the
  runtime, as `pg` already is, and the Function bundles what it names (`linked-externals.ts`).
  Turbopack links each copy it resolves under a name of its own, a workspace package's copy
  included, so the bundler decides per copy, whatever the project directory installs. webpack leaves
  a package out only where the project directory resolves the same copy, and bundles any other copy
  into the chunks, where it is served as it is.
- **The Function's bundler** — the app bundle's and the linked modules' — resolves each driver's
  entry to a module of its own (`database-pools.ts`), whatever names it: `require`, `import()`, or
  Turbopack's `<name>-<hash>` link. It hands the application the driver from
  `@stayingupwind/runtime/database-pools`: postgres.js's factory, whose clients are served per
  request, and `pg` with a `Pool` that is. Neon's driver, which makes its `Pool` on the one of `pg`,
  is handed over with a `Pool` served by the same class.
- **Only three packages resolve through a `workerd` export:** postgres.js to the build it publishes
  for Workers, on `cloudflare:sockets`; `pg-cloudflare`, which `pg` loads on Workers and whose
  default export is an empty module; and `@libsql/client` to its `./web`, whose default loads the
  native addon of `libsql`. Adding the condition for every package would change what everything else
  resolves to.
- **The Workers polyfills of postgres.js 3 are its own but three** (`postgresPolyfills`): `process`,
  whose `env` there is empty, reads the Function's environment, where libpq's variables (`PGHOST`,
  …) are; and `net.Socket` and `tls.connect` go on reading a socket the server declined TLS on,
  which postgres.js then uses without it under `sslmode=prefer`, and which the build's own socket
  would leave unread until the connection timed out.

What the runtime does with them is in `packages/runtime/src/database-pools.ts`: a client keeps the
one the application made as a template, and a request is served by a client made from its options
the first time the request uses one, kept by the request's context
(`Symbol.for('@vercel/request-context')`) and collected with it. Outside a request, and in the
request that made it, the template is used. A request's client is never ended: work `after()` runs
may still be using it, and workerd closes what the request opened. A `pg` pool's options are copied
when the application constructs it, as `pg` copies them, so a request's pool connects where the
application's would even if the object it passed changes later. What a package on top puts on a pool
it has made, as `@vercel/postgres` does with a `Client` of its own, a request's pool has as well.
postgres.js 3 shares the template's parsed options, so what an ORM changed on it holds, and the
array types its first connection fetched are not fetched again, except in a request that calls
`reserve()`: from then on, each connection that request opens, the reservation's and any ordinary
one after it, fetches them again, one more round trip each. postgres.js hands a reservation a
connection only once that connection has fetched them, and the connection opened for one can still
be starting when another frees up and takes the reservation. A method read off the client is a
function that asks for the request's client when it is called, since postgres.js makes its methods
as closures over the client they belong to, and constructs what that client's is, so a class hung on
it (`sql.PostgresError`) is still one to `new` and to extend.

A request lasts until what it has begun with its client is done (`per-request.ts`). In Node.js an
answer ends none of it: a row that is being written is written, and a client that is connecting is
connected for the requests after it. On workerd both would end with the request, and a promise of
either that the application keeps at module scope (`const ready = client.connect()`) would never
settle: every later request failed with "This promise was created by a request that has since ended,
so it can never settle". So once a request is answered, or its visitor has left, the runtime looks at
its client, and keeps the request going (`waitUntil`, for the 30 seconds Workers allow) while a
connection of it is in use or being made. A request whose client is idle by then ends at once.

postgres.js 4 keeps what it learns of the database's types in each client. The requests' clients
share one set of them, made with the `Types` of the module next to its Workers build: it takes over
the parsers an ORM sets on the application's client, and the first request that needs the database's
own types completes it for the others.

`next dev`, the prerendering in `next build`, the `node` target and native Node Functions run the
drivers as they are. A project that uses none of them gets the same bundle as before.
`test/database-pools.test.ts`, `test/database-postgres-4.test.ts` and `test/database-neon.test.ts` run
the drivers, with Drizzle over them, in workerd against a PostgreSQL wire server in the test process,
bundled both ways a build carries them: into the app bundle, and as the linked ES modules a Turbopack
chunk imports.

## Redis clients

`redis` (node-redis) documents one client for the process, made at module scope and connected once.
In a Function, its second request fails as a pooled PostgreSQL connection's does. What
`createClient` and `createClientPool` make is served one per request as well, by the same means:

- **`modifyConfig`** adds `redis` and `@redis/client` to `serverExternalPackages`, each where the
  project neither lists it already nor transpiles it. `redis` is made on `@redis/client`, which
  other packages (`@keyv/redis`) import themselves.
- **The Function's bundler** resolves the entry of `@redis/client` to a module of its own, which
  hands whatever imports it the package with those two functions replaced (`scopedRedis`).

`packages/runtime/src/redis-clients.ts` serves them. A request's client is a duplicate of the
application's, made the first time the request uses it. What one request does to the client, the
next ones find done:

- **Connected or closed.** Where the application has connected its client, in whichever request, a
  request's own is connected as it is made. Closed in one, it is closed in the next ones, until the
  application connects it again.
- **On another database**, once the application has selected one.
- **With what the application added**, such as a method of its own.
- **Listened to.** What a request's client emits, the application's emits, since the listeners are
  on that one. Each is called on the client the application holds.

A view of a client (`withTypeMapping()`, `legacy()`, `v4`, …), a module's commands (`client.json`), a
`duplicate()` and a `createPool()` are served the same way.

The application did not ask for a request's connection, and cannot wait for it. So what is sent
first waits, even under `disableOfflineQueue`, and `isReady` is true from the start. While Redis is
down, both are what they would be on a server: `isReady` is false, and commands are refused under
`disableOfflineQueue`. The request that finds Redis gone has what waits refused too, where the
application relied on either. A request that is answered without Redis goes on for a second at most,
to learn whether it is back.

Two options are not as the application's client has them. Client-side caching is off in a request's
client: what makes an entry stale is told to the connection that read it, which ends with the
request. And maintenance notifications are off unless the application turns them on: release 6 looks
the server's name up over DNS before it asks for them, and does not connect where that fails.

This holds from `redis` 4.1, the first release made on `@redis/client`. `createCluster` and
`createSentinel` are left as they are. As with `postgres`, webpack bundles a copy that the project
directory does not resolve into the chunks, where it is served as it is: the one `@keyv/redis`
brings, under pnpm, unless the project depends on `@redis/client` as well. The same suite runs 4.7,
5.12 and 6.4 in workerd against a Redis wire server in the test process.

## Clients of MySQL, MongoDB, `ioredis` and mail servers

The other clients an application makes once are served one per request too. The class a package
makes them of is in one of its files, which the bundler changes as it loads it (`driver-changes.ts`),
so whatever is made on the package takes the class that is served: Drizzle, Kysely, TypeORM,
Mongoose, BullMQ, and Prisma's driver adapter for MySQL.

| Package          | What is served per request                                                   | In the runtime       |
| ---------------- | ---------------------------------------------------------------------------- | -------------------- |
| `mysql2`         | `Pool`                                                                       | `mysql-pools.ts`     |
| `mariadb`        | The pool that its promise API, its callback API and its clusters are made on | `mariadb-pools.ts`   |
| `mongodb`        | `MongoClient`, which has a topology of its own in each request               | `mongo-clients.ts`   |
| `ioredis`        | `Redis` and `Cluster`                                                        | `ioredis-clients.ts` |
| `sequelize-pool` | `Pool`, where Sequelize keeps its connections to any database                | `sequelize-pools.ts` |
| `tarn`           | `Pool`, where knex keeps its connections to any database                     | `tarn-pools.ts`      |
| `nodemailer`     | `SMTPPool`, the transport of `pool: true`                                    | `mail-pools.ts`      |

A request also lasts until `nodemailer` has sent the message it was given, whichever transport sends
it; until MongoDB's client has done what it was asked, in a session of the application's as well; and
until Sequelize has the connection it asks for: it learns a server's version first, on a connection
that is in no pool, and keeps the answer for every request.

`modifyConfig` leaves `ioredis`, `mariadb`, `mysql2`, `nodemailer` and `sequelize` out of the server
chunks as it does `postgres`; `mongodb` is on Next.js's own list. Three more things are changed as they
are loaded:

- **`mysql2` has its `disableEval` option on.** It reads rows with code it makes from strings
  otherwise, which Workers refuse.
- **Prisma's client for Workers sends the queries it has gathered from a microtask.** It did from a
  timer, which belongs to the request that set it: the queries of other requests went out from there,
  and their transactions waited for them without end. That client is what a schema with
  `runtime = "workerd"` generates.
- **Bluebird, `es6-promise` and `rsvp` run the callbacks of a promise in the request that is being
  served.** `ioredis` before release 4, Sequelize 5 and `unzipper` make their promises with the first.
  Each of the three keeps the callbacks of all its promises in one queue, which a timer emptied. The
  callbacks of other requests ran in the one that had set the timer, and none ran any more once that one
  had ended ahead of it. A request has a queue of Bluebird's of its own (`bluebird-queue.ts` in the
  runtime), and the other two have `process.nextTick` empty theirs, as on Node.js. `modifyConfig` leaves
  them out of the server chunks as well. `test/promise-packages.test.ts` runs them.

What these packages find different on Workers, the runtime answers:

- **Encrypted connections** (`tls-connections.ts`). workerd checks a server's certificate itself, for
  the host the connection was made to, and refuses a client that asks for a weaker check, or names the
  server once more as it turns a connection to TLS. Such a client is given the connection with
  workerd's check left in. It connects to a server whose certificate workerd takes, and to no other. One
  with a check of its own that looks at the certificate, to pin it, is still refused: workerd gives it
  none to look at.
- **Hosts a client has looked up itself** (`named-hosts.ts`), as `nodemailer` does since release 10. The
  connection is made by the name, so that the certificate is checked for it, where `node:dns` gave the
  address for that name. The client's own choice of another address, or its refusal of one, stands: its
  `lookup` is asked for every address, as Node.js asks it, and the first is taken. The service records
  behind a `mongodb+srv` address name its servers as they do on Node.js, without the dot workerd leaves at
  the end.
- **Arguments a call leaves out** (`builtin-arguments.ts`), as Node.js lets it. `mariadb` signs in with a
  `buffer.utf8Write()` that names no length, and code that encrypts a text often names no encoding.
- **A server that does not answer** (`connecting-sockets.ts`, and `pg-sockets.ts` for the socket `pg` has
  for Workers). A client gives up a connection that takes longer to be made than its `connectTimeout`, and
  waits to hear that it is closed. workerd says so once the attempt has ended, which with such a server is
  never. It is said at once, with the error the connection was given up for, as on Node.js.

A module of Workers, such as `cloudflare:sockets`, is `undefined` to a `require` at the compatibility
date a Function is built for, and `app.cjs` is CommonJS. There `workersModulesPlugin` asks `process`
for it instead, which postgres.js 4 makes its sockets with.

`test/database-clients.test.ts` and `test/mail-pools.test.ts` run each package in workerd against a
server of its protocol in the test process, for requests in turn and at once,
`test/unfinished-work.test.ts` for requests that are answered before their clients are done, and
`test/silent-servers.test.ts` against a server that says nothing.

## SSH connections

`ssh2` has two native addons and goes on without them: `sshcrypto.node`, which its install script
compiles, and `cpu-features`, an optional dependency. It loads each in a `try` whose `catch` is
empty. Which of them an install compiles depends on the package manager and on Node.js. A Function
built for Cloudflare runs ssh2 without them, whatever the install has:

- **`modifyConfig`** adds `ssh2` to `serverExternalPackages`, as it does `postgres`, where the
  project neither lists it already nor transpiles it. Next.js cannot put a compiled addon in a
  chunk, and fails before the adapter has a part in the build.
- **The Function's bundler** leaves the two loads out of ssh2's own files, of 1.x and 2.x
  (`driver-changes.ts`). On Workers alone they would fail and be caught, but a host that runs
  Containers would take the route to one for them. Where a route does go to one, for another
  package's addon, the analysis of what the Container has to have (`node-proof.ts`) leaves them out
  as well, as it refuses a load that is caught. `cpu-features` that the application asks for itself
  is an [addon](#native-nodejs-addons) like any other.
- **ssh2 compresses with the class behind a stream of `node:zlib`'s**, which it takes from the
  stream's private handle. workerd's has `initialize` for `init` and `setErrorHandler` for
  `onerror`, so ssh2 is given one with both names. Only a connection that asks for
  `algorithms.compress` uses it.

No cipher, MAC or key exchange is replaced: they are `node:crypto`'s, as on any server without the
addons. What workerd does not have, ChaCha20-Poly1305 and 2.0's ML-KEM, ssh2 finds missing by itself
and does not offer. No connection reaches a `Server` in a Function, though its `listen()` reports no
error, and an SSH agent answers on a Unix socket, which a Function cannot open.

`next dev`, the prerendering in `next build`, the `node` target and native Node Functions run ssh2 as
the install left it. Where it compiled the addons, these take `ssh2` in the project's own
`serverExternalPackages`, which Next.js asks for with any adapter or none. With
`next build --webpack`, Next.js leaves a package out only where the project directory resolves the
same copy. A project that has ssh2 through `node-ssh` depends on that release of it as well: under
pnpm always, and under npm where it has another of its own.
`test/ssh2.test.ts` bundles 1.17 and 2.0 as each install leaves them and as each bundler loads them,
and connects with both from workerd to ssh2's own server.

## MCP route handlers

On Cloudflare, `@next/mcp` validates tool schemas with the MCP SDK's Workers validator. The SDK's
server package, `@modelcontextprotocol/server`, picks its JSON Schema validator through a subpath
it imports by its own name, `@modelcontextprotocol/server/_shims`: the `workerd` export is
`@cfworker/json-schema`, which interprets a schema, and the `node` export is Ajv, which compiles a
schema into code that workerd refuses to run ("Code generation from strings disallowed for this
context"). Bundled for Node.js, as Turbopack bundles the server chunks, the package would carry
Ajv, and every tool call that validated a schema would answer 500. A Function built for Cloudflare
takes the Workers validator instead (`mcp-server.ts`):

- **`modifyConfig`** adds `@modelcontextprotocol/server` to `serverExternalPackages`, as it does
  `postgres`, where the project neither lists it already nor transpiles it. `@next/mcp` stays in
  the chunks: Turbopack leaves a listed package out wherever it is imported from, `@next/mcp`'s
  own `require` included, and links it under `.next/node_modules`.
- **The Function's bundler** — the app bundle's and the linked modules' — resolves
  `@modelcontextprotocol/server/_shims` to that subpath's `workerd` export, under `require` or
  `import` as it is asked for. Only that subpath: the rest of the package, Ajv's own subpath
  (`validators/ajv`) included, and every other package resolve as they did.

`next dev`, the prerendering in `next build`, the `node` target and native Node Functions use the
package as it is. With `next build --webpack`, Next.js leaves a package out only where the project
directory resolves the same copy, so where only `@next/mcp` resolves the server package (as pnpm
installs it), the package is bundled into the chunks with Ajv.

## Queues an application runs its jobs in

`p-queue` and Bottleneck start an application's jobs a few at a time. One kept at module scope takes the
jobs of every request, and whichever job ends starts the next. On workerd that one was started in a
request that was not its own, and cut off as that request ended: its own was never answered, and the
queue, which went on counting it as running, started none after it. Every client of `octokit` sends what
it writes through the same limiters of Bottleneck's, so two visitors who wrote to GitHub at the same
moment were enough. HubSpot's client goes through Bottleneck too; Slack's and LangChain go through
`p-queue`.

So they are served one per request, by the mechanism of the clients above, and a request lasts until its
jobs are done:

| Package      | What is served per request                                          | In the runtime              |
| ------------ | ------------------------------------------------------------------- | --------------------------- |
| `p-queue`    | `PQueue`, from release 6                                            | `job-queues.ts`             |
| `bottleneck` | `Bottleneck` itself, those a `Group` makes, and `Batcher`           | `bottleneck-limiters.ts`    |
| `bottleneck` | The connections to Redis that limiters share, or a `Group` has made | `bottleneck-connections.ts` |

A limit is one request's, as the size of a pool is. Limiters that count in Redis hold one for every
visitor.

The queue an application makes runs no job itself. Each request's is set up as the application has set
that one up at module scope, and waits where it is paused there, until a request has started it. What the
request changes otherwise is its own. What any of them tells its listeners, the application's are told.

A `Group` forgets the keys that nobody has asked for in its `timeout` as it is asked for another: its own
timer ends with the request it was made in. A request that asks again is given what it was given before.

`bottleneck/es5.js`, which is all of Bottleneck in one file, is bundled as the modules it is made of.

`modifyConfig` leaves both packages out of the server chunks. webpack bundles a copy that the project
directory does not resolve into them all the same, where it is served as it is: the Bottleneck that
`octokit` brings, under pnpm, unless the project depends on it as well. `test/job-queues.test.ts` runs
both packages in workerd, for visitors who ask at once and for jobs a request has left to them.

## Versions 14 and 15 of `got`

`got` 14 and 15 ask through `http2-wrapper` 2, which reaches, as it is loaded, for a class Node.js keeps
to itself: `new TLSSocket(…)._handle._parentWrap.constructor`. workerd's handle has no `_parentWrap`,
so every route that imported `got` answered 500: "Cannot read properties of undefined (reading
'constructor')". The Function's bundler, the app bundle's and the linked modules', has the package
read the class only where it is (`http2-wrapper.ts`). A request through an HTTP/2 proxy is all that
uses it. The adapter's suite loads the published package in workerd.

## The npm package `undici`

`undici` speaks HTTP over connections it opens and keeps itself. On Workers a connection belongs to the
request that opened it, so a pool served the first request and no other; over HTTPS none was made at all;
and Cloudflare [opens none to its own addresses](https://developers.cloudflare.com/workers/runtime-apis/tcp-sockets/),
where every site it proxies is.

The Function's bundler has undici's `Client` ask with Workers' `fetch` instead (`driver-changes.ts`, and
`undici-clients.ts` in the runtime). Everything undici has sends with that class: its agents and pools, its
interceptors, its own `fetch` and its `WebSocket`. They are undici's own, and so are the errors, the events
and the time allowed for the headers and for each part of the body. `modifyConfig` leaves `undici` out of
the server chunks, as it does the clients of databases.

- **What `fetch` cannot ask** goes over a connection of undici's, of the request that asks: a tunnel
  (`CONNECT`), a request to a proxy, and an upgrade to a protocol other than WebSocket. So does a request
  to a server that the application finds or checks in a way of its own: by a `connect` function, a
  `lookup`, a `socketPath`, a certificate it pins (`checkServerIdentity`), or an address that
  `interceptors.dns` has from elsewhere than the name server.
- **Options of the connections** (`connections`, `pipelining`, `connect.timeout`, `connect.ca`) have nothing
  to act on: Workers look after the connections of `fetch`.
- **undici's own `fetch`** asks `node:stream` about the body of each answer, which does not know Workers' web
  streams. It is given streams that answer (`observed-streams.ts`).

`test/undici-clients.test.ts` runs releases 6, 7 and 8 in workerd against a server in the test process.

## Python Functions

A build finds the project's Python Functions as Vercel finds them in a Next.js project
(`python-functions.ts`): each `.py` file under `api/` that defines a top-level `app`, `application`
or `handler` (`python-source.ts` reads the module without running it), outside a file or directory
whose name starts with `_` or `.` and outside `node_modules`. `api/x.py` answers `/api/x`, and
`api/x/index.py` answers `/api/x` and `/api/x/index`. A project without one gets the same bundle as
before. With one, the build (`python-build.ts`) adds:

- **A route for each pathname a function answers:** an `app-route` entrypoint with
  `runtime: 'python'`, the id `python:<pathname>` and no `function`. The router matches it as it
  matches any route, so `next.config`'s rules and the middleware apply to it, and it is always an
  app route of the first app Function. A route of the application's, a page of its build or a file
  it ships at the same path is a build error, as are two functions that answer one pathname
  (`api/x.py` and `api/x/index.py`). A function answers its pathname even where a dynamic route of
  the application's would match it (`api/report.py` beside `app/api/[id]/route.ts`), as on Vercel,
  where a function is an output the router finds before it tries dynamic routes.
- **`functions.python`:**
  - `artifact`: a gzip tar blob, 256 MiB at most, of the project's files (without version control:
    `.git`, `.hg`, `.svn` and `.bzr`;
    `node_modules`, `.next`, the root `public`, `.upwind`, virtual environments, caches, Node.js
    lockfiles, the local `.env.*.local` files, `distDir` and the adapter's output), with the
    adapter's server at `server` (`.upwind-python/server.py`) and its table of functions at
    `.upwind-python/entries.json`. A file that is executable in the project is executable (`0755`)
    in the artifact, and every other is `0644`. A file keeps its name, whatever its length and
    characters: a path longer than a USTAR header holds (100 bytes, after a directory of 155) is in
    a pax header before the file. A link in the project is left out. A function in a directory left
    out, a dependency manifest that is a link, a file whose name is not UTF-8, and files beyond what
    the archive holds (100,000 files, or 1 GiB before compression) are build errors, the last before
    the files are read.
  - `version`: `3.12`, `3.13`, `3.14` or `3.15`, from the nearest `.python-version`, else the nearest
    `requires-python`, else the nearest `Pipfile.lock`'s locked version (raised to 3.12 if older),
    each looked for from the function's directory up on its own, as Vercel's Python builder chooses
    it: 3.12 if that is allowed, else 3.14, then 3.13, and 3.15 only where none of those is. A
    major version alone (`3`, `<4`, `==3.*`) is read as PEP 440 reads it. A version none of the
    four satisfies warns and takes 3.12.
  - `dependencies`: the nearest dependency manifest, relative to the artifact's root
    (`pyproject.toml`, `Pipfile.lock`, `Pipfile`, `requirements.frozen.txt`,
    `requirements-frozen.txt`, `requirements.txt`, `requirements.in` or `requirements/prod.txt`, in
    that order); none without one.
  - `entries`: each pathname, to the file that answers it. The bundle names this file and the
    dependency manifest by portable paths: one of more than 240 characters, or with a colon, a
    backslash or a control character, is a build error.

Every function shares one container, so a build whose functions ask for different versions or
manifests fails, naming two of them. A dynamic segment, `basePath` and a static export fail too, as
does the `node` target. The bundle version is unchanged: a reader that predates Python Functions
refuses `runtime: 'python'` rather than drop the routes. The schema holds each Python route to an
entry of `functions.python.entries` and back, and refuses Python Functions beside native Node
Functions.

**The Functions.** `__UPWIND_PYTHON_ROUTES__` is true in each app Function of a build with Python
Functions and false elsewhere, where the forwarding code is left out of the bundle. The first app
Function hands a request a Python route matched to the `UPWIND_PYTHON` binding
(`packages/runtime/src/python-route.ts`): at the URL the client asked for, whatever rewrite led to
the route, with the method, the body and the headers after the middleware, but without the
runtime's own; with the route's pathname in `x-upwind-python-entry`, percent-encoded as
`encodeURI` encodes it (a header value carries ASCII alone), over any the client sent; and with
`redirect: 'manual'`, so the function's redirect reaches the client as it answered it. An upload the
client gave no length goes on in chunks of the Function's own, inside the ones HTTP carries it in,
and `x-upwind-python-body: chunked` says so, over any the client sent: a Worker can end a request
with HTTP's last chunk even where the client broke the upload off, so the last of the Function's own
is what says that the upload is whole (`packages/runtime/src/upload-chunks.ts`). Without the
binding, the request answers 500 and the Function logs why. In a split deployment, another app
Function hands the first one a request whose middleware or rewrites led to a Python route, as it
hands over any request it does not own.

**What the host provides:**

- **An image** for the artifact: CPython of `version` (the slim `python` images are enough, since
  the server uses the standard library alone), the artifact's files unpacked with their modes, by a
  tar that reads pax headers (GNU tar, BusyBox, Docker's `ADD` and Python's `tarfile` do), and the
  dependencies installed from `dependencies`, where there is one, into the interpreter's
  environment. The build imports nothing of the project's, and neither need the host.
- **A container** that runs `python .upwind-python/server.py` from the artifact's root with
  `UPWIND_CONTROL_TOKEN` set to a secret of at least 32 characters, which the server takes out of
  its environment before it imports anything, and with the project's environment variables. The
  project's root is the working directory and the first entry of `sys.path`. The server listens on
  port 8080, or on `PORT`.
- **`UPWIND_PYTHON`**, a fetcher on the first app Function that reaches the container, and nothing a
  visitor can reach otherwise. It sends each request to the container, its headers and its body as
  the Function gave them, with the control token in `x-upwind-control-token` and the URL the
  Function gave it in `x-upwind-request-url`, as for a native Node Function, and keeps its side of
  the connection open until it has read the response: once the body is read, the server takes an end
  of what the host sends for the client gone.

**The server's protocol** is a native Node Function's. Every request carries the token (403
without it). A request without `x-upwind-request-url` is the host's own: `GET /__upwind/ready`
answers `{"v": 1, "ready": true}`; `GET /__upwind/tasks` answers
`{"v": 1, "activeRequests": n, "backgroundTasks": 0, "draining": false}`; and `POST /__upwind/drain`
waits up to 30 seconds for the requests in flight, still taking new ones, and answers 200 when
none is left and 503 when some are, with the tasks: a host asks it after each request to learn when
the container is idle. A request with it is a function's: the URL must be http or https, without
credentials or a fragment (400 otherwise), and `x-upwind-python-entry`, percent-decoded, must name
an entry of the table (404 otherwise). An upload that `x-upwind-python-body` says is in chunks is taken out of them. Every `x-upwind-*` header
is taken off before the function sees the request, and `host` is the URL's. A WSGI application's
`environ` has no header whose name holds an underscore: `X_Forwarded_For` would be the same key as
the `X-Forwarded-For` a host sets, so it is left out, as gunicorn, waitress and Django's own server
leave it out. A handler class and an ASGI application see it under the name it was sent by. SIGTERM
and SIGINT stop the server taking requests (503), wait up to 30 seconds for those in flight, and stop it. Once
none is left in flight, every ASGI lifespan is ended first, all at once, within 10 seconds (one
still ending then is cancelled); with requests still in flight after 30 seconds, none is, so a host
cannot count on every lifespan's shutdown. Each connection carries one request, the response ending when the server
ends its side of the connection, and requests are served concurrently, each on a thread of its own. The
server asks the kernel to keep 2,048 connections it has not taken yet, so that none of a burst is
dropped; Linux keeps no more than `net.core.somaxconn` (4,096, and 128 before Linux 5.4).

A function's module is imported on its first request and kept, once for every pathname of its
file, as any module is: under the name Vercel gives it (`api/x.py` is `api.x`), so a function that
imports another's module shares it. It is loaded from its file alone where that name cannot import
it: when another function's module takes its package's name (`api/x.py` beside `api/x/y.py`), and
when a directory's or the file's name has a dot (`api/charts.daily.py`), whose dotted name could be
another module's (`api/charts/daily.py`). That module is in the package its dotted name puts it in
(`api.charts`), so that its relative imports resolve as on Vercel, under its path, with `%` and `.`
percent-encoded (`api.charts.api/charts%2Edaily`). A module that fails to import is imported again on the
next request, as a function that fails to start starts afresh on Vercel. An ASGI application's
lifespan startup holds up no other function. `handler` is served on the connection itself by an
instance of a subclass of it, as Vercel's runtime serves it, run as a standard-library server runs
one (`__init__`, `setup`, `do_<METHOD>`, `finish`), a WSGI application through `environ` and
`start_response` (`wsgi.input` ends with the body, and `wsgi.input_terminated` says so: a chunked
body has no `CONTENT_LENGTH`, so an application that reads only up to it reads nothing), and an ASGI
one (HTTP, and its lifespan; not WebSocket) on an event loop the server keeps, whose blocking
writes are done on its request's own thread, and reads of the body on another of the request's,
so that a client that sends or reads slowly holds up no other request, and a read that waits for
the body holds up no write of the response; each of whose `http.request` messages brings what of
the body has come, up to 64 KiB, rather than wait for more, and a receive it stopped waiting
for (a timeout, a check for a disconnect that does not wait) leaves what it would have brought
to the next, and of receives that wait at once each brings its own part; which receives `http.disconnect` once the client has closed the
connection or its response has ended (whatever of the body it left unread, even in a receive
that was already waiting for it), and not before while
the connection is open; and whose response ends with its last body message: what it does after (a background task) holds up no
client, though its request is in flight until it returns. A module that fails to import, or defines none of the three, answers 500 and writes why to standard
error, as does a function that fails before it writes anything or sets a header whose name or value
could end the header (CR, LF or NUL; in a name also a colon, a space or a tab, or none at all) or
holds a character Latin-1 lacks, or
a status whose code is not three digits or whose reason could end the status line (a line break or
another control character but a tab). An exit is a failure as any other, wherever it is raised:
`sys.exit()`, which `argparse` calls for arguments it cannot read, or a `KeyboardInterrupt`. It fails
its own request, with its traceback on standard error, and the server goes on with every other: the
event loop the ASGI applications share goes on too, past an exit in a task or a callback one of them
left on it. An ASGI application whose lifespan exits as it starts answers 500, and starts afresh on
the next request.

A body that stops short of its length, or of its last chunk, is never handed to a function as a whole
one. A read of it raises `ConnectionResetError` in a handler class and in a WSGI application, an ASGI
one receives `http.disconnect`, and where the function has not answered, or has not handled the
error, the client is answered 400 (408 where it stopped sending without closing). The answer of an
ASGI application that took the disconnect for the end of the body is not sent.

A function may answer without reading its request's body, or a part of it. The server then ends the
response and reads on what the client still sends, before it closes the connection: a connection
closed with data unread is reset, and the client could lose the answer to that. It stops once the
client closes the connection, or sends nothing for 2 seconds, after 30 seconds, or after 100 MiB.

For a handler class, a request with a known length streams straight through. On Workers, the
runtime preserves that length with a `FixedLengthStream` when routing split the body for
middleware or another app Function handed it over. If the server receives a chunked request for a handler class, it reads the chunks
before invoking the handler and supplies their decoded byte count as `Content-Length`, removing
`Transfer-Encoding` and `Trailer`. It keeps up to 1 MiB in memory, spills larger bodies to a
temporary file, and answers 413 above 20 MiB, and 400 to one cut short, without calling the handler.
The server accepts 16 such uploads at once
(503 when full) and gives each 60 seconds in total to arrive (408 on timeout). These limits
apply only while receiving chunks for replay. WSGI and ASGI continue to read chunks as they
arrive.

A connection is closed once it has waited 300 seconds on its client, the time Node.js's own server
gives a request to arrive, each wait on its own: for the request, for more of its body, or for
room to write more of the response, so that a client reading a large response slowly gets all of
it. A function waiting on it then sees the error; the time a function itself takes does not count.
A response cut short, by a function that fails after it has begun to answer or by a write that
waited too long, ends with the connection reset rather than closed: a response without a length
ends with the connection, and the host would take what came for all of it.
`src/python/test_server.py` runs the server with the standard library's `unittest`.

`next dev`, the local stack and the standalone CLI do not run Python Functions; the local stack
and the CLI refuse a bundle that has them.

## Go and Rust Route Handlers

Next.js 16.5 builds a Route Handler written in Go (`route.go`, under `experimental.goRoutes`) into a
native executable, and names it in `outputs.appRoutes` with `runtime: 'go'`. A Function cannot run
one, so the adapter compiles the same packages again for `GOOS=js GOARCH=wasm`, with the toolchain
Next.js used (`TURBOPACK_GO`, or `go` on `PATH`): every Go route into one `routes.wasm`, with a small
entry for each that runs a Go program of its own for every request (`go-route-modules.ts`,
`go-http/`). It downloads nothing (`GOPROXY=off`), so what the handlers import has to be in the
module cache before the build.

A Proxy written in Go (`proxy.go`) is compiled apart, into `proxy.wasm`, and placed by what its
matchers ask (`go-proxy/placement.ts`). With paths alone, it runs in the middleware Function. With a
`has` or a `missing` as well, it gets a Function of its own, `functions.goProxy`, and the others
judge the conditions in JavaScript, so that a request which fails them never starts Go. Either way
the other Functions reach it over a private service binding, `UPWIND_GO_PROXY`
(`@stayingupwind/core/paas/go-proxy`), and the host deploys the Function that holds it first. The
bundle is version 13 — 14 where the routes are split — which a reader that does not know it refuses.
A build with a Next.js this was not written against, which is any but 16.5.0-rc.5, 16.5.0-rc.6 and
16.5.0 to 16.5.3, fails.

A Route Handler written in Rust (`route.rs`) is this adapter's own convention rather than Next.js's.
`modifyConfig` finds each one as `next build` or a development server loads the config, compiles it
with Cargo for `wasm32-unknown-unknown` and with `wasm-bindgen`, and writes a JavaScript Route
Handler beside it, `route.upwind-rust.js`, which Next.js builds as it builds any other. The
entrypoint says `sourceLanguage: 'rust'` (`rust-routes/`). Rust for this target aborts when it
panics and leaves its instance as it stood, locks taken. So a panic ends the instance along with the
request: the next request gets a new one, and what the old one was answering besides finishes there
(`rust-routes/instances.mjs`).

Where the host sends each request to the Function its route is in — `functions.splitRouting`, which
the CLI declares for the adapter it names, or `functions.split` — an application that has JavaScript
routes too is built with its Go routes in a Function of their own and its Rust routes in another,
whatever it weighs, so that no route waits for the WebAssembly of the others
(`wasm-route-layout.ts`). A project keeps them together with `functions.split: false`. The `node`
target refuses a build with a Go route or a Go Proxy, and Rust routes are built and tested for
Workers alone.

`tools/next-matrix` holds the three to `fixtures/next-go-routes`, `fixtures/next-go-proxy` and
`fixtures/next-rust-routes`.

## The Workflow SDK

A build that uses Vercel's Workflow SDK (`workflow`, its `"use workflow"` and `"use step"`
directives, `withWorkflow(nextConfig)`) gets a third Function. The flow route `withWorkflow`
generates — `/.well-known/workflow/v1/flow` under the `basePath` and the SDK's own
`experimentalRoutePrefix`, where 5.x runs both workflows and steps — is taken out of the
application's routes and built into `functions.workflow` alone, and the bundle records it as
`workflow: { route, sdk }`. Nothing a visitor sends reaches it: the
application's Function has no such route, and what calls it is the host, delivering the SDK's
queue. A delivery goes through none of the application's routing rules — its redirects, rewrites
and header rules are left out of this Function — as Vercel's queue reaches the function itself.
The webhook route the SDK generates stays an application route.

- **The engine is QuickJS.** workerd's `node:vm` is a stub that throws, and 4.x of the SDK runs
  workflows on nothing else, so a build with `workflow` older than 5 fails, saying so. The runtime
  sets `WORKFLOW_VM=quickjs` (a project's own value wins), and the engine's WebAssembly is carried
  compiled. Up to 5.11 the SDK has it in its own code, and it is taken out of there as
  [any package's own](#in-a-packages-own-code) is. From 5.12 the SDK's code has only the files' names
  and digests, and reads the files unless a host has given it compiled modules: the build finds them
  in the installed `quickjs-wasi`, holds each to its digest, and `workflow-quickjs-modules` has the
  SDK start out with their modules, as its `setPrecompiledQuickJSModules()` would leave it. A build
  that finds no engine for the workflow Function fails, saying so: no workflow would run there. In
  that Function, the `node:vm` its chunks import — and never call, on that engine — resolves to a
  module that throws if it ever is. So it does in the application's and the middleware's Functions
  where the SDK alone imports it, which is what an application that calls `getWorld()`, from
  `workflow/runtime`, has it do (`workflow-vm.ts`). Any other import of it there still fails the
  build.
- **The SDK's own Worlds stay out.** `@workflow/world-local` keeps its state on a file system and
  `@workflow/world-vercel` reaches Vercel; neither can run in a Function, so `modifyConfig` aliases
  both to modules that refuse (`turbopack.resolveAlias`, and `resolve.alias` where the build is
  Webpack's), which keeps about a megabyte out of every Function. An alias the project set itself is
  left as it is.
- **`ws` goes on without its accelerators.** Under Webpack `withWorkflow` leaves `bufferutil` and
  `utf-8-validate` to be required as the code runs. `ws` requires each in a `try` and does without
  it, so where neither is installed a Function may miss both.
- **The World is the host's.** `createAdapter({ workflowWorldModule })` names a module exporting
  `createWorld()`, which the adapter registers from the instrumentation hook, before any route
  runs, where the SDK looks for its World. A build without one warns: every run would fail where it
  starts, unless the project's own hook calls `setWorld()`. The default export takes the module from
  `UPWIND_WORKFLOW_WORLD_MODULE`, where `upwind build` and `upwind deploy` name theirs
  (`packages/workflow`). With that one, a project whose `WORKFLOW_TARGET_WORLD` names a World of its
  own is refused: it would be passed over with nothing said, and the runs it holds would never go on.
- **`VERCEL_URL`** is what the SDK builds a webhook's URL from on this engine (and `localhost`
  without it), so a host gives the workflow Function the deployment's hostname under that name.

`fixtures/next-workflow` is the build `tools/next-matrix` holds to this, with the release of the SDK
it pins and again with the newest one, and it runs a workflow on each.

## Which Next.js

One declaration, `SUPPORTED_NEXT_RANGE` in `src/patches/versions.ts`, which is also the
`peerDependencies.next` of this package and of `upwind` — `check-patches.ts` holds those two to
it, and holds the catalog's own pin to being inside it, since that pin is the version the checks
below use when they are given no other. Two checks hold the range itself to Next.js rather than
leaving it a number somebody wrote once:

| Check                                             | What it answers                                                                                                                                                                                                                                                                                                                                                                 |
| ------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `pnpm check:patches` (`scripts/check-patches.ts`) | the eighteen rewrites that reach Next.js's own package still find what they insist on. A patch is a pure function of a file's source, so this needs no build: the files come out of the published package. With no flags, the installed Next.js — seconds, no network, and what every pull request runs. With `--range`, every release the range admits                         |
| `pnpm check:matrix` (`tools/next-matrix`)         | the other seven, and the eighteen again, against a real `next build` of the applications under `fixtures/`. `turbopack-runtime`, `webpack-runtime`, `turbopack-root`, `wasm-loader`, `runtime-wasm-loader`, `vercel-og` and `workflow-quickjs-modules` rewrite what the build _writes_ rather than what Next.js ships, and no reading of a package produces a Turbopack runtime |

**The first check cannot speak for all twenty-five, and it does not claim to.** It names the seven
it cannot reach and requires every other patch to fire, so one whose target stopped matching is a
failure rather than a patch quietly reclassified. The seven are the matrix's, and what the build
writes is where most of what moves has moved: of the five differences reaching down to 16.2 turned
up, four were invisible to a package read — the WebAssembly loader's move, the leftover
`turbopack-runtime` was reading, a chunk where a minifier had renamed `scheduleOnNextTick`, and a
chunk name carrying a character the audit's allowance had not expected. The fifth,
`image-response`'s Cache Components branch, is in the package, and `--range` would have caught it on
its own.

The matrix is also what checks the half of the claim the first cannot: that a patch still finds
its file **in a bundle**. A rewrite can apply perfectly to a module no build ever loads.

`--canary` checks the current canary as a forecast. A prerelease is not in the range — a
semantic-version range admits no prerelease it does not name — so what it reports is not this
adapter being wrong about a version somebody can install, but what the next release is about to
do to these rewrites. It is run as a step of its own that is allowed to fail. A canary is numbered
as the next minor whatever it is going to become, and which it becomes is decided when it ships: as
a major it is outside this range already and costs nothing, as a minor it is inside it and a patch
it breaks has to learn the new shape first. That is what 16.4 was. Its canaries had `CacheSignal`
schedule through an `immediateTracker` that `cache-signal-timers` had never seen, it shipped as a
minor with that shape, and the patch now rewrites both: the helper before 16.4, and the one that
waits on the tracker from 16.4. The 16.6 canaries are the same case: they schedule a prerender's
tasks through another function, copy a response's status over in another way, ship one page runtime
for both bundlers, and give each route a prerender manifest of its own, and all four are read in
either shape.

The floor is where the Adapter API became stable, which is 16.2. Below it the hook is
`experimental.adapterPath` and hands `ctx.routes`, a different shape altogether, with no
`@next/routing` release to resolve it and no `edgeRuntime` metadata to build an edge bundle from:
not a range to widen, but an adapter to write.

That floor is a question about shapes, not about advisories, so the range admits Next.js releases
with known vulnerabilities in them — and this adapter says so rather than refusing them. A build
against a Next.js older than `SECURITY_FLOOR` (`@stayingupwind/core/next`, the newest release
carrying security fixes that this release of upwind knows of, and for a canary numbered past it
`SECURITY_CANARY_FLOOR`, the first canary carrying the same fixes) ends with a warning naming it, on
either target (`what-travels.ts`), and `upwind dev` says the same thing under its own version line.
What answers a request is the Next.js the project installed, and the warning names three fixes of
Next.js's own code that matter to a deployment. Two of them the runtime makes for itself, on every
release in the range: the `fetch` Next.js makes for the page a Server Action redirects to is not
followed off the application's origin with the request's headers
([GHSA-4f2j-f7g9-g3gf](https://github.com/vercel/next.js/security/advisories/GHSA-4f2j-f7g9-g3gf),
`packages/runtime/src/action-redirects.ts`), and the body a Route Handler made for a `HEAD` is
cancelled once that request is answered
([GHSA-88fg-wmqf-r2vf](https://github.com/vercel/next.js/security/advisories/GHSA-88fg-wmqf-r2vf),
`packages/runtime/src/head-bodies.ts`). The third is in the code a browser runs — which origin a
link is prefetched from
([GHSA-v7pf-f7p7-pj9g](https://github.com/vercel/next.js/security/advisories/GHSA-v7pf-f7p7-pj9g)) —
and nothing here supplies it: only a newer Next.js does. A development run is exposed to one more,
which is why `upwind dev` says it too: it optimizes `/_next/image` itself, where a deployment
answers that path without Next.js in it. A project that has to stay on 16.2 keeps a deployment that
works and is told what it is; `check-patches.ts` holds the floor to being inside the range, and
nothing can tell either of them that a newer security release exists. A static export is told of the
prefetch alone: it carries no Next.js server code, and does carry the client that prefetches.

Routing is the other side of that line. A deployment's requests are routed by upwind — its edge,
and its runtime through the `@next/routing` upwind ships with — rather than by Next.js's own server,
so an advisory against that layer is fixed in upwind's runtime, whatever Next.js the project
installed: a fix in Next.js's router never runs in a deployment, and a project on a release without
one is covered all the same.
[GHSA-492v-c6pp-mqqv](https://github.com/vercel/next.js/security/advisories/GHSA-492v-c6pp-mqqv) is
one. A handler Next.js's own server does not wrap takes its route parameters from the query keys
routing writes them into (`nxtP…`, and `nxtI…` for an interception marker), over what its path
matches, and the fix Next.js released holds only for the requests its own server routes. The runtime
takes every such key a client sends out of the query before it runs the middleware or routes the
request (`dropRouteParameterKeys`, in `packages/runtime/src/incoming.ts`), so a page of either router
is handed only the parameters routing matched from its path.
[GHSA-v3w4-h9c5-whmh](https://github.com/vercel/next.js/security/advisories/GHSA-v3w4-h9c5-whmh) is
another. A middleware matcher with a `has` or a `missing` condition on a query key judges every value
a request repeats the key with — `has` holds where any of them matches, `missing` finds the key only
where all of them do — so a middleware that guards a route is not passed over for the value it was
not asked about.

The edge and the Function decide that alike, and the rest of what a matcher covers (`middlewareApplies`
in `@stayingupwind/core/paas`), rather than by `@next/routing`, which differs from Next.js's own
server in what it tries a matcher on. In an application with `i18n`, Next.js compiles a matcher to ask
for a locale and puts the default one in front of a path that names none, `/api` routes included;
that server minds case, so `/((?!api).*)` covers `/API/keys`; and a condition holds only for a whole
value. The middleware runs for every request that either runs it for, held to both by
`packages/runtime/test/middleware-coverage.test.ts`, which asks them rather than a copy of them.

From 16.5 a `"use cache"` entry is keyed by the function's code hash, the Next.js version and a hash
of the environment variables it reads, where the build wrote that metadata — Turbopack does, with
`experimental.durableUseCacheEntries`, on by default — rather than by the build. Such an entry could
outlive a deploy whose code did not change. The cache this adapter gives Next.js is the deployment's
own (its scope is the deployment id), so nothing is reused across deployments, as before 16.5, and
the keys are held as they come: nothing here reads their shape. A project that brings its own
`cacheHandlers` store and shares it across deployments or environments will reuse entries across
them, and only what the key holds tells them apart: statically named `process.env` reads, not
bindings or other data the function reads, nor the rewrites this adapter makes to Next.js's code.

### What a build before 16.3 does not carry

16.2 reaches the whole of this adapter. Three of the things the bundle is built out of arrived in
16.3, and none of them is a thing the platform has to do without: two are filled in from elsewhere,
and the third is read off the outputs it would have described.

| What 16.2 has not got                                   | What happens                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| ------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| a Node.js proxy that registers the instrumentation hook | 16.2 counts on its server having registered the hook as it started, and a Function has no such server: the table of entrypoints registers it before it loads the proxy, through the function every route module calls (`proxy-registration.ts`)                                                                                                                                                                                                                                                                                                                           |
| `routing.middlewareMatchers`                            | filled from the middleware output's own `config.matchers`, which is the same table one place along (`bundleRouting`)                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| `outputs.prerenders[].route`                            | resolved through the prerender's parent entrypoint, which is where it comes from for every prerender of every fixture built so far. A prerender whose parent is not among the entrypoints **fails the build**, named: the runtime answers a pathname with the shell of the route it resolved, and a route guessed from the pathname would file every member of `/blog/[slug]` under its own name and serve one page's shell for another's                                                                                                                                 |
| the prerender classification                            | read off the outputs instead (`@stayingupwind/core/bundle`, `documentPrerenders`). Which output of a group is the document is the group's own shortest pathname — every sibling is that pathname with `.rsc`, `.segments/…` or the `_next/data` form added — and whether the code behind a route renders a document at all is its entrypoint's kind. What a build finished and what it left to a resume is its postponed state. All four are facts the bundle carries on every version, and they agree with the classification wherever there is one to compare them with |
| `config.supportsImmutableAssets`                        | ignored by 16.2, so no `/_next/static/immutable/*`. `immutableHash` is there already, so `immutable` itself still holds. **This is the one thing a 16.2 deployment does without**, and the build says so at the end                                                                                                                                                                                                                                                                                                                                                       |
| `config.partialPrefetching`                             | recorded as absent (16.2's `partialFallbacks` is a different thing, not a spelling of it)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |

`src/collect.ts` declares the first two as optional on its own `BuildContext`, since that is what
they are across the range.

Two fixture bundles of the same application, one built with 16.2.12 and one with 16.3.6, come out
with the same documents in the shell index, the same generations seeded, and the same prerenders
servable from the edge.

## Not supported, and not prepared for

What a cache handler of the application's reads at run time through `node:fs` (what it
imports is bundled with it, but nothing traces it apart from the whole server, so a file it reads is
not carried), and one that is an ES module awaiting at its top level (the Function's bundle is
CommonJS, and Rolldown refuses it); revalidation of a route on the edge runtime (its outputs are
served as built, or rendered whole, and never regenerated); completing a catch-all route's shell for
the path asked for (`partialFallback`: only single-segment parameters are read, and the shell is
served as built);
`experimental.runtimeServerDeploymentId` (its manifests evaluate — see `test/manifests.test.ts` —
but the Function would need `process.env.NEXT_DEPLOYMENT_ID` at request time, which the deploy step
sets and the runtime tests do not).

## Host-registered Durable Objects

Pass `durableObjects: [{ name, module, className }]` to `createAdapter`. The host's registration is
read directly; no project configuration key duplicates it. `module` is relative to `projectDir`,
resolves to a file inside that directory even through symlinks, and must export `className`.
Malformed declarations, duplicate names, missing modules and missing exports fail the build.
An optional positive safe integer `definitionRevision` carries the host's sealed definition revision
unchanged into the bundle. It is opaque metadata: changing it does not change class code or namespace
identity. The host can compare it before publishing to reject a bundle built from a different revision.

Each registration becomes a dedicated `functions.durableObjects[name]` FunctionSpec; the registration
array is carried as top-level `durableObjects`. Its source class is re-exported as `UpwindDurableObject`,
keeping the native namespace's class identity independent of source refactoring. Source code is
bundled separately from every Next.js Function, by Rolldown as those are, with Cloudflare and native
Node imports left to workerd; a `require()` of a built-in becomes an import of it. The bare
specifier `server-only` is an empty module in this bundle, whichever module imports it and whether
or not the package is installed, as in Next.js's server bundles; `client-only` and the package's
subpaths resolve as any import does. The Function is checked against the existing upload size bound
and uses the same compatibility date and flags as the other Functions.

Imported `.wasm` files travel beside the class code as native compiled modules. Their
`dependencies.json` entries use `compiledWasmModules: [{ file, module }]`; `wasmModules` remains
reserved for the existing application bundles' global mappings.

Bundles carrying these Functions use version 5, or 6 when the Next.js app Functions are split; an
older host rejects the version instead of dropping the object's code. Declarations and Function keys
must correspond exactly. `bundleBlobs` includes the class modules, so the existing content-addressed
upload protocol carries them too. Bundles declaring no objects keep their previous version.

The host deploys a stable owner Worker per registration and provisions its SQLite namespace with
`exports: { UpwindDurableObject: { type: 'durable-object', storage: 'sqlite' } }`. It attaches native
namespace bindings when uploading the Next.js Functions. Owner publication, environment isolation,
retention and destruction belong to the host. No namespace lookup or proxy runs in the Next.js
request path, and no instance is created during bundling or namespace publication.

`bundleDurableObjects(projectDir, declarations)` is also exported for local tools. It returns each
registration, bundled source and its dependency paths. The CLI uses this to start the same class
modules in its local runtime. The adapter's default export also reads downloaded declarations from
`UPWIND_DURABLE_OBJECTS`, which is the local build input rather than a storage registration command.

### Container-enabled objects

A registration may also carry a host-owned `container` definition:

```ts
{
  name: 'JOBS',
  module: 'src/objects/jobs.ts',
  className: 'Jobs',
  container: {
    image: { dockerfile: 'container/Dockerfile', buildContext: '.' },
    instanceType: 'lite',
    maxInstances: 3,
  },
}
```

For an existing image, use `image: { reference: 'registry.example/jobs:release' }`.
Dockerfile and context paths are project-relative; an omitted context means the Dockerfile's
directory. `@stayingupwind/core/bundle` exports `ContainerDefinition` and
`containerDefinitionSchema`. Fixed instance sizes are `lite`, `basic`, and `standard-1` through
`standard-4`; the host applies its own instance and account limits.

This definition uses Cloudflare's `default` scheduling policy. The host prepares a digest-pinned
image separately, provisions the Container application against the owner's namespace, and keeps the
source definition and its optional `definitionRevision` sealed together. The adapter copies source
metadata unchanged and does not run Docker or include the image in a Next.js Function. Without
Workflow declarations, Container bundles use version 7, or 8 when app Functions are split; ordinary
objects retain versions 5 and 6.
An older host refuses the version instead of silently publishing a namespace without its Container.

Classes can use the native `this.ctx.container` API or extend `Container` from
`@cloudflare/containers`. With this policy, `ctx.container.start()` takes no image or instance-size
options. Starting returns before the process is ready, so a class that forwards requests must check
its listening port first. Runtime image selection belongs to a different scheduling policy and is
not part of this definition. See Cloudflare's
[Container API](https://developers.cloudflare.com/containers/api/durable-object-container/).

The application's `durableObject(name)` accessor remains a native namespace. Nothing starts an
instance during bundling or namespace publication; an application's explicit call is what reaches
its object and Container. The deployment's ordinary Next.js serving path gains no lookup or proxy.

## Cloudflare Workflows

Pass `cloudflareWorkflows: [{ name, module, className, definitionRevision? }]` to `createAdapter`.
These are host registrations. Module paths are relative to the application directory and must resolve
inside it, including through symlinks. The registered named class export should extend Cloudflare's
`WorkflowEntrypoint`; bundling checks missing imports and exports before anything is deployed.

Each declaration produces `functions.cloudflareWorkflows[name]`, with main module
`cloudflare-workflow.mjs` exporting the class as `UpwindCloudflareWorkflow`. Top-level
`cloudflareWorkflows` carries the exact registrations. Modules, WebAssembly, source maps and dependency
reports use the same content-addressed format as other Functions. The native class is built separately
from the application's routes and introduces no page-routing or request-time lookup.

Next.js bundles with these artifacts use version 9, or 10 with split app Functions. Durable Objects,
including Container-enabled objects, and the Workflow SDK may coexist with them. A bundle without Cloudflare Workflows keeps its
existing version. `bundleBlobs` includes every Workflow artifact.

Other framework hosts can call the exported `buildCloudflareWorkflowFunctions({ projectDir, outDir,
declarations, sourceMaps? })`. It writes blobs beneath `outDir/blobs` and returns `functions`, checked
`declarations`, `sourceMaps` and `dependencies` without writing a deployment bundle. The lower-level
`bundleCloudflareWorkflows(projectDir, declarations, options?)` returns bundled class source and watched
inputs for local tools. Neither entry point needs a Next.js build or credentials.

The host supplies execution, private scoped Workflow bindings, resource adapters, ownership checks,
and immutable code/environment retention while instances remain active. It must reject a bundle whose
registrations differ from its sealed deployment configuration. The standard Worker Loader accepts
data and service capabilities; native storage bindings need host resource adapters when executing in
a Dynamic Worker. See [Dynamic Workflows](https://developers.cloudflare.com/dynamic-workers/usage/dynamic-workflows/)
and [Worker Loader environments](https://developers.cloudflare.com/dynamic-workers/api-reference/#env-object).

The default adapter and local CLI read downloaded registrations from
`UPWIND_CLOUDFLARE_WORKFLOWS` when explicit adapter registrations are absent. This is a build input,
not a request to create a remote Workflow.

## Host modules in class Workers

A class Worker — a registration's Durable Object or Cloudflare Workflow — carries the class's code
and nothing else: no runtime, and no instrumentation hook of Next.js's for a host's to join. A host
that wants to see what the class does, with an error reporter say, names modules of its own with
`createAdapter({ classInstrumentationModules: [absoluteModulePath] })`. The option is explicitly
opted into: `instrumentationModules` are Node.js hooks of Next.js's and are never bundled into a
class Worker, and neither are `edgeInstrumentationModules`.

Each module named is bundled into every class Worker, Durable Object and Workflow alike, and is
evaluated before the class module, in the order given. A path named twice counts once, at its first
place. The Worker's entry imports a generated
prelude first, which imports each module and then calls each one's `register`, where it exports one:

```ts
export function register(info: { kind: string; name: string; env: unknown }): void;
```

- `kind` is `'durable-object'` or `'cloudflare-workflow'`, as `dependencies.json` names the class's
  Function, and `name` is the registration's `name`. The object is frozen.
- `env` is the Worker's environment as `cloudflare:workers` exports it: the bindings the class's own
  `env` holds. Nothing else is passed. A module that needs more, `waitUntil` say, imports
  `cloudflare:workers` itself; the class bundle leaves that module to workerd.
- `register` is called synchronously, once per isolate, as the Worker's modules are evaluated —
  after every host module has been evaluated, and before the class module's top level runs. That is
  outside any request, where a Worker can do no I/O: a host keeps what it is handed and uses it once
  a request arrives. A promise it returns is not awaited.
- A `register` that throws is logged (`upwind: a host's class instrumentation failed to register`),
  the next host's is still called, and the class is defined as it would have been. A module that
  throws while it is evaluated is not caught: it is a static import, and its failure is the
  Worker's.

The modules are read as any other input of the class bundle is: resolved with the same conditions,
listed in `inputs` and in the class Function's `dependencies.json` record, held to the same audit —
an import workerd does not provide fails the build — and mapped as the class's own files are. A list
that is not of absolute paths is refused when the adapter is created:
`@stayingupwind/adapter: classInstrumentationModules must be absolute module paths`. The lower-level
`bundleDurableObjects`, `bundleCloudflareWorkflows` and `buildCloudflareWorkflowFunctions` take the
same list as `hostModules`.

With the option left out, or empty, the entry is the one the adapter has always generated, and every
class Worker is byte for byte what it was.

## Route gates

A build declares, in `UPWIND_ROUTE_GATES`, a gate for each of the routes whose every answer is to be
decided by a service of the host's at the time it is asked rather than by anything kept: a JSON
object of each route, as Next.js names it — an entrypoint's `pathname`, under the `basePath`, a `/`
and then printable ASCII (`/posts/[slug]`) — to the name of its gate (a lowercase letter, then
lowercase letters, digits and hyphens). An unset or blank value, or `{}`, declares no gate, and the
build is made as it would be without the variable. The adapter carries the gates into the bundle as
`gates`, and leaves them out of the Functions' own manifest, which nothing in a Function reads.

Any other value that is not such an object fails the build, and so does one that names a route the
build does not have, one the build ships as a file or the image optimizer's own path answers, any
route of a build with `i18n` or with a middleware, or a route a rewrite of `next.config` may send a
request to, or have the image optimizer fetch as its source — each is a route some request would be
served with no gate asked. A rewrite to the optimizer that leaves the source to the request, or puts
in what its rule captured, may have it fetch any. The edge runs a middleware itself only for the
requests it serves as documents; one it hands on runs the middleware in the Function, where a
rewrite onto a gated route reaches that route with no gate asked, so no build with a middleware
declares a gate. Hosts that publish through `buildProjectManifest` have the same restriction,
independently of their adapter. Structural manifest parsing does not perform this publication
check. Nor may a rule of the routing ask for a header the edge takes off what it hands the
Function or writes there itself — a forwarding header, `host`, `via`, a hop's own, the platform's, or
`cookie` read whole, which the edge takes its recovery cookie out of (ask for a cookie by its name
instead) — as the edge would judge the rule on what the visitor sent and the router on what it is
handed.
Nor may a prerendered page be served as a gated route and as another: its own, and a class ahead of
it that the router reaches it by or a page of its own its name also spells (`/docs/a%2Fb` and
`/docs/a/b`), or two classes a request's conditions (`has`, `missing`) choose between — the edge
asks one route's gate before it serves anything, and that gate would answer for the other route as
well, gated or not.

A rewrite reaches a route where the path it writes may be one of the route's, or of its data, read
as the router reads it — escapes decoded, dot segments resolved, a `#` kept in the path, and a
dynamic route's segments with case, or without in a build from before `routesAsWritten`. One that writes a page of its own with an escape a URL does
not need (`/%6Fpen`) may reach the dynamic route behind that page (`/[slug]`) as well. One that puts in what its source captured may reach whatever
a path written as far as the capture could be: so `/:path*` to `/$1` reaches every route, while one
to `/api/deliver/$1` reaches none under `/posts`. A whole segment of the request's path, or whole
segments of it (`:slug`, `:path+`), are never `.` or `..`, but part of a segment (`:name.png`) may
be, and climb a level, as may a `..` written after a capture; and a value a `has` condition
captured from the query, a header or a cookie, or one a pattern of the application's own captured
(`:id(\d+)`), may hold `/` and `..`, and so reaches every route. A redirect, or a rewrite to another
origin (`http://` or `https://`), reaches none of the routes.

The host binds a gate under each name, and its edge asks the route's gate about every request of
the route, whatever its method, before it serves the request anything or hands it to the Function.
A `GET` or `HEAD` — a document, a router's request for its payload, a prefetch, a Pages Router
page's props — is asked as itself, any other by a probe. An answer that says `x-upwind-gate: pass` has
the request served as though there were no gate, with its answer kept from shared caches even
where the application permits public caching: the gate admitted this visitor alone. The browser's
own cache directives remain. That restriction also applies when a routing pattern exceeds its
allowance after admission and the Function answers the fallback. Any other is the answer, kept nowhere. A gate that
cannot be reached is a `503`, never what was kept of the route.

A request is asked about as one of any gated route it may be of, where the edge cannot say which
route the Function will find for its path. An escape in the path is one case: `/docs/a%2Fb` may be
`/docs/a/b` or a value of `/docs/[slug]`, as the runtime the build carries reads it. The path of a
file is another, for a request the edge does not answer with the file (a `POST`, a WebSocket): it
goes to the dynamic route that matches the path. So is the path of a rewrite to a file. Where one of
the routes has a gate, that gate is asked, whatever the Function then makes of the path. Where
several have, no one gate answers for them all: the request is a `404` that reaches neither a gate
nor the Function. A newer runtime may find another route for an escaped path than the one before it
did, so a host updates its edge before the adapter that builds its applications.

A publisher also carries `hasGates: true` on the deployment's pointer. If its routing manifest cannot
be read, every request, whatever its method, is answered `503`: without the routing table the edge cannot prove that the
request is of an ungated route. The marker is retained whenever the same deployment's pointer is rebuilt;
an ungated or legacy pointer omits it and keeps its existing fallback behavior. A gated pointer uses
version 2 together with `hasGates: true`; an ungated pointer keeps version 1 and its existing bytes.
A reader that knows only version 1 rejects the entire gated pointer before routing or Function
fallback. A new reader refuses a version 2 pointer without the marker, or a version 1 pointer with
it. Hosts composing their own pointer schema preserve this pairing; those selecting public service
members also require a gate-capable pointer version when any reachable member is gated. During a
mixed rollout an old reader serves none of the newly gated deployment, so deploy gate-capable
readers first to preserve availability. A legacy `requiresGate`-only version 1 pointer retains that
independent admission marker without acquiring `hasGates` or version 2. Nor is a gated route an
image the optimizer may take:
`/_next/image` answers a source of one `400`, as it answers a source that is no image, before
anything is fetched or kept — what it optimizes is kept for every visitor, and a gated route's
every answer is its gate's. An image of a gated route is marked `unoptimized`, so that the browser
asks for it at its route, of its gate.

Every other method is asked about as well — a Server Action's `POST`, a form's, a `PUT`, a
`DELETE`, an `OPTIONS` — since the Function answers a request of a gated route whatever its method,
and an App Router page renders for a `POST` as it does for a `GET`. The gate is handed a probe in
the request's place: a `GET` of the same URL, on the visitor's other headers, with
`x-upwind-gate-method` naming the method it stands for, and with nothing of the request's body —
no `content-*` header, no `transfer-encoding`, `trailer`, `expect`, `digest` or `repr-digest` —
and no validator or range (`if-match`, `if-none-match`, `if-modified-since`, `if-unmodified-since`,
`if-range`, `range`). A `GET` or `HEAD` asked as itself never carries `x-upwind-gate-method`, and
whatever a visitor sends under that name is taken off. The body is never read, copied or held for
the gate: where the gate passes the probe, the visitor's request goes to the Function as it came,
body intact, its answer kept from shared caches as an admitted read's is. Any other answer — a
refusal, a redirect to sign in — is the visitor's, as it is for a read, and a gate that cannot be
reached is a `503`. A gate with no reason to tell the two apart answers a probe as it answers a
`GET` of the route, which admits no one a read would not. A probe takes no shell and asks no
capture: a shell answered to one is a `503`, and a capture asked beside a pass is the pass alone. A
gate that said it decides documents alone (`x-upwind-gate-scope: documents`) is asked about such a
request all the same, every time.

`OPTIONS` is no exception, a CORS preflight included. The Function answers an `OPTIONS` of the route
as the application does — a route handler's own, or the page — so leaving it unasked would leave a
method that reaches the route past its gate, and nothing the edge can read tells a browser's
preflight from one a client made up. A preflight never carries the visitor's cookies or other
credentials (the Fetch standard sends it without them), so a gate that admits by session refuses
one, and the cross-origin request it was for is then never sent. A gate that is to admit such
requests passes a probe whose `x-upwind-gate-method` is `OPTIONS` and that carries
`access-control-request-method`, judging it by its `origin`. A same-origin request is never
preflighted.

Only a deployment that declares a gate pays for any of this. A request of another method of a
single Function is handed on before its manifest is read, unless the pointer says the deployment is
gated — `hasGates: true`, or the legacy `requiresGate: true` — when it waits for the manifest, which
says whether its route is gated, and a gated route's waits for its gate as well. A deployment
without gates waits for nothing it did not wait for before. A pointer published before
`requiresGate` existed carries neither marker, so the edge cannot tell its gated deployment from one
without gates until the manifest is read, and hands its other methods on unasked: publish such a
pointer again.

Accepted validation requests keep this restriction: bypassing a route's admission gate to prove a
candidate does not make that route a source for the image optimizer. Validate such an image at its own
route rather than through `/_next/image`.
