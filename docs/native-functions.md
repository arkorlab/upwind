# Native Node.js Functions

The adapter keeps ordinary Functions on Workers. When a retained server load requires a native
Node.js addon, a host that supports bundle versions 11 and 12 can run the complete owning Function
in a Node Container instead. Build tooling merely appearing in an output trace does not select
that backend. Static files, prerendered responses and current cache generations retain their
existing edge delivery paths; only work that needs the Function reaches its compute backend.

A host that runs no Node Containers says so to the adapter, with `functions.nodeContainers: false`
or with `UPWIND_BUILD_NODE_CONTAINERS=0` in the build's environment. `upwind build` and `upwind
deploy` do, unless the variable is set already. The build then stops where a route cannot do without
an addon, and says what to use in place of each package ([Native Node.js
addons](../packages/adapter/README.md#native-nodejs-addons)). A Function that cannot be placed in a
Container stops the build in the same way.

Classification requires both a retained load and its owned binary. Direct CommonJS `.node` loads,
default `process.dlopen` calls with a statically known file, and reviewed `bindings` and
`node-gyp-build` loader shapes are recognized. An unknown dynamic load anywhere in a Function keeps
it out of a Container. One that only the Container's own analysis refuses stops the build, and the
message names its module, its line and the call. A package name or a `.node` trace alone is
insufficient. Unmodified ES-module imports of `.node` files are refused because Node.js itself does
not support them; use the package's Node-compatible entrypoint. No native exports are fabricated.

A Function moves for a package that the application loads itself and that fails as it is loaded
without its addon. A package that catches the failure, and goes on with its JavaScript or
WebAssembly, keeps its Worker backend, and so does one that only another package brings. A retained
Node worker with owned native child dependencies keeps its Function out of a Container: main-graph
binary proof does not prove the complete child's load closure in this backend's first version.
Absolute build-machine imports, loader environment overrides and ambiguous binary directories are
not portable proof. Reviewed `node-gyp-build` also supports package-local standard prebuilds on the
default Node/Linux x64/glibc host. Tuple and binary selection must have an unambiguous winner under
the reviewed loader's precedence. Discovery next to the Node executable is unsupported. Local build
candidates selected by either reviewed loader and prebuild lookup paths must be canonical. Symlinks
in selected binary filenames or intermediate lookup directories are refused. Configured selector
overrides remain refused. Applications that change native-loader selector environment variables
before loading an addon are unsupported; startup checks do not prove that application code leaves
those variables unchanged.

`ssh2`, of 1.x and 2.x, moves no Function. It loads its two addons each in a `try`, and goes on with
`node:crypto` without them, so a Worker's build and the analysis of a Container's leave the two loads
out (`packages/adapter/src/driver-changes.ts`). A Function that goes to a Container for another
package's addon takes `ssh2` along as it is published: the Container does not have to have either of
the two, and `ssh2` loads there each one that the install compiled.

Routes sharing one built module remain together. Pages Router pages and API routes remain together
because `res.revalidate()` can render another page. Shared middleware, error pages and instrumentation
remain part of their owning Functions. A shared native dependency cannot silently move an explicitly
Edge-runtime route into Node; a layout that cannot retain that contract is refused.
Common Edge middleware can still be part of the Node Function's request pipeline; its standalone
middleware Function and explicitly Edge-runtime route owners remain Workers.

The artifact of a Node Function carries one of two things: the closure of its routes that the proofs
described below accept, or the whole server output, as `next start` reads it, which is every file
under `<distDir>/server` and the root manifests, besides its entries and their traced packages. The
proofs cover the manifest consumers and templates of Pages Router pages. Nothing proves the App
Router's yet, nor an API route as Turbopack compiles one, so a Function that holds either carries the
server output. A project with an `app/` directory gives every Function the shared `/_not-found` page,
so its native Function always does, even when the native load is in a Pages Router route. A Function
of pages alone does so from its fifth page, Next.js's own `/_error` counted: the proofs go through
Next.js's runtime again for every page, in up to a minute each.

What the proofs refuse does not fail the build. They know the compiled shape of the pages they were
reviewed with, and one that reads the clock is past them, as is a package that compiles code: the
Function then carries the server output, and answers as it would have. In `.arkor/dependencies.json`,
`plan.nativeFunctions` records what a build's native Function `carries`, `proved` or `server`, and as
`unproved` what the proofs refused, where they were tried.

With the server output, only the native loads are proved, by the same loader classification, binary
selection, ABI and digests as for any Node Function, and a Cloudflare platform import in the
Function's own graph is refused. The shared-cache rewrites still apply; the instrumentation loader
and the custom-cache guard are rewritten only over the reviewed bytes of the Next.js release the
package is, 16.4.3 to 16.4.6 or 16.5.0 to 16.5.3, and any other bytes at those paths are refused. A
project on another release is refused before either is tried, by a message that names the addon and
the releases. The Turbopack selectors are left to the bootstrap's `TURBOPACK`. Such an artifact does
not have the manifest-consumer and closure proofs, the JWT, WebSocket and environment initialization
guards, or an alias proof for packages that only server chunks load: a missing package link shows
when the route runs, not at build. A distDir that would be moved away from the project is refused,
because Turbopack's runtime finds the project from it.

The Node artifact is a content-addressed tar.gz of regular physical files. It preserves Node's
package layout and binary bytes. A path longer than a USTAR header holds, as a package manager's
store makes them, is in a pax header before its file, which the host's tar has to read (GNU tar,
BusyBox and Docker's `ADD` do). `upwind/links.json` describes bounded internal aliases for the host
to restore during image preparation; the archive contains no symlink entries. `upwind/native.json`
names only the proved, selected native modules and their hashes. The archive retains other regular
owned trace files without rewriting their selection logic.
An explicit directory in a route trace is supported when independently copied regular files
already recreate that directory. Its untraced children are never discovered or copied. Standalone
empty directories require a directory-aware archive contract and are currently refused.
Package aliases have independent limits of 100,000 entries and 16 MiB of UTF-8 JSON metadata.
Both limits are checked before the artifact is published.
Proved `process.dlopen` binary lookups retain their original internal aliases as well as canonical
binary files; changed targets, relocation mismatches and alias conflicts are refused.
The host verifies the artifact,
Node ABI and Linux x64 glibc target before publishing it. Worker loader hooks, process substitutes
and native shims are not applied to Node files. The existing shared cache and request runtime is
retained through a Node transport, rather than replaced with an independent `next start` cache.

The original Next.js manifest consumers and Turbopack runtime target Next.js 16.4.3 to 16.4.6
and 16.5.0 to 16.5.3. Each release's page template factory and server runtimes are pinned for it
(`node-next-release.ts`), and a package holding another release's copy of one is refused; 16.4.5
publishes the Pages runtimes as 16.4.4 does, and 16.4.6 the page template factory and the Pages
runtimes as 16.4.5 does. 16.4.3 to 16.4.6 publish every other reviewed source alike. 16.5.0
publishes its own route module sources, Route Handler and Pages API templates, `RouteKind` enum,
manifest evaluator and Pages handler, which are pinned the same way. Its `RouteKind` adds
`APP_ROUTE_GO` before `IMAGE`, and its evaluator compiles a manifest as the body of a function
instead of running it in a new context; each release's evaluator is permitted only its own one
operation. 16.5.1 publishes every reviewed source as 16.5.0 does but the four App Router page
runtimes, which differ only in the version string each embeds, and its Turbopack runtime is 16.5.0's.
16.5.2 publishes its own twelve server runtimes, whose security fixes are described beside their
hashes, and every other reviewed source and the Turbopack runtime as 16.5.1 does. 16.5.3 publishes
them all as 16.5.2 does but the four App Router page runtimes, which differ only in that version
string.
16.5.0's error inspection extension, which 16.5.1 to 16.5.3 publish unchanged, hands Node's Module
and process namespaces to SWC's wildcard interop helper, to ask `module.getSourceMapsSupport()`
whether to patch error inspection.
Only its exact published bytes in a `node_modules/next` package are proved
(`node-next-error-inspect-proof.ts`): each of its two interop calls is tracked as the namespace it
is handed, so a loader read or an escape of either namespace is still refused, and the same helper
anywhere else receives the ordinary proof. The Turbopack runtime of 16.4.4 to 16.4.6 installs no leading strict factory table,
which 16.4.3's and 16.5.0's to 16.5.3's chunks may carry, so a chunk with one beside that runtime is
refused. Each release has its own reviewed getHandler references (`node-manifest-handler-catalog.ts`),
with and without server minification, and a reference applies only to the release it was compiled
with, where that release's handler is the one it pins: 16.5.1 to 16.5.3 publish 16.5.0's handler,
but 16.5.0's references never apply to them. Pages routes that Turbopack compiles with a release that
no reference applies to are not proved, and what the build records names the release. Changed compiler
or template shapes are not proved until their source contracts are reviewed. A minified
CommonJS Pages factory can retain its original sloppy arrow function when its physical module
mode and closed userland partition are proved alongside the protected template. This inspection
does not insert a strict directive or change the shipped JavaScript. The adapter leaves the
project's minification setting unchanged.
The native bootstrap selects production Node.js and Turbopack before application loading.
Four source-pinned Next.js runtime selectors use the same certified Turbopack policy in
dependency analysis and the physical archive; application code receives no global Turbopack define.
Original-module analysis preserves CommonJS exports so their dependency closure is checked before
publication. An ES module whose public exports were removed from the audited graph is refused.
This also applies when a namespace conversion does not attest the complete exported-name list.
The analysis ignores purity annotations and package `sideEffects` hints because the shipped files
retain their original executable statements.
Raw archive sources come from route and project-hook reachability; host-hook-only
sources remain bundled, while sources shared with a route keep their raw physical copy.
Trace membership alone does not make an asset an execution dependency. Required Node imports
are checked transitively, including startup hooks and proved runtime redirects. Unused trace
assets cannot overwrite a required alias layout.

Executable entries, project hooks and proved raw dependency sources seed required alias discovery.
Copied data assets still require bounded regular files, but JavaScript text copied only as data does
not become an executable root. If an executable module loads that asset, alias discovery promotes
it and checks its dependency closure.
The bootstrap guard checks the initial `NODE_ENV`, `NEXT_RUNTIME` and `TURBOPACK` properties at loader
boundaries; changing them is unsupported. Other application environment variables remain mutable.

Application error formatting remains active during ordinary execution. During synchronous
initialization of fixed JWT/WebSocket dependencies, the guard temporarily restores the bootstrap
`Error.prepareStackTrace` and Error prototype inspect hooks, then restores the exact application
descriptors on success or failure. Non-reversible replacements and changes made inside that
protected initialization are rejected; other guarded builtin properties remain immutable.

With the qualified Next.js bootstrap, the same scoped restoration supports framework IO wrappers
for `Math.random`, the global `Date` constructor and its original prototype constructor, and the
builtin crypto `randomBytes`/`randomFillSync` functions and `process.nextTick`. Those wrappers stay
active during ordinary rendering, revalidation and asynchronous scheduling. Generic JWT/WebSocket
installations keep their stricter IO checks.

Native Functions initially do not support application-supplied `cacheHandler`/`cacheHandlers` or
`experimental.optimizeCss`. Recorded builds that enable these options are refused before
publication. Their fixed framework loading sites also throw an explicit unsupported-option error
in the Node archive, so a runtime override cannot invoke a dependency omitted by that policy.
The default shared cache and rendering paths remain available. This policy does not replace a
missing dependency with a stub or allow unresolved application imports.

The fixed Next.js JWT dependency has a separate, source-reviewed initialization profile for each
release: Next.js 16.4.3 compiles in jsonwebtoken, and 16.4.4 to 16.5.3 the same fast-jwt. The
jsonwebtoken profile permits only its exact global-recovery compiler site. The fast-jwt profile
permits no compiler site and only one `process.binding("buffer")` read, in its copy of
safer-buffer, behind a `!o.kStringMaxLength` check. Node.js 24 and 26 define
`buffer.kStringMaxLength`, so that read never runs on them. Either is permitted only after proving
the original package, closed dependencies, CommonJS callers and completed route closure. The Node
bootstrap checks the original bytes and required builtin state immediately before CommonJS
evaluation, including after cache eviction. Changed sources, loader customization and unsupported
compiler operations leave the Function unproved. This profile requires one of the
[reviewed default Node.js loaders](node26.md) and does not make arbitrary dynamic compilation portable. These restrictions apply to native
Node artifacts; ordinary Worker output keeps its existing version support.

For jsonwebtoken, the same guard observes the original `semver-noop` dependency evaluation and
checks its genuine cached namespace before JWT initialization; fast-jwt has no such dependency. Scoped load and require boundaries preserve Node's
monitoring hooks while checking that fixed dependencies return the qualified module values.

The fixed Next.js WebSocket dependency has a separate absent-only profile for its two literal
`eval("require")` optional loaders. Its original CommonJS source and synchronous JavaScript
fallbacks stay unchanged. Both optional targets must remain unresolved during proof, final
archive validation and immediately before evaluation. A resolvable target, a changed source or
a changed builtin descriptor is refused. This does not authorize arbitrary `eval`, unresolved
loaders or uninspected native packages. The profile uses the same reviewed default Node.js guard.

Hook TypeScript is analyzed after compiler lowering and can be bundled as JavaScript. A dependency
executed from its original file must use syntax the target Node runtime can execute directly.
Raw JSX and TypeScript features requiring transformation, such as enums, need compilation first.
Raw TypeScript under an archived `node_modules` directory also requires compilation.

Package `imports` aliases (`#name`) support exact `package.json` mappings to literal relative files
or external packages. Conditional, pattern and chained mappings are refused before publication
until their resolution can be proved without changing the original package metadata.

Bare package subpaths preserve proved internal aliases for direct lookups and exact `exports`
entries with bounded literal condition targets. Export patterns, target arrays and unclosed
symlink targets are refused. An unused conditional symlink can also cause refusal when its target
is outside the closed trace. Package metadata remains unchanged. Environment-pruned dependency
branches can contribute aliases only to already closed targets; these layout hints never add source
files or weaken required dependency checks.

The first backend supports plain environment values, shared cache access and delegated HTTP
services. A host can also provide the optional, scoped `ARKOR_OIDC.token({ audience })` facade.
Only audience options cross that broker; the Worker retains deployment identity and issuer access.
This capability does not provide arbitrary RPC or additional native bindings. Native storage bindings, Durable Objects, Cloudflare Workflows, custom cache-handler
closures and unproved native loaders are refused. The direct CLI and local Miniflare stack also
refuse artifacts they cannot execute. These errors preserve the application's runtime contract.

The dedicated Linux CI control compiles and executes a real N-API binary, creates the actual adapter
artifact, starts its Node HTTP entry, and checks that independent Worker and Edge routes remain on
Workers. A separate CI step verifies the pinned, unchanged native fixture of each supported Next.js
release, 16.4.3 to 16.4.6 and 16.5.0 to 16.5.3, from that release's own tree. It builds the fixture
with the actual adapter and invokes its emitted Node entry on loopback, including `/blog/second` with
`fallback: true`. It fails unless the build recorded that fixture as `proved`: proofs that no longer
accept it would otherwise go unseen, because the server output answers the same. The unchanged App
Router fixture `test/e2e/app-dir/turbopack-reports` is built and invoked the same way. Its pages are
prerendered, so the control adds one page rendered for each request, and checks that a route left
on Workers is refused by the Node entry. This checks the artifact and Node transport; hosted cache
and deployment integration still require operator rollout verification. No CI result is implied by
this document.
