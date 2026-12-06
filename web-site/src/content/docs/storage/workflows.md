---
title: Workflows
description: Durable, multi-step work that survives restarts — Vercel's Workflow SDK in an Upwind build, and Cloudflare Workflows run locally and controlled with `@stayingupwind/sdk/workflow`.
---

A workflow is work that takes longer than a request and must not be lost halfway: send a welcome email now and a reminder in three days, process an order step by step, wait for a human's approval. Each step's result is recorded, so a crash or a deploy resumes the workflow where it stopped instead of starting it again. Upwind supports two kinds, and they are not the same thing:

|                      | The Workflow SDK                                                | Cloudflare Workflows :badge[Next release]{tone="next"}                            |
| -------------------- | --------------------------------------------------------------- | --------------------------------------------------------------------------------- |
| What you write       | Functions marked `"use workflow"` and `"use step"`, in your app | A class extending `WorkflowEntrypoint`, in a module of its own                    |
| Package              | `workflow` (Vercel's Workflow SDK), version 5 or later          | `cloudflare:workers`, and `@stayingupwind/sdk/workflow` to start and control runs |
| Started with         | `start(fn, args)` from `workflow/api`                           | `workflow.create({ params })`                                                     |
| Under `upwind dev`   | As under `next dev`: the adapter changes nothing                | Run locally in Miniflare, state in `.upwind/`                                     |
| In the build         | A Function of its own, `functions.workflow`, on QuickJS         | A Function per class, `functions.cloudflareWorkflows`                             |
| Who runs it deployed | A host that provides a World                                    | A host that provides Workflow execution                                           |
| Released             | Yes, in 0.4.0                                                   | In the next release                                                               |

Neither runs on a deployment made by `upwind deploy` yet; see [Where workflows run](#where-workflows-run).

## Before you begin

- **`upwind` and `@stayingupwind/adapter`** from the same release, with the adapter set in `next.config` (`adapterPath`), as a new Upwind app has it.
- **For the Workflow SDK:** `workflow` 5.0.0 or later. Earlier versions cannot run on Workers, and the build refuses them.
- **For Cloudflare Workflows:** `@stayingupwind/sdk`, and packages built from the repository until the next release (see [Contributing](/docs/resources/contributing)).
- **A host** that runs the kind you use, to deploy.

## The Workflow SDK

Vercel's Workflow SDK ([`workflow` on npm](https://www.npmjs.com/package/workflow)) lets you write a workflow as an ordinary async function. An Upwind build supports it: the SDK's flow route becomes a Function of its own, its engine is switched to one that runs on Workers, and the host supplies where its state is kept.

:::prompt{title="Add a Workflow SDK workflow" description="Paste into a coding agent in an Upwind app. It adds a workflow with two steps and a sleep, a route that starts it, and checks that the build gives the workflow a Function of its own."}
Add a workflow written with Vercel's Workflow SDK to this Upwind (Next.js) app.

1. Install `workflow` at version 5 or later with this project's package manager.
2. In `next.config.ts`, wrap the existing config with `withWorkflow` from `workflow/next` (`export default withWorkflow(config)`), keeping `adapterPath` and every other setting as it is.
3. Create `workflows/greet.ts`: a step function `shout(name: string)` that begins with the directive `'use step'` and returns `HELLO ${name.toUpperCase()}`, and an exported `greet(name: string)` that begins with `'use workflow'`, awaits `shout(name)`, awaits `sleep('1s')` from `workflow`, and returns `shout` of the first result.
4. Create `app/api/greet/route.ts` with a `POST` that calls `start(greet, ['upwind'])` from `workflow/api` and returns `Response.json({ runId: run.runId })`.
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

import { greet } from '@/workflows/greet';

export async function POST() {
  const run = await start(greet, ['upwind']);
  return Response.json({ runId: run.runId });
}
```

The SDK's own documentation covers steps, sleeps, hooks and webhooks. What follows is what Upwind does with them.

### Under `upwind dev`

The adapter changes nothing about the Workflow SDK in development: the SDK runs inside your dev server exactly as it does under `next dev`.

### In the build

A build whose app uses the SDK gets a Function of its own for it:

- **The flow route is taken out of your app.** The route `withWorkflow` generates, `/.well-known/workflow/v1/flow` under your `basePath`, where SDK 5 runs both workflows and steps, is built into `functions.workflow` alone, and the bundle records it as `workflow: { route, sdk }`. Your app's Function has no such route, so nothing a visitor sends reaches it: the host calls it, delivering the SDK's queue. A delivery goes through none of your redirects, rewrites or header rules. The webhook route the SDK generates stays one of your app's routes.
- **The engine is QuickJS.** Workers have no working `node:vm`, which SDK 4 runs every workflow on. The runtime sets `WORKFLOW_VM=quickjs` (your own value wins), and the WebAssembly the engine embeds ships as a compiled module, because Cloudflare does not compile WebAssembly at run time. In the workflow Function, `node:vm` resolves to a module that throws if it is ever called; your app's Functions still refuse `node:vm` at build time.
- **The SDK's own Worlds are left out.** `@workflow/world-local` keeps state on a file system and `@workflow/world-vercel` reaches Vercel; neither can run in a Function. The build aliases both to modules that refuse, which keeps about a megabyte out of every Function. An alias you set yourself for either is kept.
- **`workflow` older than 5 fails the build:** ``@stayingupwind/adapter: `workflow` 4.x.y runs workflows on `node:vm`, which workerd does not implement; 5.0.0 is the first release with an engine that runs there (QuickJS). Upgrade `workflow` and build again.``

### The World is the host's

A World is where the SDK keeps runs and queues. In a deployment the host provides it, by naming a module that exports `createWorld()`:

```js title="adapter.mjs"
import { createAdapter } from '@stayingupwind/adapter';

export default createAdapter({ workflowWorldModule: '/absolute/path/to/world.mjs' });
```

The adapter registers that World from the instrumentation hook, before any route runs, where the SDK looks for it. A build with none warns:

```text nocopy
@stayingupwind/adapter: this build uses the Workflow SDK (5.9.0), and the host named no World for it (`workflowWorldModule`). Unless the project's own instrumentation hook calls `setWorld()`, every run fails where it starts: the SDK's own Worlds keep their state on a file system or reach Vercel, and a Function has neither.
```

The version in parentheses is the `workflow` package's. The bundle is built all the same. If you deploy to a host with a World, the warning in your local build is expected. Otherwise, call `setWorld()` from your own `instrumentation.ts`.

The SDK builds a webhook's URL from `VERCEL_URL` on this engine, and from `localhost` without it, so a host gives the workflow Function the deployment's hostname under that name.

## Cloudflare Workflows :badge[Next release]{tone="next"}

[Cloudflare Workflows](https://developers.cloudflare.com/workflows/) are classes with a `run(event, step)` method, run by Cloudflare's own durable execution engine. With Upwind you write the class in your project, a host registers it, and your app starts and controls runs through `@stayingupwind/sdk/workflow`. `upwind dev` and `upwind build` run registered classes locally, and `upwind preview` runs them from the build. No published package has this yet; build from the repository to try it.

:::prompt{title="Add a Cloudflare Workflow" description="Paste into a coding agent in an Upwind app built from the repository's packages. It writes a Workflow class that waits for an approval, routes to start and approve runs, and runs it under `upwind dev`."}
Add a Cloudflare Workflow to this Upwind app, run locally by `upwind dev`.

1. Confirm `upwind`, `@stayingupwind/adapter` and `@stayingupwind/sdk` are installed from the same build and that `@stayingupwind/sdk/workflow` resolves; stop and tell me if it does not (it is not in the 0.4.0 release).
2. Create `src/workflows/approval.ts` exporting `class Approval extends WorkflowEntrypoint` (from `cloudflare:workers`) whose `async run(event, step)` does `step.do('record', async () => ({ orderId: event.payload.orderId }))`, then `step.waitForEvent('approval', { type: 'approved', timeout: '1 hour' })`, then returns `step.do('finish', async () => ({ orderId: event.payload.orderId, approved: true }))`.
3. Create `app/api/orders/route.ts` with a `POST` that reads `{ orderId }` from the JSON body (400 unless a non-empty string) and returns `{ id: run.id }` from `workflow.create({ params: { orderId } })`, using the default export of `@stayingupwind/sdk/workflow`. Create `app/api/orders/[id]/route.ts` with a `GET` returning `await (await workflow.get(id)).status()` and a `POST` that calls `sendEvent({ type: 'approved', payload: true })` on that instance.
4. Start the dev server with `UPWIND_CLOUDFLARE_WORKFLOWS='[{"name":"APPROVALS","module":"src/workflows/approval.ts","className":"Approval"}]'` in its environment (not in `.env`). Wait for `http://localhost:3000/__upwind/health` to answer 200, create a run, check its status reaches `waiting`, approve it, and check its status reaches `complete`. Stop the server.

Do not change other routes or configuration. Report the files you created, the statuses you saw, and every line the dev server printed starting with `upwind:`.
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
- **`this.env`** has what the host binds. Locally it is the project's storage — `UPWIND_D1`, `UPWIND_KV`, `UPWIND_R2` — its Durable Objects, its declared AI bindings and the other registered Workflows.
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

export async function POST(request: Request) {
  const { orderId } = (await request.json()) as { orderId: string };
  const approvals = workflow<{ orderId: string }>('APPROVALS');
  if (approvals === undefined) return new Response('Approvals unavailable', { status: 503 });
  const run = await approvals.create({ id: `order-${orderId}`, params: { orderId } });
  return Response.json({ id: run.id }, { status: 202 });
}
```

```ts title="app/api/orders/[id]/approve/route.ts"
import workflow from '@stayingupwind/sdk/workflow';

export async function POST(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  const run = await workflow.get((await params).id);
  await run.sendEvent({ type: 'approved', payload: true });
  return Response.json(await run.status());
}
```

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
- **Not available:** streaming subscriptions to an instance, and batch deletion.

### Locally

- **Each class runs in Miniflare**, with Workflow state kept in `.upwind/`. Steps, sleeps, retries, event waits and every instance control run locally; no Cloudflare account is needed.
- **Edits restart.** Saving the class, or anything it imports, restarts the local runtime. Changing `UPWIND_CLOUDFLARE_WORKFLOWS` needs a restart of `upwind dev`.
- **A broken class does not take the rest down.** `upwind dev` prints `upwind: could not prepare a local Cloudflare Workflow:` and the reason, and keeps the other Workflows and all storage. A registration that is not valid JSON, or breaks the rules, gives `upwind: could not prepare local Cloudflare Workflows:` and publishes none.
- **A name taken by a Durable Object** skips that Workflow: `upwind: Cloudflare Workflow binding <NAME> conflicts with another resource; skipping this Workflow while other local resources remain available`.
- **A build fails** on registrations it cannot read: `@stayingupwind/adapter: invalid Cloudflare Workflow declarations`.

### In `upwind preview`

`upwind preview` runs the built classes in its local stack, with native steps, event waits and instance controls. They are bound to the D1, KV and R2 stores `deploy.storage` declares, which the preview makes fresh; those stores and every instance's state last until the preview stops. Rebuild to preview changed Workflow code. See [Preview a build](/docs/deploy/preview).

### What a host provides

Execution, the private Workflow bindings scoped to the project, adapters for the storage a class uses, ownership checks, and keeping each version's code and environment for as long as its instances are active. A host must refuse a bundle whose registrations differ from what it has sealed for the deployment. Hosts that are not Next.js can build the same artifacts with `buildCloudflareWorkflowFunctions({ projectDir, outDir, declarations, sourceMaps? })` from the adapter. See the [adapter reference](/docs/reference/adapter) and Cloudflare's [Dynamic Workflows](https://developers.cloudflare.com/dynamic-workers/usage/dynamic-workflows/).

## Where workflows run

| Where                                                          | The Workflow SDK                                                                                                                                                                   | Cloudflare Workflows                                                                                                           |
| -------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------ |
| `upwind dev`                                                   | As under `next dev`                                                                                                                                                                | Locally, from `UPWIND_CLOUDFLARE_WORKFLOWS`                                                                                    |
| `upwind build`                                                 | Built into `functions.workflow`                                                                                                                                                    | Built into `functions.cloudflareWorkflows`, and run locally while pages prerender                                              |
| A host with a World / with Workflow execution                  | Runs                                                                                                                                                                               | Runs                                                                                                                           |
| `upwind preview` :badge[Next release]{tone="next"}             | Refused: `<deployment> runs workflows, and a local stack runs no workflow World for it`                                                                                            | Runs, until the preview stops                                                                                                  |
| `upwind deploy` :badge[Next release]{tone="next"}              | Refused: `the build runs workflows, and a self-hosted deployment runs no workflow World yet`                                                                                       | Refused: `the build has Cloudflare Workflows, which require a host that provisions a scoped Workflow execution service`        |
| `upwind build --target=node` :badge[Next release]{tone="next"} | A host World is refused: `@stayingupwind/adapter: native Node deployments do not support host instrumentation or a host Workflow World; project instrumentation remains supported` | Refused: `@stayingupwind/adapter: native Node deployments do not provide Cloudflare Durable Objects, Containers, or Workflows` |

`upwind deploy` refuses rather than deploying the app without its workflows.

## Troubleshooting

| You see                                                                                                                     | Why                                                       | Fix                                                                                                   |
| --------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------- | ----------------------------------------------------------------------------------------------------- |
| ``@stayingupwind/adapter: `workflow` … runs workflows on `node:vm`, …``                                                     | `workflow` is older than 5.                               | Upgrade `workflow` to 5 or later.                                                                     |
| `@stayingupwind/adapter: this build uses the Workflow SDK …, and the host named no World for it`                            | No `workflowWorldModule`.                                 | Expected unless you deploy to a host with a World; or call `setWorld()` in your instrumentation hook. |
| `node:vm.… cannot run on workerd, …` at run time                                                                            | Something called `node:vm` in the workflow Function.      | Let the runtime keep `WORKFLOW_VM=quickjs`; do not set it to another engine.                          |
| `` `workflow` found no storage published in this run, … ``                                                                  | A plain `next dev` or `next build`.                       | Run `upwind dev` with `UPWIND_CLOUDFLARE_WORKFLOWS`.                                                  |
| `` `workflow` found no Cloudflare Workflow among the storage published in this run, … ``                                    | No Workflow is registered, or it failed to prepare.       | Set `UPWIND_CLOUDFLARE_WORKFLOWS`, and read the `upwind:` lines the dev server printed.               |
| `` `workflow` found 2 Cloudflare Workflows published — … ``                                                                 | Two Workflows are registered.                             | Use `workflow('NAME')`.                                                                               |
| `upwind: could not prepare a local Cloudflare Workflow: … install @stayingupwind/adapter to run local Cloudflare Workflows` | The adapter is not installed in the project.              | Install `@stayingupwind/adapter`.                                                                     |
| `… install matching upwind packages with Cloudflare Workflow support`                                                       | The adapter is from an older release.                     | Install `upwind` and the adapter from the same build.                                                 |
| `Cloudflare Workflow binding <NAME> conflicts with another local resource`                                                  | The name is also an AI binding's.                         | Rename one.                                                                                           |
| `the Workflow bridge returned an invalid instance handle`                                                                   | The binding answered an operation without an instance id. | Report it to whoever runs the Workflow binding, with the operation that failed.                       |

## Related

::::cards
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
