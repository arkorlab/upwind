# `fixtures/next-rust-routes`

Route Handlers written in Rust (`route.rs`), which the adapter compiles to WebAssembly and hands
Next.js as JavaScript, under a `basePath` and beside one written in JavaScript. Three of
`tools/next-matrix`'s proofs are built from it:

| `--fixture`                | How it is built                                                                                                                                                  |
| -------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `next-rust-routes`         | with `adapter.mjs`, a host that can split an application: the four Rust routes in one Function of their own, and none of their WebAssembly in the JavaScript one |
| `next-rust-routes-webpack` | the same, with `next build --webpack`                                                                                                                            |
| `next-rust-routes-single`  | with the adapter's defaults: everything in one Function                                                                                                          |

| Path                      | What it is for                                                                                                  |
| ------------------------- | --------------------------------------------------------------------------------------------------------------- |
| `/api/plain`              | the implicit `HEAD` and `OPTIONS`, and a method it does not have                                                |
| `/api/items/[id]`         | the other methods, a binary body, and two requests in flight at once; `/alias/:id` is a rewrite to it           |
| `/api/files/[[...parts]]` | an optional catch-all                                                                                           |
| `/api/stream`             | a body sent as it is made, and a client that leaves in the middle of it; a crate with a `Cargo.toml` of its own |
| `/api/js`                 | the JavaScript handler                                                                                          |

Each bundle is served by the local stack. The two split builds are also run under `next dev`: the
server starts with no Rust route, has all four added while it runs, and has one of them edited.

The proofs need Rust with the `wasm32-unknown-unknown` target and `wasm-bindgen` 0.2.130 on `PATH`,
and are held to the Next.js releases their entries in `tools/next-matrix/src/coverage.ts` name.

```bash
pnpm --filter @stayingupwind/adapter build
pnpm check:matrix --fixture next-rust-routes --versions 16.5.3
```
