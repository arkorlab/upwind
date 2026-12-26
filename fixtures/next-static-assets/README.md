# `fixtures/next-static-assets`

An application every page of which `next build` finishes, for `upwind deploy --static-assets`: the
site it makes is files and one Worker, so everything here is there to be answered from a file.

| Path                       | What it is for                                                                     |
| -------------------------- | ---------------------------------------------------------------------------------- |
| `/`, `/about`              | a page's document, its payload and the parts a router prefetches, at one path      |
| `/posts/[slug]`            | a dynamic route closed to every parameter but its own, two of which need an escape |
| `/gone`                    | a page that called `notFound()`: a 404 of its own                                  |
| `/moved`                   | a page that called `redirect()`: a 307 to a browser, and a 200 to a router         |
| `app/not-found.jsx`        | what every path with nothing at it is answered with                                |
| `app/robots.js`            | a metadata route the build finishes as a file                                      |
| `app/style.css`            | a hashed file, which a browser may keep for good                                   |
| `public/sample.txt`        | a file served as it is                                                             |
| `next.config.mjs`          | a `distDir` of its own, which nothing may read                                     |

`pnpm check:static-assets --out <dir>` (`packages/upwind/scripts/check-static-assets.ts`) copies it,
installs the copy from packs of this checkout, deploys it to an account that is not there, and asks
the site that was uploaded on Cloudflare's runtime. It needs `pnpm build` first, and no credentials.
