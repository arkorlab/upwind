# vinext 1.4.9: minimal reproductions

Small applications for the main causes behind vinext's failed cases in Next.js 16.5.3's deployment tests, and one for a
mistake of our own harness. Each is built from a copy in a temporary directory with the versions of
`tools/deploy-tests/adapters/vinext/package.json`, served on this machine and asked with `curl`. Nothing is deployed.

```sh
# Node.js 24 and pnpm 12
./run.sh <application> <setup>
PROJECT=apps/web ./run.sh workspace cloudflare
```

| Setup                    | What it is                                                                                                                               |
| ------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------- |
| `cloudflare`             | The setup of `tools/deploy-tests`: `vinext init --platform=cloudflare --cdn-cache=data-cache --data-cache=kv`, `vite preview` on workerd |
| `cloudflare-prerender`   | The same with `--prerender`                                                                                                              |
| `response-store`         | Workers Response Store, the cache vinext's documentation recommends                                                                      |
| `node`, `node-prerender` | `vinext init --platform=node`, `vinext start` on Node.js; the second is the setup of vinext's own run of the suite                       |
| `next`                   | `next build` and `next start`: what the application is expected to do                                                                    |

| Application          | What it is for                                                                                                                                                                                                                                        |
| -------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `next-cache-exports` | `navigation` and `prefetch` of `next/cache` (Next.js 16.4.0), which vinext 1.4.9 does not export                                                                                                                                                      |
| `behaviour`          | One request per cause: `fetch` with `force-cache`, a project file read with `fs`, the status of `notFound()` inside `<Suspense>`, metadata options, the type of an optimized PNG, a missing file below `/_next/static`, and preview mode, which works |
| `top-level-await`    | A timer awaited at the top of `proxy.ts`                                                                                                                                                                                                              |
| `workspace`          | An application in `apps/web`, built at the workspace root as our harness did, or in its package                                                                                                                                                       |
| `focus`              | Where the focus is after a click on a link of the layout: Next.js leaves it on the link. Needs Playwright and its Chromium                                                                                                                            |

## What has been run

Only these, on 27 December 2026 with Node.js 24.24.0. The other combinations are ready to run and have no result yet.

| Command                                  | Result                                                                                                                                                                                                                                                                                                        |
| ---------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `./run.sh next-cache-exports cloudflare` | The build stops: `"navigation" is not exported by .../vinext/dist/shims/cache.js`, and the same for `prefetch`                                                                                                                                                                                                |
| `./run.sh behaviour cloudflare`          | `/force-cache` 500 (`Unsupported cache mode: force-cache`), `/file` 500 (`no such file or directory, readAll '/bundle/message.txt'`), `/status/plain` 404, `/status/suspense` 200, one joined `google-site-verification` tag and no `determiner`, the PNG as `image/jpeg`, preview mode answers with its data |
| `./run.sh focus cloudflare`              | 5 of 5: the focus is on the `<textarea>` of the new page within some 10 ms. A test that looks at once still sees the link, which is how the published run passed one of these cases                                                                                                                           |
| `./run.sh focus next`                    | 5 of 5: the focus stays on the link                                                                                                                                                                                                                                                                           |

The same causes were also measured with Next.js's own suites, on the harness and on copies of it with one setting changed;
those counts are in the audit's results.

vinext's `main` has fixed several of these since 1.4.9; the groups of the audit name the commits.

`cache-components/` was written by another part of the audit and has its own instructions.
