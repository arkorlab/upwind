# @stayingupwind/sdk

## Report a caught browser exception

Call `captureException` where browser code handles a failure that the host should know about.
For example, report a failed save and let the user retry:

```ts
import { captureException } from '@stayingupwind/sdk/errors';

try {
  await saveChanges();
} catch (error) {
  captureException(error);
  showRetryButton();
}
```

The function forwards the original value to the host's installed reporter. It returns `void`.
You can import it during server rendering. Calls are a no-op in environments without a reporter,
including local development on an unsupported host. The host controls delivery and sampling.

Browser hosts can install a synchronous `(error: unknown) => void` function on `globalThis`
at `Symbol.for('@stayingupwind/errors/captureException/v1')`. The SDK reads the function when
called, so installing it after the module loads works. The wrapper catches failures in the host
reporter and leaves the application's own error handling in control.

## Custom Context for runtime logs

Use `@stayingupwind/sdk/logs` in server code to associate your own identifiers with an
invocation's runtime logs. Pass the IDs your application already resolved from its authenticated
session:

```ts
import { setLogContext } from '@stayingupwind/sdk/logs';

const accepted = setLogContext({
  userId: session.userId,
  tenantId: session.tenantId,
});
```

Call once per invocation with the complete map. Keys and values are strings; there are no reserved
user or tenant keys. The map can contain at most 16 entries, each key 1–64 characters and each value
at most 200 characters, counted as JavaScript string lengths. The complete structured record must
also fit within 4096 UTF-8 bytes, including its envelope. Invalid or oversized context is rejected
whole, without shortening an identifier or retaining a partial map.

The function snapshots the values and synchronously emits one structured console record. It returns
`false` for invalid input, accessors or property traps that cannot be read safely, or a console
failure. `true` means the record was emitted; persistence, sampling, display and delivery follow the
host's logging settings. Pass identifiers such as user and tenant IDs, rather than session cookies
or credentials.

The API requires no framework integration or global request state. It makes no network request,
installs no console wrapper and returns no promise. Importing it changes no request handler. A host
that supports the marker can attach the map to the invocation's request and console logs, including
lines written before the call. Calls in separate Middleware/Proxy and application Workers are
separate invocations; any correlation across them is provided by the host.

In Next.js, schedule the emission after the response using
[`after`](https://nextjs.org/docs/app/api-reference/functions/after), capturing IDs from the
authentication your handler already performs:

```ts
import { setLogContext } from '@stayingupwind/sdk/logs';
import { after } from 'next/server';

import { authenticate, handleRequest } from '@/lib/application';

export async function POST(request: Request) {
  const session = await authenticate(request);
  const context = { userId: session.userId, tenantId: session.tenantId };
  after(() => {
    setLogContext(context);
  });
  return handleRequest(request, session);
}
```

Use the same captured-value pattern in an already dynamic Server Component. Do not add a cookie
read to a shared layout just for logging: request APIs inside a Server Component's `after` callback
are unsupported, and a new cookie read during rendering changes caching and prerendering behavior.
Other frameworks can use their own response-lifetime hook, or call the synchronous API where the
session is already available.

The transport follows Cloudflare's
[structured logging](https://developers.cloudflare.com/workers/observability/logs/workers-logs/#logging-structured-json-objects).

## WebSockets in Route Handlers

Workers-native Route Handlers can return `new Response(null, { status: 101, webSocket: client })`
from a `WebSocketPair`, or forward the upgrade response returned by a Durable Object's `fetch()`.
Use Cloudflare's native API directly for those endpoints.

For an existing Node WebSocket implementation, install the optional `ws >=8.22.0 <9` peer and import
the separate `@stayingupwind/sdk/websocket` entry point:

```ts
// app/api/socket/route.ts
import { handleNodeWebSocket } from '@stayingupwind/sdk/websocket';
import { WebSocketServer } from 'ws';

const server = new WebSocketServer({ noServer: true, perMessageDeflate: false });

export function GET(request: Request) {
  // Check the request's Origin and application credentials before accepting it.
  return handleNodeWebSocket(request, (req, socket, head) => {
    server.handleUpgrade(req, socket, head, (ws) => {
      ws.on('error', console.error);
      ws.on('message', (data, binary) => ws.send(data, { binary }));
    });
  });
}
```

The helper returns `Promise<Response>` and accepts a Node upgrade callback with `IncomingMessage`,
`Duplex`, and an empty `Buffer` head. It also waits for asynchronous `verifyClient` callbacks. A
normal HTTP request receives `426`, invalid WebSocket protocol headers receive `400`, and HTTP
rejections written by the callback retain their status, headers, cookies, and body. Unexpected
callback failures reject the promise so Next.js can report them.

`ws` is loaded only after a valid upgrade request. Importing other SDK entry points does not load
the bridge or require that peer. The helper opens no HTTP server and makes no extra network request.

Socket.IO can bind to a separately constructed Engine.IO instance without attaching another HTTP
server. Install `socket.io` and `engine.io` in the application:

```ts
import { handleNodeWebSocket } from '@stayingupwind/sdk/websocket';
import { Server as Engine } from 'engine.io';
import { Server } from 'socket.io';

const engine = new Engine({
  transports: ['websocket'],
  allowUpgrades: false,
  perMessageDeflate: false,
});
const io = new Server({ serveClient: false });
io.bind(engine);
io.on('connection', (socket) => {
  socket.on('echo', (value) => socket.emit('echo', value));
});

export function GET(request: Request) {
  return handleNodeWebSocket(request, (req, socket, head) => {
    engine.handleUpgrade(req, socket, head);
  });
}
```

The Socket.IO client must also select `transports: ['websocket']`. Application-level Engine.IO
heartbeat packets are supported. HTTP polling, polling upgrades, raw TCP operations, WebSocket
compression/extensions, and Node protocol `ping()`/`pong()` frames are outside this bridge's
contract. Negotiated extensions fail before returning an upgrade; sending a protocol ping or pong
fails the connection explicitly. No pong or client-liveness result is fabricated. Incoming native
protocol pings are handled by Cloudflare and are not surfaced as Node events.

Handshakes have a 10-second deadline and a 16-KiB header limit. Messages and the bridge's incoming
queue are bounded at 32 MiB; Cloudflare controls its own native transport buffering. Keep server
instances per isolate, and use Durable Objects for coordination across connections or instances.
Rooms, state recovery, and broadcasts are not automatically shared between Worker isolates.

Use `upwind dev` for local WebSocket routes. Native `WebSocketPair` and this helper use the same
route-level API locally and in Workers. A plain Next.js development server needs the development
preload described by the CLI documentation.

The implementation follows Cloudflare's [WebSocket API](https://developers.cloudflare.com/workers/runtime-apis/websockets/)
and uses [ws's maintained frame codecs](https://github.com/websockets/ws/blob/8.22.0/wrapper.mjs).
Cloudflare's [`node:http` bridge](https://developers.cloudflare.com/workers/runtime-apis/nodejs/http/)
does not provide raw upgrade sockets.

## Cloudflare Workflows

Use a published Workflow capability by name, or select the sole Workflow through the subpath:

```ts
import workflow from '@stayingupwind/sdk/workflow';
// Multiple Workflows: import { workflow } from '@stayingupwind/sdk'; workflow('JOBS')

const run = await workflow.create({ params: { orderId: 'order-42' } });
console.log(run.id); // A synchronous string, including when the host uses RPC.
await run.status();
await run.sendEvent({ type: 'approved', payload: true });
```

`workflow<Params>(name)` returns `undefined` for an absent name or a different capability kind.
The default accessor resolves lazily and requires exactly one published Workflow. Lookup and import
make no request. Operations call a private host binding scoped to the project's Workflow; application
code supplies no account credentials, tenant identifier, deployment selector or provider resource ID.

The exported `CloudflareWorkflow` and `CloudflareWorkflowInstance` types cover `create`, `get`,
`createBatch`, and instance `status`, `pause`, `resume`, `restart`, `terminate`, `sendEvent` and `delete`.
Batch creation accepts the current `{ count, params }` or `{ instances }` object forms and returns
`{ created, errors }`; the deprecated array form returns an array of handles, skipping existing or
repeated IDs. Object-form errors distinguish existing IDs (`10405`) from repeats in the same batch
(`10415`), following the [native API](https://developers.cloudflare.com/workflows/build/workers-api/#createbatch).
Termination and restart
options are forwarded to the host. Ownership checks, instance retention and availability are the
host's responsibility. Native streaming subscriptions and batch deletion are not part of this client.

Workflow source uses Cloudflare's `WorkflowEntrypoint`, `WorkflowEvent` and `WorkflowStep`, with
`step.do`, sleeps and event waits. The class is bundled independently from application routes. This
capability is separate from the `workflow` package's `"use workflow"` API.

An application's own resource and service bindings, with nothing to configure in the SDK.

```ts
import db from '@stayingupwind/sdk/db';

export default async function Page() {
  const { n } = (await db.prepare('select 1 as n').first<{ n: number }>()) ?? { n: 0 };
  return <p>{n}</p>;
}
```

There is no configuration file, no client to construct and no credentials anywhere. `upwind dev` and
`upwind build` bind a project's local storage before they run any of it; a deployment's Function
publishes the storage its deployment attached. Both publish it the same way, so this package reads
it the same way in both places.

## What there is

| Import                                                | What it is                                                |
| ----------------------------------------------------- | --------------------------------------------------------- |
| `import db from '@stayingupwind/sdk/db'`              | the project's D1 database, if exactly one is published    |
| `import kv from '@stayingupwind/sdk/kv'`              | the project's KV namespace, likewise                      |
| `import blob from '@stayingupwind/sdk/blob'`          | the project's R2 bucket, likewise                         |
| `d1(name)`, `kv(name)`, `blob(name)`                  | storage by the name it was bound under                    |
| `service(name)`                                       | a private service by its published binding name           |
| `published()`                                         | everything published, and the names it is published under |
| `setLogContext()` from `@stayingupwind/sdk/logs`      | developer-defined identifiers for runtime logs            |
| `captureException()` from `@stayingupwind/sdk/errors` | a caught exception sent to the browser host's reporter    |

The default exports are lazy: nothing is resolved until the first time one is used, because a
module is evaluated before there is any storage to be. Everything else is a plain function.

## The rule for a bare `db`

**Exactly one of a kind, whatever it is called.** With one D1 database published, `db` is it. With
none, or with more than one, `db` throws and says which of the two happened — with more than one it
lists them, so the fix is to name the one you meant:

```ts
import { d1 } from '@stayingupwind/sdk/db';

const orders = d1('ORDERS');
```

No name is matched and no name is special. That is what lets the same rule serve a project that was
handed a database without asking for one and a project that declared a single database of its own,
under a name of its choosing — and it is why `d1('ORDERS')` never quietly falls back to some other
database when `ORDERS` is not there. A name that is not published, or is published as another kind
of storage, is `undefined`.

## What it reads

`globalThis[Symbol.for('upwind.resources')]`, which holds a version and the bindings by name —
never an environment variable, and never a binding of the platform's, whatever an application
happens to name. Nothing here writes it.

Reading it has three answers, and this package keeps them apart:

- **published** — what you asked for, or `undefined` from `d1`/`kv`/`blob` for a name that is not there.
- **nothing published** — no storage in this run at all. A plain `next dev` or `next build` is the
  usual reason; those publish nothing, and the error says so.
- **a version this package does not read** — `upwind` and `@stayingupwind/sdk` from different
  releases. A different accident with a different fix, so it is never reported as "nothing published".

## Types

The SDK includes the required storage types: `D1Database`, `KVNamespace` and `R2Bucket` from
[`@cloudflare/workers-types`](https://www.npmjs.com/package/@cloudflare/workers-types), imported
rather than assumed as globals — no `tsconfig` of yours needs to know about any of this.

Which means a query builder needs nothing from here either:

```ts
import db from '@stayingupwind/sdk/db';
import { drizzle } from 'drizzle-orm/d1';

import * as schema from './schema.ts';

export const orm = drizzle(db, { schema });
```

## Licence

MIT or Apache-2.0, at your option.

## Workers AI inference

A host can publish an opt-in AI binding under a name. It is an inference capability, with only
`run(model, inputs)`: it does not grant access to account gateways, AI Search, private LoRA assets,
third-party providers, batches or WebSockets. A third argument is rejected, including in JavaScript.
Known model inputs and outputs come from Cloudflare's model types; `stream: true` preserves the
streaming return type. Newly published model names have an `unknown` return type until types catch up,
and the host still checks whether the model is supported.

```ts
// app/api/generate/route.ts — only an explicit POST invokes inference.
import ai from '@stayingupwind/sdk/ai';

export async function POST(request: Request) {
  const { prompt } = await request.json();
  if (typeof prompt !== 'string') return new Response('A prompt is required', { status: 400 });
  const result = await ai.run('@cf/meta/llama-3.3-70b-instruct-fp8-fast', { prompt });
  return Response.json(result);
}
```

The default export selects exactly one published AI binding and resolves lazily. Use `ai('INFERENCE')`
from `@stayingupwind/sdk` or `@stayingupwind/sdk/ai` when several are published. Missing names and names
of another kind return `undefined`. The accessor exposes only `run` and forwards streams without
buffering them. Importing the SDK does not invoke inference or add a request-time lookup to a host.

For local declarations and explicit remote opt-in, see the [CLI documentation](../upwind/README.md#workers-ai).

## Durable Objects

A host can register a binding name, a project-relative module path and its named class export.
The adapter builds that class into a small Worker of its own; Next.js Functions receive a native
`DurableObjectNamespace`. Defining the class never instantiates an object. The host controls namespace
identity, code updates and removal, so consult its documentation for deployment and rollback behavior.

```ts
// src/objects/counter.ts
import { DurableObject } from 'cloudflare:workers';

export class Counter extends DurableObject {
  async increment(): Promise<number> {
    const value = ((await this.ctx.storage.get<number>('count')) ?? 0) + 1;
    await this.ctx.storage.put('count', value);
    return value;
  }
}
```

```ts
// app/api/counter/route.ts
import { durableObject } from '@stayingupwind/sdk';

import type { Counter } from '../../../src/objects/counter';

export async function POST() {
  const counters = durableObject<Counter>('COUNTERS');
  if (counters === undefined) return new Response('Binding unavailable', { status: 503 });
  return Response.json({ count: await counters.getByName('visits').increment() });
}
```

`durableObject(name)` returns `undefined` for a missing name or a binding of another kind. The default
export from `@stayingupwind/sdk/durable-object` follows the same one-of-a-kind rule as `db`. Namespaces
and stubs retain Cloudflare's native methods, including RPC and `fetch`; the SDK adds no network call.
Class modules use their constructor's native `env` for other bindings. Use type-only imports of these
classes from Next.js code so their Worker-only modules stay outside the application's bundle.

For a Server Component on a host that builds without storage, call `await connection()` from
`next/server` before the first operation and put that component under `<Suspense>`. This keeps the
operation at request time while its surrounding shell can be prerendered. Route Handlers serving
`POST` and Server Actions already run at request time.

For local runs, pass the host's exported registrations through `UPWIND_DURABLE_OBJECTS`:

```bash
UPWIND_DURABLE_OBJECTS='[{"name":"COUNTERS","module":"src/objects/counter.ts","className":"Counter"}]' pnpm upwind dev
```

The same input works for `upwind build`. Local objects use SQLite storage in `.upwind/`, keep their
state when the server restarts, and execute source edits after the dev supervisor restarts. Startup
obtains namespace handles without creating or calling objects. Plain `next dev` publishes no bindings.
For hosted placement, choose a `locationHint` on `get()` or `getByName()` only when the app needs one;
otherwise the first actual access places the object near its caller. See Cloudflare's
[namespace API](https://developers.cloudflare.com/durable-objects/api/namespace/) and
[data location](https://developers.cloudflare.com/durable-objects/reference/data-location/).

## Private services

A host can publish a private service binding under a name. Read it with `service(name)` from
`@stayingupwind/sdk` or `@stayingupwind/sdk/service`. There is no default service: select the
binding the application intends to call.

```ts
// app/api/orders/route.ts
import { service } from '@stayingupwind/sdk/service';

export async function GET(request: Request) {
  const orders = service('ORDERS');
  if (orders === undefined) return new Response('Service unavailable', { status: 503 });
  const url = new URL('/orders', request.url);
  return orders.fetch(url.href);
}
```

The accessor returns Cloudflare's native `Fetcher` object without making a request or wrapping
its methods. Responses and their streams pass through unchanged. The URL supplied to `fetch`
must be fully qualified; the binding selects the service, so its hostname is not resolved over
the public Internet. See Cloudflare's [service binding HTTP API](https://developers.cloudflare.com/workers/runtime-apis/bindings/service-bindings/http/).

A missing name or a binding published as another kind returns `undefined`. `published()` includes
service bindings with `type: 'service'`. Only services explicitly published by the host are
reachable through this accessor; registration, permissions, deployment versions and local
service configuration belong to the host. Unconfigured local runs publish no services.
