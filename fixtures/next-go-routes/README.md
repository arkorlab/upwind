# `fixtures/next-go-routes`

Go Route Handlers (`route.go`, `experimental.goRoutes`) under a `basePath`, beside one written in
JavaScript. Two of `tools/next-matrix`'s proofs are built from it:

| `--fixture`             | How it is built                                                                                                                                        | What answers the requests                                                       |
| ----------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------- |
| `next-go-routes`        | with `adapter.mjs`, a host that can split an application: every Go route in one Function of its own, and none of its WebAssembly in the JavaScript one | the local stack, which has to send each request to the Function its route is in |
| `next-go-routes-single` | with the adapter's defaults: everything in one Function                                                                                                | that Function, in Miniflare                                                     |

Both make the same requests of `next start` first, over a build with no adapter
(`UPWIND_GO_ORACLE=1`, in `.next-oracle`), so that what the Function has to answer is what Next.js's
native executables answer.

| Path                                                  | What it is for                                                                                                     |
| ----------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------ |
| `/api/plain`                                          | the implicit `HEAD` and `OPTIONS`, a method it does not have, and a file it embeds from a directory named `vendor` |
| `/api/items/[id]`                                     | every method, bodies, cookies and header bytes; `/alias/:id` is a rewrite to it, through `proxy.js`                |
| `/api/files/[...parts]`, `/api/optional/[[...parts]]` | catch-all parameters, encoded slashes included                                                                     |
| `/api/upload/[id]`                                    | multipart bodies                                                                                                   |
| `/api/stream`                                         | a body flushed as it is written, and a client that leaves in the middle of it                                      |
| `/api/encoded`                                        | a body the handler compressed itself, which has to be decoded once                                                 |
| `/api/js`                                             | the JavaScript handler                                                                                             |

The proofs need Go 1.24 or later on `PATH`, and are held to the Next.js releases their entries in
`tools/next-matrix/src/coverage.ts` name.

```bash
pnpm --filter @stayingupwind/adapter build
pnpm check:matrix --fixture next-go-routes --versions 16.5.3
pnpm check:matrix --fixture next-go-routes-single --versions 16.5.3
```
