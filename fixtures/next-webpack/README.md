# `fixtures/next-webpack`

A `next build --webpack` of the App Router and the Pages Router, with Cache Components on. It is
the build that reaches the `webpack-runtime` patch on every Next.js `tools/next-matrix` is given:
Webpack's Node.js runtime loads a lazy chunk by a file name it computes, which a Function cannot
follow, and Turbopack writes no such runtime.

The matrix starts the app Function in Miniflare and requests each path below as one
visitor and then as another. The first visitor's page waits on a `fetch` the runner intercepts, and
the runner reads the whole of the built shell off the response before it lets that `fetch` return.

| Path              | What it is for                                                                          |
| ----------------- | --------------------------------------------------------------------------------------- |
| `/`               | a prerendered shell resumed per request: the visitor's own header, inside `<Suspense>`  |
| `/api/lazy`       | a Route Handler that `import()`s `lib/greet.js`, so a chunk loaded on the first request |
| `/api/lazy-pages` | the same from a Pages Router API route, whose Webpack runtime is a file of its own      |
| `/ssr`            | a Pages Router page with `getServerSideProps`                                           |
| `/api/og`         | an image from `next/og`, asked for once: what the `vercel-og-webpack` patch is for      |

`next.config.mjs` names the server's lazy chunks `lazy/[name].js`, so the chunk the patch's table
has to name is in a directory of its own.

Webpack writes the `import()` of `next/og`'s Node.js build into the image route's own file, where
Turbopack writes a chunk for it, and traces one of the library's two WebAssembly modules, where
Turbopack traces both. The route is here so that a build has both to get right, and the answer has
to be a PNG.

```bash
pnpm --filter @stayingupwind/adapter build
pnpm check:matrix --fixture next-webpack --versions latest
```
