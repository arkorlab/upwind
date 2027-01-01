---
title: Run the Workflow SDK on Cloudflare
sidebar: Workflow SDK
description: Deploy an app that uses Vercel's Workflow SDK to your own Cloudflare account — moving from Vercel, what works, what `upwind deploy` makes, what happens to runs when you deploy again, limits and costs.
---

With Vercel's open-source [Workflow SDK](https://workflow-sdk.dev), a function marked `"use workflow"` can run for minutes or for months, and goes on after a crash or a deploy. `upwind deploy` runs such functions on your own Cloudflare account. **Your workflow code stays as it is**, and there is nothing to set up on Cloudflare: the deploy sees that the build uses the SDK, and makes what its runs need.

```sh
npx upwind preview             # runs the build's workflows on your machine
npx upwind deploy --dry-run    # says what a deploy would make for them
npx upwind deploy
```

This page is about the `workflow` package. Cloudflare Workflows, written as classes that extend `WorkflowEntrypoint`, are something else: see [Workflows](/docs/storage/workflows).

## Moving in and moving out

This is the change to an app that uses the SDK, here the one from its [guide for Next.js](https://workflow-sdk.dev/docs/getting-started/next). [`upwind migrate`](/docs/get-started/existing-app#let-upwind-migrate-do-it) writes it:

```diff title="next.config.ts"
+import { createRequire } from 'node:module';
 import type { NextConfig } from 'next';
 import { withWorkflow } from 'workflow/next';

-const nextConfig: NextConfig = {};
+const nextConfig: NextConfig = {
+  ...(process.env.VERCEL ? {} : { adapterPath: createRequire(import.meta.url).resolve('@stayingupwind/adapter') }),
+};

 export default withWorkflow(nextConfig);
```

```diff title="package.json"
   "scripts": {
-    "dev": "next dev",
-    "build": "next build",
+    "dev": "upwind dev",
+    "build": "upwind build",
```

It adds two dev dependencies as well, `upwind` and `@stayingupwind/adapter`, and two lines to `.gitignore`. **To leave, take the same lines out.**

|                                     | Moving in               | Moving out                                   |
| ----------------------------------- | ----------------------- | -------------------------------------------- |
| Workflows, steps, hooks and streams | No change               | No change                                    |
| Routes that start and read runs     | No change               | No change                                    |
| Scripts and config                  | The lines above         | The same lines, taken out                    |
| What runs need on Cloudflare        | A deploy makes it       | `upwind destroy` deletes it                  |
| Runs under way                      | Finish where they began | Finish where they began, if you let them     |
| Results of finished runs            | Stay where they are     | Read what you need first: there is no export |

On that app, one workflow ran to its end under `next start`, then in `upwind preview`, then, with the lines taken out, under `next start` again. Nothing was left in the repository.

**The same commit still builds on Vercel.** Vercel sets `VERCEL`, and there the build is the one the app had. So you can try your own account while Vercel goes on serving.

## Before you begin

- **[What every deploy needs](/docs/deploy/cloudflare#before-you-begin):** Workers Paid, R2 and a `workers.dev` subdomain. Workflows add no other plan, product or token permission.
- **`workflow` 5.0.0 or later.** Version 4 cannot run on Workers, and the build refuses it.
- **`upwind` and `@stayingupwind/adapter` from the same release, 0.11.0 or later**, installed and set up as above. [Add Upwind to an existing app](/docs/get-started/existing-app) explains each line.

:::prompt{title="Get an app that uses the Workflow SDK ready for Cloudflare" description="Paste into a coding agent in a Next.js app that has `workflow` installed. It checks the app, runs one workflow on a local preview of the build, and shows the plan. It deploys nothing."}
Get this Next.js app, which uses Vercel's Workflow SDK, ready to deploy to my Cloudflare account with `upwind deploy`.

1. Read the installed version of `workflow` from `node_modules/workflow/package.json`. If it is older than 5.0.0, stop and tell me: it has to be upgraded first, and going from 4 to 5 is a change of its own.
2. Check that `next.config` wraps its config with `withWorkflow` from `workflow/next`, and that its `adapterPath` resolves `@stayingupwind/adapter`. If the adapter is missing, add it as https://upwind.surf/docs/get-started/existing-app describes. Confirm that `upwind` and `@stayingupwind/adapter` are both on the same release, 0.11.0 or later.
3. Search the project and its env files for `WORKFLOW_TARGET_WORLD` and `setWorld(`, and print names only, never values that are secrets. If either names a World of the project's own, such as `@workflow/world-postgres`, stop and tell me: runs kept there do not move, and what happens to them is my decision.
4. List every use of `experimental_lock`, `experimental_rateLimit`, `experimental_force` and `experimental_dynamic`. Upwind's World does not support them yet. Flag any hook whose `minRetention` exceeds 30 days.
5. Run `upwind build`, then `upwind preview` on a free port. Start one workflow through a route of the app, read its status until it ends, and report the run's id, status and result. If every route that starts a workflow sends, charges or changes something real, call none of them and tell me instead.
6. Stop the preview. Run `upwind deploy --dry-run`, and show me the lines of the plan that begin with `this deployment:`, `shared by every deployment:` and `workflows:`.

Do not deploy, and do not rewrite any workflow. Report the files you changed, and every warning the build and the plan printed.
:::

## Run your workflows

If the app has no workflow yet, [Write and start a workflow](/docs/storage/workflows#write-and-start-a-workflow) has the three files it takes. Put each directive on a line of its own: the SDK passes over a file where `'use workflow'` or `'use step'` shares its line with other code.

:::steps
1. Develop

   `upwind dev` changes nothing about the SDK. It runs in your dev server, on the World it brings for development, as under `next dev`.

2. Try the build

   ```sh
   npx upwind build
   npx upwind preview
   ```

   A preview runs workflows as a deployment does: in the same engine, on the same World. Its runs last until you stop it.

3. See the plan

   ::pm{type="exec" cmd="upwind deploy --dry-run"}

   ```console nocopy
     this deployment: 2 Workers of its own — app as shop-bxsufqwfwevnhvyidqtq7mteu-app, workflow as shop-bxsufqwfwevnhvyidqtq7mteu-wf
     shared by every deployment: shop-edge, shop-cache, shop-cache-read, shop-prefetch, shop-agent, shop-workflow, shop-workflow-dispatch
     workflows: the Workflow SDK 5.13.2, its runs kept in shop-workflow, in Durable Objects of its 3 classes (WorkflowRun, WorkflowHookToken, WorkflowProject), across deployments until `upwind destroy`; a run finishes on the deployment it began on, which keeps its workflow Function for it past deploy.keep
   ```

4. Deploy

   ::pm{type="exec" cmd="upwind deploy"}

   Runs can start as soon as the deployment is live.
:::

A **World** is what the SDK calls the place its runs and queues are kept. `upwind deploy` supplies a World built on Durable Objects. For a preview, `upwind build` supplies the same World [with the default adapter and cache host](/docs/storage/workflows#the-world-is-the-hosts).

### See what your runs are doing

`getRun(runId)` from `workflow/api` gives a run's status and result, as everywhere. To list runs, ask the World:

```ts title="app/api/runs/route.ts"
import { getWorld } from 'workflow/runtime';

import { adminSession } from '@/lib/admin';

export async function GET(request: Request) {
  // The list names every run of the project: administrators only.
  if ((await adminSession(request.headers)) === null) {
    return new Response('Forbidden', { status: 403 });
  }
  const world = await getWorld();
  const { data } = await world.runs.list({
    pagination: { limit: 50, sortOrder: 'desc' },
    resolveData: 'none',
  });
  return Response.json(
    data.map(({ runId, workflowName, status }) => ({ runId, workflowName, status })),
  );
}
```

`adminSession` is the helper in [Only some users](/docs/storage/auth#only-some-users). Importing `workflow/runtime` puts the SDK's whole runtime in the app's Function, about 1.3 MiB. `getRun()` does not.

What your steps log goes to the workflow Function's logs, `shop-<label>-wf`, which [`deploy.logs`](/docs/deploy/cloudflare#the-deploy-settings) keeps. The SDK's own tools, `npx workflow inspect` and `npx workflow web`, do not read these runs.

## Move an app from Vercel

Your workflows, your steps and the routes that start them move as they are, and so does `withWorkflow`. What to look at:

| On Vercel                                          | On your Cloudflare account                                                                                                                                                                                 |
| -------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Runs under way                                     | They stay on Vercel. Keep the deployment there until they end, or start them again here.                                                                                                                   |
| Webhook addresses you gave out                     | They name the Vercel deployment, and go on reaching it.                                                                                                                                                    |
| The dashboard's view of workflows                  | Not here. List runs in the app, as above.                                                                                                                                                                  |
| Arguments, results and payloads up to 50 MB        | 7.9 MB each. Keep larger things in [R2](/docs/storage/blob), and pass the key. See [Limits](#limits).                                                                                                      |
| Values encrypted by the SDK before they are stored | Stored as the SDK serializes them, in your account, [encrypted at rest by Cloudflare](https://developers.cloudflare.com/durable-objects/reference/data-security/). Read a secret in the step that uses it. |
| `VERCEL_URL` in your own code                      | Set on the workflow Function alone, to the site's hostname, because the SDK builds webhook addresses from it. Use a variable of your own elsewhere.                                                        |

### An app with a World of its own

An app may name another World, such as `@workflow/world-postgres`, which keeps runs in PostgreSQL. A Worker cannot load it, so the build stops:

```text nocopy
@stayingupwind/adapter: WORKFLOW_TARGET_WORLD names @workflow/world-postgres, which a Worker cannot load. On Cloudflare, upwind runs the Workflow SDK on a World of its own, in Durable Objects, and runs already in @workflow/world-postgres are not carried over. To build with upwind's, run this command with WORKFLOW_TARGET_WORLD=local.
```

- **New runs** are kept on Cloudflare once you build with `WORKFLOW_TARGET_WORLD=local`. Your workflows do not change.
- **Runs already in the database** stay there. Let them end where they run today before you switch that deployment off.
- **Take out `setWorld()`** if your `instrumentation.ts` calls it. A World the app registers itself takes the place of Upwind's, and a deployment brings it no deliveries: its runs would start and never go on.

## What works

Each of these ran in an app built by Next.js 16.5.3, once with each of `workflow` 5.0.0, 5.1.0, 5.5.0, 5.11.0, 5.12.0 and 5.13.2:

- **Runs:** `start()`, `getRun()`, `status`, `returnValue`, `cancel()` and `wakeUp()`. A workflow can start another.
- **Steps:** in sequence and in parallel, with values passed between them. Retries, with `RetryableError` and `maxRetries`. Failure for good, with `FatalError`.
- **`sleep()`** and sleeps that race.
- **Hooks:** `createHook()`, `defineHook()`, `resumeHook()` and `getHookByToken()`.
- **Webhooks:** `createWebhook()`, with the SDK's own answer, a fixed one, or one that a step sends.
- **Streams:** `getWritable()`, streams with a namespace, `getReadable({ startIndex })`, and a `ReadableStream` as an argument.
- **Around them:** `getWorkflowMetadata()`, `getStepMetadata()`, `setAttributes()`, an `AbortController` across steps, `registerLifecycleHooks()` and `experimental_retention: 0`.

`WorkflowAgent` from [`@ai-sdk/workflow`](https://www.npmjs.com/package/@ai-sdk/workflow), the AI SDK's durable agent, ran with 5.13.2: a tool call, then an answer streamed to the caller.

Three newer APIs work too, in the versions that have them:

- **`start(workflow, args, { hook })`**, since 5.9.0, creates the run and its hook together. If another run already holds the token, no new run starts: `start()` throws a `HookConflictError` that names the run that has it.
- **`createHook({ minRetention })`**, since 5.9.0, reserves a token for up to 30 days, even if the run ends sooner. Until then, an ended run's hook can still be read, but takes no more payloads. Declare it with `const`: `using` disposes of the hook at the end of its scope, which gives the token back at once.
- **`run.delete()` and `deleteRuns()`**, since 5.7.0, erase the payloads and streams of finished runs. They skip active runs. Reading an erased result throws `RunExpiredError`.

Before 5.9.0, the first option is `experimental_hook`, from 5.4.0 on, and the second is `experimental_minRetention`.

**An erased run leaves its record**: its names, ids, hook tokens, times, status and attributes, for 30 days after it ends. Cloudflare also keeps [a history of each Durable Object](https://developers.cloudflare.com/durable-objects/api/sqlite-storage-api/) for 30 days, from which its contents can be restored. What you erase is gone from there only after that.

### What does not work yet

- **`experimental_lock()` and `experimental_rateLimit()`.** This World runs at spec version 8. Rate limits require 10 and locks require 11.
- **`createHook({ experimental_force: true })`**, which takes a token from the run that holds it. The run that asks for it fails.
- **[Dynamic workflows](https://workflow-sdk.dev/docs/advanced/dynamic-workflows)**, whose source is given to `start()`. The start is refused.
- **Webhooks below a `basePath` or a route prefix.** The SDK leaves the prefix out of `webhook.url`, and that address answers 404. Build it yourself from your site, the prefix, `/.well-known/workflow/v1/webhook/` and `webhook.token`.
- **`next build --webpack` on its own.** It compiles workflows but does not include Upwind’s World. Use `upwind deploy --webpack` or, with [automatic World selection](/docs/storage/workflows#the-world-is-the-hosts), `upwind build --webpack`. See [Bundlers](/docs/concepts/nextjs-support#bundlers).

Nothing falls back to something weaker: no run is ever kept in memory alone.

## What a deploy makes

An app that uses the SDK has these besides [what every project has](/docs/deploy/cloudflare#what-a-deploy-makes). An app that does not has none of them, and nothing about its deploys changes.

| Name                     | Kind   | What it is                                                                                                                                                                                                  |
| ------------------------ | ------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `shop-workflow`          | Worker | The World. It holds the runs in three classes of Durable Objects with SQLite storage: `WorkflowRun`, one object for each run; `WorkflowHookToken`, one for each open hook; and `WorkflowProject`, the list. |
| `shop-workflow-dispatch` | Worker | Hands each run's messages to the deployment the run began on.                                                                                                                                               |
| `shop-<label>-wf`        | Worker | Each deployment's workflow Function: your workflows and steps.                                                                                                                                              |

There is no queue, no KV namespace and no cron trigger among them: a run's messages and its alarm are in its own Durable Object.

- **None of the three has an address.** They have no `workers.dev` name and no route; other Workers of the project reach them by bindings alone. A visitor who asks for the SDK's flow route gets a 404.
- **A webhook's address is public**, as on Vercel. Its token is the only thing that protects it, so treat the address as a secret.
- **Each project has a World of its own.** A staging project with another [`deploy.name`](/docs/deploy/cloudflare#the-deploy-settings) shares no run and no hook token with production.
- **The names are the project's to have.** If the account already has a Worker called `shop-workflow` that Upwind did not make, the deploy stops and leaves it alone.

An app split into several Functions still has one workflow Function a deployment, and a run can be started, resumed and read from any of the app's.

## When you deploy again

- **A run finishes on the deployment it began on**, with the code it began with, even if it sleeps for months. New runs start on the new deployment. This is what the SDK does on Vercel.
- **A deployment with unfinished runs keeps its workflow Function**, past [`deploy.keep`](/docs/deploy/deployments#how-many-deployments-are-kept). Its other Functions go as usual. `upwind deployments` shows it as `runs left`, and the deploy says so:

  ```console nocopy
  upwind: deleted the Functions of dpl_DSXe7fpturh1GZgRWRqRM
  upwind: kept the workflow Function of dpl_DSXe7fpturh1GZgRWRqRM, with 1 workflow run to finish; a deploy after that deletes it
  ```

- **`start(workflow, args, { deploymentId: 'latest' })`** starts a run on the deployment that is live. A workflow that goes on forever can start itself again this way, and so move to new code.
- **A rollback** sends new runs to the deployment it goes back to. Runs that began on the newer one finish there.
- **`upwind destroy --yes` deletes every run**, finished or not, with the World. `--include-storage` makes no difference to them.
- **Taking the SDK out of the app** leaves the World and its runs where they are. Runs finish on their original deployments. Their records expire after 30 days. The World stays until `upwind destroy`.

## What a run can count on

- **A step's result is recorded once.** From then on the step is not run again, whatever restarts.
- **A step can run more than once before that.** If its Worker stops after the work and before the record, the step runs again. This is the SDK's rule on every World: make a step safe to repeat, for example by sending `getStepMetadata().stepId` as the idempotency key of a payment.
- **A run goes on after a restart.** When Cloudflare restarts an object or a Worker, or you deploy, the run goes on from its last recorded step, within about two minutes. In 0.11.0, it [could stop instead](#troubleshooting).
- **A hook's payload is stored before `resumeHook()` returns**, and a run sleeps on a Durable Object's alarm. Neither needs a Worker to stay up.
- **A sleep can end late.** Cloudflare usually runs an alarm within milliseconds of its time, but [up to a minute late](https://developers.cloudflare.com/durable-objects/api/sqlite-storage-api/) during maintenance or a failure.
- **A token belongs to one run at a time**, across the whole project. A second hook with it fails with `HookConflictError`.

## Limits

| Limit                                     | Value                                 | Past it                                                                                                                                                      |
| ----------------------------------------- | ------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| One argument list, result or hook payload | 7.9 MB as the SDK serializes it       | The run fails, and says to `keep a value this large in storage of its own, such as R2`. Binary data grows by a third when serialized, so about 5.9 MB of it. |
| One step                                  | 13.5 minutes                          | It can be cut off there, and is then tried again like a step that failed. Split it, or poll between sleeps.                                                  |
| CPU time of one delivery                  | 30 seconds, Cloudflare's default      | Cloudflare stops the Worker, and the delivery is made again. Waiting for a model or a database uses none.                                                    |
| Memory of one Worker                      | 128 MB                                | Cloudflare stops the Worker, and the delivery is made again.                                                                                                 |
| Code of all workflows and steps together  | 64 MiB, uncompressed                  | The build fails and names the largest files. They share one Function, which [is not split](/docs/develop/large-apps#when-an-app-cannot-be-split).            |
| Messages of one run under way at once     | 32                                    | More steps in parallel wait their turn.                                                                                                                      |
| Events of one run                         | 25,000                                | The run fails. A step that succeeds takes three, so about 8,000 steps. Go on in a new run before that.                                                       |
| Storage of one run                        | 9 GB, and 10,000 streams              | Writes are refused, and the run can only end.                                                                                                                |
| A sleep, or a whole run                   | None                                  |                                                                                                                                                              |
| Finished runs are kept                    | 30 days                               | Then deleted, with everything they hold.                                                                                                                     |
| Workers on the account                    | [500](/docs/deploy/cloudflare#limits) | Every deployment with an unfinished run keeps one. If you deploy often and runs sleep for months, watch the count in the plan.                               |

The values in this table that are Cloudflare's come from its pages on [Durable Objects](https://developers.cloudflare.com/durable-objects/platform/limits/) and [Workers](https://developers.cloudflare.com/workers/platform/limits/).

## What it costs

Workflows are billed as Durable Objects and Workers on your account, beyond what [Workers Paid](https://developers.cloudflare.com/workers/platform/pricing/) includes each month. **A run that sleeps or waits for a hook costs nothing but its storage.**

What one run asked of Durable Objects, from its start to its deletion 30 days after it ends, counted on a local copy of a deployment with Upwind 0.11.0 and SDK 5.13.2:

| Run                                    | Requests | Rows written | Per 100,000 |
| -------------------------------------- | -------- | ------------ | ----------- |
| Three short steps                      | 20       | 39           | about $0.15 |
| Two steps around a sleep               | 27       | 45           | about $0.26 |
| A step that fails twice, then works    | 28       | 48           | about $0.27 |
| Twelve steps in parallel               | 80       | 130          | about $1    |
| A minute of model output, 1,000 chunks | 1,019    | 1,035        | about $80   |
| The same, sent every 250 ms            | 220      | 236          | about $11   |

The last column estimates 100,000 such runs in one month, on top of the plan's $5: those counts at the prices Cloudflare published on December 27, 2026, with nothing else on the account using what the plan includes. It is not a bill. A finished run of three steps takes 28 KB of storage for its 30 days.

- **Streamed chunks are what adds up.** Each is a request and a row written, unless the SDK sends several together. Give the deployment `WORKFLOW_STREAM_FLUSH_INTERVAL_MS=250` as [any other variable](/docs/develop/environment-variables#secrets-on-cloudflare), and the SDK gathers what a step writes for up to a quarter of a second. A reader sees the text later by as much. It is [a setting of the SDK's](https://workflow-sdk.dev/docs/configuration/runtime-tuning#workflow_stream_flush_interval_ms), and 0 unless you set it.
- **The newer APIs add little.** Starting a run with a hook writes up to six more rows and makes no more requests. A start that is refused, as another run holds the token, makes 10 requests. Erasing a run's data makes one.
- **An object is billed for the time it is busy**, at 128 MB, and it is busy while a step runs. A step that waits a minute for a model costs a minute of it.

See Cloudflare's [Durable Objects pricing](https://developers.cloudflare.com/durable-objects/platform/pricing/) for the rates.

## Troubleshooting

| You see                                                                                                                   | Why                                                                            | Fix                                                                                                    |
| ------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------ |
| ``@stayingupwind/adapter: `workflow` 4.… runs workflows on `node:vm`, …``                                                 | `workflow` is older than 5.                                                    | Upgrade `workflow` to 5 or later, and build again.                                                     |
| `'start' received an invalid workflow function`                                                                           | The SDK did not compile the file: a directive shares its line with other code. | Put `'use workflow'` and `'use step'` on lines of their own.                                           |
| `WORKFLOW_TARGET_WORLD names …, which a Worker cannot load`                                                               | The project names a World of its own.                                          | See [An app with a World of its own](#an-app-with-a-world-of-its-own).                                 |
| `the build uses the Workflow SDK, and was built without the World a deployment runs it on, so no workflow would start; …` | `next build` made the build, or another host's.                                | Build with `upwind deploy` or `upwind deploy --build-only`.                                            |
| `the Worker shop-workflow is already on the account, and was not made by upwind deploy for shop: …`                       | A Worker of that name exists, and no deploy uploaded it.                       | Give that Worker another name or delete it, or choose another `deploy.name`.                           |
| `No workflow World is bound to this Function (UPWIND_WORKFLOW_RUN)`                                                       | A workflow is started while a module loads.                                    | Start runs in a request: a Route Handler or a Server Action.                                           |
| A run failed with `DEPLOYMENT_RETIRED`                                                                                    | The Worker of the deployment it began on was deleted by hand.                  | Start it again. Let `upwind deploy` delete old Functions: it waits for their runs.                     |
| A run failed with `DELIVERY_FAILED`                                                                                       | The workflow Function failed every delivery, for hours.                        | Read the logs of `shop-<label>-wf`: a missing secret or an error as a module loads is the usual cause. |
| A run stays `running`, and its next step never begins                                                                     | In 0.11.0, a restart during a step or several messages at once could stop it.  | :badge[Next release]{tone="next"} Upgrade `upwind`, deploy, and read the run's status to wake it.      |
| `its workflows run on …, no longer on the account`                                                                        | A rollback found a deployment whose workflow Function is gone.                 | Roll back to another, or deploy that code again.                                                       |
| A webhook's address says `localhost:3000` in a preview on another port                                                    | SDK 5.0.0 and 5.1.0 always write port 3000 there.                              | Preview on port 3000, or upgrade `workflow` to 5.5.0 or later. A deployment is not affected.           |

## Related

::::cards
:::card{title="Workflows" href="/docs/storage/workflows"}
The Workflow SDK and Cloudflare Workflows side by side, and how a host provides a World.
:::

:::card{title="Deploy to Cloudflare" href="/docs/deploy/cloudflare"}
The first deploy step by step, settings, secrets and domains.
:::

:::card{title="Deployments and rollback" href="/docs/deploy/deployments"}
What is kept, how to go back, and how to delete a project.
:::

:::card{title="Cron jobs" href="/docs/storage/scheduled-work"}
Start a workflow on a schedule, from a route a cron job calls.
:::
::::
