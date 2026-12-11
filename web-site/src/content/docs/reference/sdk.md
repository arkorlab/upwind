---
title: SDK reference
description: Every export of `@stayingupwind/sdk` and its subpaths — signatures, parameter and return types, the errors each throws, and which are in the 0.4.0 release.
sidebar: SDK
---

`@stayingupwind/sdk` is how your app's code reaches the storage and services its deployment published: D1 databases, KV namespaces, R2 buckets, Durable Object namespaces, Workers AI, Cloudflare Workflows and private services. It also attaches your own identifiers to runtime logs, hands caught exceptions to a host's error reporter, and bridges Node.js WebSocket libraries into Route Handlers. This page lists every export of every subpath. For task guides, start at [Storage overview](/docs/storage/overview).

::pm{type="install" pkg="@stayingupwind/sdk"}

## Subpaths

| Import path                         | What it exports                                                    | Release      |
| ----------------------------------- | ------------------------------------------------------------------ | ------------ |
| `@stayingupwind/sdk`                | Lookups by name, `published()`, and the types                      | 0.4.0        |
| `@stayingupwind/sdk/db`             | The only D1 database (default), `d1`                               | 0.4.0        |
| `@stayingupwind/sdk/kv`             | The only KV namespace (default), `kv`                              | 0.4.0        |
| `@stayingupwind/sdk/blob`           | The only R2 bucket (default), `blob`                               | 0.4.0        |
| `@stayingupwind/sdk/durable-object` | The only Durable Object namespace (default), `durableObject`       | 0.4.0        |
| `@stayingupwind/sdk/ai`             | The only AI inference capability (default), `ai`, `AiInference`    | 0.4.0        |
| `@stayingupwind/sdk/workflow`       | The only Cloudflare Workflow (default), `workflow`, Workflow types | Next release |
| `@stayingupwind/sdk/service`        | `service`                                                          | Next release |
| `@stayingupwind/sdk/logs`           | `setLogContext`, `LogContext`                                      | Next release |
| `@stayingupwind/sdk/errors`         | `captureException`, `setErrorFilter`, their types                  | Next release |
| `@stayingupwind/sdk/websocket`      | `handleNodeWebSocket`, `NodeWebSocketUpgrade`                      | Next release |

Every subpath ships compiled JavaScript with type declarations. The package depends on `@cloudflare/workers-types` for the binding types and imports them rather than assuming them as globals, so no `tsconfig` change is needed. They are Cloudflare's types, not the DOM's: a `Response`, `Headers` or `ReadableStream` a binding returns needs a cast (`as unknown as Response`, for example) before a Route Handler returns it or a DOM `Response` takes it, or `next build` fails its type check; at run time they are the same objects. To name the types in your own code, see [Types](/docs/storage/overview#types). On `main` it also depends on `@types/node`, and it has an optional peer dependency on `ws >=8.22.0 <9`, which only `/websocket` uses.

## Where bindings come from

The SDK reads one thing: `globalThis[Symbol.for('upwind.resources')]`. It never reads environment variables, and it never returns a platform binding, whatever your app names. Nothing in the SDK writes that value. It is published by:

| Where your code runs                  | Who publishes                                                                                                                                                                                         |
| ------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| A deployed Function                   | The runtime, from the bindings the host lists in the `ARKOR_RESOURCES` binding                                                                                                                        |
| `upwind dev`                          | The CLI, from local storage under `.upwind/` (`UPWIND_D1`, `UPWIND_KV`, `UPWIND_R2` by default)                                                                                                       |
| `upwind build` (prerendering)         | The CLI, the same way, when `@stayingupwind/sdk` is reachable from the project. The build `upwind deploy` runs publishes nothing, so no page of a deployment is rendered from a development database. |
| `upwind preview`                      | The local stack, as a deployment does                                                                                                                                                                 |
| The Node.js server (`upwind start`)   | The server, which publishes only configured services: storage bindings are not emulated there                                                                                                         |
| Plain `next dev`, `next build`, tests | **Nobody.** Lookups by name return `undefined`; default exports throw "found no storage published".                                                                                                   |

The value has this shape (version 1):

```ts
interface Published {
  readonly version: number; // 1
  readonly resources: Readonly<
    Record<string, { readonly type: string; readonly binding: unknown }>
  >;
}
```

| `type`                     | Binding                  | Release      |
| -------------------------- | ------------------------ | ------------ |
| `d1`                       | `D1Database`             | 0.4.0        |
| `kv_namespace`             | `KVNamespace`            | 0.4.0        |
| `r2_bucket`                | `R2Bucket`               | 0.4.0        |
| `durable_object_namespace` | `DurableObjectNamespace` | 0.4.0        |
| `ai`                       | an inference capability  | 0.4.0        |
| `workflow`                 | a Workflow bridge        | Next release |
| `service`                  | `Fetcher`                | Next release |

## Errors

There are three distinct outcomes when the SDK reads what was published, and they are reported differently:

| Outcome                          | Lookups by name (`d1('X')` …) | Default exports (`db` …)             |
| -------------------------------- | ----------------------------- | ------------------------------------ |
| Published, found                 | the binding                   | the binding                          |
| Name missing, or of another kind | `undefined`                   | —                                    |
| None of the kind                 | —                             | throws `Error` (_none of the kind_)  |
| More than one of the kind        | —                             | throws `Error` (_too many_)          |
| Nothing published                | `undefined`                   | throws `Error` (_nothing published_) |
| Unreadable version               | throws `Error` (_unreadable_) | throws `Error` (_unreadable_)        |

The messages, shown for `db`; the other defaults use their own accessor and kind:

```text nocopy
`db` found no storage published in this run, so there is no D1 database to reach: `upwind dev` and `upwind build` publish a project's storage locally and a deployment's Function publishes its own, so running under a plain `next dev`, a plain `next build` or a test runner is the usual reason to be reading this

`db` found no D1 database among the storage published in this run, which is UPWIND_KV (kv_namespace), UPWIND_R2 (r2_bucket)

`db` found 2 D1 databases published — ORDERS, USERS — and will not choose between them: name the one you mean, `d1('ORDERS')` from '@stayingupwind/sdk/db'

@stayingupwind/sdk reads version 1 of a project's published storage, and this run published version 2 — the usual reason is `upwind` and `@stayingupwind/sdk` from different releases, so install both from the same one
```

The "unreadable" case also reports `a version 1 with no resources`, `a version 1 with an entry of another shape`, `a <typeof>` or `something that throws when it is read`. It is never reported as "nothing published", because the fix is different: install `upwind` and `@stayingupwind/sdk` from the same release.

## Default exports

Each of these subpaths default-exports **the only binding of its kind**, whatever its name. No name is special and none is matched.

| Import                                                      | Type                     | Kind                       | Release      |
| ----------------------------------------------------------- | ------------------------ | -------------------------- | ------------ |
| `import db from '@stayingupwind/sdk/db'`                    | `D1Database`             | `d1`                       | 0.4.0        |
| `import kv from '@stayingupwind/sdk/kv'`                    | `KVNamespace`            | `kv_namespace`             | 0.4.0        |
| `import blob from '@stayingupwind/sdk/blob'`                | `R2Bucket`               | `r2_bucket`                | 0.4.0        |
| `import namespace from '@stayingupwind/sdk/durable-object'` | `DurableObjectNamespace` | `durable_object_namespace` | 0.4.0        |
| `import ai from '@stayingupwind/sdk/ai'`                    | `AiInference`            | `ai`                       | 0.4.0        |
| `import workflow from '@stayingupwind/sdk/workflow'`        | `CloudflareWorkflow`     | `workflow`                 | Next release |

**They are lazy.** Importing one resolves nothing; a module is evaluated before any storage exists. The binding is found on first use. For `db`, `kv`, `blob` and the Durable Object namespace, that is the first property read or `in` check. For `ai`, it is the first `run()`. For `workflow`, it is the first method call. That is also when the errors above are thrown.

The storage defaults are stand-ins (`Proxy` objects) that forward property reads and `in` checks to Cloudflare's own object, binding methods to it so `db.prepare(…)` keeps its receiver. Other operations such as `Object.keys(db)` or `console.log(db)` see an empty object.

```ts title="app/orders/page.tsx"
import db from '@stayingupwind/sdk/db';

export default async function Orders() {
  const { results } = await db.prepare('SELECT id, total FROM orders').all();
  return <pre>{JSON.stringify(results, null, 2)}</pre>;
}
```

## Lookups by name

Each subpath also re-exports the lookup of its kind, and the root exports all of them. A lookup returns `undefined` for a name that is not published, a name published as another kind, or when nothing is published at all. It throws only when what was published cannot be read.

| Signature                                                                                                                          | Returns                                 | Release      |
| ---------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------- | ------------ |
| `d1(name: string): D1Database \| undefined`                                                                                        | Cloudflare's `D1Database`               | 0.4.0        |
| `kv(name: string): KVNamespace \| undefined`                                                                                       | Cloudflare's `KVNamespace`              | 0.4.0        |
| `blob(name: string): R2Bucket \| undefined`                                                                                        | Cloudflare's `R2Bucket`                 | 0.4.0        |
| `durableObject<T extends Rpc.DurableObjectBranded \| undefined = undefined>(name: string): DurableObjectNamespace<T> \| undefined` | a native namespace, typed by your class | 0.4.0        |
| `ai(name: string): AiInference \| undefined`                                                                                       | an inference capability                 | 0.4.0        |
| `workflow<Params = unknown>(name: string): CloudflareWorkflow<Params> \| undefined`                                                | a Workflow handle                       | Next release |
| `service(name: string): Fetcher \| undefined`                                                                                      | Cloudflare's `Fetcher`                  | Next release |

A name matches only an entry the published map holds itself, never one inherited through its prototype.

```ts
import { d1 } from '@stayingupwind/sdk/db';

const orders = d1('ORDERS');
if (orders === undefined) throw new Error('ORDERS is not bound');
```

```ts
import { durableObject } from '@stayingupwind/sdk';

import type { Counter } from '../../../src/objects/counter';

const counters = durableObject<Counter>('COUNTERS');
const count = await counters?.getByName('visits').increment();
```

Use type-only imports of Durable Object classes from Next.js code, so their Worker-only modules stay out of your app's bundle.

## published()

```ts
function published(): Published | undefined;
```

Returns everything published, or `undefined` when nothing is. It throws the _unreadable_ error when the value is of a version or shape the SDK does not read. In 0.4.0 and on `main`, the version is `1`.

| Type                | Definition                                                                                      | Release |
| ------------------- | ----------------------------------------------------------------------------------------------- | ------- |
| `Published`         | `{ readonly version: number; readonly resources: Readonly<Record<string, PublishedResource>> }` | 0.4.0   |
| `PublishedResource` | `{ readonly type: string; readonly binding: unknown }`                                          | 0.4.0   |

```ts
import { published } from '@stayingupwind/sdk';

console.log(Object.entries(published()?.resources ?? {}).map(([name, r]) => `${name}: ${r.type}`));
```

## AI inference

`AiInference` is a narrowed Workers AI binding with exactly one method. See [Workers AI](/docs/storage/ai).

```ts
interface AiInference {
  run<Name extends keyof AiModels>(model: Name, inputs: …): Promise<…>;
}
```

- **Typed by model.** Known models take their input and output types from `@cloudflare/workers-types`' `AiModels`. `stream: true` returns a `ReadableStream`. A model name the types do not know yet takes `string | Record<string, unknown> | ArrayBuffer | ArrayBufferView | ReadableStream` and returns `Promise<unknown>`.
- **No private LoRA, no batches.** The types forbid `lora`, `request_id` and `requests` in inputs, and the runtime refuses them too.
- **Wrappers are cached** per binding, so `ai('AI') === ai('AI')`.

| Thrown                                                               | When                                                      |
| -------------------------------------------------------------------- | --------------------------------------------------------- |
| `TypeError: AI inference accepts only run(model, inputs)`            | `run` was called with other than two arguments.           |
| `TypeError: AI inference cannot include private LoRA adapters`       | `inputs` has its own `lora` property.                     |
| `TypeError: AI inference cannot access batch requests`               | `inputs` has its own `request_id` or `requests` property. |
| `TypeError: the published AI binding is not an inference capability` | The binding published under `ai` is not an object.        |

Locally, `upwind dev` and `upwind build` refuse non-public models (`Only public Workers AI models are supported`) and need `--remote-ai` with Cloudflare credentials before inference runs. Without them, `run` fails with `Workers AI is disabled locally; declare UPWIND_AI_BINDINGS and use upwind dev --remote-ai with CLOUDFLARE_ACCOUNT_ID and CLOUDFLARE_API_TOKEN`.

```ts
import ai from '@stayingupwind/sdk/ai';

const answer = await ai.run('@cf/meta/llama-3.3-70b-instruct-fp8-fast', { prompt: 'Say hello' });
```

## Cloudflare Workflows :badge[Next release]{tone="next"}

`@stayingupwind/sdk/workflow` default-exports the only Workflow, and exports `workflow(name)`. Each is a handle over a bridge the host publishes. See [Workflows](/docs/storage/workflows).

```ts
interface CloudflareWorkflow<Params = unknown> {
  create(options?: WorkflowInstanceCreateOptions<Params>): Promise<CloudflareWorkflowInstance>;
  get(id: string): Promise<CloudflareWorkflowInstance>;
  createBatch(options: WorkflowBatchCreateOptions<Params>): Promise<CloudflareWorkflowBatchResult>;
  createBatch(
    options: WorkflowInstanceCreateOptions<Params>[],
  ): Promise<CloudflareWorkflowInstance[]>;
}
```

| Type                            | Definition                                                                                                                                                                 |
| ------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `CloudflareWorkflowInstance`    | `Pick<WorkflowInstance, 'id' \| 'status' \| 'pause' \| 'resume' \| 'restart' \| 'terminate' \| 'sendEvent' \| 'delete'>`                                                   |
| `CloudflareWorkflowBatchResult` | `WorkflowBatchCreateResult` with `created: CloudflareWorkflowInstance[]`                                                                                                   |
| `CloudflareWorkflowRequest`     | `{ method: 'create' \| 'createBatch' \| 'get' \| 'status' \| 'pause' \| 'resume' \| 'restart' \| 'terminate' \| 'sendEvent' \| 'delete'; id?: string; options?: unknown }` |
| `CloudflareWorkflowBridge`      | `{ invoke(request: CloudflareWorkflowRequest): Promise<unknown> }` — what a host publishes                                                                                 |

The root exports all five types. `/workflow` exports `CloudflareWorkflow`, `CloudflareWorkflowInstance` and `CloudflareWorkflowBatchResult`. Every call goes through the bridge's `invoke`. `createBatch` with an object returns `{ …result, created }`; with an array it returns an array.

| Thrown                                                               | When                                                      |
| -------------------------------------------------------------------- | --------------------------------------------------------- |
| `TypeError: the published Workflow binding is not a capability`      | The published binding is not an object.                   |
| `TypeError: the Workflow bridge returned an invalid instance handle` | The bridge answered without a string `id`.                |
| `TypeError: the Workflow bridge returned an invalid batch`           | `createBatch` got neither an array nor `{ created: [] }`. |

```ts
import workflow from '@stayingupwind/sdk/workflow';

const instance = await workflow.create({ params: { orderId: '42' } });
console.log(instance.id, await instance.status());
```

## Private services :badge[Next release]{tone="next"}

```ts
import { service } from '@stayingupwind/sdk/service';

function service(name: string): Fetcher | undefined;
```

Returns Cloudflare's native `Fetcher` for a service binding the host published, without wrapping it. There is **no default export**: name the service you mean. The URL you pass to `fetch` must be absolute; the binding chooses the service, so the hostname is never resolved on the internet. Local runs with no service configured publish none. See [Services](/docs/storage/services).

```ts title="app/api/orders/route.ts"
import { service } from '@stayingupwind/sdk/service';

import { auth } from '@/auth';

export async function GET(request: Request) {
  // The binding lets this app call the service. It says nothing about who is asking.
  const session = await auth.api.getSession({ headers: request.headers });
  if (session === null) return new Response('Sign in first', { status: 401 });
  const orders = service('ORDERS');
  if (orders === undefined) return new Response('Service unavailable', { status: 503 });
  // This user's orders only: the query is built here, not passed through from the visitor.
  const url = new URL('/orders', request.url);
  url.searchParams.set('customer', session.user.id);
  const response = await orders.fetch(url.href);
  // Cloudflare's Response type is not the DOM's that `next build` checks a Route Handler against.
  return response as unknown as Response;
}
```

A binding authorizes your app, not the visitor: check who is asking before you call the service. See [Check who is asking](/docs/storage/services#check-who-is-asking).

## Log context :badge[Next release]{tone="next"}

```ts
import { setLogContext, type LogContext } from '@stayingupwind/sdk/logs';

type LogContext = Readonly<Record<string, string>>;
function setLogContext(context: LogContext): boolean;
```

Attaches your own identifiers (a user ID, a tenant ID) to the current invocation's runtime logs. It writes one structured `console.log` record synchronously and returns `true`. It returns `false`, and writes nothing, when the context breaks a limit, is not a plain object, has an accessor or a trap that cannot be read safely, or the console throws. Invalid context is rejected whole; nothing is truncated. See [Observability](/docs/develop/observability).

| Limit        | Value                                       |
| ------------ | ------------------------------------------- |
| Entries      | at most 16                                  |
| Key length   | 1–64 characters (JavaScript string length)  |
| Value        | a string of at most 200 characters          |
| Whole record | at most 4096 UTF-8 bytes, envelope included |

The record is `{ message: 'upwind.custom-context.v1', __upwindLogContext: 1, context }`. A host that understands it attaches the map to the invocation's logs. Call it once per invocation, with the complete map. In Next.js, call it inside `after()` with values you captured earlier. Pass identifiers, not cookies or credentials.

## Caught exceptions :badge[Next release]{tone="next"}

```ts
import {
  captureException,
  setErrorFilter,
  type CaptureContext,
  type ErrorFilter,
  type ErrorReportHint,
  type ErrorTags,
} from '@stayingupwind/sdk/errors';

type ErrorTags = Readonly<Record<string, string>>;
interface CaptureContext {
  readonly tags?: ErrorTags | undefined;
}
interface ErrorReportHint {
  readonly handled: boolean;
}
type ErrorFilter = (
  error: unknown,
  hint: ErrorReportHint,
) => boolean | undefined | PromiseLike<boolean | undefined>;
function captureException(error: unknown, context?: CaptureContext): void;
function setErrorFilter(filter: ErrorFilter | undefined): void;
```

`captureException` hands a caught error to the host's reporter, in the browser or on the server, if one is installed as a function at `globalThis[Symbol.for('@stayingupwind/errors/captureException/v1')]`. It reads the reporter at call time, so a reporter installed later still works. It calls `report(error)` when there is no context and `report(error, context)` when there is one, with the context as given: the SDK never reads or checks it; the host's reporter does. It never throws: a missing reporter is a no-op, and a reporter that throws is ignored. It is safe to import during server rendering. `upwind dev` and a deployment made by `upwind deploy` install no reporter. See [Observability](/docs/develop/observability#report-caught-exceptions).

| Tag limit          | Value                                                                  |
| ------------------ | ---------------------------------------------------------------------- |
| Tags               | at most 16                                                             |
| Key                | 1–32 characters of `A-Z a-z 0-9 _ . : -`                               |
| Value              | a string of at most 200 characters                                     |
| Outside the limits | that tag is left out whole, never shortened; the exception is reported |

Tags are labels, not data: no secret, nothing a visitor typed, no URL with its query, no value unique to one request. A tag set in the browser can be read by that visitor. Do not call `captureException` from your own `onRequestError`: a host that reports a server's errors already reports those.

`setErrorFilter` keeps one filter per runtime at `globalThis[Symbol.for('@stayingupwind/errors/filter/v1')]`. A later call replaces it; `undefined`, or anything else that is not a function, removes it. It never throws, and importing the module reads and writes nothing. The host's reporter reads the filter before every report it makes in that runtime — a browser's uncaught errors and unhandled rejections, a server's request errors, and values passed to `captureException` — and calls `filter(error, { handled })`, with `handled` `true` for a value passed to `captureException`.

| The filter's answer                                      | The error is |
| -------------------------------------------------------- | ------------ |
| `false`, returned or resolved                            | not reported |
| anything else: `true`, `undefined`, a throw, a rejection | reported     |

A filter may answer with a promise; the host holds no response while it waits. It can be asked inside a render, so it should only read the error. Without a reporter nothing asks it.

## WebSockets in Route Handlers :badge[Next release]{tone="next"}

```ts
import { handleNodeWebSocket, type NodeWebSocketUpgrade } from '@stayingupwind/sdk/websocket';

type NodeWebSocketUpgrade = (
  request: IncomingMessage,
  socket: Duplex,
  head: Buffer,
) => void | Promise<void>;
function handleNodeWebSocket(request: Request, upgrade: NodeWebSocketUpgrade): Promise<Response>;
```

Lets a Node.js WebSocket server, such as `ws` or Engine.IO's `handleUpgrade`, accept a connection inside an App Router `GET` handler. It turns the platform's native WebSocket into the `IncomingMessage`/`Duplex` pair those libraries expect, and returns the `101` response. See [WebSockets](/docs/develop/websockets).

| Response or error                                                                     | When                                                                                      |
| ------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------- |
| `426 Expected a WebSocket upgrade`, with `upgrade: websocket`                         | Not a `GET`, or no `upgrade: websocket` token.                                            |
| `400 Invalid WebSocket handshake`                                                     | `sec-websocket-version` is not `13`, or `sec-websocket-key` is malformed.                 |
| `Error: handleNodeWebSocket requires ws >=8.22.0 <9 with Receiver and Sender exports` | `ws` is missing or of another major version.                                              |
| `Error: handleNodeWebSocket requires a Workers runtime or upwind dev`                 | There is no `WebSocketPair` (plain `next dev`, Node.js).                                  |
| The status, headers and body the upgrade callback wrote                               | The callback rejected the handshake with a status other than `101` (a body up to 32 MiB). |
| `Error: Node WebSocket extensions are unsupported; set perMessageDeflate: false`      | The upgrade answered with `sec-websocket-extensions`.                                     |
| `Error: WebSocket handshake timed out after 10 seconds`                               | The callback neither accepted nor rejected within 10 seconds.                             |

| Limit                                 | Value                                       |
| ------------------------------------- | ------------------------------------------- |
| Handshake                             | 10 seconds                                  |
| Handshake headers the callback writes | 16 KiB                                      |
| Message size                          | 32 MiB                                      |
| Compression                           | not supported                               |
| Protocol ping/pong                    | not supported (Workers cannot forward them) |

```ts title="app/socket/route.ts"
import { handleNodeWebSocket } from '@stayingupwind/sdk/websocket';
import { WebSocketServer } from 'ws';

const wss = new WebSocketServer({ noServer: true, perMessageDeflate: false });
wss.on('connection', (socket) => socket.on('message', (data) => socket.send(data)));

export function GET(request: Request) {
  return handleNodeWebSocket(request, (req, socket, head) =>
    wss.handleUpgrade(req, socket, head, (ws) => wss.emit('connection', ws, req)),
  );
}
```

## Release summary

| Export                                                                                                  | 0.4.0 | Next release |
| ------------------------------------------------------------------------------------------------------- | ----- | ------------ |
| `d1`, `kv`, `blob`, `durableObject`, `ai`, `published`, `Published`, `PublishedResource`, `AiInference` | yes   | yes          |
| Default exports of `/db`, `/kv`, `/blob`, `/durable-object`, `/ai`                                      | yes   | yes          |
| `workflow`, `service`, the `CloudflareWorkflow*` types                                                  | —     | yes          |
| `/workflow`, `/service`, `/logs`, `/errors`, `/websocket`                                               | —     | yes          |

The lookups' behaviour is the same in both releases. Source: [`packages/sdk/src`](https://github.com/arkorlab/upwind/blob/main/packages/sdk/src/index.ts).

## Related

::::cards
:::card{title="Storage overview" href="/docs/storage/overview"}
What a project is given, and how to name storage of your own.
:::

:::card{title="Database" href="/docs/storage/database"}
D1 with the SDK, queries and migrations.
:::

:::card{title="Durable Objects" href="/docs/storage/durable-objects"}
Registering classes and calling them.
:::

:::card{title="Auth reference" href="/docs/reference/auth"}
`@stayingupwind/auth`, which uses the SDK's database.
:::
::::
