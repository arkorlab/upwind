---
title: The front door and /__upwind
description: What `upwind dev` puts in front of your Next.js dev server — the `/__upwind` endpoints, the rules they keep, how the prefix is reserved inside Next.js, WebSockets, and restarts.
sidebar: Front door
---

`upwind dev` runs your project's own Next.js dev server, and puts a thin **front door** in front of it on the same port. The front door answers Upwind's own paths under `/__upwind`, the way a deployment's edge answers the platform's own paths, and hands every other request to Next.js. This page explains what the front door is, what each endpoint answers, the rules that keep those endpoints private to your machine, and how the dev server restarts.

::diagram{name="development" alt="A browser sends every request to the front door on localhost:3000. Requests under /__upwind — the run's status and health — are answered by the front door itself. Everything else goes to your Next.js dev server in the same process. Local state lives under .upwind/: the database, KV, blob storage and Durable Objects, which your code reads through @stayingupwind/sdk."}

## What the front door is

The front door is a Node.js `http.Server` that `upwind dev` owns. Next.js runs **in the same process**, behind it, started the way Next.js documents a [custom server](https://nextjs.org/docs/app/guides/custom-server):

```text nocopy
client → upwind's http.Server
          ├─ /__upwind, /__upwind/…  → answered by upwind; Next.js never sees it
          └─ everything else         → next({ dev: true }) → prepare() → getRequestHandler()
upgrade  → Next.js's own upgrade listener (HMR, the error overlay)
```

`next({ dev: true })` is a thin wrapper over the same request handlers the `next dev` worker runs. So the bundler (Turbopack, Next.js 16's default), Fast Refresh, the error overlay and the request log are Next.js's own — in this process, on this port, with no second server and no proxy hop in between.

What changes is only what surrounds Next.js:

- **The banner** is Upwind's, since `next dev`'s parent process, which prints Next.js's own, is not running.
- **`/__upwind`** is answered before Next.js is asked.
- **Local storage** — D1, KV, R2 and Durable Objects, and Workers AI with `--remote-ai` — is bound in this process before Next.js evaluates any of your modules, so your code finds it through `@stayingupwind/sdk`. It is kept under `.upwind/`. The front door does not serve it; your code reads it. See [Storage](/docs/storage/overview).
- **`AGENTS.md`** is kept the way your Next.js release's `next dev` keeps it.

### The order things start in

1. **The socket is bound first.** `/__upwind` answers from that moment — while Next.js is still compiling, while a compile is failing, and even if Next.js never starts. What you ask when nothing works must not depend on the thing that is not working.
2. The address for the prefix reservation is checked and published to Next.js (below).
3. The banner prints the address.
4. `/__upwind/auth`'s route and secret are prepared, when the project uses `@stayingupwind/auth`.
5. Local storage is started.
6. Next.js is constructed with the port that was actually bound, and prepared.

Every request that is not for `/__upwind` waits for Next.js to be ready. If Next.js fails to start, the requests that were waiting are answered `500 Internal Server Error`, rather than left hanging.

```console nocopy
  upwind 0.4.0 dev
  - Local:     http://localhost:3000
  - Internal:  http://localhost:3000/__upwind

  Applying modifyConfig from upwind
✓ Running next.config.ts took 47ms
  ✓ Next.js 16.4.5 ready in 1127ms
```

The two lines between come from Next.js as it loads `next.config`.

## The endpoints

| Path                            | Method        | Answers                                                                      |
| ------------------------------- | ------------- | ---------------------------------------------------------------------------- |
| `/__upwind`                     | `GET`, `HEAD` | What this run is: versions, address, project directory, the adapter it named |
| `/__upwind/health`              | `GET`, `HEAD` | `200` once Next.js is ready, `503` while it is starting                      |
| `/__upwind/auth/…`              | any           | Not the front door's: handed to Next.js, see [below](#__upwindauth)          |
| anything else under `/__upwind` | `GET`, `HEAD` | `404`, listing the endpoints that exist                                      |

Every answer is JSON, pretty-printed, with these headers:

| Header           | Value                                                                                   |
| ---------------- | --------------------------------------------------------------------------------------- |
| `content-type`   | `application/json; charset=utf-8`                                                       |
| `cache-control`  | `no-store`                                                                              |
| `x-upwind-run`   | An id of this run, so a tool can tell this front door from another one on the same port |
| `content-length` | The body's length, also on a `HEAD`, which has no body                                  |

### `/__upwind`

```console
$ curl -s http://localhost:3000/__upwind
{
  "upwind": "0.4.0",
  "next": "16.4.5",
  "ready": true,
  "address": "http://localhost:3000",
  "prefix": "/__upwind",
  "projectDir": "/home/you/my-app",
  "adapter": "/home/you/my-app/node_modules/@stayingupwind/adapter/dist/index.js",
  "startedAt": "2026-10-20T08:22:21.884Z",
  "readyInMs": 1127,
  "endpoints": [
    "/__upwind",
    "/__upwind/health"
  ]
}
```

| Field        | Type             | What it is                                                                                              |
| ------------ | ---------------- | ------------------------------------------------------------------------------------------------------- |
| `upwind`     | string or `null` | The `upwind` version running                                                                            |
| `next`       | string or `null` | The project's Next.js version; `null` until Next.js is ready                                            |
| `ready`      | boolean          | Whether Next.js has finished preparing                                                                  |
| `address`    | string or `null` | The address to open, as the banner shows it                                                             |
| `prefix`     | string           | Always `/__upwind`                                                                                      |
| `projectDir` | string           | The project's absolute path                                                                             |
| `adapter`    | string or `null` | The `@stayingupwind/adapter` file the run resolved from the project, or `null` when it is not installed |
| `startedAt`  | string           | When the run started, ISO 8601                                                                          |
| `readyInMs`  | number or `null` | How long Next.js took to be ready; `null` until it is                                                   |
| `endpoints`  | array            | Every path this front door answers                                                                      |

### `/__upwind/health`

```console
$ curl -s http://localhost:3000/__upwind/health
{
  "status": "ready",
  "uptimeMs": 4210
}
```

While Next.js is starting, it answers `503` with `"status": "starting"`. So a script can wait for the dev server the way it would wait for any service — ask until it says yes:

```sh
until curl -sf http://localhost:3000/__upwind/health > /dev/null; do sleep 1; done
```

`/__upwind/health/`, with a trailing slash, answers the same.

### Errors

| Status | When                                                               | Body                                                                                                |
| ------ | ------------------------------------------------------------------ | --------------------------------------------------------------------------------------------------- |
| `403`  | A host name in the request is not one of this machine's (below)    | `{ "error": "/__upwind is answered for this machine's own names only", "host": …, "forwarded": … }` |
| `405`  | A method other than `GET` or `HEAD`. Also sends `allow: GET, HEAD` | `{ "error": "POST is not allowed under /__upwind", "allow": "GET, HEAD" }`                          |
| `404`  | A path nothing answers                                             | `{ "error": "no upwind endpoint at /__upwind/stauts", "endpoints": [ … ] }`                         |

They are checked in that order: the host first, then the method, then the path. A typo in a tool's URL gets a `404` that lists what exists, rather than looking like a server that is not running.

## The rules every endpoint keeps

`/__upwind` describes your machine — `projectDir` is where your project is on disk — so the endpoints keep four rules:

- **`GET` and `HEAD` only.** A page on another origin can _send_ a request to your dev server's port. Nothing here changes state, and anything that ever does will need more than a method.
- **Never an `access-control-allow-origin` header.** Another origin can send a request, but the browser will not let it read the answer. The same-origin policy is the whole of the protection, so no CORS header is ever written.
- **`cache-control: no-store`.** Every answer describes a moment.
- **Only this machine's names.** The front door answers only when **every** host name the request carries — in `Host`, and in each comma-separated value of `X-Forwarded-Host` — is:
  - an IP address literal (`127.0.0.1`, `[::1]`, `192.168.1.20`);
  - `localhost`, or a name ending in `.localhost`; or
  - the name you passed to `--hostname`, compared as a browser sends it (its ASCII `xn--` form, without a trailing dot).

  This stops a DNS-rebinding attack: a page served from `evil.test:3000`, a name whose DNS points at your machine, would otherwise be same-origin with these endpoints and could read where your project is. A request without a `Host` header is refused.

These rules apply only to `/__upwind`. Your app is Next.js's to answer, under whatever name you put in front of it, and Next.js applies its own checks to cross-site dev requests.

### Who can reach the port

| Release                                        | `upwind dev` listens on, by default | The banner shows        |
| ---------------------------------------------- | ----------------------------------- | ----------------------- |
| 0.4.0                                          | Every interface, as `next dev` does | `http://localhost:3000` |
| Next release :badge[Next release]{tone="next"} | `127.0.0.1` only                    | `http://127.0.0.1:3000` |

On 0.4.0, anyone who can reach your machine's port 3000 can reach `/__upwind` through an IP address, which is a trusted name. Pass `-H localhost` (or `-H 127.0.0.1`) to keep the server to this machine. `-H 0.0.0.0` opens it to the network on either release.

## Which paths are `/__upwind`

The front door claims a path when it is `/__upwind` or begins with `/__upwind/`, either as written or once its escapes are decoded:

| Request path           | Who answers        | Why                                                                                                                     |
| ---------------------- | ------------------ | ----------------------------------------------------------------------------------------------------------------------- |
| `/__upwind/health`     | Front door         | The prefix as written                                                                                                   |
| `/%5F%5Fupwind/health` | Front door         | It decodes to the prefix. Next.js matches its filesystem routes decoded, so a catch-all route would otherwise answer it |
| `/app/../__upwind`     | Front door         | Dot segments are resolved before anything else, as a URL resolves them                                                  |
| `/__upwind%2Freport`   | Your app           | `%2F` is data inside a segment, not a separator, so this is one segment                                                 |
| `//docs/__upwind`      | Your app           | A path starting `//` is still a path; Next.js treats it as `/docs/__upwind`                                             |
| `/docs/__upwind`       | Your app           | The prefix is claimed at the root only, whatever your `basePath`                                                        |
| `/fr/__upwind`         | Your app           | Locales do not apply to the prefix                                                                                      |
| `/__upwind/auth/…`     | Your app           | The one subtree under the prefix that your project serves                                                               |
| `/__upwind/%61uth/…`   | Front door (`404`) | Under a literal prefix, only a literal `auth` is handed on (below)                                                      |

### `/__upwind/auth`

`@stayingupwind/auth` serves its routes at `/__upwind/auth`, from a route `upwind dev` writes into your project before Next.js reads `app/`. So that subtree is handed to Next.js like any other request, before any of the rules above apply — it is your app's request, and it is not `GET`-only.

Under the literal prefix, only the literal spelling `auth` is handed on. `/__upwind/%61uth/sign-in` is answered by the front door with a `404`. That is deliberate: the reservation inside Next.js (below) matches the raw path and cannot exclude every way of encoding `auth`, so handing that spelling on would send it back and forth between the two. See [Authentication](/docs/storage/auth).

## The prefix is reserved twice

In the ordinary case, `/__upwind` never reaches your app's router, because the front door answers it first. But a request can also reach Next.js's router **from inside**: a middleware that rewrites to `/__upwind/…`, or a request Next.js makes of itself. Without a reservation, a catch-all route of yours (`app/[...slug]/page.tsx`) would answer it.

So the prefix is reserved a second time, inside Next.js's own routing:

1. `upwind dev` makes sure the adapter is loaded. If nothing names an adapter — no `adapterPath` in `next.config` and no `NEXT_ADAPTER_PATH` — it sets `NEXT_ADAPTER_PATH` to the `@stayingupwind/adapter` your project installed.
2. It publishes its own address to the process that loads `next.config`, in `UPWIND_DEV_ADDRESS`. Because Next.js runs in the same process, that is this one.
3. In `phase-development-server`, the adapter's `modifyConfig` puts two rules at the **head** of `beforeFiles`, ahead of the filesystem:

```ts title="Generated rewrites (beforeFiles)" nocopy
{ source: '/__upwind', destination: 'http://127.0.0.1:3000/__upwind', basePath: false, locale: false },
{ source: '/__upwind/:path((?!auth$|auth/).*)', destination: 'http://127.0.0.1:3000/__upwind/:path', basePath: false, locale: false },
```

`basePath: false` and `locale: false` make the rules match exactly the paths the front door claims: the root prefix, not `/docs/__upwind` or `/fr/__upwind`. The `auth` subtree is left to your app.

4. Your own rewrites stay in the list you declared them in. One whose destination is a path under `/__upwind` is pointed at the front door's address instead, because Next.js resolves a rewrite's result without re-entering the rewrite phases, and a dynamic route of yours would claim it. A destination is left alone when it names another host, when it is under your `basePath` or a locale (unless the rule says `basePath: false` or `locale: false`), or when it is under `/__upwind/auth`.

The rewrite carries no headers of Upwind's own, and Next.js's proxy replaces `Host` with the front door's address and puts the client's name in `X-Forwarded-Host`. That is why the front door checks every forwarded name too: otherwise it would trust a request it made to itself on behalf of someone it should not.

### When the reservation is not made

| Situation                                                                                | What happens                                                                                                                                                           |
| ---------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| A plain `next dev`                                                                       | Nothing is changed. There is no front door to send the prefix to, and a rewrite to a port nothing listens on is worse than no reservation                              |
| `@stayingupwind/adapter` is not installed                                                | `upwind: @stayingupwind/adapter is not installed in this project, so nothing reserves /__upwind inside Next.js's own routing — this server still answers it first`     |
| The socket has no address a rewrite can name, or the address does not answer as this run | `upwind: no address of this socket can be named in a Next.js rewrite, so nothing reserves /__upwind inside Next.js's own routing — this server still answers it first` |

In each case the front door still answers `/__upwind` first. What is lost is only the protection against requests that reach the prefix from inside Next.js.

`upwind dev` always writes an IPv4 loopback address for a socket on every interface, since a rewrite destination cannot hold an IPv6 literal. A hand-set `UPWIND_DEV_ADDRESS` is checked, and the adapter fails the dev server's config load when it is not an origin it can use:

| `UPWIND_DEV_ADDRESS`          | Error                                                                                 |
| ----------------------------- | ------------------------------------------------------------------------------------- |
| Not a URL                     | `@stayingupwind/adapter: UPWIND_DEV_ADDRESS is not a URL: "…"`                        |
| Not `http:` or `https:`       | `… has to be an http(s) address: "…"`                                                 |
| Has a path, query or fragment | `… has to be an origin and nothing more, so no path, query or fragment: "…"`          |
| Has a user name or password   | `… cannot carry credentials: "…"`                                                     |
| An IPv6 address               | `… cannot be an IPv6 address, because Next.js cannot compile one into a rewrite: "…"` |

## `/__upwind` on a deployment :badge[Next release]{tone="next"}

A deployed app has no front door, but the prefix is still the platform's. The edge that `upwind deploy` puts on your account answers one path itself, `/__upwind/deployment`, before the deployment is asked. A deploy uses it to check that a new edge version serves the deployment it was uploaded for, before giving it any traffic:

```json nocopy
{
  "deploymentId": "dpl_…",
  "manifestId": "…",
  "versionId": "…",
  "manifest": { "kv": true, "r2": true }
}
```

It is answered with `cache-control: no-store`. Every other request goes on to the edge as usual.

## WebSocket upgrades

The front door never answers a WebSocket. Every upgrade goes to Next.js's own upgrade listener on the same server.

- **In 0.4.0**, that listener is what Hot Module Replacement and the error overlay speak over, and nothing else.
- **In the next release** :badge[Next release]{tone="next"}, upgrades that are not Next.js's own HMR then run through your app's routing — `proxy.ts`, rewrites, headers, cookies — to a WebSocket Route Handler. Accepted connections close when the dev server stops or restarts. See [WebSockets](/docs/develop/websockets).

## Restarts

`upwind dev` is two processes: a **supervisor**, and the **child** that runs the front door and Next.js. A restart has to be a new process, because what it throws away is everything the old one loaded.

- **Exit code 77 means "start me again".** It is Next.js's own `RESTART_EXIT_CODE`. The child exits with it, and the supervisor starts a new child.
- **What restarts the server:** a change to `next.config` (every file name your Next.js release looks for), the error overlay's restart button, a change to your auth configuration, and a change to the source of a Durable Object class. Changes are settled for 150 ms, so a burst of saves restarts once.
- **The message:** `upwind: next.config.ts changed; restarting...`.
- **The port is kept.** The child tells the supervisor which port it bound, so a restart lands on the same port — even after `--port 0`, or if another process has since taken the port you first asked for.
- **Signals are forwarded.** Ctrl-C stops the child and then the supervisor. A child that has not exited 2 seconds after the signal is killed. Local storage gets 1.5 seconds to close.

A `next.config` that no longer loads ends the run instead of restarting it.

## Ports, host names and flags

| Flag                              | Default                                             | What it does                                                                                                                                                                |
| --------------------------------- | --------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `[directory]`                     | `.`                                                 | The project to run                                                                                                                                                          |
| `-p`, `--port <port>`             | `$PORT`, else `3000`                                | The port. Digits only, `0` to `65535`. If it is in use, the next port is tried, up to 10 times: `upwind: port 3000 is in use, trying 3001 instead`                          |
| `-H`, `--hostname <host>`         | Every interface (0.4.0); `127.0.0.1` (next release) | The address to bind. `[::1]`, as copied from a browser, is accepted                                                                                                         |
| `--remote-ai`                     | Off                                                 | Use real Workers AI on your Cloudflare account, with `CLOUDFLARE_ACCOUNT_ID` and `CLOUDFLARE_API_TOKEN`. Without it there is no local AI: a call gives a clear opt-in error |
| `-v`, `--version`, `-h`, `--help` | —                                                   | Print the version, or the usage                                                                                                                                             |

`next dev`'s other flags — `--experimental-https`, `--inspect`, `--turbopack`, `--webpack` — are refused, not quietly ignored. The [CLI reference](/docs/reference/cli) lists every command and flag.

When your Next.js is older than the newest release with security fixes that Upwind knows of, the banner says so under the ready line, with a link to the advisory. Nothing is refused; a development run is the one that optimizes images itself, so it is worth knowing.

## Troubleshooting

| Symptom                                                           | Cause                                                                                                         | Fix                                                                                                                    |
| ----------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------- |
| `/__upwind` answers `403`                                         | You opened the server under a name that is not an IP address, `localhost`, `*.localhost` or your `--hostname` | Use `http://localhost:3000`, or start with `-H <that name>`                                                            |
| `/__upwind/health` stays `503`                                    | Next.js has not finished preparing, or failed to                                                              | Read the terminal: Next.js's own error is printed there                                                                |
| A catch-all route answers `/__upwind/…` reached through a rewrite | The reservation was not made (see the warnings above)                                                         | Install `@stayingupwind/adapter` as a dev dependency                                                                   |
| `--inspect` is refused                                            | `upwind dev` does not implement `next dev`'s other flags                                                      | Use `next dev --inspect` for a session that needs the inspector; `/__upwind` and the front door are not there under it |

See [Troubleshooting](/docs/resources/troubleshooting) for more.

## Related

::::cards
:::card{title="Dev server" href="/docs/develop/dev-server"}
Everything `upwind dev` does for you, day to day.
:::

:::card{title="How it works" href="/docs/concepts/how-it-works"}
Where the front door fits among the adapter, the runtime and the edge.
:::

:::card{title="CLI reference" href="/docs/reference/cli"}
Every command and flag of `upwind`.
:::

:::card{title="WebSockets" href="/docs/develop/websockets" badge="Next release"}
WebSocket Route Handlers in development and on Workers.
:::
::::
