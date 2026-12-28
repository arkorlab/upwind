# @stayingupwind/workflow

The World a self-hosted project's deployments run the [Workflow SDK](https://workflow-sdk.dev) on: where
the runs of its `"use workflow"` functions are kept, and what brings each of them back for its next
turn. The SDK hands a World three things to keep, a run's events, its queue and its streams, and this one
keeps them in Durable Objects, by the SDK's own contract (`World`, in `@workflow/world`), at version 8 of
its protocol: what `workflow` 5.0.0 and every later release of version 5 can run against.

## How it stands

A project has one World, and every deployment of it uses the same one, so a run started on one
deployment is found from the next. It is two Workers, neither with an address of its own:

- **The World** (`./worker`) holds three kinds of object.
  - `WorkflowRun`, one for each run, is the only writer of what the run is made of: its events, the steps,
    hooks and waits they come to, its queued messages, and its streams, in one SQLite database.
  - `WorkflowHookToken`, one for each hook token, says which run holds it.
  - `WorkflowProject`, the one there is, lists the project's runs and the deployments a run may start on.
- **The dispatcher** (`./dispatcher`) is bound to the workflow Function of every deployment that is
  kept, and hands each message to the deployment its run is on. A deploy adds a binding to it every
  time, and uploading a Worker restarts the objects in it: so it is a Worker beside the World.

A deployment's Functions reach the objects by their own bindings (`./protocol` names them), through the
client (`./client`) the adapter registers as the SDK's World (`workflowWorldModule`). There is no token in
it: what is not bound to them has no way to them.

## What it promises

- **A write is one transaction, and a run has one writer.** A run's events are numbered without a gap,
  in the order they were taken, and what they come to changes with them.
- **A message is delivered at least once.** It is written before its sender is answered, and is taken off
  only once the workflow Function has said it is done with it. A delivery that fails, or that dies with its
  object, is made again, further apart each time. The SDK's contract is the same: a step may run more than
  once, and its result is recorded once.
- **A run stays on its deployment.** Its messages go to the Function of the build it started on, and a
  deployment is let go only once it has no unfinished run (`ProjectCalls.retire`).
- **A run is kept for thirty days from its end**, then deleted with everything it holds.
  `experimental_retention: 0` deletes its payloads and its streams as it ends.

`src/limits.ts` holds what one run may hold. What the SDK refuses on a World that does not offer it,
such as its rate limits and its locks, it refuses here by name, before it writes anything.

## Entry points

| Subpath        | What it holds                                                                                  |
| -------------- | ---------------------------------------------------------------------------------------------- |
| `./worker`     | The World as a Worker, exporting the classes of its Durable Objects                            |
| `./dispatcher` | The Worker that hands a run's messages to its deployment's workflow Function                   |
| `./client`     | The World as the SDK asks for it: `createWorld()`, for the adapter's `workflowWorldModule`     |
| `./protocol`   | What the client, the World and the dispatcher say to each other, and the names of the bindings |

The package is TypeScript sources: `exports` names `.ts` files, and there is no build step. The suites
under `test/workers` run inside workerd (`@cloudflare/vitest-plugin`), the SDK's own suite for a World's
streams among them; the others run in Node.js.
