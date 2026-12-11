---
title: Go Route Handlers
sidebar: Go Route Handlers
description: Serve Next.js's experimental `route.go` Route Handlers from a Worker — the adapter recompiles them for `js/wasm` and runs each request in a Go program of its own.
status: next-release
---

Next.js 16.5 can run a Route Handler written in Go: a `route.go` beside your pages, with Go's own `net/http` request and response. Next.js runs it as a native executable, which a Worker cannot run. The adapter therefore compiles the same Go packages a second time, for `GOOS=js GOARCH=wasm`, and the deployment runs that WebAssembly in a Worker. This page is for anyone with Go code — a library, an encoder, an algorithm — they want behind a URL of their Next.js app on Cloudflare, and covers what Upwind adds to [Next.js's own `route.go` reference](https://github.com/vercel/next.js/blob/v16.5.0/docs/01-app/03-api-reference/03-file-conventions/route-go.mdx).

:::caution[Experimental, and not in the 0.4.0 release]
Go Route Handlers are experimental twice over: `experimental.goRoutes` is an experiment of Next.js's, and Upwind's support for it is experimental too. Both may change in a minor release. The support is on `main` and ships with the next Upwind release; the 0.4.0 adapter has no Go support. [Try it before the release](#try-it-before-the-release) says how to use it today.
:::

## How it works

| When                           | What runs your Go                                                                                                                                                                                                                                                            |
| ------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `upwind dev` / `next dev`      | **Next.js, natively.** It compiles each route for your machine and runs it as a local process. Upwind takes no part.                                                                                                                                                         |
| `upwind build` / `next build`  | **Next.js** compiles the native executable, and names each Go route in the Adapter API with `runtime: 'go'`. **The adapter** then compiles every Go route into one `routes.wasm`, for `js/wasm`, and writes a small JavaScript entry per route that hands the request to it. |
| A deployment, `upwind preview` | **A Worker.** The route's entry starts a fresh Go program from the precompiled module for each request, gives it the request through `net/http`, and streams back what the handler writes.                                                                                   |

After `proxy.ts` and rewrites, the selected handler receives the destination URL and the request body through `net/http`, and can use `http.Flusher` to start a response while it goes on writing. Each request has its own Go execution state.

## Before you begin

- **Upwind from `main`**, with the Workers target (the default). The `node` target refuses a Go route: `Go Route Handlers require the cloudflare target`.
- **Next.js 16.5.1** (also tested with 16.5.0 and 16.5.0-rc.5), building with **Turbopack**. Next.js does not support Go routes under Webpack.
- **`experimental.goRoutes: true`** in `next.config`.
- **Go 1.24 or later** on `PATH`, or its executable named in `TURBOPACK_GO`. Next.js needs it for `next dev` and `next build`, and the adapter uses the same one. The standard toolchain's `js/wasm` port is used; TinyGo is not.
- **Dependencies downloaded before the build.** The adapter compiles with the module proxy off and nothing downloaded (see [What the build sets](#what-the-build-sets)), so run `go mod download` first — locally, and as a CI step before the build.
- **A `go.mod` only when you need one**: to import another module, or one of Next.js's Go SDK packages such as `nextjs.org/go/proxy` (`go 1.21` or newer in it). Next.js 16.5.0 and earlier name the SDK `next/go`. A route with no `go.mod` in its directory or any directory above it, up to the Turbopack root, is compiled in a module of its own at the language version of the installed toolchain.

:::prompt{title="Add a Go Route Handler" description="Paste into a coding agent at the root of a Next.js 16.5 app that uses Upwind."}
Add a Go Route Handler to this Next.js app, served by Upwind on Workers.

1. Check the prerequisites and stop with what is missing if any fails: the file `src/go-route-modules.ts` exists in the adapter this app builds with — `node_modules/@stayingupwind/adapter/`, or the Upwind checkout that `adapterPath` in `next.config` (or `NEXT_ADAPTER_PATH`) points into (otherwise the adapter is 0.4.0 or older, which has no Go support, and has to come from a build of Upwind's `main` branch); `node -p "require('next/package.json').version"` prints `16.5.1`, `16.5.0` or `16.5.0-rc.5`; `go version` prints Go 1.24 or later; the build does not use `--webpack`.
2. In `next.config`, add `goRoutes: true` inside `experimental`, keeping every other setting (an existing `adapterPath` especially).
3. Create `app/api/hello/[name]/route.go` — under `src/app` instead if the project has `src/app` and no `app` directory — with exactly:

   ```go
   package hello

   import (
   	"fmt"
   	"net/http"
   )

   func GET(w http.ResponseWriter, r *http.Request) {
   	w.Header().Set("Content-Type", "text/plain; charset=utf-8")
   	fmt.Fprintf(w, "Hello, %s!", r.PathValue("name"))
   }
   ```

   Make sure the directory holds no other `route.*` or `page.*` file.

4. Start the project's dev script in the background, wait until the server answers, request `/api/hello/Ada` (after the `basePath`, if one is set) and confirm the body is `Hello, Ada!`. Stop the dev server.
5. If the project has a `go.mod`, run `go mod download` next to it. Run the project's build script and confirm that `.arkor/bundle.json` has an entrypoint whose `pathname` ends in `/api/hello/[name]` and that carries `"runtime": "go"`.

Do not change any other route or page, and do not add a `go.mod` unless the build asks for one. Report what you changed, the Next.js and Go versions, and any build output that mentions Go.
:::

## Write a handler

:::steps
1. Turn the experiment on

   ```ts title="next.config.ts" {4}
   import type { NextConfig } from 'next';

   const config: NextConfig = {
     experimental: { goRoutes: true },
   };

   export default config;
   ```

   Keep `adapterPath` and anything else your configuration already has.

2. Create the route

   ```go title="app/api/hello/[name]/route.go"
   package hello

   import (
   	"fmt"
   	"net/http"
   )

   func GET(w http.ResponseWriter, r *http.Request) {
   	w.Header().Set("Content-Type", "text/plain; charset=utf-8")
   	fmt.Fprintf(w, "Hello, %s!", r.PathValue("name"))
   }
   ```

3. Run it

   ::pm{type="run" script="dev"}

   ```console
   $ curl http://localhost:3000/api/hello/Ada
   Hello, Ada!
   ```

   This is Next.js's native Go. The Worker build is only exercised by a build.

4. Download dependencies and build

   ```sh
   go mod download   # where there is a go.mod
   ```

   ::pm{type="run" script="build"}

   The bundle's entrypoint for the route carries `"runtime": "go"`, and the Function that holds it carries `routes.wasm`.

5. Try the Worker build

   ::pm{type="exec" cmd="upwind preview"}

   [`upwind preview`](/docs/deploy/preview) serves `.arkor/` the way it is deployed, so this is where Go runs as WebAssembly — and where [the differences from a Go server](#where-a-worker-differs-from-a-go-server) show.
:::

## File conventions

| Rule                                                                                                                                                 | What happens otherwise                                                                                           |
| ---------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------- |
| The handler file is `route.go` in a route segment under `app/`, or under `src/app/` when there is no `app/`. Route groups and dynamic segments work. | —                                                                                                                |
| The directory is an ordinary Go package, not `package main`, and every Go file Go selects in it uses the same package name.                          | `expected route.go in a non-main package buildable for js/wasm`; two package names: Go's `found packages … in …` |
| Method functions are declared in `route.go` itself. Siblings can hold helpers; a method declared only in a sibling is not a handler.                 | The method answers `405`.                                                                                        |
| No assembly (`.s`) files beside `route.go`. Keep assembly and its headers in an imported package.                                                    | `assembly beside route.go is unsupported (…); move the assembly and its headers to an imported Go package`       |
| No file named `zz_next_route_*.go`: the name is reserved for generated code.                                                                         | `reserved Go route filename "…"`                                                                                 |
| Every source file is a regular file, not a symlink.                                                                                                  | `Go route source must be a regular file: …`                                                                      |
| Every Go route belongs to the same Go module, or none has a `go.mod`.                                                                                | `all Go routes must share a Go module, or all omit go.mod`                                                       |
| Every route directory is inside the Turbopack root: `turbopack.root`, or else `outputFileTracingRoot`.                                               | `Go route directory … is outside Turbopack root …`                                                               |
| A Go route does not share its URL with another Route Handler or page, and a `route.go` does not sit beside a `route.rs`.                             | Next.js, or the adapter, refuses the build.                                                                      |

Go's own file selection applies: build constraints and `_test.go` files are honoured, and a file Go excludes may use any package name. Files read at run time are not carried — use `//go:embed` for anything the handler ships with. Embedded patterns follow Go's rules: `all:` includes files starting with `.` or `_`, and VCS directories and nested modules are skipped.

## The handler API

The API is Next.js's, and [its reference](https://github.com/vercel/next.js/blob/v16.5.1/docs/01-app/03-api-reference/03-file-conventions/route-go.mdx) has examples for cookies, headers, redirects, query parameters, streaming, bodies, forms, CORS and webhooks. What follows is what holds on a Worker.

### Methods

Declare top-level functions named `GET`, `HEAD`, `POST`, `PUT`, `PATCH`, `DELETE` or `OPTIONS` in `route.go`, each `func(w http.ResponseWriter, r *http.Request)`.

| Request                              | Answer                                                                                                                                                            |
| ------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| A method with a function             | That function.                                                                                                                                                    |
| `HEAD` with no `HEAD` function       | `GET`, with `r.Method == "HEAD"` and the body dropped. `405` without a `GET`.                                                                                     |
| `OPTIONS` with no `OPTIONS` function | `204`, with `Allow` listing the methods alphabetically, `OPTIONS` and the `HEAD` fallback included: `GET, HEAD, OPTIONS, POST` for a route with `GET` and `POST`. |
| Any other method                     | `405`, no body.                                                                                                                                                   |

Go Route Handlers always run dynamically: JavaScript route segment configuration, ISR and `generateStaticParams` do not apply. Next.js reads a package-level `MaxDuration` in `route.go`; no Upwind package uses it, so on a Worker the route runs under the platform's own limits.

### Parameters

`r.PathValue(name)` is a decoded dynamic parameter, catch-all segments joined with `/`. `ParamValues(r, name)`, which Next.js generates in the route's package, keeps catch-all segments apart:

| Route                           | URL             | `r.PathValue("slug")` | `ParamValues(r, "slug")` |
| ------------------------------- | --------------- | --------------------- | ------------------------ |
| `app/items/[slug]/route.go`     | `/items/a`      | `"a"`                 | `[]string{"a"}`          |
| `app/blog/[...slug]/route.go`   | `/blog/a/b`     | `"a/b"`               | `[]string{"a", "b"}`     |
| `app/blog/[...slug]/route.go`   | `/blog/a%2Fb/c` | `"a/b/c"`             | `[]string{"a/b", "c"}`   |
| `app/blog/[[...slug]]/route.go` | `/blog`         | `""`                  | `nil`                    |

In a dynamic route, a path with an empty segment (`/blog/a//b`) is a `404`, and one whose segments are not valid percent-encoding or do not decode to valid UTF-8 is answered `400 Invalid route parameters`, before your function runs.

### The request

| Field                       | On a Worker                                                                                                                                                                        |
| --------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `r.URL`, `r.RequestURI`     | The destination after `proxy.ts` and rewrites, in origin form, with the query and the `basePath`: `/alias?sort=asc` rewritten to `/users/123` reaches Go as `/users/123?sort=asc`. |
| `r.Host`                    | The `Host` the request carries. `r.Header` has no `Host`, as in a Go server.                                                                                                       |
| `r.Header`                  | The request's headers, without `x-matched-path` and any `x-next-internal-*`. Repeated fields may arrive combined (below).                                                          |
| `r.Body`, `r.ContentLength` | The streamed body, read as you read it. `ContentLength` is the `Content-Length` header, or `-1` for a body without one.                                                            |
| `r.Context()`               | Cancelled when the client disconnects or the request ends.                                                                                                                         |
| `r.RemoteAddr`              | Empty: a Worker has no socket. The client's address is in the headers the platform adds.                                                                                           |

### The response

- Set headers before `WriteHeader` or the first `Write`. A status without `WriteHeader` is `200`, as in Go.
- **Status codes are 100–599.** A `1xx` status is ignored (a Fetch response can only express the final one). A status outside the range panics: `HTTP response status outside the Worker range of 100–599`.
- **`Content-Type`** is sniffed from the first bytes with `http.DetectContentType` when you set none and set no `Content-Encoding`.
- **No body** for `HEAD`, `204`, `205` and `304`. Writing one to a `204` or `304` returns `http.ErrBodyNotAllowed`.
- **Streaming.** `w.(http.Flusher).Flush()` sends the headers at once, and every `Write` after it goes out as written, at the pace the client reads.
- **Compression.** A body you encoded yourself, with `Content-Encoding` set, is sent as it is.
- **Header values are UTF-8.** Invalid UTF-8 in a response header panics before anything is sent: `Go response header contains invalid UTF-8`.
- A handler that returns without writing sends `200` with an empty body.

### Outbound requests, environment, logs

- **`net/http`'s client** works: Go's `js/wasm` transport makes each request with the Worker's `fetch`. Redirects are handed back to Go, so `CheckRedirect` and Go's rules for dropping sensitive headers on a cross-origin hop apply. Every outbound request is cancelled when the incoming request ends.
- **`os.Getenv`** reads the Function's `process.env`: the variables and secrets the deployment gives it. `next.config`'s `env` inlining does not reach Go.
- **Standard output and standard error** go to the Worker's console, where `upwind preview` and the platform's logs show them.

## Where a Worker differs from a Go server

| Topic                       | On a Worker                                                                                                                                                                                                                                                                                                                                                                                                                     |
| --------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **State**                   | Each request runs a new instance of the Go program from the same compiled module. Package-level variables and `init` functions run again for every request, and nothing stays in memory between requests — unlike `next start`, where one process serves every Go route. Keep state in a store.                                                                                                                                 |
| **Work after the response** | Ends with the request. The program exits when the handler returns; goroutines still running stop with it, and their outbound requests are cancelled.                                                                                                                                                                                                                                                                            |
| **Files**                   | Only `/tmp` exists, and it is private to the request and kept in memory. Any other path fails with `Temporary files must be under /tmp`. Ship files with `go:embed`.                                                                                                                                                                                                                                                            |
| **Uploads**                 | `ParseMultipartForm` can spill a large upload to `/tmp` files, which count toward the Worker's memory. Use `r.MultipartReader()` to stream large uploads instead.                                                                                                                                                                                                                                                               |
| **Repeated headers**        | Workers can combine repeated request header fields into one comma-separated value, so `r.Header.Values` may return one element where a Go server returns several.                                                                                                                                                                                                                                                               |
| **Header encoding**         | Header values are UTF-8: workerd replaces invalid incoming byte sequences with U+FFFD, and invalid UTF-8 in a response header fails before the headers are sent.                                                                                                                                                                                                                                                                |
| **Addresses**               | No listening socket: `r.RemoteAddr` is empty and the request context has no local TCP address.                                                                                                                                                                                                                                                                                                                                  |
| **Startup size**            | Go's Wasm launcher reserves 8 KiB for arguments and the environment. The layout takes 32 bytes of fixed overhead, plus, for each environment entry, an 8-byte pointer and its NUL-terminated `name=value` string rounded up to 8 bytes. At 8,192 bytes or more every request fails before Go starts: `Go Route Handler environment exceeds the 8 KiB js/wasm startup limit`. Every variable and secret the Function has counts. |
| **Panics**                  | A panic ends the program for that request. Before headers are sent, the request fails; after, the response body is cut off.                                                                                                                                                                                                                                                                                                     |
| **Unsupported**             | WebSocket upgrades and HTTP trailers, as in Next.js.                                                                                                                                                                                                                                                                                                                                                                            |

## How it is built

The adapter runs a small Go program of its own (`go run build.go proxy.go plan.json`, from [`packages/adapter/src/go-routes`](https://github.com/arkorlab/upwind/blob/main/packages/adapter/src/go-routes/build.go)) with the same Go installation. It maps your route packages into a virtual module with `-overlay` — your module is never written to — adds Next.js's method dispatch and Upwind's bridge, and builds:

```sh
GOOS=js GOARCH=wasm CGO_ENABLED=0 go build -mod=readonly -buildvcs=false -trimpath \
  -ldflags="-s -w" -overlay overlay.json -o routes.wasm ./_upwind_go_entry
```

Every Go route of the app is in that one `routes.wasm`. Each route has a JavaScript entry that imports it and names its route, so a request can only ever reach the handler its route selected. A compile error in any Go route fails the whole build. The `wasm_exec.js` launcher comes from the same toolchain (`$GOROOT/lib/wasm`).

### What the build sets

The compile runs with a fixed environment, so that a build machine's Go settings cannot change what is built:

| Variable                 | Value   | Consequence                                                                           |
| ------------------------ | ------- | ------------------------------------------------------------------------------------- |
| `GOPROXY`                | `off`   | Nothing is downloaded. Run `go mod download` before the build.                        |
| `GOSUMDB`                | `off`   | Checksums come from your `go.sum`, which the build does not modify (`-mod=readonly`). |
| `GOPRIVATE`, `GONOPROXY` | empty   | No direct lookup of private modules either.                                           |
| `GOFLAGS`                | empty   | Your `GOFLAGS` (`-mod=vendor`, say) is ignored. Vendoring is not supported.           |
| `GOENV`                  | `off`   | Settings saved with `go env -w` are ignored.                                          |
| `GOWORK`                 | `off`   | A `go.work` is ignored. Go workspaces are not supported.                              |
| `GOTOOLCHAIN`            | `local` | The installed Go is used as it is; a `toolchain` line in `go.mod` downloads nothing.  |
| `GO111MODULE`            | `on`    |                                                                                       |
| `CGO_ENABLED`            | `0`     | Every dependency has to build without cgo.                                            |

`TURBOPACK_GO` chooses the `go` executable, as it does for Next.js; a relative path (one with a `/`) is resolved against the project directory, and a bare command name is looked up on `PATH`.

As in Next.js, Go workspaces, vendoring, versioned module replacements, directory replacements outside the Turbopack root and symlinked sources are not supported. A directory replacement inside the root, such as the `nextjs.org/go` one, is.

### In the bundle

- Each Go route is an entrypoint with `"runtime": "go"`; its Function carries `routes.wasm` as a WebAssembly module, the only Go state its requests share.
- `upwind build` builds for a host that routes each request to the Function that holds its route. There, a mixed app keeps its Go module in an app Function of its own (`app-2`, say), so that JavaScript routes can start without it. An app with no JavaScript routes of its own keeps Go in the first Function. Setting `functions.split` to `false` in the project's configuration file keeps every route in one Worker — see [Large apps](/docs/develop/large-apps). A bundle built under a plain `next build`, with the adapter's defaults, keeps them together too.
- Functions that run Go get the `enable_request_signal` compatibility flag, so a client's disconnect reaches `r.Context()`.
- A Function is at most 64 MiB, uncompressed. The build already strips symbols (`-s -w`); keep dependencies in check.

## With a Go Proxy

An app with both Go features compiles them into two modules: `routes.wasm` for the routes and `proxy.wasm` for the [Go Proxy](/docs/develop/go-proxy). The Proxy's header and cookie conditions then guard the routes too, so that skipping the Proxy cannot expose a different reading of the request to Go's `Header.Get` or `Cookie`. A Go route answers `400` — `Bad Request` from its JavaScript entry, or `Go proxy conditions require unambiguous request headers` from Go — when a header the Proxy's matchers test has a comma in its value, is a hop-by-hop header or one the `Connection` header names, or starts with `x-next-internal-`, or when the matchers test a cookie and the `Cookie` header has a comma or that cookie appears twice. That holds even for a request the Proxy itself was skipped for. [Go Proxy on Workers](/docs/develop/go-proxy#conditions-on-a-worker) has the details.

## Troubleshooting

| Symptom                                                                    | Cause and fix                                                                                                                                            |
| -------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `Go Route Handlers require the cloudflare target`                          | The build uses the `node` target. Go routes run on Workers only.                                                                                         |
| A `missing go.sum entry`, `cannot find module` or a network error at build | A dependency is not in the module cache. Run `go mod download` before the build, with the same Go.                                                       |
| `reading Go module at …`                                                   | `go list` could not read the module, often a `go.mod` that needs a newer Go than the installed one. Install that Go: `GOTOOLCHAIN=local` downloads none. |
| `all Go routes must share a Go module, or all omit go.mod`                 | Routes sit under different `go.mod` files. Use one module for all of them.                                                                               |
| `expected route.go in a non-main package buildable for js/wasm`            | The package is `main`, or a build constraint excludes `route.go` for `js/wasm`.                                                                          |
| `Go Route Handler environment exceeds the 8 KiB js/wasm startup limit`     | The Function's environment is too large for Go's launcher. Remove or shorten variables and secrets.                                                      |
| `Temporary files must be under /tmp`                                       | The handler opened a path outside `/tmp`. Embed the file, or write under `/tmp`.                                                                         |
| `Go route exited with status <n>`                                          | The Go program exited, usually from a panic. The Worker's logs show Go's output.                                                                         |
| Works in `upwind dev`, fails in `upwind preview`                           | Development runs native Go. Check [the differences](#where-a-worker-differs-from-a-go-server): state between requests, files, repeated headers.          |

## A complete example

The [identicon example](https://github.com/arkorlab/upwind/tree/main/examples/next-go) hashes a word and draws a symmetric PNG with the standard library. Its response headers name the Go version and the compilation target — your machine's under `next dev`, `js/wasm` once deployed.

```js title="next.config.mjs"
/** @type {import('next').NextConfig} */
const config = {
  experimental: { goRoutes: true },
  turbopack: { root: import.meta.dirname },
};

export default config;
```

```txt title="go.mod"
module github.com/arkorlab/upwind/examples/next-go

go 1.24

require nextjs.org/go v0.0.0

replace nextjs.org/go => ./node_modules/next/go
```

The example has a module because its [Go Proxy](/docs/develop/go-proxy) imports `nextjs.org/go/proxy`; a route alone needs none. `next dev` and `next build` write the two `nextjs.org/go` lines themselves into a `go.mod` they find, pointing at the SDK inside the installed `next` package, and refresh them when that moves. Commit them. These are Next.js 16.5.1's lines: 16.5.0 and its release candidates name the SDK `next/go`, so the two lines they write say `next/go` instead.

```go title="app/api/identicon/route.go"
package identicon

import (
	"bytes"
	"crypto/sha256"
	"image"
	"image/color"
	"image/draw"
	"image/png"
	"net/http"
	"runtime"
	"strings"
	"unicode/utf8"
)

const (
	gridSize     = 5
	cellSize     = 32
	maxSeedRunes = 64
)

var inkColors = [...]color.RGBA{
	{0x21, 0x48, 0x9c, 0xff},
	{0x13, 0x61, 0x6a, 0xff},
	{0x42, 0x38, 0x87, 0xff},
	{0x26, 0x3d, 0x62, 0xff},
}

func GET(w http.ResponseWriter, r *http.Request) {
	w.Header().Set("Cache-Control", "no-store")
	w.Header().Set("X-Go-Version", runtime.Version())
	w.Header().Set("X-Go-Target", runtime.GOOS+"/"+runtime.GOARCH)

	seed := strings.TrimSpace(r.URL.Query().Get("seed"))
	if seed == "" || len(seed) > maxSeedRunes*utf8.UTFMax || !utf8.ValidString(seed) || utf8.RuneCountInString(seed) > maxSeedRunes {
		w.Header().Set("Content-Type", "application/json")
		w.WriteHeader(http.StatusBadRequest)
		w.Write([]byte(`{"error":"invalid_seed"}`))
		return
	}

	var encoded bytes.Buffer
	if err := png.Encode(&encoded, render(seed)); err != nil {
		http.Error(w, http.StatusText(http.StatusInternalServerError), http.StatusInternalServerError)
		return
	}
	w.Header().Set("Content-Type", "image/png")
	w.Write(encoded.Bytes())
}

func render(seed string) *image.Paletted {
	hash := sha256.Sum256([]byte(seed))
	ink := inkColors[int(hash[len(hash)-1])%len(inkColors)]
	// A white ground, as the page frames the icon in a white tile in either colour scheme.
	palette := color.Palette{color.RGBA{0xff, 0xff, 0xff, 0xff}, ink}
	side := (gridSize + 2) * cellSize
	icon := image.NewPaletted(image.Rect(0, 0, side, side), palette)
	fill := image.NewUniform(ink)
	for y := 0; y < gridSize; y++ {
		for x := 0; x < gridSize; x++ {
			// Three samples per row define both halves. Always leave a mark at the center.
			sample := y*((gridSize+1)/2) + min(x, gridSize-1-x)
			center := x == gridSize/2 && y == gridSize/2
			if hash[sample]&1 == 0 && !center {
				continue
			}
			left, top := (x+1)*cellSize, (y+1)*cellSize
			draw.Draw(icon, image.Rect(left, top, left+cellSize, top+cellSize), fill, image.Point{}, draw.Src)
		}
	}
	return icon
}
```

Build it — the example's `next.config` names no adapter, so set `NEXT_ADAPTER_PATH` to the built one ([below](#try-it-before-the-release)) — and serve the build with `upwind preview`, then save an icon and look at its headers. Among them, `content-type` is `image/png` and `x-go-target` is `js/wasm`; under `upwind dev` the same request names your machine's target, such as `darwin/arm64`. A seed that is empty, or longer than 64 code points, is answered `400` with `{"error":"invalid_seed"}`.

```sh
curl --get --data-urlencode 'seed=東京' --dump-header - --output icon.png http://localhost:3000/api/identicon
```

The example's `go test ./...` calls `GET` directly with `httptest`. Neither the generated dispatch nor `ParamValues` exists in a plain `go test` or `go run`, so test a route's integration through a running server.

## Try it before the release

Use the adapter from a checkout of the repository until the next release:

```sh
git clone https://github.com/arkorlab/upwind.git
cd upwind
pnpm install --frozen-lockfile
pnpm --filter @stayingupwind/adapter build
```

Then name the built adapter for your build — `adapterPath` in `next.config`, or `NEXT_ADAPTER_PATH=/path/to/upwind/packages/adapter/dist/index.js` in the build's environment. The variable counts only where `next.config` sets no `adapterPath` of its own or lets the variable win (`adapterPath: process.env.NEXT_ADAPTER_PATH || …`); a project made by `create-upwind` names its installed adapter there, which outranks the variable.

`upwind preview` is not in 0.4.0 either. To preview, build every package in the checkout (`pnpm build`) and run its CLI from your app's directory: `node /path/to/upwind/packages/upwind/dist/cli.js preview`. [Release status](/docs/resources/release-status#try-main-before-the-release) describes running a checkout against an app, and [Contributing](/docs/resources/contributing) has the rest of the development setup.

## Related

::::cards
:::card{title="Go Proxy on Workers" href="/docs/develop/go-proxy" badge="Next release"}
`proxy.go`, in a Worker of its own, with conditional matchers checked before Go starts.
:::

:::card{title="Rust Route Handlers" href="/docs/develop/rust" badge="Next release"}
`route.rs`, compiled with Cargo and `wasm-bindgen`.
:::

:::card{title="Runtimes" href="/docs/develop/runtimes"}
Where each kind of route runs, and what each runtime offers.
:::

:::card{title="Preview the build" href="/docs/deploy/preview" badge="Next release"}
Run `.arkor/` on your machine as it is deployed — the only place to see Go as WebAssembly before you deploy.
:::
::::
