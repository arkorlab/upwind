---
title: Workers AI
sidebar: Workers AI
description: Run Cloudflare Workers AI models from routes and Durable Objects with `@stayingupwind/sdk/ai` — declaring bindings, real inference in development with `--remote-ai`, streaming, what the capability refuses, and testing without it.
---

`@stayingupwind/sdk/ai` runs Cloudflare's [Workers AI](https://developers.cloudflare.com/workers-ai/models/) models — text generation, embeddings, image, speech — from your routes. Nothing is published until you declare a binding, and nothing reaches Cloudflare in development until you ask for it with `upwind dev --remote-ai` and your own account.

**In production,** your host publishes the AI binding. With `upwind deploy`, call the models through [Workers AI's REST API](https://developers.cloudflare.com/workers-ai/get-started/rest-api/), with a token that you name in `deploy.secrets`, or through a Worker of yours that has the AI binding, [bound as a `service`](/docs/deploy/cloudflare#resources-already-on-your-account) in `deploy.bindings`.

```ts title="app/api/summarise/route.ts"
import ai from '@stayingupwind/sdk/ai';

import { auth } from '@/auth';
import { takeModelCall } from '@/lib/model-calls';
import { readJsonObject } from '@/lib/read-json';

export async function POST(request: Request) {
  // Every call is billed: signed-in users only, and so many a day (see Limit who can run a model).
  const session = await auth.api.getSession({ headers: request.headers });
  if (session === null) return new Response('Sign in first', { status: 401 });
  // 20,000 characters fit in 128 KiB however they are encoded; a larger body is refused unread.
  const body = await readJsonObject(request, 128 * 1024);
  if (body === null) return new Response('Too large', { status: 413 });
  const { text } = body;
  if (typeof text !== 'string' || text.length === 0 || text.length > 20_000) {
    return new Response('text must be 1 to 20000 characters', { status: 400 });
  }
  if (!(await takeModelCall(session.user.id))) {
    return new Response('Daily limit reached', { status: 429 });
  }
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
- **Sign-in, for any route other people can reach.** A model call is billed to whoever's account runs it, so a route that calls one answers only signed-in users, up to a limit each: see [Limit who can run a model](#limit-who-can-run-a-model). The examples here use [Authentication](/docs/storage/auth) for the session.

:::prompt{title="Add a Workers AI route" description="Paste into a coding agent in an app that runs `upwind dev` and has sign-in. It adds a POST route that runs a model for signed-in users only, up to a daily limit each, reads at most 32 KiB of each request, and checks that it refuses everyone else."}
Add a Workers AI route to this Next.js app using Upwind's AI capability. Every model call is billed, so the route must answer only signed-in users, up to a limit each.

1. Confirm `package.json` runs `upwind dev` and that `@stayingupwind/sdk` is installed at the same version as `upwind`; install it with this project's package manager if it is missing. Confirm the app has sign-in with `@stayingupwind/auth`: an `auth.ts` beside `app` that exports `auth`. If it has none, stop and tell me to add sign-in first.
2. Create `lib/model-calls.ts` exporting `takeModelCall(userId: string): Promise<boolean>`, using the default export of `@stayingupwind/sdk/db`. Once per process (a memoised promise, forgotten if it fails) it runs `create table if not exists model_calls (user_id text not null, day text not null, calls integer not null, primary key (user_id, day))`. Then it runs `insert into model_calls (user_id, day, calls) values (?, date('now'), 1) on conflict (user_id, day) do update set calls = calls + 1 returning calls` with `.bind(userId).first<number>('calls')`, and returns whether the result is not null and at most 50.
3. Create `lib/read-json.ts` exporting `readJsonObject(request: Request, limit: number): Promise<Record<string, unknown> | null>`. It returns `null` when the `content-length` header is over `limit`; otherwise it reads `request.body` with a reader, adding up each chunk's `byteLength`, and as soon as the total passes `limit` it cancels the reader and returns `null`. It decodes the chunks with one `TextDecoder` (`{ stream: true }`), and returns the result of `JSON.parse` when that is a plain object, or `{}` when the body is empty, not JSON, or not an object. Neither it nor the route calls `request.json()`, `request.text()` or `request.arrayBuffer()`: they hold the whole body before it can be checked.
4. Create `app/api/generate/route.ts` with only a `POST` handler that, in this order: answers 401 when `await auth.api.getSession({ headers: request.headers })` is `null`; answers 413 when `await readJsonObject(request, 32 * 1024)` is `null`; takes `prompt` from that object and answers 400 unless it is a non-empty string of at most 4000 characters; answers 429 unless `await takeModelCall(session.user.id)` is true; then calls `ai.run('@cf/meta/llama-3.3-70b-instruct-fp8-fast', { prompt })` with the default export of `@stayingupwind/sdk/ai` and returns `Response.json(result)`, answering 503 with the error's message if the call throws.
5. Start the dev server with `UPWIND_AI_BINDINGS='["INFERENCE"]'` in its environment (not in `.env`). Wait for `http://localhost:3000/__upwind/health` to answer 200, and fetch `http://localhost:3000/__upwind/auth/get-session` once (in a new project, that request creates the sign-in tables). Then `POST` `{"prompt":"Say hello"}` to `/api/generate` without signing in, and confirm the answer is 401. Stop the server.

Do not call the route in a loop, do not call it during the build, do not make it answer without a session, and do not write credentials to any file. Report the files you created and the answers you got, and tell me how to try a real call: sign in, then run the dev script with `--remote-ai` and `CLOUDFLARE_ACCOUNT_ID` and `CLOUDFLARE_API_TOKEN` set; each call is billed to that account.
:::

## Declare a binding

AI is published only under names you declare, as a JSON array in `UPWIND_AI_BINDINGS`:

```sh
export UPWIND_AI_BINDINGS='["INFERENCE"]'
pnpm dev
```

- **Names** match `^[A-Za-z_$][\w$]{0,63}$`, do not start with `arkor_` in any case, are unique, and are not the name of a registered Durable Object or Cloudflare Workflow. A bad declaration publishes no AI and keeps everything else: `upwind: could not declare local AI bindings (TypeError: UPWIND_AI_BINDINGS contains an invalid or duplicate name: <name>)`, or `… must be a JSON array of binding names` when it is not an array of strings.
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

import { auth } from '@/auth';
import { takeModelCall } from '@/lib/model-calls';
import { readJsonObject } from '@/lib/read-json';

export async function POST(request: Request) {
  const session = await auth.api.getSession({ headers: request.headers });
  if (session === null) return new Response('Sign in first', { status: 401 });
  const body = await readJsonObject(request, 32 * 1024);
  if (body === null) return new Response('Too large', { status: 413 });
  const { prompt } = body;
  if (typeof prompt !== 'string' || prompt.length === 0 || prompt.length > 4000) {
    return new Response('prompt must be 1 to 4000 characters', { status: 400 });
  }
  if (!(await takeModelCall(session.user.id))) {
    return new Response('Daily limit reached', { status: 429 });
  }
  const stream = await ai.run('@cf/meta/llama-3.3-70b-instruct-fp8-fast', { prompt, stream: true });
  // The cast is for TypeScript: the SDK's `ReadableStream` type is Cloudflare's, not the DOM's.
  return new Response(stream as unknown as ReadableStream, {
    headers: { 'content-type': 'text/event-stream' },
  });
}
```

### Call it at request time

A model call costs money and takes seconds, so make it only where a visitor asked for it: a `POST` Route Handler or a Server Action. Never during prerendering — a build always has AI disabled, so a page that calls a model while it prerenders fails the build. In a Server Component, `await connection()` from `next/server` first, under `<Suspense>`.

## Limit who can run a model

Every call is billed to the account that runs it, and a Route Handler or a Server Action is public: anyone who can reach the app can send it requests, as many as they like. A route that runs a model for anyone runs it at your expense for anyone. Before a route that calls a model can be reached by other people — deployed, or a development server others can reach — put three checks in front of the call:

- **Sign-in.** Answer 401 unless the request has a session. With [Authentication](/docs/storage/auth), that is `auth.api.getSession({ headers: request.headers })` in a Route Handler, or `{ headers: await headers() }` in a Server Action.
- **A limit on the body.** Answer 413 past a size that fits the longest input you accept, before parsing it: see [Read the body with a limit](#read-the-body-with-a-limit).
- **A limit for each user.** Sign-in alone caps nothing when anyone can sign up. Count each user's calls and answer 429 past a limit.

The count can live in the project's [database](/docs/storage/database). One statement adds the call and returns the day's total, so two requests at once cannot both slip under the limit:

```ts title="lib/model-calls.ts"
import db from '@stayingupwind/sdk/db';

const DAILY_LIMIT = 50;

let ready: Promise<unknown> | undefined;

function ensureTable() {
  ready ??= db
    .prepare(
      `create table if not exists model_calls (
        user_id text not null,
        day text not null,
        calls integer not null,
        primary key (user_id, day)
      )`,
    )
    .run()
    .catch((error: unknown) => {
      ready = undefined; // the next call tries again
      throw error;
    });
  return ready;
}

/** Counts one model call for this user today, and says whether it is within the limit. */
export async function takeModelCall(userId: string): Promise<boolean> {
  await ensureTable();
  const calls = await db
    .prepare(
      `insert into model_calls (user_id, day, calls) values (?, date('now'), 1)
       on conflict (user_id, day) do update set calls = calls + 1
       returning calls`,
    )
    .bind(userId)
    .first<number>('calls');
  return calls !== null && calls <= DAILY_LIMIT;
}
```

- **Count after checking the request, before calling the model.** A request refused as malformed uses none of the allowance; a model call that fails part way has cost all the same, so it counts.
- **A refused request counts too**, so someone who keeps trying past the limit stays past it. The count starts again at midnight UTC: `date('now')` is a UTC date.
- **One limit per user caps one account, not many.** Where anyone can sign up, count a second row for the whole app (a fixed `user_id` such as `'*'`) the same way, with its own limit.

### Read the body with a limit

`await request.json()` holds the whole body in memory before your code can check a single field, and a Function has a limited amount of memory. A request refused as too long also uses none of the allowance above, so without a limit on the body, one signed-in user can send large bodies as often as they like. Read the body yourself, counting the bytes as they arrive:

```ts title="lib/read-json.ts"
/**
 * The fields of a JSON object body: `{}` when the body is not a JSON object, and `null` once it
 * passes `limit` bytes. Nothing larger is held in memory.
 */
export async function readJsonObject(
  request: Request,
  limit: number,
): Promise<Record<string, unknown> | null> {
  // A declared length is only a claim, but one over the limit can be refused before reading.
  if (Number(request.headers.get('content-length')) > limit) return null;
  if (request.body === null) return {};
  const reader = request.body.getReader();
  const decoder = new TextDecoder();
  let size = 0;
  let text = '';
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > limit) {
      await reader.cancel();
      return null;
    }
    text += decoder.decode(value, { stream: true });
  }
  text += decoder.decode();
  try {
    const value: unknown = JSON.parse(text);
    return typeof value === 'object' && value !== null && !Array.isArray(value)
      ? (value as Record<string, unknown>)
      : {};
  } catch {
    return {};
  }
}
```

Pick the limit from the longest input you accept. JSON can spell one character in up to six bytes (`\u00e9`), so a body of six bytes for each character, plus a little for the field names, is always enough: 32 KiB for a 4,000-character prompt, 128 KiB for 20,000 characters. A body that is not a JSON object reads as `{}`, so the field checks after it answer 400. A chunked body has no `Content-Length`, which is why the bytes are counted, not the header trusted. A Server Action needs no helper: Next.js refuses its body past `experimental.serverActions.bodySizeLimit`, 1 MB by default, before the action runs. Check the length of each field in it all the same.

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

A host that offers Workers AI publishes the binding under a name in each Function, and the SDK reads it as it reads local storage. Calls are then billed to the host's account, so a deployed route needs the sign-in and the limit in [Limit who can run a model](#limit-who-can-run-a-model).

A deployment made by `upwind deploy`, or on Node.js, has no AI binding of its own, so the default export throws there. Call [Workers AI's REST API](https://developers.cloudflare.com/workers-ai/get-started/rest-api/) with `fetch` instead: it takes the same models and inputs.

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
