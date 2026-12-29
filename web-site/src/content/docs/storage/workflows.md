---
title: Workflows
description: Durable, multi-step work that survives restarts — Vercel's Workflow SDK in an Upwind build, and Cloudflare Workflows run locally and controlled with `@stayingupwind/sdk/workflow`.
---

A workflow is work that takes longer than a request and must not be lost halfway: send a welcome email now and a reminder in three days, process an order step by step, wait for a human's approval. Each step's result is recorded, so a crash or a deploy resumes the workflow where it stopped instead of starting it again. Upwind supports two kinds, and they are not the same thing:

|                      | The Workflow SDK                                                                   | Cloudflare Workflows                                                              |
| -------------------- | ---------------------------------------------------------------------------------- | --------------------------------------------------------------------------------- |
| What you write       | Functions marked `"use workflow"` and `"use step"`, in your app                    | A class extending `WorkflowEntrypoint`, in a module of its own                    |
| Package              | `workflow` (Vercel's Workflow SDK), version 5 or later                             | `cloudflare:workers`, and `@stayingupwind/sdk/workflow` to start and control runs |
| Started with         | `start(fn, args)` from `workflow/api`                                              | `workflow.create({ params })`                                                     |
| Under `upwind dev`   | As under `next dev`: the adapter changes nothing                                   | Run locally in Miniflare, state in `.upwind/`                                     |
| In the build         | A Function of its own, `functions.workflow`, on QuickJS                            | A Function per class, `functions.cloudflareWorkflows`                             |
| Who runs it deployed | `upwind deploy` :badge[Next release]{tone="next"}, or a host that provides a World | A host that provides Workflow execution                                           |

:badge[Next release]{tone="next"} On your own Cloudflare account, `upwind deploy` runs the Workflow SDK: [Run the Workflow SDK on Cloudflare](/docs/storage/workflow-sdk) has what it makes, what works and what it costs.

On your own account, keep a Cloudflare Workflow in [a Worker of its own](https://developers.cloudflare.com/workflows/get-started/guide/), deployed with Wrangler, and start its runs from your app over a [service binding](/docs/deploy/cloudflare#resources-already-on-your-account) in `deploy.bindings`.

## Before you begin

- **`upwind` and `@stayingupwind/adapter`** from the same release, with the adapter set in `next.config` (`adapterPath`), as a new Upwind app has it.
- **For the Workflow SDK:** `workflow` 5.0.0 or later. Earlier versions cannot run on Workers, and the build refuses them. With Upwind 0.9.0, stay on 5.11 (`workflow@~5.11.0`): from 5.12 on the SDK reads its engine from files, which 0.9.0 does not ship, so the build passes and every run fails. :badge[Next release]{tone="next"} After 0.9.0, `workflow` 5.12 and later run too.
- **For Cloudflare Workflows:** `@stayingupwind/sdk`, from the same release as `upwind`.

## The Workflow SDK

Vercel's Workflow SDK ([`workflow` on npm](https://www.npmjs.com/package/workflow)) lets you write a workflow as an ordinary async function. An Upwind build supports it: the SDK's flow route becomes a Function of its own, its engine is switched to one that runs on Workers, and the host supplies where its state is kept.

:::prompt{title="Add a Workflow SDK workflow" description="Paste into a coding agent in an Upwind app. It adds a workflow with two steps and a sleep, a route that starts it, and checks that the build gives the workflow a Function of its own."}
Add a workflow written with Vercel's Workflow SDK to this Upwind (Next.js) app.

1. Install `workflow` with this project's package manager: `workflow@~5.11.0` if the installed `upwind` is 0.9.0 or older, and the latest 5.x otherwise.
2. In `next.config.ts`, wrap the existing config with `withWorkflow` from `workflow/next` (`export default withWorkflow(config)`), keeping `adapterPath` and every other setting as it is.
3. Create `workflows/greet.ts`: a step function `shout(name: string)` that begins with the directive `'use step'` and returns `HELLO ${name.toUpperCase()}`, and an exported `greet(name: string)` that begins with `'use workflow'`, awaits `shout(name)`, awaits `sleep('1s')` from `workflow`, and returns `shout` of the first result.
4. Create `app/api/greet/route.ts` with a `POST` that calls `start(greet, ['upwind'])` from `workflow/api` and returns `Response.json({ runId: run.runId })`. Anyone who can reach the route can start runs, so if the app has sign-in (`auth.ts` beside `app`, exporting `auth`), the `POST` first answers 401 when `await auth.api.getSession({ headers: request.headers })` is `null`; if it has none, write the route without the check and tell me it needs one before it is deployed.
5. Run the build script. Confirm it succeeds, that `.arkor/bundle.json` has a `workflow` entry whose `route` ends in `/.well-known/workflow/v1/flow`, and note whether the build printed the warning that the host named no World.

Do not change other routes or pages. Report the files you changed, the `workflow` version installed, and the build's warnings.
:::

### Write and start a workflow

```ts title="next.config.ts"
import { createRequire } from 'node:module';

import type { NextConfig } from 'next';
import { withWorkflow } from 'workflow/next';

const config: NextConfig = {
  adapterPath: createRequire(import.meta.url).resolve('@stayingupwind/adapter'),
};

export default withWorkflow(config);
```

```ts title="workflows/greet.ts"
import { sleep } from 'workflow';

async function shout(name: string) {
  'use step';
  return `HELLO ${name.toUpperCase()}`;
}

export async function greet(name: string) {
  'use workflow';
  const loud = await shout(name);
  await sleep('1s');
  return shout(loud);
}
```

```ts title="app/api/greet/route.ts"
import { start } from 'workflow/api';

import { auth } from '@/auth';
import { greet } from '@/workflows/greet';

export async function POST(request: Request) {
  // Anyone who can reach the route could start runs: signed-in users only.
  const session = await auth.api.getSession({ headers: request.headers });
  if (session === null) return new Response('Sign in first', { status: 401 });
  const run = await start(greet, ['upwind']);
  return Response.json({ runId: run.runId });
}
```

The SDK's own documentation covers steps, sleeps, hooks and webhooks. What follows is what Upwind does with them.

### Under `upwind dev`

The adapter changes nothing about the Workflow SDK in development: the SDK runs inside your dev server exactly as it does under `next dev`.

### In the build

A build whose app uses the SDK gets a Function of its own for it:

- **The flow route is taken out of your app.** The route `withWorkflow` generates, `/.well-known/workflow/v1/flow` under your `basePath`, where SDK 5 runs both workflows and steps, is built into `functions.workflow` alone, and the bundle records it as `workflow: { route, sdk }`. Your app's Function has no such route, so nothing a visitor sends reaches it: the host calls it, delivering the SDK's queue. A delivery goes through none of your redirects, rewrites or header rules. The webhook route the SDK generates stays one of your app's routes. :badge[Next release]{tone="next"} All of this holds under the SDK's `workflows.experimentalRoutePrefix` too: `route` is then the prefixed path. Version 0.9.0 fails such a build, naming `node:vm`.
- **The engine is QuickJS.** Workers have no working `node:vm`, which SDK 4 runs every workflow on. The runtime sets `WORKFLOW_VM=quickjs` (your own value wins), and the engine's WebAssembly ships as compiled modules, because Cloudflare does not compile WebAssembly at run time. :badge[Next release]{tone="next"} That holds for `workflow` 5.12 and later too, whose engine is files of an installed package rather than part of your bundle. In the workflow Function, `node:vm` resolves to a module that throws if it is ever called; your app's Functions still refuse `node:vm` at build time. :badge[Next release]{tone="next"} An app Function that has it from the SDK alone, by importing `workflow/runtime`, is built too.
- **The SDK's own Worlds are left out.** `@workflow/world-local` keeps state on a file system and `@workflow/world-vercel` reaches Vercel; neither can run in a Function. The build aliases both to modules that refuse, which keeps about a megabyte out of every Function. An alias you set yourself for either is kept.
- **`workflow` older than 5 fails the build:** ``@stayingupwind/adapter: `workflow` 4.x.y runs workflows on `node:vm`, which workerd does not implement; 5.0.0 is the first release with an engine that runs there (QuickJS). Upgrade `workflow` and build again.``
- **A workflow Function without its engine fails the build.** :badge[Next release]{tone="next"} It would start, and fail every run given to it. When the build cannot find the engine of the `workflow` you installed, it says so ([Troubleshooting](#troubleshooting)).

### The World is the host's

A World is where the SDK keeps runs and queues. :badge[Next release]{tone="next"} `upwind build` and `upwind deploy` name Upwind's own, and there is nothing for you to do. The rest of this section is for a host with a World of its own.

In a deployment the host provides the World, by naming a module that exports `createWorld()`:

```js title="adapter.mjs"
import { fileURLToPath } from 'node:url';

import { createAdapter } from '@stayingupwind/adapter';

export default createAdapter({
  // An absolute path.
  workflowWorldModule: fileURLToPath(new URL('./world.mjs', import.meta.url)),
});
```

The host's build names this module in `NEXT_ADAPTER_PATH`. :badge[Next release]{tone="next"} For a build that takes the default adapter, `UPWIND_WORKFLOW_WORLD_MODULE` in its environment names the World's module instead.

The adapter registers that World from the instrumentation hook, before any route runs, where the SDK looks for it. A build with none warns:

```text nocopy
@stayingupwind/adapter: this build uses the Workflow SDK (5.11.0), and the host named no World for it (`workflowWorldModule`). …
```

The version in parentheses is the `workflow` package's. The bundle is built all the same. If you deploy to a host with a World, the warning in your local build is expected. Without one, every run fails where it starts: a workflow needs a host that keeps its runs and delivers the SDK's queue to the workflow Function.

Your app can name the World itself instead, by calling the SDK's `setWorld()` from its own `instrumentation.ts`. :badge[Next release]{tone="next"} Before that release, the warning suggests it, but the build then fails with `a use of node:vm survived bundling`: `workflow/runtime`, which exports `setWorld()`, brings the SDK's engines and `node:vm` with it. To start, read and resume runs, import `workflow/api`, which brings neither.

The SDK builds a webhook's URL from `VERCEL_URL` on this engine, and from `localhost` without it, so a host gives the workflow Function the deployment's hostname under that name.

## Cloudflare Workflows

[Cloudflare Workflows](https://developers.cloudflare.com/workflows/) are classes with a `run(event, step)` method, run by Cloudflare's own durable execution engine. With Upwind you write the class in your project, a host registers it, and your app starts and controls runs through `@stayingupwind/sdk/workflow`. `upwind dev` and `upwind build` run registered classes locally, and `upwind preview` runs them from the build.

:::prompt{title="Add a Cloudflare Workflow" description="Paste into a coding agent in an Upwind app with sign-in. It writes a Workflow class that waits for an approval, routes to start, read and approve runs that check who is asking, and runs it under `upwind dev`."}
Add a Cloudflare Workflow to this Upwind app, run locally by `upwind dev`. The Workflow binding lets the app control any run, so every route checks who is asking before it touches one.

1. Confirm `upwind`, `@stayingupwind/adapter` and `@stayingupwind/sdk` are installed at the same version and that `@stayingupwind/sdk/workflow` resolves; stop and tell me if it does not. Confirm the app has sign-in with `@stayingupwind/auth`: an `auth.ts` beside `app` that exports `auth`. If it has none, stop and tell me to add sign-in first. If `lib/admin.ts` does not exist, create it exporting `adminSession(requestHeaders: Headers)`: it returns `await auth.api.getSession({ headers: requestHeaders })` only when that session is not `null`, `session.user.emailVerified` is true, and `session.user.email`, lowercased, is one of the comma-separated addresses in `ADMIN_EMAILS` (trimmed, lowercased, empty entries ignored); otherwise `null`.
2. Create `src/workflows/approval.ts` exporting `class Approval extends WorkflowEntrypoint` (from `cloudflare:workers`) whose `async run(event, step)` does `step.do('record', async () => ({ orderId: event.payload.orderId }))`, then `step.waitForEvent('approval', { type: 'approved', timeout: '1 hour' })`, then returns `step.do('finish', async () => ({ orderId: event.payload.orderId, approved: true }))`.
3. Create `app/api/orders/route.ts` with a `POST` that answers 401 when `await auth.api.getSession({ headers: request.headers })` is `null`; reads at most 1 KiB of the body, adding up the `byteLength` of each chunk from `request.body`'s reader and answering 413 once the total passes it (never `request.json()` on a body it has not bounded), then parses it as JSON and takes `orderId` (400 when the body is not JSON or `orderId` does not match `^[\w-]{1,64}$`); creates a run with `workflow.create({ id: 'order-' + crypto.randomUUID(), params: { orderId } })`, using the default export of `@stayingupwind/sdk/workflow`; records who started it with `store.put('run:' + run.id, session.user.id)`, using the default export of `@stayingupwind/sdk/kv` as `store`; and returns `{ id: run.id }`.
4. Create `app/api/orders/[id]/route.ts`. Its `GET` answers 401 without a session, and 404 unless `await store.get('run:' + id)` is the session's user id or `await adminSession(request.headers)` is not `null`; then it returns `await (await workflow.get(id)).status()`. Its `POST` approves: it answers 403 unless `await adminSession(request.headers)` is not `null`, then calls `sendEvent({ type: 'approved', payload: true })` on that instance. The person who started a run does not approve it.
5. Start the dev server with `UPWIND_CLOUDFLARE_WORKFLOWS='[{"name":"APPROVALS","module":"src/workflows/approval.ts","className":"Approval"}]'` in its environment (not in `.env`). Wait for `http://localhost:3000/__upwind/health` to answer 200, and fetch `http://localhost:3000/__upwind/auth/get-session` once (in a new project, that request creates the sign-in tables). Without signing in, confirm that `POST /api/orders` answers 401, `GET /api/orders/order-x` answers 401, and `POST /api/orders/order-x` answers 403. Stop the server.

Do not change other routes or configuration, and do not let any of the routes act without its check. Report the files you created, the answers you got, and every line the dev server printed starting with `upwind:`, and tell me how to try the whole flow: put my address in `ADMIN_EMAILS` in `.env.local`, sign in, start a run, and approve it.
:::

### Write the class

```ts title="src/workflows/approval.ts"
/// <reference types="@cloudflare/workers-types" />
import { WorkflowEntrypoint, type WorkflowEvent, type WorkflowStep } from 'cloudflare:workers';

type Params = { orderId: string };
type Env = { UPWIND_KV: { put(key: string, value: string): Promise<void> } };

export class Approval extends WorkflowEntrypoint<Env, Params> {
  async run(event: WorkflowEvent<Params>, step: WorkflowStep) {
    const { orderId } = event.payload;
    await step.do('record', async () => {
      await this.env.UPWIND_KV.put(`order:${orderId}`, 'pending');
    });
    const decision = await step.waitForEvent<boolean>('approval', {
      type: 'approved',
      timeout: '1 hour',
    });
    await step.sleep('cool-off', '10 seconds');
    return step.do('finish', async () => ({ orderId, approved: decision.payload }));
  }
}
```

- **`step.do(name, config?, callback)`** runs the callback once and records its result; on a retry or resume, a step that already finished returns what it returned. Give each step a unique, stable name. `config` sets `retries` (`limit`, `delay`, `backoff`) and `timeout`.
- **`step.sleep(name, duration)`** and **`step.sleepUntil(name, date)`** pause the run without holding anything.
- **`step.waitForEvent(name, { type, timeout? })`** pauses until your app sends an event of that type to the instance.
- **`event.payload`** is the `params` the run was created with; `event.instanceId` is its id.
- **`this.env`** has what the host binds. Locally it is the project's storage — `UPWIND_D1`, `UPWIND_KV`, `UPWIND_R2` — its Durable Objects, its declared AI bindings and the other registered Workflows. :badge[Next release]{tone="next"} Stores your configuration file names are there [under those names](/docs/storage/overview#two-databases-in-one-project).
- **The class is bundled on its own**, as a Durable Object's is, and never imported by your app. Import it, if at all, with `import type`.

### Register it

A registration has the shape of a [Durable Object's](/docs/storage/durable-objects#register-it), without `container`: `name` (a binding name, `^[A-Za-z_]\w*$`, at most 64 characters, not `ARKOR_RESOURCES`, `ARKOR_RESOURCE_CHANGES` or `__proto__`), `module` (project-relative, inside the project), `className` (a named export, not `default`), and an optional `definitionRevision`. Names are unique, and must not be the name of a Durable Object.

- **For `upwind dev` and `upwind build`**, pass the array as JSON in `UPWIND_CLOUDFLARE_WORKFLOWS`, in the command's environment:

  ```sh
  UPWIND_CLOUDFLARE_WORKFLOWS='[{"name":"APPROVALS","module":"src/workflows/approval.ts","className":"Approval"}]' pnpm dev
  ```

- **For a host**, pass it to `createAdapter({ cloudflareWorkflows: [...] })`. The default adapter reads `UPWIND_CLOUDFLARE_WORKFLOWS` only when no registrations are passed explicitly.

Each registration becomes `functions.cloudflareWorkflows[name]`, whose main module `cloudflare-workflow.mjs` exports the class as `UpwindCloudflareWorkflow`. A bundle with Cloudflare Workflows is version 9, or 10 when the app's Functions are split (or a Go Proxy's version, which carries them too); Durable Objects, Containers and the Workflow SDK can be in the same bundle.

### Start and control runs

| Import                                                                                                                             | What you get                                                                                                                                                                 |
| ---------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `import workflow from '@stayingupwind/sdk/workflow'`                                                                               | The one Workflow published in this run, resolved when first used.                                                                                                            |
| `import { workflow } from '@stayingupwind/sdk'` or `from '@stayingupwind/sdk/workflow'`                                            | `workflow<Params>(name: string): CloudflareWorkflow<Params> \| undefined` — by name, or `undefined` when nothing, or something other than a Workflow, is published under it. |
| `import type { CloudflareWorkflow, CloudflareWorkflowInstance, CloudflareWorkflowBatchResult } from '@stayingupwind/sdk/workflow'` | Their types.                                                                                                                                                                 |

```ts title="app/api/orders/route.ts"
import { workflow } from '@stayingupwind/sdk';
import store from '@stayingupwind/sdk/kv';

import { auth } from '@/auth';
import { readJsonObject } from '@/lib/read-json';

export async function POST(request: Request) {
  const session = await auth.api.getSession({ headers: request.headers });
  if (session === null) return new Response('Sign in first', { status: 401 });
  // An order id is short: a body over 1 KiB is refused before it is read whole.
  const body = await readJsonObject(request, 1024);
  if (body === null) return new Response('Too large', { status: 413 });
  const { orderId } = body;
  if (typeof orderId !== 'string' || !/^[\w-]{1,64}$/.test(orderId)) {
    return new Response('orderId is required', { status: 400 });
  }
  const approvals = workflow<{ orderId: string }>('APPROVALS');
  if (approvals === undefined) return new Response('Approvals unavailable', { status: 503 });
  const run = await approvals.create({ id: `order-${crypto.randomUUID()}`, params: { orderId } });
  // Who started it: a route that reads or controls the run checks this first.
  await store.put(`run:${run.id}`, session.user.id);
  return Response.json({ id: run.id }, { status: 202 });
}
```

```ts title="app/api/orders/[id]/approve/route.ts"
import workflow from '@stayingupwind/sdk/workflow';

import { adminSession } from '@/lib/admin';

export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  // Approving is for an approver, not for whoever started the run (see Authentication).
  if ((await adminSession(request.headers)) === null) {
    return new Response('Forbidden', { status: 403 });
  }
  const run = await workflow.get((await params).id);
  await run.sendEvent({ type: 'approved', payload: true });
  return Response.json(await run.status());
}
```

`readJsonObject` is the helper in [Read the body with a limit](/docs/storage/ai#read-the-body-with-a-limit). It counts the bytes as they arrive and returns `null` past the limit, so a body far larger than an order id is never held in memory, as it would be by `await request.json()`.

| `CloudflareWorkflow` method                                  | What it does                                                                                                                                                                                          |
| ------------------------------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `create(options?)`                                           | Start a run. `options`: `id` (your own, unique), `params`, `retention` (`successRetention`, `errorRetention`), `locationHint`.                                                                        |
| `get(id)`                                                    | The instance with this id.                                                                                                                                                                            |
| `createBatch({ count, params?, retention?, locationHint? })` | Start `count` runs with the same options. Returns `{ created, errors }`.                                                                                                                              |
| `createBatch({ instances })`                                 | Start one run per options object. Returns `{ created, errors }`; each error has `index`, `id`, `code` and `message` — `10405` for an id that already exists, `10415` for an id repeated in the batch. |
| `createBatch([options, …])`                                  | Deprecated form: returns the instances created, skipping existing or repeated ids.                                                                                                                    |

| Instance member                | What it does                                                                                                                                                                                              |
| ------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `id`                           | The instance id, a string, available at once.                                                                                                                                                             |
| `status()`                     | `{ status, error?, output? }`. `status` is `queued`, `running`, `paused`, `errored`, `terminated`, `complete`, `waiting`, `waitingForPause`, `rollingBack` or `unknown`; `output` is what `run` returned. |
| `pause()`, `resume()`          | Pause and resume the run.                                                                                                                                                                                 |
| `restart(options?)`            | Run it again; `{ from: { name, count? } }` restarts from a step, keeping the results before it.                                                                                                           |
| `terminate(options?)`          | Stop it; `{ rollback: true }` runs its registered rollbacks.                                                                                                                                              |
| `sendEvent({ type, payload })` | Deliver an event to a `waitForEvent`.                                                                                                                                                                     |
| `delete()`                     | Delete the instance.                                                                                                                                                                                      |

- **Lookup and import start nothing.** `workflow('APPROVALS')` and the default import make no request; only an operation does.
- **Start runs at request time**: from a Server Action or a Route Handler answering `POST`, never while a page prerenders.
- **No credentials in your code.** Every operation goes through a binding the host scoped to your project's Workflow; you pass no account, tenant or deployment.
- **Check who is asking before every operation.** That binding authorizes your app, not the visitor: it creates, reads and approves any run your app asks it to. A route that starts a run needs a session; a route that reads or controls one needs the run to be the visitor's (recorded when it started, as above) or the visitor to be allowed to act on any run, such as an administrator. See [Authentication](/docs/storage/auth#check-who-is-asking-where-you-write). An id in the URL is what the caller sent, not proof of anything.
- **Not available:** streaming subscriptions to an instance, and batch deletion.

### Locally

- **Each class runs in Miniflare**, with Workflow state kept in `.upwind/`. Steps, sleeps, retries, event waits and every instance control run locally; no Cloudflare account is needed.
- **Edits restart.** Saving the class, or anything it imports, restarts the local runtime. Changing `UPWIND_CLOUDFLARE_WORKFLOWS` needs a restart of `upwind dev`.
- **A broken class does not take the rest down.** `upwind dev` prints `upwind: could not prepare a local Cloudflare Workflow:` and the reason, and keeps the other Workflows and all storage. A registration that is not valid JSON, or breaks the rules, gives `upwind: could not prepare local Cloudflare Workflows:` and publishes none.
- **A name taken by a Durable Object** skips that Workflow: `upwind: Cloudflare Workflow binding <NAME> conflicts with another resource; skipping this Workflow while other local resources remain available`.
- **A build fails** on registrations it cannot read: `@stayingupwind/adapter: invalid Cloudflare Workflow declarations`.

### In `upwind preview`

`upwind preview` runs the built classes in its local stack, with native steps, event waits and instance controls. They are bound to the D1, KV and R2 stores your configuration names, which the preview makes fresh; those stores and every instance's state last until the preview stops. Rebuild to preview changed Workflow code. See [Preview a build](/docs/deploy/preview).

### What a host provides

Execution, the private Workflow bindings scoped to the project, adapters for the storage a class uses, ownership checks, and keeping each version's code and environment for as long as its instances are active. A host must refuse a bundle whose registrations differ from what it has sealed for the deployment. Hosts that are not Next.js can build the same artifacts with `buildCloudflareWorkflowFunctions({ projectDir, outDir, declarations, sourceMaps? })` from the adapter. See the [adapter reference](/docs/reference/adapter) and Cloudflare's [Dynamic Workflows](https://developers.cloudflare.com/dynamic-workers/usage/dynamic-workflows/).

## Where workflows run

| Where                                         | The Workflow SDK                                                                                                                                                                            | Cloudflare Workflows                                                                                                                                                                                                                                                                         |
| --------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `upwind dev`                                  | As under `next dev`                                                                                                                                                                         | Locally, from `UPWIND_CLOUDFLARE_WORKFLOWS`                                                                                                                                                                                                                                                  |
| `upwind build`                                | Built into `functions.workflow`                                                                                                                                                             | Built into `functions.cloudflareWorkflows`, and run locally while pages prerender                                                                                                                                                                                                            |
| A host with a World / with Workflow execution | Runs                                                                                                                                                                                        | Runs                                                                                                                                                                                                                                                                                         |
| `upwind preview`                              | :badge[Next release]{tone="next"} Runs, until the preview stops. 0.9.0 refuses it: `<deployment> runs workflows, and a local stack runs no workflow World for it`                           | Runs, until the preview stops                                                                                                                                                                                                                                                                |
| `upwind deploy`                               | :badge[Next release]{tone="next"} [Runs on your account](/docs/storage/workflow-sdk). 0.9.0 refuses it: `the build runs workflows, and a self-hosted deployment runs no workflow World yet` | Refused: `the build has Cloudflare Workflows, which require a host that provisions a scoped Workflow execution service`                                                                                                                                                                      |
| `upwind build --target=node`                  | A host World is refused: `@stayingupwind/adapter: native Node deployments do not support host instrumentation or a host Workflow World; project instrumentation remains supported`          | Refused: `@stayingupwind/adapter: native Node deployments do not provide Cloudflare Durable Objects, Containers, or Workflows`. :badge[Next release]{tone="next"} The classes in `UPWIND_CLOUDFLARE_WORKFLOWS` are refused as well: up to 0.10.0 the build takes them, and nothing runs them |

`upwind deploy` refuses a build whose workflows it cannot run, rather than deploying the app without them.

## Troubleshooting

| You see                                                                                                                     | Why                                                                                                   | Fix                                                                                                                                                                                                                                          |
| --------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| ``@stayingupwind/adapter: `workflow` … runs workflows on `node:vm`, …``                                                     | `workflow` is older than 5.                                                                           | Upgrade `workflow` to 5 or later.                                                                                                                                                                                                            |
| `QuickJS engine startup failed: Could not load QuickJS from the flow route …` at run time                                   | `workflow` 5.12 or later, with Upwind 0.9.0.                                                          | Install `workflow@~5.11.0`.                                                                                                                                                                                                                  |
| ``@stayingupwind/adapter: could not read the engine `workflow` runs workflows on: …``                                       | An installed package is missing, or has changed.                                                      | Install the project's packages again, and build again.                                                                                                                                                                                       |
| `` `workflow` … loads the engine it runs workflows on in a way this release of Upwind does not know, … ``                   | `workflow` is newer than this Upwind can run.                                                         | Install an earlier 5.x of `workflow`, or a later Upwind.                                                                                                                                                                                     |
| `@stayingupwind/adapter: this build has more than one flow route of the Workflow SDK, …`                                    | An earlier build under another prefix left its routes.                                                | Delete each `.well-known/workflow` directory under `app/`, and build again. The SDK writes its own.                                                                                                                                          |
| `@stayingupwind/adapter: this build uses the Workflow SDK …, and the host named no World for it`                            | No `workflowWorldModule`.                                                                             | Expected in a local build when your host has a World. Otherwise no run can start, unless your `instrumentation.ts` names one. :badge[Next release]{tone="next"} A build by `upwind build` or `upwind deploy` has one, and does not say this. |
| `a use of node:vm survived bundling`                                                                                        | Your app imports `workflow/runtime`, for `setWorld()` or `getWorld()`, with Upwind 0.10.0 or earlier. | Use `workflow/api`. :badge[Next release]{tone="next"} The build goes on.                                                                                                                                                                     |
| `node:vm.… cannot run on workerd, …` at run time                                                                            | Something called `node:vm` in the workflow Function.                                                  | Let the runtime keep `WORKFLOW_VM=quickjs`; do not set it to another engine.                                                                                                                                                                 |
| `` `workflow` found no storage published in this run, … ``                                                                  | A plain `next dev` or `next build`.                                                                   | Run `upwind dev` with `UPWIND_CLOUDFLARE_WORKFLOWS`.                                                                                                                                                                                         |
| `` `workflow` found no Cloudflare Workflow among the storage published in this run, … ``                                    | No Workflow is registered, or it failed to prepare.                                                   | Set `UPWIND_CLOUDFLARE_WORKFLOWS`, and read the `upwind:` lines the dev server printed.                                                                                                                                                      |
| `` `workflow` found 2 Cloudflare Workflows published — … ``                                                                 | Two Workflows are registered.                                                                         | Use `workflow('NAME')`.                                                                                                                                                                                                                      |
| `upwind: could not prepare a local Cloudflare Workflow: … install @stayingupwind/adapter to run local Cloudflare Workflows` | The adapter is not installed in the project.                                                          | Install `@stayingupwind/adapter`.                                                                                                                                                                                                            |
| `… install matching upwind packages with Cloudflare Workflow support`                                                       | The adapter is from an older release.                                                                 | Install `upwind` and the adapter at the same version.                                                                                                                                                                                        |
| `Cloudflare Workflow binding <NAME> conflicts with another local resource`                                                  | The name is also an AI binding's.                                                                     | Rename one.                                                                                                                                                                                                                                  |
| `the Workflow bridge returned an invalid instance handle`                                                                   | The binding answered an operation without an instance id.                                             | Report it to whoever runs the Workflow binding, with the operation that failed.                                                                                                                                                              |

## Related

::::cards
:::card{title="Workflow SDK" href="/docs/storage/workflow-sdk"}
Run it on your own Cloudflare account: moving from Vercel, limits and costs.
:::

:::card{title="Durable Objects" href="/docs/storage/durable-objects"}
Registrations, local runs and the class a Workflow's registration mirrors.
:::

:::card{title="Cron jobs" href="/docs/storage/scheduled-work"}
Start work on a schedule instead of from a request.
:::

:::card{title="Build output" href="/docs/concepts/build-output"}
`functions.workflow`, `functions.cloudflareWorkflows` and bundle versions.
:::

:::card{title="Adapter reference" href="/docs/reference/adapter"}
`workflowWorldModule`, `cloudflareWorkflows` and the other host options.
:::
::::
