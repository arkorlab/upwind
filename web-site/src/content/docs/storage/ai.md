---
title: Workers AI
sidebar: Workers AI
description: Run Cloudflare Workers AI models from routes and Durable Objects with `@stayingupwind/sdk/ai` — declaring bindings, real inference in development with `--remote-ai`, streaming, what the capability refuses, and testing without it.
---

`@stayingupwind/sdk/ai` runs Cloudflare's [Workers AI](https://developers.cloudflare.com/workers-ai/models/) models — text generation, embeddings, image, speech — from your routes. It is an opt-in capability: nothing is published until you declare a binding, and nothing reaches Cloudflare in development until you ask for it with `upwind dev --remote-ai` and your own account. Deployed, it is the AI binding your host publishes. This page covers declaring bindings, running real models while you develop, the call itself, what the capability refuses, and how to test without it.

```ts title="app/api/summarise/route.ts"
import ai from '@stayingupwind/sdk/ai';

export async function POST(request: Request) {
  const { text } = (await request.json()) as { text?: unknown };
  if (typeof text !== 'string') return new Response('text is required', { status: 400 });
  const result = await ai.run('@cf/meta/llama-3.3-70b-instruct-fp8-fast', {
    prompt: `Summarise in one sentence:\n\n${text}`,
  });
  return Response.json(result);
}
```

## Before you begin

- **`upwind` and `@stayingupwind/sdk`** from the same release:

  ::pm{type="install" pkg="@stayingupwind/sdk"}

- **For real inference in development:** a Cloudflare account, its account ID, and an API token with Workers AI access and the Worker preview permissions Wrangler's remote-binding session needs. Inference runs on your account and is billed to it.
- **Without an account** you can still declare a binding, write and run the code; every call answers with a clear error saying how to opt in.

:::prompt{title="Add a Workers AI route" description="Paste into a coding agent in an app that runs `upwind dev`. It adds a POST route that runs a model, checks the opt-in error locally, and, if credentials are present, a real call."}
Add a Workers AI route to this Next.js app using Upwind's AI capability.

1. Confirm `package.json` runs `upwind dev` and that `@stayingupwind/sdk` is installed at the same version as `upwind`; install it with this project's package manager if it is missing.
2. Create `app/api/generate/route.ts` with only a `POST` handler. It reads `{ prompt }` from the JSON body, answers 400 unless `prompt` is a non-empty string of at most 4000 characters, then calls `ai.run('@cf/meta/llama-3.3-70b-instruct-fp8-fast', { prompt })` with the default export of `@stayingupwind/sdk/ai` and returns `Response.json(result)`. Catch errors and answer 503 with the error's message.
3. Start the dev server with `UPWIND_AI_BINDINGS='["INFERENCE"]'` in its environment (not in `.env`). Wait for `http://localhost:3000/__upwind/health` to answer 200, `POST` `{"prompt":"Say hello"}` to `/api/generate`, and confirm the answer is 503 with a message starting `Workers AI is disabled locally`. Stop the server.
4. Only if `CLOUDFLARE_ACCOUNT_ID` and `CLOUDFLARE_API_TOKEN` are already set in this shell: start the dev server again with the same variable and `--remote-ai` after the dev command (for example `pnpm dev --remote-ai`), repeat the request once, and confirm a 200 with a `response`. This makes one billed call on that account; skip it otherwise.

Do not call the route in a loop, do not call it during the build, and do not write credentials to any file. Report the files you created and the answers you got.
:::

## Declare a binding

AI is published only under names you declare, as a JSON array in `UPWIND_AI_BINDINGS`:

```sh
export UPWIND_AI_BINDINGS='["INFERENCE"]'
pnpm dev
```

- **Names** match `^[A-Za-z_$][\w$]{0,63}$`, do not start with `arkor_` in any case, are unique, and are not the name of a registered Durable Object (or, from the next release, Cloudflare Workflow). A bad declaration publishes no AI and keeps everything else: `upwind: could not declare local AI bindings (TypeError: UPWIND_AI_BINDINGS contains an invalid or duplicate name: <name>)`, or `… must be a JSON array of binding names` when it is not an array of strings.
- **Put it in the environment of the command**, not in `.env`: `upwind dev` reads it when it starts, before Next.js loads `.env` files.
- **`upwind dev` and `upwind build` both read it**, so code that imports the default export finds exactly one AI binding in both.
- **Declaring connects nothing.** No login, no model call and no catalogue lookup happens at startup.

## What a call does

| How you run                                                        | What `ai.run(…)` does                                                                                                                                                            |
| ------------------------------------------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| No `UPWIND_AI_BINDINGS`                                            | Nothing is published: `ai('INFERENCE')` is `undefined`, and the default export throws `` `ai` found no AI binding among the storage published in this run, … ``.                 |
| `upwind dev` with `UPWIND_AI_BINDINGS`                             | Throws `Workers AI is disabled locally; declare UPWIND_AI_BINDINGS and use upwind dev --remote-ai with CLOUDFLARE_ACCOUNT_ID and CLOUDFLARE_API_TOKEN`. There is no local model. |
| `upwind dev --remote-ai` with credentials                          | Runs the model on your Cloudflare account.                                                                                                                                       |
| `upwind dev --remote-ai`, credentials missing or connection failed | Throws `Workers AI could not connect locally; check CLOUDFLARE_ACCOUNT_ID, CLOUDFLARE_API_TOKEN and permissions, then restart upwind dev --remote-ai`.                           |
| `upwind build` with `UPWIND_AI_BINDINGS`                           | Throws the "disabled locally" error. A build never runs a model, even with `--remote-ai` in another process.                                                                     |
| A deployment whose host publishes AI                               | Runs the model on the host's account.                                                                                                                                            |

Database, KV, bucket and Durable Objects stay available in every case.

## Run real models in development

```sh
export CLOUDFLARE_ACCOUNT_ID=…
export CLOUDFLARE_API_TOKEN=…
export UPWIND_AI_BINDINGS='["INFERENCE"]'
pnpm dev --remote-ai
```

- **The session** is Wrangler's remote-binding session to Workers AI on your account. It has 15 seconds to connect. It is closed when `upwind dev` stops or restarts.
- **The credentials** are read from `upwind dev`'s environment when it starts, and removed from it before your app is loaded, so your code does not find them in `process.env` (unless a `.env` file sets them again). They reach only the session.
- **Both must be set**, or `upwind dev` prints `upwind: remote AI requires CLOUDFLARE_ACCOUNT_ID and CLOUDFLARE_API_TOKEN; local storage remains available` and AI calls answer with the "could not connect" error.
- **If the session cannot start** — a wrong token, a missing permission, no network — `upwind dev` prints `upwind: could not connect remote AI; check Cloudflare credentials and permissions; local storage remains available`. The provider's own error is not printed, because it can contain the token.
- **`--remote-ai` without `UPWIND_AI_BINDINGS`** connects nothing.
- **Every call is billed** to the account. Keep `--remote-ai` for when you need real output; use a double in tests and CI (see [Test without Workers AI](#test-without-workers-ai)).

## Call a model

| Import                                                                      | What you get                                                                                                                            |
| --------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------- |
| `import ai from '@stayingupwind/sdk/ai'`                                    | The one AI binding published in this run, resolved when `run` is first called.                                                          |
| `import { ai } from '@stayingupwind/sdk'` or `from '@stayingupwind/sdk/ai'` | `ai(name: string): AiInference \| undefined` — by name, or `undefined` when nothing, or something other than AI, is published under it. |
| `import type { AiInference } from '@stayingupwind/sdk'`                     | The type of both.                                                                                                                       |

An `AiInference` has one method, `run(model, inputs)`:

- **A model in Cloudflare's types** (`@cloudflare/workers-types`' `AiModels`) has typed inputs and a typed result.
- **`stream: true`** in the inputs returns `Promise<ReadableStream>` instead.
- **A model newer than the types** is accepted by name, with `unknown` as its result; Cloudflare still decides whether it exists.

```ts title="lib/embed.ts"
import ai from '@stayingupwind/sdk/ai';

export async function embed(texts: string[]) {
  const result = await ai.run('@cf/baai/bge-base-en-v1.5', { text: texts });
  if (!('data' in result) || result.data === undefined) throw new Error('No embeddings returned');
  return result.data; // one vector per text
}
```

### Stream the answer

With `stream: true`, the result is a stream of server-sent events, which a Route Handler returns as it is. The SDK forwards it without buffering:

```ts title="app/api/chat/route.ts"
import ai from '@stayingupwind/sdk/ai';

export async function POST(request: Request) {
  const { prompt } = (await request.json()) as { prompt: string };
  const stream = await ai.run('@cf/meta/llama-3.3-70b-instruct-fp8-fast', { prompt, stream: true });
  // The cast is for TypeScript: the SDK's `ReadableStream` type is Cloudflare's, not the DOM's.
  return new Response(stream as unknown as ReadableStream, {
    headers: { 'content-type': 'text/event-stream' },
  });
}
```

### Call it at request time

A model call costs money and takes seconds, so make it only where a visitor asked for it: a `POST` Route Handler or a Server Action. Never during prerendering — a build always has AI disabled, so a page that calls a model while it prerenders fails the build. In a Server Component, `await connection()` from `next/server` first, under `<Suspense>`.

## What the capability refuses

The binding is an inference capability, not Cloudflare's whole `Ai` object. It has `run` and nothing else: no AI Gateway, no AI Search, no model management, no third-party providers, no WebSockets.

| Call                                                                                           | Error                                                                                                     |
| ---------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------- |
| `run` with other than two arguments (a third, options argument included, even from JavaScript) | `AI inference accepts only run(model, inputs)`                                                            |
| `inputs` with a `lora` key                                                                     | `AI inference cannot include private LoRA adapters` (or `AI inputs cannot include private LoRA adapters`) |
| `inputs` with `request_id` or `requests` (batches)                                             | `AI inference cannot access batch requests`                                                               |
| A model not starting `@cf/` or `@hf/`                                                          | `Only public Workers AI models are supported`                                                             |
| `inputs` not a string, an object, binary data or a stream                                      | `AI inputs must be a string, object, binary or stream`                                                    |
| A model Cloudflare's public catalogue does not list                                            | `Unknown public Workers AI model`                                                                         |

These are the local checks. The first three are the SDK's, made before anything else. The others are made by the local inference worker once a `--remote-ai` session is connected; until then a call answers the "disabled" or "could not connect" error instead. A Durable Object's binding reaches that worker without the SDK, so in an object only the argument count is checked before that error. A host makes its own checks, and decides which models it supports. Locally, `@cf/moonshotai/kimi-k2.5` is accepted as `@cf/moonshotai/kimi-k2.6`, the name Cloudflare keeps it under.

## In a Durable Object

A [Durable Object](/docs/storage/durable-objects) gets the same restricted capability, under the declared name, in its `env` — never the account-wide `Ai` binding:

```ts title="src/objects/assistant.ts"
/// <reference types="@cloudflare/workers-types" />
import { DurableObject } from 'cloudflare:workers';

type Env = { INFERENCE: { run(model: string, inputs: unknown): Promise<unknown> } };

export class Assistant extends DurableObject<Env> {
  async answer(prompt: string) {
    return this.env.INFERENCE.run('@cf/meta/llama-3.3-70b-instruct-fp8-fast', { prompt });
  }
}
```

The local inference worker's rules and errors apply there; the SDK's own checks do not (see [What the capability refuses](#what-the-capability-refuses)).

## Test without Workers AI

Take the capability as a parameter, and give tests a double:

```ts title="lib/summarise.ts"
import ai, { type AiInference } from '@stayingupwind/sdk/ai';

export async function summarise(text: string, inference: Pick<AiInference, 'run'> = ai) {
  return inference.run('@cf/meta/llama-3.3-70b-instruct-fp8-fast', {
    prompt: `Summarise: ${text}`,
  });
}
```

```ts title="lib/summarise.test.ts"
import { expect, test } from 'vitest';

import { summarise } from './summarise';

test('asks the model for a summary', async () => {
  const calls: unknown[] = [];
  const fake = { run: async (...args: unknown[]) => (calls.push(args), { response: 'Short.' }) };
  expect(await summarise('A long text', fake as never)).toEqual({ response: 'Short.' });
  expect(calls).toHaveLength(1);
});
```

Importing the SDK in a test is safe: the default export resolves nothing until `run` is called.

## Deploy

A host that offers Workers AI publishes the binding under a name in each Function, and the SDK reads it as it reads local storage. `upwind deploy`, which is in the next release, binds no AI binding, so the default export throws in a deployment it made: AI on your own Cloudflare account through `upwind deploy` is not available yet. The native Node.js target has no AI binding.

## Troubleshooting

| You see                                                                   | Why                                                                                         | Fix                                                                                                     |
| ------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------- |
| `Workers AI is disabled locally; …`                                       | The binding is declared and `--remote-ai` is off, or this is a build.                       | Run `upwind dev --remote-ai` with credentials; call models at request time only.                        |
| `Workers AI could not connect locally; …`                                 | `--remote-ai` was asked for and the session did not start, or the credentials were not set. | Check the account ID, the token and its permissions; restart `upwind dev --remote-ai`.                  |
| `` `ai` found no storage published in this run, … ``                      | A plain `next dev`, `next build` or test runner.                                            | Use `upwind dev`; in tests, pass a double.                                                              |
| `` `ai` found no AI binding among the storage published in this run, … `` | `UPWIND_AI_BINDINGS` is not set in the command's environment.                               | Set it there, not in `.env`.                                                                            |
| `` `ai` found 2 AI bindings published — … ``                              | Two names were declared.                                                                    | Use `ai('NAME')`.                                                                                       |
| `upwind: could not declare local AI bindings (…)`                         | The declaration is not an array of valid, unused names.                                     | Fix the JSON.                                                                                           |
| `Unknown public Workers AI model`                                         | A typo, a retired model, or a private one.                                                  | Check the name in [Cloudflare's model catalogue](https://developers.cloudflare.com/workers-ai/models/). |

## Related

::::cards
:::card{title="Storage and services" href="/docs/storage/overview"}
How the SDK finds what is published, and the rule for a bare default export.
:::

:::card{title="Durable Objects" href="/docs/storage/durable-objects"}
Classes that get the same AI capability in their `env`.
:::

:::card{title="Environment variables" href="/docs/develop/environment-variables"}
`UPWIND_AI_BINDINGS`, the Cloudflare credentials, and when each is read.
:::

:::card{title="SDK reference" href="/docs/reference/sdk"}
`ai`, `AiInference` and every other export.
:::
::::
