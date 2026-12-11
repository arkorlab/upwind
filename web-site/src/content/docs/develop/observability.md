---
title: Logs and errors
sidebar: Logs and errors
description: Where your app's logs go in development, preview and deployment, what the runtime itself logs, `instrumentation.ts`, source maps, Workers Logs, and the SDK's `setLogContext`, `captureException` and `setErrorFilter`.
---

An Upwind app logs the way a Next.js app logs: `console.log` in server code, Next.js's own request log in development, and `instrumentation.ts` for anything you want to hook into every request. What changes is where those lines end up once the app runs as Cloudflare Functions, and what the runtime around your app adds. This page covers each stage, the errors the runtime reports itself, the SDK helpers for tying logs to your users, and the ones for reporting the errors your app catches to a host's error reporter.

## Before you begin

- Decide where you need to read logs: on your machine (`upwind dev`, `upwind preview`) or from a deployment (the Cloudflare dashboard).
- Know your release. `deploy.logs`, `upwind preview`, `@stayingupwind/sdk/logs` and `@stayingupwind/sdk/errors` are in the next release. In 0.4.0, the release on npm, logs are what Next.js prints under `upwind dev` and `upwind build`.

:::prompt{title="Report every server error with request context" description="Paste into a coding agent in your Upwind project. It adds an instrumentation.ts onRequestError hook that logs one structured line per error, and checks it in development."}
Add server-side error logging to this Next.js app that works in Upwind's Cloudflare Functions.

1. Look for an existing `instrumentation.ts` (or `.js`) at the project root or in `src/`. If one exists, add to it instead of replacing it, and keep its `register` as it is.
2. Export `onRequestError(error, request, context)` from it (types: `Instrumentation.onRequestError` from `next`). It must call `console.error(JSON.stringify({ level: 'error', message, digest, path: request.path, method: request.method, routePath: context.routePath, routeType: context.routeType }))`, where `message` is `error.message` when `error` is an `Error` and `String(error)` otherwise, and `digest` is `error.digest` when present. Do not log request headers, cookies or bodies.
3. Do not add an APM or tracing SDK that patches Node.js's module loader (`require-in-the-middle`, `import-in-the-middle`): Upwind's build refuses it.
4. Create `app/api/boom/route.ts` with a `GET` that throws `new Error('boom')`. Start the `dev` script with the package manager this project uses, wait for `http://localhost:3000/__upwind/health` to answer 200, request `http://localhost:3000/api/boom`, and confirm the dev server's output shows the JSON line with `"message":"boom"`. Stop the dev server and delete `app/api/boom/route.ts`.
5. Run the `build` script and confirm it succeeds.

Do not change other routes, `next.config.*` or dependencies. Report the final contents of `instrumentation.ts` and the JSON line you saw.
:::

## Where logs go

| Stage                        | Your `console.*`                     | Next.js's request log and errors  | Runtime and edge logs                           |
| ---------------------------- | ------------------------------------ | --------------------------------- | ----------------------------------------------- |
| `upwind dev`                 | The terminal                         | The terminal, as under `next dev` | `upwind:` lines in the terminal                 |
| `upwind build`               | The terminal (while pages prerender) | The terminal                      | `@stayingupwind/adapter:` lines in the terminal |
| `upwind preview`             | The terminal                         | —                                 | The terminal                                    |
| `upwind deploy` (Cloudflare) | Each Function's Worker logs          | —                                 | The Function's and the edge's Worker logs       |
| `upwind start` (Node.js)     | The server's stdout and stderr       | —                                 | The server's stdout and stderr                  |

`upwind preview`, `upwind deploy` and `upwind start` are in the next release.

### In development

`upwind dev` runs your project's own Next.js in the same process, so everything `next dev` prints is printed: the compile messages, the request log, your `console.*` output, and errors with their stacks, mapped to your source by Next.js. The error overlay in the browser shows the same errors. Upwind's own lines start with `upwind:`. See [The dev server](/docs/develop/dev-server).

### In a preview :badge[Next release]{tone="next"}

`upwind preview` runs the built Functions, the edge and the runtime cache under Miniflare, and prints what every Worker logs to the terminal, your Functions' `console.*` included. Use it to see what a deployment will log, from the bundle that will be deployed. Errors are not mapped to your source: the stacks point into the bundled code. See [Preview](/docs/deploy/preview).

### In a deployment :badge[Next release]{tone="next"}

On Cloudflare, each Function is a Worker named `<project>-<deployment>-app` (and `-app-2`… in a split build, `-mw` for the middleware). The edge is `<project>-edge`. Their logs are Cloudflare's:

- **Workers Logs** keeps them for search in the Cloudflare dashboard, once you turn it on with `deploy.logs` (below).
- **Live tail** streams a Worker's logs as they happen, from the dashboard or with Cloudflare's `wrangler tail <worker-name>`. It needs no setting.

What a cron job was answered is in the edge's logs. [Deploy to Cloudflare](/docs/deploy/cloudflare) has the full list of Workers a deploy makes.

### Turn on Workers Logs :badge[Next release]{tone="next"}

```jsonc title="upwind.jsonc"
{
  "deploy": {
    "logs": true,
  },
}
```

`deploy.logs` defaults to `false`. With `true`, `upwind deploy` uploads every Function with Workers observability enabled, so Cloudflare keeps their logs and you can query them in the dashboard. Cloudflare's own Workers Logs limits and pricing apply. It takes effect from the next deploy.

## What the runtime logs

Most failures are Next.js's to report: an error thrown while rendering or in a Route Handler is logged by Next.js and answered with your error page, and `onRequestError` in `instrumentation.ts` sees it.

A failure **before Next.js answers** — while the Function routes the request, reads the cache or prepares the render — is the runtime's own. It is logged with `console.error` and answered `500` with `content-type: text/plain; charset=utf-8`:

| Release      | Logged                                                | Response body                                                                                                                                                 |
| ------------ | ----------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 0.4.0        | `next-runtime: request failed` and the error          | `Internal Server Error: <message>`, the error's message cut to 200 characters with control characters replaced, or `Internal Server Error` when there is none |
| Next release | `next-runtime: request failed (<uuid>)` and the error | `Internal Server Error (<uuid>)`                                                                                                                              |

In the next release the body carries only a reference, and the log line carries the same UUID. Search the Function's logs for the UUID a user reports to find the error and its stack.

The runtime also writes warnings as one JSON object per line, for log search:

```json nocopy
{ "level": "warn", "msg": "next-runtime: …" }
```

### What the build logs

The adapter prints its findings at the end of `next build`, each line starting with `@stayingupwind/adapter:`. Warnings are worth reading: an edge-runtime route that serves no shell, a missing `NEXT_DEPLOYMENT_ID`, a config file that asks for something the host does not offer. A failed audit stops the build and lists each problem; see [Runtimes](/docs/develop/runtimes#the-build-time-audits).

## `instrumentation.ts`

Next.js's [instrumentation hook](https://nextjs.org/docs/app/guides/instrumentation) works unchanged:

```ts title="instrumentation.ts"
import type { Instrumentation } from 'next';

export function register() {
  // Runs once per isolate, before the Function answers its first request.
}

export const onRequestError: Instrumentation.onRequestError = (error, request, context) => {
  const message = error instanceof Error ? error.message : String(error);
  console.error(
    JSON.stringify({
      level: 'error',
      message,
      path: request.path,
      method: request.method,
      routePath: context.routePath,
      routeType: context.routeType,
    }),
  );
};
```

- **It travels in every Function.** The hook is bundled into the `app` Function and the `middleware` Function, and into every app Function of a split build, because Next.js runs it before either.
- **`register()` runs per isolate.** A Function isolate serves many requests and can be started and discarded at any time; there is no single long-lived process.
- **It is weighed with every Function.** What the hook imports is in each of them. A large SDK imported here grows them all; see [Large applications](/docs/develop/large-apps).
- **No loader hooks.** SDKs that auto-instrument Node.js by patching its module loader (`require-in-the-middle`, `import-in-the-middle`) fail the build: `a module-loader hook survived bundling`. Use the SDK's manual or edge setup.
- **Sentry's Next.js SDK** finds `Symbol.for('__SENTRY_SAFE_RANDOM_ID_WRAPPER__')` on the global, answered per request, so its reads of the clock and random values run outside a prerender. See [Runtimes](/docs/develop/runtimes#what-libraries-find-on-the-global).
- **On the Node.js target** (next release), the project's instrumentation is preserved.

A host can add hooks of its own beside yours with `createAdapter({ instrumentationModules })`. Its `register` and `onRequestError` run first, inside a `try`, and yours run after. The [adapter reference](/docs/reference/adapter) covers host options.

## Attach your own IDs to logs :badge[Next release]{tone="next"}

`setLogContext` from `@stayingupwind/sdk/logs` tags an invocation's logs with identifiers your app already knows, such as a user and a tenant:

```ts title="app/api/orders/route.ts"
import { setLogContext } from '@stayingupwind/sdk/logs';
import { after } from 'next/server';

import { authenticate, listOrders } from '@/lib/orders';

export async function GET(request: Request) {
  const session = await authenticate(request);
  const context = { userId: session.userId, tenantId: session.tenantId };
  after(() => {
    setLogContext(context);
  });
  return Response.json(await listOrders(session));
}
```

```ts
function setLogContext(context: Readonly<Record<string, string>>): boolean;
```

- **Call it once per invocation, with the whole map.** It writes one structured `console.log` record, synchronously, and returns `true`.
- **Limits:** at most 16 entries; each key 1–64 characters; each value a string of at most 200 characters; the whole record, envelope included, at most 4,096 UTF-8 bytes.
- **Invalid input is rejected whole**, never shortened: it returns `false` for a map past the limits, a non-string value, a class instance, a getter or proxy that cannot be read safely, or a console that throws. Nothing is logged then.
- **No reserved keys.** Use any names. Pass identifiers, never cookies, tokens or credentials.
- **Nothing else happens.** No network request, no console wrapper, no promise, no global request state.
- **Schedule it with `after()`**, using values you captured from your authentication, so it runs after the response. Do not add a cookie read to a shared layout just to log: it changes caching and prerendering.

The record is a JSON log line with `"message":"upwind.custom-context.v1"`, following Cloudflare's structured logging, so you can search Workers Logs by it. A host that understands the marker can attach the map to the invocation's other log lines, including ones written before the call. Middleware and the app run in separate Functions, so each is a separate invocation.

## Report caught exceptions :badge[Next release]{tone="next"}

`captureException` from `@stayingupwind/sdk/errors` hands an error your code caught, in the browser or on the server, to the host's error reporter, with tags to file it under:

```tsx title="app/settings/save-button.tsx"
'use client';

import { captureException } from '@stayingupwind/sdk/errors';

export function SaveButton({ save }: { save: () => Promise<void> }) {
  return (
    <button
      onClick={async () => {
        try {
          await save();
        } catch (error) {
          captureException(error, { tags: { area: 'settings', action: 'save' } });
          alert('Could not save. Try again.');
        }
      }}
    >
      Save
    </button>
  );
}
```

```ts
type ErrorTags = Readonly<Record<string, string>>;
interface CaptureContext {
  readonly tags?: ErrorTags | undefined;
}
function captureException(error: unknown, context?: CaptureContext): void;
```

- **It forwards the value as is**, with the context as you gave it, to a reporter the host installs on `globalThis` at `Symbol.for('@stayingupwind/errors/captureException/v1')`, read at the moment of the call.
- **In the browser and on the server**, wherever the host installs a reporter. Without one it does nothing. That includes `upwind dev` and a deployment made by `upwind deploy`, which install none. The host decides delivery.
- **Tags are labels, not data.** At most 16; each key 1–32 characters of `A-Z a-z 0-9 _ . : -`; each value a string of at most 200 characters. The host leaves out a tag outside those limits whole, never shortened, and reports the exception all the same. Never put a secret, anything a visitor typed, a URL with its query, or a value unique to one request (a request or session ID) in a tag. A tag set in the browser is sent from the visitor's browser, so that visitor can read it.
- **It never throws.** A failure inside the reporter is caught, so your own error handling stays in control.
- **It is safe to import during server rendering.**
- **Not from `onRequestError`.** A host that reports a server's errors already reports the ones Next.js passes to your `onRequestError`; calling `captureException` there reports each twice.

### Leave out expected errors

`setErrorFilter` tells the host which errors not to report. Call it once in each runtime whose errors it judges: in `instrumentation-client.ts` for the browser, and in `register()` in `instrumentation.ts` for the server.

```ts title="instrumentation-client.ts"
import { setErrorFilter } from '@stayingupwind/sdk/errors';

// A fetch aborted because the visitor left the page is not a failure.
setErrorFilter((error) => !(error instanceof DOMException && error.name === 'AbortError'));
```

```ts title="instrumentation.ts"
import { setErrorFilter } from '@stayingupwind/sdk/errors';

import { isExpected } from '@/lib/errors';

export function register() {
  // What the app reports itself is always reported; what the host observed, by the app's own rule.
  setErrorFilter((error, { handled }) => handled || !isExpected(error));
}
```

```ts
interface ErrorReportHint {
  readonly handled: boolean;
}
type ErrorFilter = (
  error: unknown,
  hint: ErrorReportHint,
) => boolean | undefined | PromiseLike<boolean | undefined>;
function setErrorFilter(filter: ErrorFilter | undefined): void;
```

- **Asked before every report** the host makes in that runtime: a browser's uncaught errors and unhandled rejections, a server's request errors, and values passed to `captureException`. `handled` is `true` for the last, `false` for what the host observed itself.
- **Only `false` leaves an error out**, returned or resolved. `true`, `undefined`, a throw or a rejection reports it, so a filter that fails reports everything rather than nothing.
- **It may answer with a promise.** The host holds no response while it waits.
- **It should only read the error.** It can be asked inside a render.
- **One filter per runtime.** A later call replaces it; `undefined`, or anything else that is not a function, removes it.
- **Without a reporter nothing asks it.** It is kept on `globalThis` at `Symbol.for('@stayingupwind/errors/filter/v1')`, where the host's reporter reads it each time it is about to report. Importing the module reads and writes nothing, and `setErrorFilter` never throws.

## Source maps

Stacks in a deployment's logs point into the bundled code (`app.cjs` and the like), not your source files.

The adapter can carry the deployment's source maps for a host that maps stacks back, with the `sourceMaps` option of `createAdapter` (in 0.4.0 and the next release):

| Value             | Effect                                                                                                                                                                                                                                      |
| ----------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| absent or `false` | No maps are made.                                                                                                                                                                                                                           |
| `true`            | Turns on `productionBrowserSourceMaps` and `experimental.serverSourceMaps`, builds the Functions with maps, and **moves every `.map` out of the static files** into the bundle's `sourceMaps`, as blobs the host stores and nothing serves. |
| `'project'`       | The same, with each Function's map kept to the files your project wrote, which makes it a fraction of the size. Frames inside packages read as built.                                                                                       |

Maps are kept even where your own `compiler.runAfterProductionCompile` hook would delete them, and a split build names each Function's map after it (`app-2/app-2.cjs`).

This is a **host** option. `upwind build` and `upwind deploy` use the adapter's default export, which does not set it, and nothing in `upwind deploy` reads the maps.

:::caution[`productionBrowserSourceMaps` publishes your source]
If you turn on `productionBrowserSourceMaps` in `next.config` yourself, without the adapter's `sourceMaps` option, the browser `.map` files are ordinary static files, and a deployment serves them to anyone, as `next start` would.
:::

## Troubleshooting

:::details[Nothing shows in the Cloudflare dashboard]
Workers Logs is off by default. Set `deploy.logs: true` and deploy again, or use live tail, which needs no setting. Look at the Function Workers (`<project>-<deployment>-app`), not only the edge.
:::

:::details[A user reports `Internal Server Error (<uuid>)`]
Search the Function's logs for that UUID. The line `next-runtime: request failed (<uuid>)` carries the error and its stack.
:::

:::details[`setLogContext` returns `false`]
Check the limits: 16 entries, keys of 1–64 characters, string values of at most 200 characters, 4,096 bytes in all. Pass a plain object of plain string properties.
:::

:::details[An APM SDK fails the build with `a module-loader hook survived bundling`]
Its automatic Node.js instrumentation patches the module loader, which Workers cannot do. Configure the SDK manually in `instrumentation.ts`, or use its edge or browser package.
:::

## Related

::::cards
:::card{title="Runtimes and compatibility" href="/docs/develop/runtimes"}
What a Function provides, and the build-time audits.
:::

:::card{title="The dev server" href="/docs/develop/dev-server"}
What `upwind dev` prints and serves.
:::

:::card{title="Preview" href="/docs/deploy/preview" badge="Next release"}
Run the built Functions locally and watch their logs.
:::

:::card{title="SDK reference" href="/docs/reference/sdk"}
`./logs`, `./errors` and every other export.
:::
::::
