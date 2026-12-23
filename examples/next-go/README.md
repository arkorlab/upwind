# Identicons with Go and Next.js

[日本語](README.ja.md)

Open the home page and the [Go Proxy](proxy.go) chooses English or Japanese using your saved
language choice or your browser's language preferences.
Enter a word, such as `東京`, to draw its identicon. A [Go Route Handler](app/api/identicon/route.go)
hashes the text and draws a symmetric PNG using the Go standard library. The response headers
carry the Go version and compilation target. The page reads them from the same response as the image,
beside the round trip and the PNG's size, and offers the PNG to download.

The page follows [Arkor's design system](https://www.arkor.dev/): monochrome, Geist (served from the
app's own origin by the `geist` package), 8px corners and 1px boundaries, with green and red only for
the request's state. It follows the system's light or dark scheme.

## Run locally

Install Node.js 24 or later, pnpm 12.18.0 and Go 1.24 or later. Run these commands in this directory.

```sh
pnpm install --frozen-lockfile
pnpm dev
```

Open [localhost:3000](http://localhost:3000). The English page lives at `/` and the Japanese
page at `/ja`. Both pages are prerendered. Submit text or pick an example to generate the PNG.
The address then keeps the text, as in `/ja?seed=東京`, so a shared link opens on its icon and
the language switch keeps it.

To try the Proxy, send a fresh request with a preference for Japanese. It returns a `307` redirect
to `/ja` with the same query string.

```sh
curl -I -H 'Accept-Language: ja-JP, en;q=0.5' 'http://localhost:3000/?seed=go'
```

To save the PNG and inspect its response headers, call the handler directly.

```sh
curl --get --data-urlencode 'seed=東京' \
  --dump-header - --output icon.png http://localhost:3000/api/identicon
```

`X-Go-Version` reports the compiler version, and `X-Go-Target` reports the OS and architecture.
Native development shows your local target. The target on Arkor is `js/wasm`.
Input is trimmed and must contain 1 to 64 Unicode code points. An empty or oversized seed returns
HTTP 400. To run the local production build, use `pnpm build` followed by `pnpm start`.
Run `pnpm test` to check the Go handler and language routing.

## Deploy on Arkor

Import `arkorlab/upwind` in Arkor, choose the `main` branch and set **Root directory** to
`examples/next-go`. Use the Next.js preset and the committed lockfile. Arkor supplies the upwind
adapter during the build. The app uses Turbopack with Next.js's experimental Go Proxy and Go Route Handlers.
[Arkor Git deployment guide](https://www.arkor.dev/docs/deployments/git)

To support the open-source adapter that runs this example, [star upwind on GitHub](https://github.com/arkorlab/upwind).
