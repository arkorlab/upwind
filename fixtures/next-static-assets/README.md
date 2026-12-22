# Static Assets deploy fixture

This App Router fixture uses a regular Next.js build with the Upwind adapter and the
default `.next` directory. From a checkout with workspace dependencies installed, run
the following once to install the fixture and link the matching adapter.

```sh
cd fixtures/next-static-assets
npm install --no-package-lock
mkdir -p node_modules/@stayingupwind
ln -s ../../../../packages/adapter node_modules/@stayingupwind/adapter
cd ../..
```

## Check locally

```sh
node packages/upwind/src/cli.ts deploy fixtures/next-static-assets --static-assets --dry-run --json
pnpm check:static-assets
```

The plan lists one routing Worker, zero KV namespaces and zero R2 buckets. The second
command builds the site, simulates the Cloudflare upload and runs the uploaded Worker
against the uploaded files. Neither command writes to Cloudflare.

## Publish and verify

Only publish to a disposable project. With Cloudflare credentials set, run:

```sh
node packages/upwind/src/cli.ts deploy fixtures/next-static-assets --static-assets
```

Open `/about` and `/posts/hello` directly and via the links on `/`. Link navigation
should not fetch another document. Check `/posts/こんにちは`, `/posts/hello%20world`,
JS, CSS and `/sample.txt` return 200. Expect 404 for `/posts/missing` and `/posts%2Fhello`.

## Scope and rollback

- One `<project>-static` Worker on `workers.dev` selects HTML, React Server Component
  payloads or prefetch segments for the same URL using Next.js request headers.
- Only fully prerendered App Router pages with default URL settings are supported.
  Generate all parameters at build time and set `dynamicParams = false`. ISR, on-demand
  rendering, Server Actions, middleware, custom routing or headers, runtime bindings
  and background services are unsupported.
- Use `unoptimized` on `next/image` or set `images.unoptimized: true`. The check detects
  optimizer URLs in prerendered HTML. It cannot inspect images created only in the browser.
- Reserve `/__upwind_static/` and `/404.html`. Public file paths must not contain
  `%`, `?`, `#`, backslashes, empty segments, `.` or `..` segments, or collide with pages.
- Publication does not run Upwind health checks. Verify the published URL yourself.
  A failed workers.dev update can leave the uploaded version live.
- Roll back the dedicated Worker through Cloudflare's version history. Cloudflare
  controls retention. Upwind's rollback, `--keep` and versioned app Workers do not
  apply, and old tabs may lose access to assets from a previous build.
