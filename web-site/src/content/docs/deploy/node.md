---
title: Deploy on Node.js
description: Build a self-contained Node.js server with `upwind build --target=node`, run it with `upwind start` or `node server.mjs`, and put it behind a proxy, in Docker or under systemd.
sidebar: Node.js
---

Upwind can build your app for plain Node.js instead of Cloudflare. `upwind build --target=node` writes `.arkor/node/`, a self-contained server with your app, its traced dependencies and the same routing and cache runtime a Cloudflare deployment uses; `upwind start` runs it. No Cloudflare account, Miniflare or `workerd` is involved. This page is for anyone running an Upwind app on their own server, a VM or a container.

## Before you begin

- **Node.js 24.10 or later**, where you build and where you run. `upwind start` runs the server with the same Node.js that runs it. Bun works too, experimentally: build with `bun --bun upwind build --target=node`, then run `bun --bun upwind start` or `bun .arkor/node/server.mjs`.
- **The same operating system and CPU architecture** for building and running, when your app has native addons (`sharp` among them). Native addons must match the OS, architecture and Node.js ABI they run on, so build on the platform you deploy to — for a Linux server, build on Linux or in the container image.
- **An app that uses no Cloudflare-only feature.** See [What this target does not provide](#what-this-target-does-not-provide).

:::prompt{title="Build and run this app on Node.js" description="Paste into a coding agent in your project."}
Build this Upwind app as a native Node.js server and check that it runs.

1. Add a script `"start": "upwind start"` to package.json if there is none. Do not change the existing `dev` and `build` scripts. If I want a separate build script for Node, add `"build:node": "upwind build --target=node"`.
2. Run `upwind build --target=node`. It must end with a line like `@stayingupwind/adapter: wrote .arkor/node (… prerenders, … static files, … native files)`. If it fails with `native Node deployments do not provide …`, stop and report which feature the project declares (cron jobs, route gates, deploy.storage, deploy.cspNonce, Durable Objects, Containers or Workflows); do not remove it without asking me.
3. Start the server in the background with `upwind start --port 3000`, wait until it prints `upwind: native server listening on http://…:3000`, then fetch `http://localhost:3000/` and confirm it answers 200. Stop the server with SIGTERM and confirm it exits 0.
4. Make sure `.upwind/` and `.arkor/` are in .gitignore.

Do not change application code or next.config. Report the files you changed, the build's summary line, and the status code of step 3.
:::

## Build and run

:::steps
1. Build for Node.js

   ::pm{type="exec" cmd="upwind build --target=node"}

   ```console nocopy
   @stayingupwind/adapter: wrote .arkor/node (12 prerenders, 48 static files, 2310 native files)
   ```

   The build runs your own `next build` with the adapter selecting the Node target. It **deletes the whole `.arkor/` first**, so a Cloudflare bundle there is gone; building for Cloudflare again deletes the Node artifact in turn.

2. Start the server

   ::pm{type="exec" cmd="upwind start"}

   ```console nocopy
   upwind: native server listening on http://0.0.0.0:3000
   ```

   `upwind start` checks that `.arkor/node/manifest.json` is an artifact it can run, then starts `.arkor/node/server.mjs` in a new Node.js process, with the project directory as its working directory. It forwards `SIGINT` and `SIGTERM` to the server and exits with the server's exit code.

3. Add scripts

   Apps made by `create-upwind` have no `start` script, because a Cloudflare deployment needs none (see the [FAQ](/docs/resources/faq)). Add one for this target:

   ```json title="package.json"
   {
     "scripts": {
       "dev": "upwind dev",
       "build": "upwind build --target=node",
       "start": "upwind start"
     }
   }
   ```
:::

You can also select the target without the flag: set `UPWIND_BUILD_TARGET=node` in the build's environment (it works for a direct `next build` with the adapter, too), or create the adapter with `target: 'node'` in your own adapter module. `--target` sets `UPWIND_BUILD_TARGET` for the build, so the flag wins over a variable already in the environment. When your adapter's `target` disagrees with the flag or the variable, the build fails: `@stayingupwind/adapter: target node conflicts with UPWIND_BUILD_TARGET=cloudflare`. `--target` takes only `cloudflare` (the default) or `node`.

## What the build writes

```text title=".arkor/node/"
.arkor/node/
├── server.mjs        # the server: start it with `node server.mjs`
├── cache-worker.mjs  # the runtime cache's worker thread
├── manifest.json     # format "upwind-node", v 1, deployment id, build id, Next.js version
├── runtime.json      # routes, prerenders and files the runtime serves by
├── app.cjs           # the app's Node.js entry points
├── function.mjs
├── edge.cjs          # routes and middleware on the edge runtime, when there are any
├── blobs/            # prerendered pages and static files, by content hash
└── files/            # your project's traced files and node_modules, as a tree
```

- **Self-contained.** `files/` holds every file the server needs from your project and its dependencies, laid out as they are installed, with relative symbolic links where your package manager uses them. The artifact does not need your project's `node_modules` at runtime, and can be moved elsewhere and started there.
- **No `.env` files.** `.env` and `.env.*` are never copied into the artifact. Give the server its environment when it starts (see [Environment variables](#environment-variables)).
- **Image optimization.** `/_next/image` resizes and re-encodes with `sharp`, as `next start` does. The build copies `sharp`, its platform binding and `libvips` from beside your project's `next` (of which it is an optional dependency) into the artifact. Without `sharp`, images are served as their sources are, and the server says so once. What `sharp` is handed is held to the limits of Next.js 16.5.2, whichever supported release your app has: a TIFF, or a PNG more than 65,535 pixels on a side, is served as its source is; a PNG with more than 1,000 chunks ahead of its image data is refused with `400`; and of an image's EXIF only the orientation is read. Use `sharp` 0.35.4 or later, which Next.js 16.3.4 and later install: an older one decodes AVIF with a [known vulnerability](https://github.com/advisories/GHSA-rgj7-g3m4-5g8c). :badge[Next release]{tone="next"} The server hands an older one no AVIF: an image whose source is one is served as the source is, and the build names the `sharp` it found and the version to install. A source may be as large as `images.maximumResponseBody` allows, and the `experimental.imgOpt*` options in your `next.config` apply, as under `next start`. `imgOptSafeMode` does not, and the build says so.
- **Every prerender is included.** Unlike a Cloudflare deployment, nothing is left out of the artifact to be fetched later.
- **Cloudflare-only modules are refused.** A build whose server code imports a Cloudflare-only module fails with `native output imports a Cloudflare-only module: <file>`.
- **It ends with warnings of its own.** :badge[Next release]{tone="next"} It names a Next.js [older than the newest security fixes](/docs/concepts/nextjs-support#security-releases), the routes on the [edge runtime](/docs/develop/runtimes#the-edge-runtime), a Next.js 16.2, which classifies no prerender, and a [cache handler of yours](/docs/concepts/caching#your-own-cache-handlers), which is handed no page. Up to 0.11.0, a Node build says none of this.

## `upwind start` options

`upwind start [directory]` starts the artifact in `directory/.arkor/node/` (default: the current directory).

| Flag                      | Environment variable             | Default                               | What it does                                                                                                                                                     |
| ------------------------- | -------------------------------- | ------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `-p`, `--port <port>`     | `PORT`                           | `3000`                                | The port to listen on, a whole number from 0 to 65535. `0` takes a free one; the server writes the port it got back to `PORT`.                                   |
| `-H`, `--hostname <host>` | `UPWIND_NODE_HOSTNAME`           | `0.0.0.0`                             | The address to bind. `0.0.0.0` is every IPv4 interface; use `127.0.0.1` behind a proxy on the same machine. An IPv6 address may be written in brackets, `[::1]`. |
| `--origin <url>`          | `UPWIND_NODE_ORIGIN`             | none                                  | The public origin, such as `https://app.example`. See [Behind a reverse proxy](#behind-a-reverse-proxy).                                                         |
| `--cache-dir <dir>`       | `UPWIND_NODE_CACHE_DIR`          | `<project>/.upwind/node-cache`        | Where the runtime cache and the image cache are kept. See [The cache directory](#the-cache-directory).                                                           |
| `--keepAliveTimeout <ms>` | `UPWIND_NODE_KEEP_ALIVE_TIMEOUT` | Node.js's (about 6 s with its buffer) | How long an idle connection stays open after its last answer, as `next start --keepAliveTimeout` sets it. A whole number of milliseconds from 1 to 2147482647.   |
| `--env-file <file>`       |                                  | none                                  | Read variables from the file into the server's environment. May repeat.                                                                                          |
| `-h`, `--help`            |                                  |                                       | Print the command's help. `--help-all` also shows the advanced options, such as `--origin` and `--cache-dir`.                                                    |
| `-v`, `--version`         |                                  |                                       | Print Upwind's version.                                                                                                                                          |

The flag spellings match `next start`'s, including `--keepAliveTimeout`. Invalid values are refused before the server starts:

- `a port must be a whole number from 0 to 65535`
- `a keep-alive timeout must be a whole number of milliseconds from 1 to 2147482647`
- `--origin must be an HTTP(S) origin without a path or credentials, like https://app.example` (or the same for `UPWIND_NODE_ORIGIN`). The value is never printed, in case it holds a secret.

### Environment variables

The server's environment is built in this order, a later source winning:

1. each `--env-file`, in order;
2. the environment `upwind start` runs in;
3. the flags.

```sh
upwind start --env-file .env.production --port 8080
```

The server sets `NODE_ENV=production`, `NEXT_RUNTIME=nodejs` and `NEXT_DEPLOYMENT_ID` (the build's deployment id) for your app. `.env` files in the project are not read by the server on their own; pass them with `--env-file`.

:badge[Next release]{tone="next"} It also sets `NEXT_PRIVATE_RESPONSE_CACHE_TTL=1`, unless you give that variable a value, so that Next.js keeps no page in memory in front of the runtime cache. Up to 0.11.0, a page you have invalidated can still be served as it was for up to 10 seconds.

### Keep-alive behind a load balancer

A client that sends on a pooled connection just as the server closes it gets `ECONNRESET`. Behind a proxy or load balancer that keeps idle connections open longer than about 6 seconds, set `--keepAliveTimeout` above the proxy's idle timeout:

```sh
upwind start --keepAliveTimeout 65000
```

### Slow responses and open streams

:badge[Next release]{tone="next"} Like `next start`, the server limits neither how long a route may take to respond nor how many requests are in progress, open event streams among them. To stop waiting for a slow route, set `UPWIND_NODE_HEADERS_TIMEOUT_MS` to the longest it may take to its response headers, counting the upload of the request; past it the response is `504`. A request in progress takes three file descriptors, where `next start` takes one, so for many thousands of open streams check the limit of the process (`LimitNOFILE=` under systemd, `--ulimit nofile=` in Docker). Up to 0.11.0, a route that takes more than 30 seconds gets `504`, unless the variable is set higher, and a request past 256 in progress gets `503`.

## Run without `upwind`

The artifact runs with Node.js alone. Copy `.arkor/node/` wherever you run it — as a directory, keeping its symbolic links (`cp -a`, `rsync -a`, `tar`) — and start `server.mjs`:

```sh
PORT=8080 UPWIND_NODE_HOSTNAME=127.0.0.1 UPWIND_NODE_CACHE_DIR=/var/lib/shop/cache node server.mjs
```

Configure it with the environment variables in the table above: `PORT`, `UPWIND_NODE_HOSTNAME`, `UPWIND_NODE_ORIGIN`, `UPWIND_NODE_CACHE_DIR` and `UPWIND_NODE_KEEP_ALIVE_TIMEOUT`. There is no flag parsing and no env-file reading in `server.mjs`; use Node.js's own `--env-file` if you need one (`node --env-file=.env.production server.mjs`).

## The cache directory

The server keeps the runtime cache — ISR pages, `fetch` cache, tags — and optimized images on disk, outside the artifact, which is never written to:

```text title="<cache dir>/"
<cache dir>/
├── <deployment id>/  # this build's runtime cache (SQLite)
└── images/           # optimized images, shared by every build served from this root
```

- **Default location.** Under `upwind start`, `<project>/.upwind/node-cache`. Under `node server.mjs`, `.upwind/node-cache` relative to the working directory — or, when the working directory is inside the artifact, `.upwind/node-cache` next to the artifact.
- **Persist it.** Keep the directory across restarts, on a volume in a container, so pages regenerated and images made stay made.
- **One process per build.** A deployment's cache is opened exclusively: a second server for the same build on the same cache directory is refused. To run several processes, give each its own `--cache-dir`. Servers do not share or coordinate their caches.
- **A new build is a new cache.** Each build is a new deployment with its own id, so it starts its own cache scope; the old one is left on disk.
- **Size.** :badge[Next release]{tone="next"} Pages and cached values take up to about half of the free disk; past that, those that have gone longest without a new render are deleted first. See [the limits up to 0.11.0](/docs/concepts/caching#the-nodejs-target).
- **Images.** An optimized image up to 8 MiB is kept for as long as clients are told they may keep it. The images directory holds up to `images.maximumDiskCacheSize` from your `next.config` (`0` keeps none), or by default up to half the free disk where it is; the least recently used go first, and the directory is looked over every hour. :badge[Next release]{tone="next"} If an entry including its metadata would exceed the entire disk allowance, the server skips it and keeps the other images. Within one process, concurrent requests for the same key share a disk read and identical writes. Through 0.10.0, trying to cache an oversized image can evict every other image.

## Behind a reverse proxy

Without `--origin`, the server builds each request's URL from the request's own `Host` header, as plain HTTP. Behind a proxy that terminates TLS, that is the wrong origin. Pass the public origin, and your app sees it whatever the proxy sends:

```sh
upwind start --hostname 127.0.0.1 --port 3000 --origin https://app.example
```

With an origin, the server sets `Host`, `X-Forwarded-Host` and `X-Forwarded-Proto` from it. In every case it **removes** from each incoming request the headers a client could use to speak as the platform or a proxy: `Forwarded`, every `X-Forwarded-*`, `X-Real-IP`, `Via`, every `CF-*`, `x-arkor-*`, `x-upwind-*`, `x-middleware-*` (except `x-middleware-prefetch`), `x-nextjs-*`, `x-invoke-*`, Next.js's own internal headers (`x-next-internal-*`, `next-resume`, `x-prerender-revalidate`, `x-prerender-revalidate-if-generated`, `x-next-cache-tags`, `x-next-prelude-metadata`, `x-next-resume-state-length`, `x-next-revalidate-tag-token`, `x-next-revalidated-tags`), `x-matched-path`, `x-now-route-matches`, `x-invocation-id`, and hop-by-hop headers. Any other `x-next-*` or `x-prerender-*` header reaches your app. How your app reads the visitor's address is [below](#the-visitors-address).

**The client's address.** A header of another name reaches your app, `X-Client-IP` for one. Have the proxy set it on every request, over whatever the client sent, as below, and let nothing but the proxy reach the server. Then name it to what needs the address. For Better Auth that is its [rate limit](/docs/storage/auth#what-production-turns-on), which otherwise counts all visitors as one:

```ts title="auth.ts"
import { defineAuth } from '@stayingupwind/auth';

export const auth = defineAuth({
  advanced: { ipAddress: { ipAddressHeaders: ['x-client-ip'] } },
});
```

**A Server Action's own requests.** Next.js asks your server for the page an action redirects to, and for an action that another page holds. Without `--origin`, those requests go straight to the address the server listens on, as with `next start`, and not to the host a client names. They do not pass your proxy. If the proxy decides who may reach a path, pass `--origin`, so that they go through it too.

```nginx title="/etc/nginx/conf.d/app.conf"
server {
  listen 443 ssl;
  server_name app.example;
  # ssl_certificate and ssl_certificate_key …

  location / {
    proxy_pass http://127.0.0.1:3000;
    proxy_http_version 1.1;
    proxy_set_header X-Client-IP $remote_addr;
  }
}

server {
  listen 80;
  server_name app.example;
  return 301 https://$host$request_uri;
}
```

**Plain HTTP.** With `--origin https://…`, every request reaches your app as HTTPS, so a rule of the app's own on `x-forwarded-proto` never sees plain HTTP. Send those visitors on to HTTPS in the proxy, as the second `server` above does.

Like `next start`, the server gzip-compresses responses for clients that accept gzip; set `compress: false` in `next.config` to leave compression to your proxy. The build records the setting, so rebuild after changing it: a server started on an existing build keeps that build's choice.

A malformed request gets `400` with a short plain-text reason; an unexpected failure gets `500 Internal Server Error`. :badge[Next release]{tone="next"} A request without a `Host`, as the HTTP/1.0 health check of a load balancer can be, is taken to be for `http://localhost:<port>`, as `next start` takes it. Up to 0.11.0, it gets `400`.

### The visitor's address

:badge[Next release]{tone="next"} With no proxy in front, the server sets `X-Forwarded-For` to the address the connection came from, as `next start` does. Behind a proxy it sets none: the connection is the proxy's own, and what a proxy writes in the headers above looks the same as what any client may send. A request is taken for a proxy's when the origin is `https:`, or when it carries `Forwarded`, `Via`, `X-Real-IP`, `CF-Connecting-IP`, `X-Forwarded-For`, `X-Forwarded-Host` or `X-Forwarded-Proto`. In 0.11.0 and earlier the server sets none in either case.

Behind a proxy, have the proxy write the address in a header with a name of your own:

```nginx title="/etc/nginx/conf.d/app.conf"
proxy_set_header X-Client-IP $remote_addr;
```

Your app then reads `x-client-ip`. nginx replaces whatever the client sent under that name, so your app can trust it as long as only the proxy can reach the server, as with `--hostname 127.0.0.1`. With [`@stayingupwind/auth`](/docs/storage/auth#the-rate-limit), name the header in `advanced.ipAddress.ipAddressHeaders`.

What fails outside of any request — an exception thrown from a timer, a promise rejection nothing handles — is logged, and the server keeps running, as `next start` does. Up to 0.9.0, that holds only once the server has loaded a page or a route handler; before that, such a failure ends the process.

## Shutting down

On `SIGINT` or `SIGTERM` the server stops accepting connections and drains for up to **30 seconds**: responses in progress, handler work, `waitUntil` tasks and cache writes. It exits `0` if everything drained, and `1` if it had to stop at the deadline. A crash or the deadline can still interrupt application work — background tasks are not a durable queue. Give your process manager a stop timeout longer than 30 seconds.

:badge[Next release]{tone="next"} Connections with nothing in progress close at once, and each of the others with its response. One stop often arrives as several signals, since a terminal and systemd signal every process of the group, and `upwind start` and package managers pass theirs on: the server drains once, however many come. To end it without waiting, press Ctrl+C again a second or more after the first time; it exits `130`. Up to 0.11.0, the second signal ends the server at once and cuts the responses in progress, and a connection a client keeps open can hold the server for seconds, or until the deadline.

## Run it in production

### Docker

Build inside the image, so native addons match the image's platform:

```dockerfile title="Dockerfile"
FROM node:24 AS build
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci
COPY . .
RUN npx upwind build --target=node

FROM node:24-slim
WORKDIR /srv/app
COPY --from=build /app/.arkor/node ./
ENV PORT=3000 UPWIND_NODE_CACHE_DIR=/var/cache/app
VOLUME /var/cache/app
EXPOSE 3000
CMD ["node", "server.mjs"]
```

Adapt the install step to your package manager. The runtime stage needs nothing but Node.js and the artifact. Pass secrets with `docker run -e` or `--env-file`, not in the image. Both stages must use the same Node.js major version and the same C library (both Debian-based here), so `sharp`'s binding fits.

### systemd

```ini title="/etc/systemd/system/app.service"
[Unit]
Description=app (Upwind on Node.js)
After=network.target

[Service]
WorkingDirectory=/srv/app
ExecStart=/usr/bin/node /srv/app/server.mjs
Environment=PORT=3000 UPWIND_NODE_HOSTNAME=127.0.0.1 UPWIND_NODE_ORIGIN=https://app.example
Environment=UPWIND_NODE_CACHE_DIR=/var/cache/app
EnvironmentFile=/etc/app/secrets.env
KillSignal=SIGTERM
TimeoutStopSec=40
Restart=on-failure

[Install]
WantedBy=multi-user.target
```

`/srv/app` here is a copy of `.arkor/node/`. `TimeoutStopSec` is above the server's 30-second drain.

## What this target does not provide

These are refused at build time on the Node target, because nothing on a plain Node.js server would run them:

| Feature                                                     | Message                                                                                                                           |
| ----------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------- |
| Cron jobs, route gates, `deploy.storage`, `deploy.cspNonce` | `native Node deployments do not provide host cron jobs, route gates, Cloudflare storage bindings, or edge CSP nonces`             |
| `deploy.bindings`                                           | `native Node deployments do not provide the Cloudflare resources named in deploy.bindings (<names>)`                              |
| An `import` of a `cloudflare:` module                       | `native output imports a Cloudflare-only module: <file>`                                                                          |
| Durable Objects, Containers, Cloudflare Workflows           | `native Node deployments do not provide Cloudflare Durable Objects, Containers, or Workflows`                                     |
| A host's instrumentation or Workflow World                  | `native Node deployments do not support host instrumentation or a host Workflow World; project instrumentation remains supported` |
| Go Proxy, Go Route Handlers                                 | `Go Proxy requires the cloudflare target`, `Go Route Handlers require the cloudflare target`                                      |
| [Python Functions](/docs/develop/runtimes#python-functions) | `Python Functions (<file>) require the cloudflare target`                                                                         |

Upwind's storage — the databases, key-value stores and buckets in [Storage](/docs/storage/overview) — is Cloudflare storage, and is unavailable on this target: the build starts no local storage, and the server binds none. Schedule recurring work with your own scheduler (a systemd timer, cron, your platform's jobs) calling your routes.

What does work: routing, middleware and `proxy.ts`, streaming and Partial Prerendering, Server Actions, React Server Components, ISR and tag invalidation, image optimization, and your project's own `instrumentation.ts`.

The route segment config `maxDuration` and `preferredRegion` is not applied, as under `next start`. See [Time limits and regions](/docs/develop/runtimes#time-limits-and-regions).

There is no Cloudflare edge in front and no coordination between servers. Several servers behind a load balancer each keep their own cache, and a tag invalidated on one is not invalidated on the others. A [`cacheHandler` or `cacheHandlers` of your own](/docs/concepts/caching#your-own-cache-handlers) can keep data where they all read it, but not pages.

A Node artifact cannot be deployed with `upwind deploy` (``this is a native Node artifact; use `upwind start`, or rebuild for Cloudflare before deploying``), and `upwind deploy` never builds one (``a native Node artifact is started with `upwind start`, not uploaded as Workers``).

## Troubleshooting

| Message                                                                                 | What to do                                                                                      |
| --------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------- |
| ``no native artifact was found; run `upwind build --target=node` first``                | Build for Node first. A Cloudflare build in `.arkor/` is not a Node artifact.                   |
| `unsupported native artifact format`                                                    | `.arkor/node/manifest.json` was written by another version of the adapter. Build again.         |
| `` `--target` must be `cloudflare` or `node` ``                                         | Fix the flag.                                                                                   |
| `@stayingupwind/adapter: target … conflicts with UPWIND_BUILD_TARGET=…`                 | Your adapter's `target` disagrees with `--target` or `UPWIND_BUILD_TARGET`. Remove one.         |
| `ECONNRESET` at your proxy or client                                                    | Set `--keepAliveTimeout` above the proxy's idle timeout.                                        |
| A second server of the same build fails to start                                        | Its build's cache is open in the first one. Give each process its own `--cache-dir`.            |
| `Error: … was compiled against a different Node.js version` or a missing native binding | A native addon was built on another platform or Node.js version. Build where you run.           |
| Images are served at full size                                                          | `sharp` was not found beside `next` when you built. Install it in the project, and build again. |

**A 504 during an upload or a slow render.** In 0.11.0 and earlier, the server waits 30 seconds for a route's response headers, the time the upload takes included. Set [`UPWIND_NODE_HEADERS_TIMEOUT_MS`](/docs/reference/environment-variables) at startup to change that. A body already streaming can continue past the deadline. :badge[Next release]{tone="next"} It waits as long as the route takes, so a 504 comes only where that variable is set.

**A 503 under load.** 0.11.0 and earlier take 256 requests at a time. Each counts until both its handler and its response have finished. Check for long streams and handlers still working after sending a response before increasing client concurrency. :badge[Next release]{tone="next"} [There is no such limit](#slow-responses-and-open-streams).

## Related

::::cards
:::card{title="Deploy to Cloudflare" href="/docs/deploy/cloudflare"}
The default target, with an edge in front and nothing to run yourself.
:::

:::card{title="Other hosts" href="/docs/deploy/other-hosts"}
Take the Cloudflare bundle in `.arkor/` to a host that serves it.
:::

:::card{title="Environment variables" href="/docs/develop/environment-variables"}
What your app reads from the environment, and where it comes from.
:::

:::card{title="CLI reference" href="/docs/reference/cli"}
Every command and flag of `upwind`.
:::
::::
