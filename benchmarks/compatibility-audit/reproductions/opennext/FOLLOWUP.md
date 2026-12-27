# OpenNext follow-up experiments

These controls examine four specific mechanisms. [Compact observations](followup.json) keep the negative arms and setup errors. A modified seed or bundler is a diagnostic experiment only. All comparative results use unmodified packages and their unmodified output.

## Inputs and repeatability

Use Linux, Node 24.24.0, pnpm 12.9.1, a checkout of Next.js at 975316f40fa35190800c810527eeeeba42f09310 in `NEXT`, and a fresh directory outside both workspaces. Run here after installing the audited repository's dependencies. The local builds used Next 16.5.3, React/React DOM 19.3.1, @opennextjs/cloudflare 1.21.2 with its own CLI and @opennextjs/aws 4.3.1, Wrangler 4.177.0 and workerd 1.20261217.1. The scripts pin the direct versions. Inspect each generated pnpm-lock.yaml before comparing a new run. The original experiments used a local package cache. The full transitive graph can drift.

```sh
ROOT=$(mktemp -d)
python3 probe.py "$NEXT" "$ROOT" edge-app fallback metadata metadata-node
python3 probe.py "$NEXT" "$ROOT" edge-app --serve-only --variant before
python3 output.py "$NEXT" "$ROOT" non-root-project-monorepo root output nested native
python3 output.py "$NEXT" "$ROOT" non-root-project-monorepo harness
python3 fallback.py "$NEXT" "$ROOT" "$ROOT/seed-diagnostic"
python3 metadata.py "$NEXT" "$ROOT" "$ROOT/bundle-diagnostic"
python3 metadata.py "$NEXT" "$ROOT" "$ROOT/bundle-node-diagnostic" --node-only
```

These are single builds per arm unless specified. Native runs use next build and next start. OpenNext runs use its build and local preview with R2 and DO bindings in isolated directories. The HTTP checks run outside Jest, without Playwright, on loopback. They do not establish behavior on a Cloudflare account. Log files remain in the corresponding work directories. A null exit indicates a serve-only reuse of the specified output.

## Nested workspaces

All 12 historical build failures in the five ON-PATH files followed the same sequence. The test's post-build script printed a BUILD_ID from the declared output directory. OpenNext then threw ENOENT reading the root .next/server/middleware-manifest.json. The original wrapper would also have read the wrong BUILD_ID after a successful adapter transformation. These are configuration errors. The [OpenNext options](https://unpkg.com/@opennextjs/aws@4.3.1/dist/types/open-next.d.ts) include appPath, buildOutputPath and packageJsonPath, normalized by [the AWS build helper](https://unpkg.com/@opennextjs/aws@4.3.1/dist/build/helper.js).

The [monorepo fixture](https://github.com/vercel/next.js/tree/975316f40fa35190800c810527eeeeba42f09310/test/e2e/app-dir/non-root-project-monorepo) builds from the root and writes to apps/web/.next. The controls preserve its root build and add the root post-build check. Both the manifest and BUILD_ID existed only under apps/web in every arm.

| Arm                                             | Build  | Local server                                                    |
| ----------------------------------------------- | ------ | --------------------------------------------------------------- |
| Assume root output                              | exit 1 | Blocked by missing root manifest                                |
| Set buildOutputPath and matching Wrangler paths | exit 0 | Worker import failed for ./server-functions/default/handler.mjs |
| Also specify appPath and root packageJsonPath   | exit 0 | All three routes 200 with expected HTML text                    |
| Native Next                                     | exit 0 | All three routes 200 with expected HTML text                    |

The import failure is consistent with [the CLI emitting its handler re-export only for a recognized monorepo](https://github.com/opennextjs/opennextjs-cloudflare/blob/9b00e2ce96c1d02fa52b6ed7346995bd48a8f71f/packages/cloudflare/src/cli/build/bundle-server.ts#L213-L219). The output-only control corrected a duplicated Wrangler path during setup. The script now uses the base Wrangler config directly. The successful arms checked /server-relative-import, /monorepo-package-rsc and /monorepo-package-ssr, removing script elements before checking text. The local isolation arms used .ts throughout to control config discovery.

The [harness change](https://github.com/arkorlab/upwind/blob/2f4c399aa0fada75d94bb26d6e61071f6b70c798/tools/deploy-tests/src/account/opennext.ts) keeps the root build, resolves source and output separately, writes headers in the source app and reads the declared BUILD_ID. It redirects the Worker and assets together. [Preview locates nested config by recompiling a discoverable source](https://github.com/opennextjs/opennextjs-cloudflare/blob/9b00e2ce96c1d02fa52b6ed7346995bd48a8f71f/packages/cloudflare/src/cli/commands/utils/utils.ts#L92-L119). The harness provides a .ts re-export after type checking. This change is limited to local preview with a nested .next below the project and an identifiable source. It preserves account deployment settings. The harness arm exercises the actual config functions.

[CI 52060014227](https://github.com/arkorlab/upwind/actions/runs/52060014227), [artifact 17956334346](https://github.com/arkorlab/upwind/actions/runs/52060014227/artifacts/17956334346), tested this configuration against the five affected files. Run `python3 paths.py "$EVIDENCE"` to check names with occurrence numbers, digest and raw transitions. Eight previous build failures passed across four files (13 passing assertions). Eight pending cases remained pending. All four nx-handling cases were still blocked, with a different failure. [The test's build script](https://github.com/vercel/next.js/blob/975316f40fa35190800c810527eeeeba42f09310/test/e2e/app-dir/nx-handling/nx-handling.test.ts#L23) removes dist. [The CLI initializes the output before the Next build](https://github.com/opennextjs/opennextjs-cloudflare/blob/9b00e2ce96c1d02fa52b6ed7346995bd48a8f71f/packages/cloudflare/src/cli/build/build.ts#L82-L92). [The resulting error](https://github.com/arkorlab/upwind/actions/runs/52060014227/job/160974548526) is an ENOENT copying the compiled OpenNext config from dist/apps/next-nx-test/.open-next/.build.
[CI 52062085872](https://github.com/arkorlab/upwind/actions/runs/52062085872), [artifact 17956128854](https://github.com/arkorlab/upwind/actions/runs/52062085872/artifacts/17956128854), tested a [separate standalone build](https://github.com/arkorlab/upwind/blob/17267acfeb73877ad9fbe8416f14d63c8ca59eaa/tools/deploy-tests/src/account/opennext.ts) followed by the CLI's --skipNextBuild transformation. The root pnpm build still runs exactly once, retaining the application's cleanup and lifecycle. The two environment variables mirror [AWS setStandaloneBuildMode](https://unpkg.com/@opennextjs/aws@4.3.1/dist/build/buildNextApp.js). This ordering protects adapter output in the separate distribution tree. All four Nx cases passed, one invocation each, two assertions each, with a single served app. See [the retained transitions](../../results/nx.csv). These focused results are separate from both full runs. No aggregate should substitute these four passes into a different run.

## App Router runtime

The 31 files logging the default-export error in [runtime-signals.tsv](runtime-signals.tsv) all contained an Edge declaration. That co-occurrence alone cannot identify the affected cases. The route review in [cases.py](cases.py) checks declarations at the pinned commit and includes ten cases with no runtime in their title through the page, parent layout or handler they invoke. In total 72 failed cases exercise an explicitly unsupported runtime.

Two force-dynamic pages used identical JSX apart from runtime. The same OpenNext Worker returned 200 with the marker on /nodejs, 500 on /edge, then 200 with the marker again on /nodejs. Next served all three with 200 and the marker. In .next/server/app-paths-manifest.json, /nodejs/page mapped to app/nodejs/page.js and /edge/page to app-edge-has-no-entrypoint. The generated Worker had a requirePage branch for the Node page, none for the placeholder. See the [adapter's static dispatch](https://github.com/opennextjs/opennextjs-cloudflare/blob/9b00e2ce96c1d02fa52b6ed7346995bd48a8f71f/packages/cloudflare/src/cli/build/patches/plugins/dynamic-requires.ts#L103-L162) and [Next's load and default-export handling](https://github.com/vercel/next.js/blob/975316f40fa35190800c810527eeeeba42f09310/packages/next/src/server/load-components.ts#L179-L180). In this first isolation experiment the local preview stopped before the complete stack flushed. A second preview using the same unmodified Worker reproduced all three responses and captured the exception. The stack names interopDefault, loadComponentsImpl and NextNodeServer.findPageComponentsImpl. The later metadata diagnostic also retained the same default-export error on an Edge route. We use the direct response and generated code to establish the runtime distinction, without inferring that every 500 in a mixed app shares that cause.

## Pages Router fallback

[The crawler case](https://github.com/vercel/next.js/blob/975316f40fa35190800c810527eeeeba42f09310/test/e2e/prerender-crawler.test.ts) supplies the app and user agents verbatim. Each server received one prebuilt route followed by alternating Chrome and Googlebot requests, five unique fresh slugs per user agent. All observations are retained.

| Request             | Native Next        | OpenNext          | Diagnostic seed correction |
| ------------------- | ------------------ | ----------------- | -------------------------- |
| /blog/first         | 200 with slug      | 200 with slug     | 200 with slug              |
| Chrome, new slug    | 5/5 200 Loading... | 5/5 500           | 5/5 200 Loading...         |
| Googlebot, new slug | 5/5 200 with slug  | 5/5 200 with slug | 5/5 200 with slug          |

Next's [Pages cache reader](https://github.com/vercel/next.js/blob/975316f40fa35190800c810527eeeeba42f09310/packages/next/src/server/lib/incremental-cache/file-system-cache.ts#L355-L379) initializes empty page data for fallback shells. The local build had [slug].html and [slug].meta, no [slug].json. The metadata identifies owner PAGES and isFallback true. [AWS createAssets.js line 163](https://unpkg.com/@opennextjs/aws@4.3.1/dist/build/createAssets.js) selected type app for HTML without JSON. [Its cache reader](https://unpkg.com/@opennextjs/aws@4.3.1/dist/adapters/cache.js) returned APP_PAGE, which [Next's Pages handler rejects](https://github.com/vercel/next.js/blob/975316f40fa35190800c810527eeeeba42f09310/packages/next/src/server/route-modules/pages/pages-handler.ts#L749-L754). The preview logged the same non-pages invariant as the CI run. In a separate copy, [fallback.py](fallback.py) changed only the matching cache seed to type page with empty JSON. It retained the Worker, reran population against fresh local state and restored the response while preserving both controls. This implicates the packaged AWS cache conversion used by the Cloudflare adapter. See also [upstream issue 1334](https://github.com/opennextjs/opennextjs-aws/issues/1334) and [PR 1336](https://github.com/opennextjs/opennextjs-aws/pull/1336), both open as of 2026-12-27. The issue reported earlier releases. The local control used 1.21.2, still the latest published Cloudflare adapter when checked.

[pages.py](pages.py) requires a reviewed test name, a route declaring fallback true, a matching direct GET 500 and the same invariant within the failed suite. The historical 14 failed cases across seven files map to one cause. Only the crawler app received the diagnostic correction. The other cases may encounter further differences once their initial document loads. The evidence does not cover blocking fallback, client-only navigation or every preview-mode interaction.

One historical pass illustrates why even a raw pass needs context. Shard 61 logged GET /first 500 and GET /second 500. The [skeleton assertion](https://github.com/vercel/next.js/blob/975316f40fa35190800c810527eeeeba42f09310/test/e2e/fallback-route-params/fallback-route-params.test.ts#L9-L14) checked only that **NEXT_DATA**.query was empty. The hydration check failed. The raw skeleton pass remains unchanged. It cannot demonstrate a working page.

## Metadata generation

The [metadata fixture](https://github.com/vercel/next.js/tree/975316f40fa35190800c810527eeeeba42f09310/test/e2e/app-dir/metadata-dynamic-routes) includes Node and Edge routes and pins @vercel/og 1.0.1. The first independent installs omitted NEXT_PRIVATE_LOCAL_DEV=1. Both arms failed in the fixture's Jest driver with TS2307 for e2e-utils. [Next deploy mode](https://github.com/vercel/next.js/blob/975316f40fa35190800c810527eeeeba42f09310/test/lib/next-modes/next-deploy.ts#L132-L137) sets this variable for directory fixtures. With it restored in both arms, using the same existing workspaces, Next built and returned five HTTP 200 responses. OpenNext reached adapter bundling and failed to resolve both react-server-dom-webpack/client and react-server-dom-webpack/server.node as in the original CI log.

[Next's ImageResponse](https://github.com/vercel/next.js/blob/975316f40fa35190800c810527eeeeba42f09310/packages/next/src/server/og/image-response.ts#L13-L34) gates [a module containing React Flight dependencies](https://github.com/vercel/next.js/blob/975316f40fa35190800c810527eeeeba42f09310/packages/next/src/server/og/cache-image-response.ts#L1-L14) on a Node runtime and process.env.__NEXT_CACHE_COMPONENTS. The [OpenNext server bundler](https://github.com/opennextjs/opennextjs-cloudflare/blob/9b00e2ce96c1d02fa52b6ed7346995bd48a8f71f/packages/cloudflare/src/cli/build/bundle-server.ts#L182-L202) defines NEXT_RUNTIME as nodejs and omits that second constant. The resolved application config in .next/required-server-files.json already sets cacheComponents to false. Defining its existing value lets esbuild remove the unreachable require.

[metadata.py](metadata.py) copies the same .next output into separate working trees and uses the release CLI with --skipNextBuild. The unchanged control reproduced both errors. A first attempt at a Node module hook failed to activate due to file URL encoding, so the second unchanged build also failed. The current script verifies hook activation. The diagnostic adds just the existing config value to the bundle's define block in memory. No package files change. This build succeeded. /robots.txt, /sitemap.xml, /opengraph-image and /twitter-image all returned 200. Both images were PNGs with the same byte counts as native. /twitter-image2, an explicit Edge route, returned 500 with the undefined default-export error. This is insufficient to establish successful deployment of the original mixed-runtime app or any of its 21 blocked assertions.

### Separate Node-only control

A fresh app used exactly four unmodified files from the same fixture's app directory, layout.tsx, page.tsx, opengraph-image.tsx and twitter-image.tsx. None declares Edge. This minimal app was used only to isolate the build issue. No routes were removed from any app used in a scored comparison.

| Probe            | Native Next            | OpenNext | Unmodified adapter rerun on existing .next | In-memory define on same .next |
| ---------------- | ---------------------- | -------- | ------------------------------------------ | ------------------------------ |
| Build            | exit 0                 | exit 1   | exit 1                                     | exit 0                         |
| /                | 200                    | blocked  | blocked                                    | 200                            |
| /opengraph-image | 200, PNG, 16,992 bytes | blocked  | blocked                                    | 200, PNG, 16,992 bytes         |
| /twitter-image   | 200, PNG, 20,845 bytes | blocked  | blocked                                    | 200, PNG, 20,845 bytes         |

The two errors in both unmodified builds reference next/dist/server/og/cache-image-response.js and next/dist/server/app-render/react-server.node.js, matching the original suite. The Node-only control isolates the bundling failure from Edge support. It does not test applications using Cache Components, pixel identity, all metadata formats or production Workers.

[diagnostics.py](diagnostics.py) requires the exact suite, Next and OpenNext versions, both esbuild source locations with their corresponding missing packages, and a two-error build report before assigning code 12. Every historical failed case in this file includes those diagnostics. **The 21 cases remain blocked by build. Identifying one independent adapter bundling problem gives no evidence of a passing assertion.** A modified bundle cannot supply a comparative result.
