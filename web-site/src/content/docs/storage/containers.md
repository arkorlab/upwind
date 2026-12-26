---
title: Containers
sidebar: Containers
description: Run a container image behind a Durable Object — the `container` registration, the class that starts and talks to it, local Docker under `upwind dev`, and what a host provides.
---

A Container runs a Linux image of yours — a service in another language, a headless browser, a tool with native dependencies — beside your app, started and addressed by a [Durable Object](/docs/storage/durable-objects). Each object has its own container instance: your route reaches the object as it always does, and the object starts the container and forwards work to it. Upwind builds or pulls the image with your local Docker under `upwind dev` and `upwind build`; a host that supports Containers runs it once deployed. This page covers the registration, the class, local development, and what the host does.

## Before you begin

- **Durable Objects working locally.** A Container belongs to a Durable Object registration; set one up first, as in [Durable Objects](/docs/storage/durable-objects).
- **Docker.** A Docker-compatible CLI on your `PATH` and a running engine it talks to. Images are built and run for `linux/amd64`, so the engine must run amd64 images (on an Arm machine, by emulation).
- **Network access the first time**, to pull the image Miniflare uses to route the container's outbound traffic, and any base images your Dockerfile names.
- **A host that runs Containers**, to deploy. `upwind deploy` does not; see [Where they run](#where-they-run).

:::prompt{title="Run a container behind a Durable Object" description="Paste into a coding agent in an app that already runs a local Durable Object under `upwind dev`. It adds a small HTTP container and a route that reaches it."}
Add a Container to this Next.js app, behind a Durable Object run locally by Upwind. Docker must be running; stop and tell me if `docker info` fails.

1. Create `container/Dockerfile` for a minimal HTTP server listening on port 8080 that answers `GET /` with a short text (any small base image is fine; build it for `linux/amd64`).
2. Create `src/objects/jobs.ts` exporting `class Jobs extends DurableObject` (from `cloudflare:workers`) with a `fetch(request)` that: answers 500 if `this.ctx.container` is undefined; calls `this.ctx.container.start()` with no options when `running` is false; then forwards the request with `this.ctx.container.getTcpPort(8080).fetch(request)`, retrying every 250 ms for up to 10 seconds while the port is not answering yet.
3. Create `app/api/jobs/route.ts` with a `GET` that gets `durableObject<Jobs>('JOBS')` from `@stayingupwind/sdk` (type-only import of `Jobs`), answers 503 when it is `undefined`, and otherwise returns `await jobs.getByName('default').fetch(request.url, { headers: request.headers })` cast `as unknown as Response` (Cloudflare's `Request` and `Response` types are not the DOM's that `next build` checks a Route Handler against). Anyone who can reach the route starts the container, so if the app has sign-in (`auth.ts` beside `app`, exporting `auth`), the `GET` first answers 401 when `await auth.api.getSession({ headers: request.headers })` is `null`; if it has none, write the route without the check and tell me it needs one before it is deployed.
4. Start the dev server with this registration in its environment (not in `.env`): `UPWIND_DURABLE_OBJECTS='[{"name":"JOBS","module":"src/objects/jobs.ts","className":"Jobs","container":{"image":{"dockerfile":"container/Dockerfile"},"instanceType":"lite","maxInstances":1}}]'`. Keep any registrations the project already uses in the same array. Wait for `http://localhost:3000/__upwind/health` to answer 200 — the first start builds the image and can take minutes — then fetch `http://localhost:3000/api/jobs`. Confirm it returns the container's text, or, when the route checks the session, that it answers 401 without one; then tell me to sign in and open `/api/jobs` to see the container answer. Stop the server.

Do not change other routes or configuration. Report the files you created, how long the first start took, and every line the dev server printed starting with `upwind:`.
:::

## Register a Container

Add `container` to a Durable Object registration:

```json
[
  {
    "name": "JOBS",
    "module": "src/objects/jobs.ts",
    "className": "Jobs",
    "container": {
      "image": { "dockerfile": "container/Dockerfile", "buildContext": "." },
      "instanceType": "lite",
      "maxInstances": 3
    }
  }
]
```

| Field                | Type                                                                                  | What it is                                                                           |
| -------------------- | ------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------ |
| `image.dockerfile`   | Project-relative path                                                                 | A Dockerfile to build.                                                               |
| `image.buildContext` | Project-relative path, or `.`                                                         | The build context. Defaults to the Dockerfile's directory.                           |
| `image.reference`    | Image reference                                                                       | Instead of `dockerfile`: an existing image, such as `registry.example/jobs:release`. |
| `instanceType`       | `'lite'`, `'basic'`, `'standard-1'`, `'standard-2'`, `'standard-3'` or `'standard-4'` | The instance size Cloudflare runs.                                                   |
| `maxInstances`       | Positive integer                                                                      | How many instances may run at once.                                                  |

- **Paths** follow the rules of a registration's `module`: relative to the project, at most 1024 characters, no leading `/`, no `\`, no `:`, no `.` or `..` segments. Both must resolve inside the project, symbolic links followed.
- **An image reference** is at most 2048 characters, starts with a letter or digit, and holds only letters, digits, `_`, `.`, `:`, `/`, `@` and `-`. It is a reference, not a URL: `://` is refused.
- **`image` is one or the other**: `{ dockerfile, buildContext? }` or `{ reference }`.

Pass the registration as you pass any: in `UPWIND_DURABLE_OBJECTS` for `upwind dev` and `upwind build`, or in `createAdapter({ durableObjects })` for a host. A bundle with a Container registration is version 7, or 8 when the app's Functions are split (one that also has Cloudflare Workflows or a Go Proxy takes their later version, which carries Containers too), so a host that does not support Containers refuses it rather than publishing the object without its container.

## Write the class

The object reaches its container through `this.ctx.container`, Cloudflare's [Container API](https://developers.cloudflare.com/containers/api/durable-object-container/):

```ts title="src/objects/jobs.ts"
/// <reference types="@cloudflare/workers-types" />
import { DurableObject } from 'cloudflare:workers';

const PORT = 8080;

export class Jobs extends DurableObject {
  async fetch(request: Request): Promise<Response> {
    const container = this.ctx.container;
    if (container === undefined)
      return new Response('This object has no container', { status: 500 });
    if (!container.running) container.start();

    // start() returns before the process listens: retry until the port answers.
    const port = container.getTcpPort(PORT);
    for (let attempt = 0; ; attempt += 1) {
      try {
        return await port.fetch(request);
      } catch (error) {
        if (attempt === 40) throw error;
        await new Promise((resolve) => setTimeout(resolve, 250));
      }
    }
  }
}
```

```ts title="app/api/jobs/route.ts"
import { durableObject } from '@stayingupwind/sdk';

import { auth } from '@/auth';
import type { Jobs } from '@/src/objects/jobs';

export async function GET(request: Request) {
  // Each request can start the container: signed-in users only.
  const session = await auth.api.getSession({ headers: request.headers });
  if (session === null) return new Response('Sign in first', { status: 401 });
  const jobs = durableObject<Jobs>('JOBS');
  if (jobs === undefined) return new Response('Jobs unavailable', { status: 503 });
  const response = await jobs.getByName('default').fetch(request.url, { headers: request.headers });
  // Cloudflare's Response type is not the DOM's that `next build` checks a Route Handler against.
  return response as unknown as Response;
}
```

- **`start()` takes no image or instance-size options.** Upwind's Containers use Cloudflare's `default` scheduling policy: the image is the one registered, and the size is `instanceType`. Choosing an image at run time belongs to another policy, which Upwind does not offer.
- **`start()` returns before the process is ready.** Check the port, as above, before forwarding work.
- **One instance per object.** `getByName('default')` reaches one container; give each tenant, job or session a name of its own to give it its own.
- **`@cloudflare/containers` works too.** Its `Container` class uses the same `ctx.container` binding.
- **Your app sees a plain Durable Object namespace.** `durableObject('JOBS')` is the same native namespace as for any object; no lookup or proxy is added to the app's requests, and nothing starts a container until your code calls the object.

## Locally

Under `upwind dev` and `upwind build`, each Container registration is prepared with Docker before the app starts:

:::steps
1. The image is built or pulled

   A Dockerfile is built with `docker build --platform linux/amd64`; a reference is pulled with `docker pull --platform linux/amd64` and tagged. Either way the local image is `upwind-local-<hash>:latest`, the hash taken from the project's directory and the registration's name. A build or pull has 15 minutes.

2. The egress image is pulled

   Miniflare routes a container's outbound traffic through `cloudflare/proxy-everything`, pinned by digest. Set `MINIFLARE_CONTAINER_EGRESS_IMAGE` to use another.

3. The namespace is published

   The object's namespace gets the image, and `durableObject('JOBS')` finds it. No container is started yet: the first call to the object that starts one does.
:::

- **Docker's engine** is `DOCKER_HOST` when set, otherwise `unix:///var/run/docker.sock` (`//./pipe/docker_engine` on Windows). Set `DOCKER_HOST` to the engine your `docker` CLI uses if it is not the default. Projects without Containers need no Docker at all.
- **Edits.** Saving the Dockerfile, `<Dockerfile>.dockerignore` or the context's `.dockerignore` restarts `upwind dev` and rebuilds the image. A change to any other file in the build context needs a restart of `upwind dev` by you.
- **Shutdown.** Miniflare stops the run's containers when `upwind dev` stops. Docker keeps the images, so the next start reuses its build cache.
- **Failures stay contained.** If Docker is not running, or a build fails, `upwind dev` prints `upwind: could not prepare Container JOBS; its namespace is unavailable, and other local resources remain available. Ensure Docker is running.` and the reason. That namespace is not published; other objects, the database, KV and the bucket are.
- **Not reproduced locally**: `instanceType` and `maxInstances`. Local containers run with what Docker gives them, as many as are started.
- **Nothing remote is started.** Local preparation never reaches Cloudflare's Containers.

## What a host does

The adapter does not run Docker and puts no image in a Function: it copies the `container` definition, and the optional `definitionRevision`, into the bundle unchanged. A host that supports Containers then:

- prepares the image — built from the Dockerfile or taken from the reference — pinned by digest, for the deployment;
- provisions a Container application on the owner Worker's Durable Object namespace, with the `default` scheduling policy, `instanceType` and `maxInstances`, within its own instance and account limits;
- keeps the definition and its revision together, so what it deploys is what the build declared.

`@stayingupwind/core/bundle` exports `ContainerDefinition` and `containerDefinitionSchema` for hosts that validate bundles. See [Build output](/docs/concepts/build-output) and the [adapter reference](/docs/reference/adapter).

## Native Node.js addons in a Container

Separately from Durable Objects, a host that supports Containers can run a whole Next.js Function in a Node.js Container when one of its server routes loads a native Node.js addon, which Workers cannot load. The adapter classifies such Functions at build time, packages each as a Node artifact (bundle versions 11 and 12), and leaves every other Function on Workers. `upwind deploy` refuses such a build:

```text nocopy
Native-dependent Functions require a Container-capable host. Automatic Container image construction and deployment are not supported by this CLI yet.
```

What is recognised as a native load, how the artifact is packaged, and what a Node Function cannot use (storage bindings, Durable Objects and Cloudflare Workflows among them) is set out in [native Function classification, artifacts and limits](https://github.com/arkorlab/upwind/blob/main/docs/native-functions.md). To run an app with native addons yourself, the [native Node.js target](/docs/deploy/node) is the other way.

## Where they run

| Where                           | Containers                                                                                                                                                                                                                                                                                                                                                              |
| ------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `upwind dev` and `upwind build` | Built or pulled with your local Docker, run locally.                                                                                                                                                                                                                                                                                                                    |
| A host that supports Containers | Run by the host.                                                                                                                                                                                                                                                                                                                                                        |
| `upwind preview`                | Refused, as for every Durable Object: `… has Durable Objects of its own (JOBS) …`.                                                                                                                                                                                                                                                                                      |
| `upwind deploy`                 | Refused. Up to 0.9.0, as for every Durable Object: `… has Durable Objects of its own (JOBS) …`. :badge[Next release]{tone="next"} It [deploys other Durable Objects](/docs/storage/durable-objects#deploy-with-upwind-deploy), and refuses one with a Container: `Durable Object binding "JOBS" requires a Container, which a self-hosted deployment does not run yet.` |
| `upwind build --target=node`    | Refused: `@stayingupwind/adapter: native Node deployments do not provide Cloudflare Durable Objects, Containers, or Workflows`.                                                                                                                                                                                                                                         |
| Vercel                          | Not available.                                                                                                                                                                                                                                                                                                                                                          |

## Troubleshooting

| You see                                                                                          | Why                                                                                                                              | Fix                                                                     |
| ------------------------------------------------------------------------------------------------ | -------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------- |
| `upwind: could not prepare Container JOBS; … Ensure Docker is running.` then `Docker failed (…)` | Docker is not running, the build failed, or the pull was refused.                                                                | Start Docker; run the printed build yourself to see the whole log.      |
| `… Container Dockerfile and build context must be inside the project`                            | A path resolves outside the project, through a link for example, or the Dockerfile is not a file or the context not a directory. | Keep the Dockerfile and context in the project.                         |
| `durableObject('JOBS')` is `undefined` while other objects work                                  | That Container failed to prepare.                                                                                                | Read the `upwind:` line above; fix and save the Dockerfile, or restart. |
| The first request to the object fails, later ones work                                           | The port was not listening yet.                                                                                                  | Retry until it answers, as in the class above.                          |
| Slow first start                                                                                 | The image is being built, for amd64, under emulation on an Arm machine.                                                          | Wait; Docker's build cache makes the next start faster.                 |
| An invalid registration error naming `container`                                                 | A field breaks the rules above.                                                                                                  | Fix the JSON.                                                           |

## Related

::::cards
:::card{title="Durable Objects" href="/docs/storage/durable-objects"}
Registrations, the class, local SQLite storage and calling objects.
:::

:::card{title="Native Node.js" href="/docs/deploy/node"}
Build a server you run yourself, with native addons.
:::

:::card{title="Adapter reference" href="/docs/reference/adapter"}
`createAdapter` and its `durableObjects` option.
:::
::::
