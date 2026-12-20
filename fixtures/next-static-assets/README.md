# Static Assets deploy fixture

This two-page App Router site uses a regular Next.js build, not `output: 'export'`.
Install the fixture dependencies and link the matching workspace `@stayingupwind/adapter`.
Then, from the repository root, run:

```sh
node packages/upwind/src/cli.ts deploy fixtures/next-static-assets --static-assets --dry-run --json
node packages/upwind/scripts/check-static-assets.ts fixtures/next-static-assets
```

The first command shows one routing Worker and no KV or R2. The second exercises the
actual publishing code with a simulated Cloudflare API and no writes to an account.

Omit `--dry-run` only on a disposable Cloudflare project when you intend to publish.
Open `/about` directly and navigate there from `/` without another document request.
Check JS/CSS and `/sample.txt` return 200 and an unknown page returns 404. A dynamic
route, ISR, or a Server Action should stop before account writes.

Static mode uses one separate `<project>-static` Worker and native Cloudflare Worker
versions. Roll back through Cloudflare rather than the normal Upwind history or
`--keep`. The initial mode supports fixed App Router paths and `workers.dev`; custom
Next.js routing and headers, runtime image optimization, bindings, middleware and
background services are not supported.
