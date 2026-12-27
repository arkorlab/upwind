# `fixtures/next-go-proxy`

A Proxy written in Go, which Next.js 16.5 builds from `proxy.go` under `experimental.goRoutes` and
the adapter compiles again to WebAssembly. Two of `tools/next-matrix`'s proofs are built from it,
which differ in what the matchers ask:

| `--fixture`          | The Proxy                                                                       | Where its WebAssembly has to be                                   |
| -------------------- | ------------------------------------------------------------------------------- | ----------------------------------------------------------------- |
| `next-go-proxy`      | `proxy.go`: a header condition on one matcher and a cookie condition on another | a Function of its own (`functions.goProxy`), not the middleware's |
| `next-go-proxy-path` | `proxy-path.go.fixture`, copied over `proxy.go`: one matcher, on a path alone   | the middleware Function, with no `functions.goProxy`              |

| File                      | What it is for                                                                                                                           |
| ------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------- |
| `actions.go`              | what both do with a request: answer it, redirect it, answer `300`, rewrite it after reading its body, or let it through with two cookies |
| `app/[...parts]/route.js` | the JavaScript handler a request goes on to, which answers with what reached it                                                          |
| `app/go/route.go`         | a Go Route Handler that no matcher selects                                                                                               |
| `adapter.mjs`             | the adapter under test, which also records where Next.js's native executable is, for the runner to ask the same `300` of                 |

The runner makes the same requests of `next start`, over a build with no adapter
(`UPWIND_GO_ORACLE=1`, in `.next-oracle`), and of the local stack, over the bundle.

The proofs need Go 1.24 or later on `PATH`, and each is held to the Next.js releases its entry in
`tools/next-matrix/src/coverage.ts` names.

```bash
pnpm --filter @stayingupwind/adapter build
pnpm check:matrix --fixture next-go-proxy --versions 16.5.3
pnpm check:matrix --fixture next-go-proxy-path --versions 16.5.3
```
