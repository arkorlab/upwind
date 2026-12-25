# `next-parity`

One application, built under each setting that changes how a path is read, and answered by its
deployments as `next start` answers it. `tools/next-matrix` builds each setting for Cloudflare, for
Node.js (`--target=node`) and for `next start`, asks all three for everything in `asks.js`, and holds
the first two to the third: the status, where a redirect leads, what the page says, its cookies and
the headers a browser or the client's router goes by.

A base path, a slash at the end of a path, `i18n` and a proxy each move the path a page is found by and
the one a rule of `next.config.js` is asked of. Next.js's router, the edge, the Function and the
Node.js server each do that moving themselves, and what one of them gets wrong under two settings
together is answered well enough under either alone, with a build that succeeds and a page that loads.

| File                         | What it is for                                                                                                    |
| ---------------------------- | ----------------------------------------------------------------------------------------------------------------- |
| `settings.js`                | the settings, by the name `PARITY` gives a build: none, a base path and a slash, and `i18n` in three combinations |
| `asks.js`                    | every request asked, as a command sends it, as a browser opens a page, and as a client navigation asks for props  |
| `next.config.js`             | rules with conditions on the host, a header and a query, redirects ahead of the proxy, and each kind of rewrite   |
| `proxy.js`                   | rewrites onto paths a redirect claims, a request header, a cookie, and a header it leaves empty                   |
| `pages/`, `app/`, `public/`  | a page, a handler and a file of each kind there is, built, prerendered on request and rendered for each request   |
| `pages/kept/`, `app/kept/`   | what `/open/…` opens: a redirect leads every request for `/kept/…` itself away                                    |
| `public/data.json.br`        | a file compressed before the build, whose rule alone says so                                                      |

```console
$ PARITY=i18n-slash npm run build && PARITY=i18n-slash npm start     # what the others are held to
$ pnpm check:matrix --fixture next-parity --versions 16.5.3          # from the repository's root
```

`next start` 16.5 is the first to read a path with a locale as the adapter does, so an older release
is compared under the settings without `i18n` alone.
