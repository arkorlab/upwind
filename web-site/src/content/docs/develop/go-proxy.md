---
title: Go Proxy on Workers
sidebar: Go Proxy
description: Run Next.js's experimental `proxy.go` — Proxy (middleware) written in Go — on Workers, in a Worker of its own, with `Has` and `Missing` conditions checked before Go starts.
---

Next.js 16.5 lets the Proxy — what was once called middleware — be written in Go: a `proxy.go` beside `app`, a `Proxy(w, r)` function with Go's `net/http`, and the helpers of `nextjs.org/go/proxy` to let a request through, rewrite it, or answer it. Upwind compiles it to WebAssembly, as it does [Go Route Handlers](/docs/develop/go), and gives it a Worker of its own, so that only the requests its matchers select pay for starting Go. This page is for anyone who wants Go deciding redirects, rewrites, headers and access before their Next.js app on Cloudflare routes a request, and covers what Upwind adds to [Next.js's `proxy.go` reference](https://github.com/vercel/next.js/blob/v16.5.3/docs/01-app/03-api-reference/03-file-conventions/proxy-go.mdx).

:::caution[Experimental]
Go Proxy is an experiment of Next.js's (`experimental.goRoutes`), and Upwind's support is experimental too; both may change in a minor release.
:::

## How it relates to `proxy.ts`

`proxy.go` takes the place of `proxy.ts` (or `middleware.ts`): a project has one Proxy file, so the two cannot be combined. It runs where a JavaScript Proxy runs, before routing, and it answers in the same three ways:

| The Proxy                             | What happens                                                                                  |
| ------------------------------------- | --------------------------------------------------------------------------------------------- |
| Calls `proxy.Next(w)`                 | Routing continues with the request — and with the response headers and cookies the Proxy set. |
| Calls `proxy.Rewrite(w, destination)` | The request is routed to another URL; the address bar keeps the original.                     |
| Returns without calling either        | What it wrote to `w` — a redirect, a `403`, a page — is the response.                         |

Under `upwind dev` and `next dev`, Next.js runs `proxy.go` natively. In a build, the adapter compiles it for `GOOS=js GOARCH=wasm` and places it as the table in [Where it runs](#where-it-runs) shows. Every request the Proxy runs for starts a fresh Go program, as a Go route does: nothing a Proxy keeps in memory lasts to the next request.

## Before you begin

- **The Workers target** (the default). The `node` target refuses it: `Go Proxy requires the cloudflare target`.
- **Next.js 16.5.3, 16.5.2, 16.5.1, 16.5.0, 16.5.0-rc.6 or 16.5.0-rc.5** — exactly one of these. Any other version fails the build: `Go Proxy requires Next.js 16.5.3, 16.5.2, 16.5.1, 16.5.0, 16.5.0-rc.6, or 16.5.0-rc.5; found <version>`. Use 16.5.2 or later, which has the fixes of the [security release](/docs/concepts/nextjs-support#security-releases).
- **Turbopack**, **`experimental.goRoutes: true`**, and **Go 1.24 or later** (on `PATH` or in `TURBOPACK_GO`), as for [Go Route Handlers](/docs/develop/go). Dependencies are downloaded before the build (`go mod download`); the build downloads nothing.
- **A Go module.** `nextjs.org/go/proxy` is imported from a module: run `go mod init example.com/app` where there is no `go.mod`. `next dev` and `next build` add the `nextjs.org/go` requirement and a replacement pointing at the SDK inside the installed `next` package. Commit the updated `go.mod`. Next.js 16.5.0 and earlier name the SDK `next/go`, so with them the import is `next/go/proxy` and the `go.mod` lines say `next/go`.
- **An App Router app with no other Proxy.** Next.js refuses a Go Proxy beside Pages Router routes (`pages/` pages or API routes) or `i18n` configuration; custom `_app`, `_document` and `_error` are allowed. There is no `proxy.ts`, `proxy.js` or `middleware.ts`.
- **Only Worker app Functions.** An app whose routes need a [native Node.js container](/docs/develop/runtimes) cannot have a Go Proxy.

:::prompt{title="Add a Go Proxy" description="Paste into a coding agent at the root of a Next.js 16.5 App Router app that uses Upwind."}
Add a Go Proxy (`proxy.go`) to this Next.js app, served by Upwind on Workers. It adds the response header `x-account-page: 1` to every page under `/account`.

1. Check the prerequisites and stop with what is missing if any fails: the file `src/go-proxy/entry.mjs` exists in the adapter this app builds with — `node_modules/@stayingupwind/adapter/`, or the Upwind checkout that `adapterPath` in `next.config` (or `NEXT_ADAPTER_PATH`) points into (otherwise the adapter is too old to have Go support); `node -p "require('next/package.json').version"` prints a version that adapter's `src/go-route-modules.ts` names (`16.5.3`, `16.5.2`, `16.5.1`, `16.5.0`, `16.5.0-rc.6` or `16.5.0-rc.5` in 0.8.0); `go version` prints Go 1.24 or later; there is no `proxy.ts`, `proxy.js`, `middleware.ts` or `middleware.js`, no `pages` directory, and no `i18n` in `next.config`; the build does not use `--webpack`.
2. In `next.config`, add `goRoutes: true` inside `experimental`, keeping every other setting.
3. If the project has no `go.mod`, run `go mod init` with a module path made from the package name in `package.json` (for example `example.com/my-app`), and make sure the `go` line says 1.21 or later.
4. Create `proxy.go` next to the app directory — at the project root when it is `app/`, in `src/` when it is `src/app/` — with exactly:

   ```go
   package proxy

   import (
   	"net/http"
   	"nextjs.org/go/proxy"
   )

   var Config = proxy.Config{Matcher: []proxy.Matcher{{Source: "/account/:path*"}}}

   func Proxy(w http.ResponseWriter, r *http.Request) {
   	w.Header().Set("x-account-page", "1")
   	proxy.Next(w)
   }
   ```

   On Next.js 16.5.0 or a release candidate, import `next/go/proxy` instead. If the project root already holds `.go` files of another package, create `src/proxy.go` instead, as Next.js advises.

5. Start the project's dev script in the background and wait until it answers. `curl -sI` an existing page under `/account`, or `/account/x` if there is none (after the `basePath`, if one is set), and confirm `x-account-page: 1` is in the headers; `curl -sI` the home page and confirm it is not. Stop the dev server. Confirm `go.mod` now has a `nextjs.org/go` requirement and replacement (`next/go` on 16.5.0 or a release candidate).
6. Run the project's build script and confirm `.arkor/bundle.json` has `"middleware"` with `"runtime": "go"`.

Do not change any page, route or component, and do not add matchers with `Has` or `Missing`. Report what you changed, the Next.js and Go versions, and the result of each check.
:::

## Write a Proxy

:::steps
1. Turn the experiment on

   ```ts title="next.config.ts" {4}
   import type { NextConfig } from 'next';

   const config: NextConfig = {
     experimental: { goRoutes: true },
   };

   export default config;
   ```

2. Make a Go module, if there is none

   ```sh
   go mod init example.com/app
   ```

3. Create `proxy.go`

   ```go title="proxy.go"
   package proxy

   import (
   	"net/http"
   	"nextjs.org/go/proxy"
   )

   var Config = proxy.Config{Matcher: []proxy.Matcher{{Source: "/account/:path*"}}}

   func Proxy(w http.ResponseWriter, r *http.Request) {
   	w.Header().Set("x-account-page", "1")
   	proxy.Next(w)
   }
   ```

   Put it at the project root, next to `app/`, or in `src/` when the app is `src/app/`.

4. Run it

   ::pm{type="run" script="dev"}

   ```console
   $ curl -sI http://localhost:3000/account/settings | grep x-account-page
   x-account-page: 1
   ```

   The first `next dev` adds the `nextjs.org/go` lines to `go.mod`. Commit them.

5. Build and preview

   ::pm{type="run" script="build"}

   ::pm{type="exec" cmd="upwind preview"}

   [`upwind preview`](/docs/deploy/preview) runs the Proxy as it is deployed: WebAssembly, in a Worker of its own.
:::

## The Proxy API

### The file

- `proxy.go` declares a `func Proxy(w http.ResponseWriter, r *http.Request)`.
- Its package is any name but `main`. The package name in the examples, `proxy`, is a convention; the example app uses `package locale`.
- Sibling `.go` files that Go selects compile with it and use the same package name; `_test.go` files and build constraints are honoured.
- `Config` is read only from `proxy.go` itself. A `Config` declared in a sibling file is ignored.
- The file conventions of [Go Route Handlers](/docs/develop/go#file-conventions) apply: no assembly beside it, no `zz_next_route_*.go` files, regular files only. Errors name `proxy.go (<directory>)`.

### Helpers

| Helper                                      | What it does                                                                                                                                                                                                       |
| ------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `proxy.Next(w, options...)`                 | Continue routing. Sets `x-middleware-next: 1` on the response.                                                                                                                                                     |
| `proxy.Rewrite(w, destination, options...)` | Route the request to `destination` instead. Sets `x-middleware-rewrite`. A relative destination resolves against the request URL.                                                                                  |
| `proxy.WithRequestHeaders(headers)`         | Option for either: replaces the headers the downstream route receives. `nil` (or no option) keeps them; an empty `http.Header{}` removes them all. Hop-by-hop headers and the ones `Connection` names are dropped. |
| Returning without either                    | Sends what was written to `w`, as the response.                                                                                                                                                                    |

Use the standard library for everything else: `http.Redirect` for a redirect (a relative `Location` resolves against the request URL), `http.SetCookie` for cookies. On `Next` or `Rewrite`, a cookie set with `http.SetCookie` reaches the response and is visible to `cookies()` in the page or route that handles the request.

To change a header for the downstream route, clone the request's headers, set `Host` explicitly — Go keeps it in `r.Host`, not `r.Header` — and pass the clone:

```go title="proxy.go"
func Proxy(w http.ResponseWriter, r *http.Request) {
	headers := r.Header.Clone()
	headers.Set("Host", r.Host)
	headers.Set("x-proxy", "go")
	headers.Del("x-example")
	proxy.Next(w, proxy.WithRequestHeaders(headers))
}
```

A clone also carries `X-Forwarded-Proto` downstream; delete it from the clone if the route should not receive it.

### The request

| Field                   | What Go receives on a Worker                                                                                                                                                                                                                                                                   |
| ----------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `r.URL`, `r.RequestURI` | The URL a JavaScript Proxy would receive, with the `basePath`, normalized as Next.js does for `proxy.go`: the RSC suffix and the `_rsc` query parameter removed, query values ending in `.rsc` and query names starting `nxtP`/`nxtI` kept as sent, a segment prefetch given its page's URL.   |
| `r.Host`                | The host of the request URL.                                                                                                                                                                                                                                                                   |
| `r.Header`              | The request's headers, minus hop-by-hop headers (`Connection`, `Keep-Alive`, `Proxy-Authenticate`, `Proxy-Authorization`, `TE`, `Trailer`, `Transfer-Encoding`, `Upgrade`), the headers `Connection` names, and every `x-next-internal-*`. `X-Forwarded-Proto` is set to the request's scheme. |
| `r.Body`                | The request body, streamed.                                                                                                                                                                                                                                                                    |
| `r.Context()`           | Cancelled when the client disconnects or its upload breaks off half way.                                                                                                                                                                                                                       |

The rest of [the request and response behaviour of a Go route](/docs/develop/go#the-handler-api) holds for the Proxy as well: status codes 100–599, UTF-8 header values, `/tmp` only, the 8 KiB environment limit, a fresh program per request.

## Matchers

`Config` chooses which requests run the Proxy. Without it, or without a matcher, the Proxy runs on every path it is eligible for, and each of those requests starts Go.

```go title="proxy.go"
var Config = proxy.Config{
	Matcher: []proxy.Matcher{
		{Source: "/account/:path*"},
		{
			Source: "/special",
			Has:    []proxy.Condition{{Type: "header", Key: "x-special"}},
		},
	},
}
```

| Field             | Type                                          | Meaning                                                                                                                                                                     |
| ----------------- | --------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `Source`          | `string`                                      | A path pattern, as in `proxy.ts` matchers: `/account/:path*`. Matched case-insensitively on Workers.                                                                        |
| `Has`             | `[]proxy.Condition`                           | Every condition must hold.                                                                                                                                                  |
| `Missing`         | `[]proxy.Condition`                           | No condition may hold.                                                                                                                                                      |
| `Condition.Type`  | `"header"`, `"cookie"`, `"query"` or `"host"` | What to test.                                                                                                                                                               |
| `Condition.Key`   | `string`                                      | The header, cookie or query name (not used for `host`). Header names are case-insensitive.                                                                                  |
| `Condition.Value` | `string`                                      | A regular expression the whole value must match. Empty: the value only has to be present and non-empty. For `host`, the value is the lower-cased hostname without its port. |

The Proxy runs when any matcher selects the request. `Config` is read statically, before Go runs: it must be a literal, with `Type` and `Key` written as string literals. A computed one fails the build with `condition Type must be a literal string` (or `Key`), and a `var Config` without a value with `expected a static Config literal in proxy.go`.

**Repeated query keys.** A condition tests every value of a repeated key, as `proxy.ts` does from Next.js 16.5.2 ([GHSA-v3w4-h9c5-whmh](https://github.com/vercel/next.js/security/advisories/GHSA-v3w4-h9c5-whmh)), whichever release the app builds with. `Has` holds when any value matches; `Missing` finds the key only when every value matches; an empty value never matches. With `?resource=private&resource=public`, in either order, `Has: Key "resource", Value "private"` selects the request. Do not let a query condition decide whether authorization runs: match the path, and check every value inside the Proxy.

**Case.** `/ACCOUNT/settings` matches `/account/:path*` on a Worker, as the Adapter API's router matches by default. Next.js 16.5.3's `next start` matches the path's case, so a Proxy that runs on Workers may not run there.

### Conditions on a Worker

:badge[Next release]{tone="next"} A condition on a header tests its whole value, commas included, as one in a `proxy.ts` does: `.*Chrome/.*` for `User-Agent`, `.*text/html.*` for `Accept`. Header fields that a client repeats arrive on Workers as one value, joined with commas. The condition tests that value, and `r.Header.Get` returns it.

A condition must not decide on a value that Go reads differently. So, when a matcher tests a header or a cookie, every request whose path matches it is checked first, and answered `400 Bad Request` without running the Proxy when:

- a header a condition tests is hop-by-hop, is named by `Connection`, or starts with `x-next-internal-`: Go is not given these;
- a cookie a condition tests appears twice, or after a comma, as it does when a client sends two `Cookie` headers.

Every candidate matcher is checked before any decides, so the order of matchers changes nothing. Query and host conditions are not checked this way.

In 0.8.0 and earlier, a comma is refused too: in a header a condition tests, and anywhere in the `Cookie` header when a condition tests a cookie. Browsers send commas in `User-Agent`, `Accept` and `Accept-Language`, so a matcher that tests one of these answers most visitors with the `400`. There, read these headers inside the Proxy, as the [example](#a-complete-example) does.

In an app with [Go Route Handlers](/docs/develop/go) as well, the routes apply the same checks to the same headers and cookies, even to a request the Proxy's conditions skipped. Their answer is `400` with `Bad Request` or `Go proxy conditions require unambiguous request headers`.

## Before `Proxy` runs

These answers come before your `Proxy` function is called, so it never sees the request. All but the last are made in JavaScript, before Go starts; the last by Next.js's Go wrapper around `Proxy`, inside the WebAssembly:

| Request                                                                                                                                                                    | Answer                     |
| -------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------- |
| A literal `#` anywhere in the request target, query included (`%23` is fine)                                                                                               | `404`                      |
| A query string over 64 KiB, or with more than 4,096 parameters (empty ones count)                                                                                          | `414 Request URI Too Long` |
| An ambiguous condition header or cookie ([above](#conditions-on-a-worker))                                                                                                 | `400 Bad Request`          |
| A path that still ends in `.rsc` once the RSC suffix is removed (`/a.rsc.rsc`, `/a%2Ersc`), a `/_next/data/` path, or one whose dot segments reappear when the suffix goes | `404`                      |

## Responses

- A **control response** — `proxy.Next`, `proxy.Rewrite`, or a `301`, `302`, `303`, `307` or `308` with a `Location` — is sent on without its body. The body Go wrote (`http.Redirect`'s little HTML page, say) is read to the end and discarded, and `Content-Length` and `Content-Encoding` are removed.
- **Any other response** is sent as the Proxy wrote it. A `300 Multiple Choices` with a `Location` keeps its body, as Next.js's own Adapter API executable does; `next start`'s transport discards it.
- **Relative `Location` and rewrite destinations** are resolved against the request URL, with the scheme from `X-Forwarded-Proto`.
- **Compression.** A body the Proxy encoded itself, with `Content-Encoding` set, is sent as it is. Next.js supports gzip, zlib-wrapped deflate and Brotli from a Go Proxy.

## Where it runs

On Workers the edge runs the Proxy in the deployment's **`middleware` Function** for the documents it serves, and an app Function runs it as part of serving any other request. With Go, the adapter places the WebAssembly so that a request the matchers skip never starts it:

| The matchers                          | `middleware` Function                                                                                                  | App Functions                                                                                    | Separate `goProxy` Function                                                    |
| ------------------------------------- | ---------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------ |
| **Path only** — no `Has` or `Missing` | The checks above, then the Proxy's WebAssembly                                                                         | Hand the request to the `middleware` Function over the private `UPWIND_GO_PROXY` service binding | None                                                                           |
| **Any `Has` or `Missing`**            | A small JavaScript handler evaluating the conditions; on a match, the request goes to `goProxy` over `UPWIND_GO_PROXY` | The same JavaScript handler                                                                      | The Proxy's WebAssembly, private: only the deployment's own Functions reach it |

In the conditional case, the matchers the deployment publishes for routing are path-only candidates; the conditions are evaluated by the JavaScript handler with Next.js's own `matchHas`, so a request that fails them answers `x-middleware-next` without loading Go.

Next.js adds a `Missing` condition on its revalidation header (`x-prerender-revalidate`) to every matcher. That one does not count as a condition of yours: a `proxy.go` with only `Source`s stays path-only.

### In the bundle

| Field                  | Value                                                                                                                                                                                                             |
| ---------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `v`                    | `13`, or `14` when the app's routes are split across several Functions. Only a Go Proxy build uses these versions, and a host that does not know them refuses the bundle rather than deploy it without the Proxy. |
| `middleware.runtime`   | `"go"`                                                                                                                                                                                                            |
| `middleware.matchers`  | The matchers routing selects the Proxy by: the originals when path-only, path-only candidates otherwise.                                                                                                          |
| `functions.middleware` | Always present with a Go Proxy.                                                                                                                                                                                   |
| `functions.goProxy`    | Present only with conditional matchers.                                                                                                                                                                           |

A host deploys the guest — `goProxy` when present, else `middleware` — first, and gives every other Function a service binding named `UPWIND_GO_PROXY` to it. That name is reserved: a secret, a storage binding, a Durable Object or a Workflow of the same name fails with `Go Proxy requires the reserved binding UPWIND_GO_PROXY`. With a Go Proxy, the app, `middleware` and `goProxy` Functions get the `enable_request_signal` and `request_signal_passthrough` compatibility flags, so that a client's disconnect reaches Go across the binding. [`upwind deploy`](/docs/deploy/cloudflare) and [`upwind preview`](/docs/deploy/preview) do all of this.

## Limits

- **Next.js versions:** 16.5.3, 16.5.2, 16.5.1, 16.5.0, 16.5.0-rc.6 and 16.5.0-rc.5 only. Upwind carries Next.js's Go wrapper for these releases.
- **Workers only.** Not on the `node` target, and not in an app whose routes need a native Node.js container: `Go Proxy requires Worker app Functions. A native Node Container cannot access the private Go Proxy service binding.`
- **App Router only**, no `i18n`, one Proxy file, Turbopack only — Next.js's rules.
- **No state between requests**, and nothing after the response: each request runs a fresh Go program, which ends when `Proxy` returns.
- **Start-up per request.** Every request the matchers select starts Go. Keep matchers narrow; a path-only matcher costs nothing for the paths it skips.
- **Header ambiguity** answers `400` for matched requests ([Conditions on a Worker](#conditions-on-a-worker)).

## Troubleshooting

| Symptom                                                                                          | Cause and fix                                                                                                                                                                                                                                              |
| ------------------------------------------------------------------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `Go Proxy requires Next.js 16.5.3, 16.5.2, 16.5.1, 16.5.0, 16.5.0-rc.6, or 16.5.0-rc.5; found …` | Pin `next` to one of those versions.                                                                                                                                                                                                                       |
| `Go Proxy requires the cloudflare target`                                                        | The build uses the `node` target.                                                                                                                                                                                                                          |
| `Go Proxy requires Worker app Functions. …`                                                      | A route needs a native Node.js container. Remove the native dependency from the app's routes, or use `proxy.ts`.                                                                                                                                           |
| `Go Proxy requires the reserved binding UPWIND_GO_PROXY`                                         | Rename the secret, storage binding, Durable Object or Workflow called `UPWIND_GO_PROXY`.                                                                                                                                                                   |
| `condition Type must be a literal string` / `condition Key must be a literal string`             | Write the condition's `Type` and `Key` as string literals in `proxy.go`.                                                                                                                                                                                   |
| `expected a static Config literal in proxy.go`                                                   | Give `var Config` a `proxy.Config{…}` literal value.                                                                                                                                                                                                       |
| Go cannot find the package `nextjs.org/go/proxy`                                                 | There is no `go.mod`, or it lacks the `nextjs.org/go` lines. Run `go mod init` where there is none; `next dev` or `next build` adds the lines.                                                                                                             |
| ``Import `next/go/proxy` is no longer supported``                                                | The Proxy imports the SDK by its name before Next.js 16.5.1. Import `nextjs.org/go/proxy`.                                                                                                                                                                 |
| Visitors get `400 Bad Request` on some pages                                                     | A matcher tests a cookie that the request carries twice. In 0.8.0 and earlier, also one that tests a header whose value has a comma (`User-Agent`, `Accept`, `Accept-Language`), or a cookie beside one that has a comma: read these in the Proxy instead. |
| The Proxy runs for `/ACCOUNT` on Workers and not under `next start`                              | Matching is case-insensitive on Workers ([Matchers](#matchers)).                                                                                                                                                                                           |
| The Proxy works under `upwind dev` but not when deployed                                         | Development runs native Go. Check `upwind preview` for state kept between requests, files outside `/tmp`, and folded headers.                                                                                                                              |

## A complete example

The [identicon example](https://github.com/arkorlab/upwind/tree/main/examples/next-go) has a Go Proxy that sends a visitor to the English or Japanese home page. Its matchers are path-only, and it reads `Accept-Language` in Go rather than in a condition: finding the visitor's first choice means weighing the list, which a pattern cannot do.

```go title="proxy.go"
package locale

import (
	"net/http"
	"net/url"
	"slices"
	"strconv"
	"strings"
	"time"
	"unicode/utf8"

	"nextjs.org/go/proxy"
)

// Read Accept-Language in Go. Browser language lists routinely contain commas.
var Config = proxy.Config{Matcher: []proxy.Matcher{{Source: "/"}, {Source: "/en"}}}

func Proxy(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodGet && r.Method != http.MethodHead {
		proxy.Next(w)
		return
	}
	switch r.URL.Path {
	case "/":
		if preferredLocale(r) == "ja" {
			w.Header().Set("Vary", "Cookie, Accept-Language")
			redirect(w, r, "/ja", http.StatusTemporaryRedirect)
			return
		}
		// A cache in front of Next must ask the Proxy before reusing the English page.
		w.Header().Set("Cache-Control", "no-cache")
	case "/en", "/en/":
		if isDocumentNavigation(r) {
			const year = 365 * 24 * time.Hour
			// Next and upwind forward the client-facing scheme to the Go process.
			proto, _, _ := strings.Cut(r.Header.Get("X-Forwarded-Proto"), ",")
			http.SetCookie(w, &http.Cookie{
				Name:     "locale",
				Value:    "en",
				Path:     "/",
				MaxAge:   int(year.Seconds()),
				Expires:  time.Now().Add(year),
				HttpOnly: true,
				SameSite: http.SameSiteLaxMode,
				Secure:   r.TLS != nil || r.URL.Scheme == "https" || strings.EqualFold(strings.TrimSpace(proto), "https"),
			})
		}
		redirect(w, r, "/", http.StatusPermanentRedirect)
		return
	}
	proxy.Next(w)
}

func redirect(w http.ResponseWriter, r *http.Request, path string, status int) {
	location := url.URL{Path: path, RawQuery: r.URL.RawQuery, ForceQuery: r.URL.ForceQuery}
	w.Header().Set("Location", location.RequestURI())
	w.Header().Set("Cache-Control", "private, no-store")
	w.WriteHeader(status)
}
```

The helpers it uses — `isDocumentNavigation`, `headerContains`, `preferredLocale` and `quality` — are [in the same file](https://github.com/arkorlab/upwind/blob/main/examples/next-go/proxy.go). A fresh request for `/` that prefers Japanese is answered `307`, to `/ja` with the same query string:

```sh
curl -I -H 'Accept-Language: ja-JP, en;q=0.5' 'http://localhost:3000/?seed=go'
```

A matcher with conditions looks like this — the Proxy runs for `/probe/…` only with `x-run: yes`, and for `/cookie-gate` only with the cookie `gate=one`. With these, the build adds the separate `goProxy` Function:

```go title="proxy.go"
var Config = proxy.Config{Matcher: []proxy.Matcher{
	{Source: "/probe/:path*", Has: []proxy.Condition{{Type: "header", Key: "x-run", Value: "yes"}}},
	{Source: "/cookie-gate", Has: []proxy.Condition{{Type: "cookie", Key: "gate", Value: "one"}}},
}}
```

## Related

::::cards
:::card{title="Go Route Handlers" href="/docs/develop/go"}
`route.go`, compiled into one `routes.wasm` and run per request in a Worker.
:::

:::card{title="How a request is served" href="/docs/concepts/requests"}
Where the edge runs the Proxy, and when an app Function does.
:::

:::card{title="Build output" href="/docs/concepts/build-output"}
The bundle: its version, Functions and matchers.
:::

:::card{title="Preview the build" href="/docs/deploy/preview"}
Run `.arkor/` on your machine as it is deployed.
:::
::::
