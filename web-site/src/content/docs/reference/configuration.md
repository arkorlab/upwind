---
title: Configuration reference
description: The files Upwind reads beside `next.config`, every key they can hold with its type, default and limits, and every validation error they can raise.
sidebar: Configuration
---

Most of what Upwind needs comes from your Next.js build. Some things the Next.js Adapter API has no place for: cron schedules, how routes are split across Functions, hints for the edge, and how `upwind deploy` sets up your Cloudflare account. You declare these in a configuration file of your own, next to `next.config`. This page is the complete reference for those files. For a task-oriented introduction, see [Configuration](/docs/develop/configuration).

## Which file is read

Four names are looked for directly in the project directory, in this order. **The first one that exists is the whole configuration.** Files are never merged, because merging would mean deciding which file wins a key neither of them meant to share.

| Order | File               | Format                                                           | Read for         |
| ----- | ------------------ | ---------------------------------------------------------------- | ---------------- |
| 1     | `upwind.config.ts` | TypeScript, evaluated by Node.js; may compute its value          | every key        |
| 2     | `upwind.jsonc`     | JSON with comments and trailing commas                           | every key        |
| 3     | `upwind.json`      | Strict JSON                                                      | every key        |
| —     | a host's own names | Whatever the host passes as `hostConfigFiles` to `createAdapter` | every key        |
| 4     | `vercel.json`      | Strict JSON                                                      | **`crons` only** |

`vercel.json` is read only for `crons`. Everything else in it is Vercel's deployment configuration and is ignored, including its `functions`, which means something different there. A project that has both an `upwind.json` and a `vercel.json` gets only the `upwind.json`. When that file has no `crons` key and `vercel.json` has cron jobs, the build warns that they are not in the deployment. Copy them over, or write `crons: []` if they are not to run.

If no file exists, the configuration is empty: no cron jobs, no hints, and the defaults below.

### upwind.config.ts

```ts title="upwind.config.ts"
export default {
  crons: [{ path: '/api/nightly', schedule: '0 3 * * *' }],
};
```

- **Node.js evaluates it with type stripping.** Only erasable TypeScript syntax is allowed: types, `interface`, `import type`, `satisfies`. Enums, namespaces and parameter properties are not. There is no build step.
- **It needs a default export.** Without one, the build fails with `expected a default export`.
- **The default export may be a function** of no arguments, synchronous or `async`, that returns the configuration. Whatever it throws fails the build, under this file's name.
- **It runs project code.** `upwind deploy` evaluates it only after it has removed Cloudflare credentials from the environment.

```ts title="upwind.config.ts"
export default async () => ({
  crons: process.env.NIGHTLY === '0' ? [] : [{ path: '/api/nightly', schedule: '0 3 * * *' }],
});
```

### Type checking the file

`@stayingupwind/adapter` declares `UpwindConfig` (the input shape of the schema below) and `DeployConfig` (the `deploy` block). Write `import type { UpwindConfig } from '@stayingupwind/adapter'`, and put `satisfies UpwindConfig` after the exported object: [Check the file with TypeScript](/docs/develop/configuration#check-the-file-with-typescript) has an example, and what `moduleResolution` it needs.

The build validates every key it reads either way, with the errors listed under [Validation errors](#validation-errors), so a mistake fails the build rather than the deployment.

### upwind.jsonc and upwind.json

```jsonc title="upwind.jsonc"
{
  // Runs at 03:00 UTC every day.
  "crons": [{ "path": "/api/nightly", "schedule": "0 3 * * *" }],
}
```

`upwind.jsonc` allows comments and trailing commas. Its parse errors are reported as `<error code> at offset <n>`, for example `@stayingupwind/adapter: upwind.jsonc: CommaExpected at offset 42`. `upwind.json` is parsed with `JSON.parse`, so comments are an error there.

## Validation errors

A file that will not parse, a key with the wrong shape, or a schedule that cannot run **fails the build**, and the error names the file. The alternative would be a deployment whose cron jobs never fire, without anything saying so. The format is:

```console nocopy
@stayingupwind/adapter: <file>: <key path>: <message>; <key path>: <message>
```

For example:

```console nocopy
@stayingupwind/adapter: upwind.json: crons.0.path: expected a path beginning with "/"
@stayingupwind/adapter: upwind.config.ts: crons.1.schedule: invalid cron expression "0 3 * * MON": day of week: "MON" is not a number
@stayingupwind/adapter: upwind.json: crons.1: /api/nightly is scheduled twice on "0 3 * * *"
```

**Keys that are not listed below are ignored**, so a `vercel.json` full of Vercel settings is not read twice in two different ways.

## Top-level keys

| Key                    | Type                                                  | Default   | Constraints                                                                                        |
| ---------------------- | ----------------------------------------------------- | --------- | -------------------------------------------------------------------------------------------------- |
| `crons`                | `{ path: string; schedule: string }[]`                | `[]`      | At most 100 jobs; see [`crons`](#crons)                                                            |
| `deploy`               | object                                                | none      | See [`deploy`](#deploy)                                                                            |
| `functions.split`      | `boolean \| { maxMiB?: number; maxCodeMiB?: number }` | automatic | See [`functions.split`](#functionssplit)                                                           |
| `plugins`              | `readonly UpwindPlugin[]`                             | `[]`      | :badge[Next release]{tone="next"} See [`plugins`](#plugins)                                        |
| `rootRewriteHint`      | `string`                                              | none      | See [`rootRewriteHint`](#rootrewritehint)                                                          |
| `documentRewriteHint`  | `{ fromPrefix: string; toPrefix: string }`            | none      | See [`documentRewriteHint`](#documentrewritehint)                                                  |
| `documentRewriteHints` | `{ fromPrefix: string; toPrefix: string }[]`          | none      | 1–16 pairs, in place of `documentRewriteHint`; see [`documentRewriteHints`](#documentrewritehints) |

Only `crons` is read from `vercel.json`.

## plugins :badge[Next release]{tone="next"}

New apps include `phinbel` as a dev dependency. `create-upwind` registers it in `upwind.config.ts`. You can add any `UpwindPlugin` to the same array.

```ts title="upwind.config.ts"
import type { UpwindConfig } from '@stayingupwind/adapter';
import { phinbel } from 'phinbel/upwind';

export default {
  plugins: [phinbel()],
} satisfies UpwindConfig;
```

Upwind runs these [`modifyConfig` hooks](/docs/reference/adapter#plugins) in array order before Next.js compiles, during `phase-production-build`. Next.js can load the config in several build processes and uses this phase for `next typegen` too. Write hooks that can run on each load. They stay out of the deployed Functions.

Phinbel selects compatible implementations of npm dependencies for Cloudflare Workers. To disable it, remove `phinbel()` from `plugins` and delete its import.

## crons

The cron jobs of the deployment. Each job is an HTTP `GET` of a path of your app, sent on a schedule. The dialect is the one Vercel's cron jobs accept, so a `vercel.json` you already have works unchanged. See [Scheduled work](/docs/storage/scheduled-work) for how they are delivered.

| Field      | Type   | Constraints                                                                                                                              |
| ---------- | ------ | ---------------------------------------------------------------------------------------------------------------------------------------- |
| `path`     | string | 1–512 characters. Starts with `/`, then printable ASCII only (`!` to `~`, no spaces). Must not start with `//`. No `\` before the query. |
| `schedule` | string | Five fields separated by spaces, in UTC. See below.                                                                                      |

| Rule                                     | Error message                                                                  |
| ---------------------------------------- | ------------------------------------------------------------------------------ |
| Path does not start with `/`             | `expected a path beginning with "/"`                                           |
| Path starts with `//`                    | `expected a path, not a protocol-relative URL`                                 |
| Path has a `\` before its query          | `expected no "\" in the path, which a URL reads as "/"`                        |
| The same path twice on the same schedule | `<path> is scheduled twice on "<schedule>"` (at `crons.<index>` of the second) |
| More than 100 jobs                       | `Too big: expected array to have <=100 items` (at `crons`)                     |

### Schedule syntax

```text nocopy
┌──────── minute        0–59
│ ┌────── hour          0–23
│ │ ┌──── day of month  1–31
│ │ │ ┌── month         1–12
│ │ │ │ ┌ day of week   0–6 (Sunday is 0)
* * * * *
```

- Each field is a list of terms separated by commas. A term is `*`, a number `a`, a range `a-b`, or a step `*/n` or `a-b/n`.
- No names (`MON`, `JAN`), no `@daily`-style macros, no `?`, `L` or `#`.
- **Day of month and day of week cannot both name days.** One of them must be `*`.
- The schedule is in UTC.

Errors read `invalid cron expression "<schedule>": <detail>`, where the detail is one of:

- `expected 5 fields, found N`
- `expected printable ASCII with spaces between the fields`
- `<field>: "x" is not a term`
- `<field>: "x" is not a value or a range`
- `<field>: "x" is not a number`
- `<field>: "x" is not a step`
- `<field>: the range a-b ends before it begins`
- `<field>: a-b is outside min-max`
- `day of month and day of week cannot both name days; one of them must be "*"`

:::note
`upwind deploy` turns these schedules into Cloudflare Cron Triggers, whose own day-of-week numbering starts at Sunday = 1. You still write Vercel's numbering, Sunday = 0; the translation is Upwind's job.
:::

## deploy

How [`upwind deploy`](/docs/reference/cli) sets up your project on Cloudflare. `upwind preview` reads the same settings for storage, secrets, hostnames and checks. It uses empty local stores for KV, R2 and D1. An unknown key inside `deploy` is an error, unlike unknown keys at the top level.

| Key          | Type                                                             | Default                    | Constraints                                                                                                     | Description                                                                                                             |
| ------------ | ---------------------------------------------------------------- | -------------------------- | --------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------- |
| `name`       | string                                                           | from `package.json` `name` | 2–24 characters: lowercase letters, digits and single hyphens; starts with a letter; does not end with a hyphen | The project's name on the account. Every Worker, namespace and bucket is named from it.                                 |
| `workersDev` | boolean                                                          | `true`                     | —                                                                                                               | Whether the edge answers on its `workers.dev` name.                                                                     |
| `hostnames`  | string[]                                                         | `[]`                       | At most 100 lowercase hostnames, each with at least two labels                                                  | Other hostnames that a route or custom domain sends to the edge. You attach them yourself.                              |
| `keep`       | integer                                                          | `5`                        | `0`–`50`                                                                                                        | How many deployments before the live one stay ready to roll back to. `--keep` overrides it.                             |
| `storage`    | `Record<string, 'd1' \| 'kv' \| 'r2'>`                           | `{}`                       | Binding names match `^[A-Za-z_$][\w$]{0,63}$`                                                                   | Storage every Function is bound to, by binding name.                                                                    |
| `secrets`    | string[]                                                         | `[]`                       | At most 100 names, each `^[A-Za-z_]\w{0,127}$`                                                                  | Variables read from the deploy's environment and given to every Function as secrets.                                    |
| `images`     | boolean                                                          | `false`                    | —                                                                                                               | Whether `next/image` uses Cloudflare Images.                                                                            |
| `checks`     | `(string \| { path: string; expect: number[] })[]`               | `['/']`                    | 1–20 paths, each with the same rules as a cron `path`; `expect` lists 1–10 statuses from `200` to `499`         | What a new deployment is asked for before it becomes the live one. See [Checks](#checks).                               |
| `cspNonce`   | `{ mode?: 'enforce' \| 'report-only'; strictDynamic?: boolean }` | off                        | Strict object                                                                                                   | When present, the edge mints a CSP nonce for each document. `mode` defaults to `'enforce'`, `strictDynamic` to `false`. |
| `logs`       | boolean                                                          | `false`                    | —                                                                                                               | Whether Cloudflare keeps the Functions' logs.                                                                           |
| `bindings`   | `Record<string, Binding>`                                        | `{}`                       | At most 64; binding names match `^[A-Za-z_$][\w$]{0,63}$`                                                       | Resources already on the account, bound to every Function. See [Bindings](#bindings).                                   |

### The project name

If `deploy.name` is absent, the name comes from the package name: the scope is dropped, the rest is lowercased, every run of other characters becomes one hyphen, and it is cut at the first letter and to 24 characters. `@acme/Shop_Front` becomes `shop-front`. If that is still not a valid name, the deploy stops:

```console nocopy
the project's package name cannot be a name on a Cloudflare account; set `deploy.name` in upwind.config.ts — 2 to 24 lowercase letters, digits and single hyphens, from a letter
```

Dropping the scope gives both `@acme/web` and `@other/web` the project name `web`. Starting in 0.10.0, each deploy records the full package name on the account. If that name differs from the current package and `deploy.name` is unset, `upwind deploy`, `rollback` and `destroy` stop before making changes.

```console nocopy
the project web was last deployed by the package @acme/web, and this is the package @other/web, whose name comes to the same project name; set deploy.name in upwind.config.ts: to another name, to make this package a project of its own, or to 'web', to go on with that project, as after renaming its package
```

Set `deploy.name` to choose the project explicitly. If another package deployed it last, the plan names that package. Upwind 0.9.0 and earlier did not record or check the package name. When upgrading, set `deploy.name` before the first deploy if two packages could share a project name.

### Secrets

Every name in `secrets` must have a value, either in the deploy's environment (which wins) or in an `--env-file`. A name that has neither stops the deploy:

```console nocopy
deploy.secrets names STRIPE_KEY, which neither the environment nor an --env-file sets; a Function deployed without it would fail on the first request that read it
```

A secret is refused if:

- it is a Cloudflare credential (any name starting with `CLOUDFLARE_`, or one of `CF_ACCOUNT_ID`, `CF_API_KEY`, `CF_API_TOKEN`, `CF_EMAIL`, `CF_PAGES_UPLOAD_JWT`, `TUNNEL_MANAGEMENT_TOKEN`, `TUNNEL_TOKEN`, `WRANGLER_BASIN_SQL_AUTH_TOKEN` or `WRANGLER_CF_AUTHORIZATION_TOKEN`);
- it has a name the deployment binds itself: `ARKOR_CACHE`, `ARKOR_CACHE_READ`, `ARKOR_CACHE_GATEWAY_URL`, `ARKOR_CACHE_READ_GATEWAY_URL`, `ARKOR_CACHE_TOKEN`, `ARKOR_RUNTIME`, `ARKOR_PREFETCH`, `ARKOR_RESOURCE_CHANGES`, `ARKOR_RESOURCES`, `NEXT_DEPLOYMENT_ID`, `NEXT_PRIVATE_RESPONSE_CACHE_TTL`, or one of your `storage` or `bindings` names;
- its name is not a valid Worker variable name (`^[A-Za-z_]\w{0,127}$`);
- its value is over 5120 bytes.

### Bindings

Each entry of `bindings` refers to a resource that is already on the account. A deploy binds it to every Function and never creates, changes or deletes it. Each kind takes only the identifiers that Cloudflare's Workers API takes for it, and any other key is an error, so a Wrangler entry cannot be passed through as it is.

| `type`                 | Fields                                                                                    |
| ---------------------- | ----------------------------------------------------------------------------------------- |
| `kv`                   | `id`: 32 lowercase hexadecimal digits                                                     |
| `r2`                   | `bucket`: a bucket's name; `jurisdiction`: the one it was made in, such as `eu`, optional |
| `d1`                   | `id`: a UUID, in lowercase                                                                |
| `hyperdrive`           | `id`: 32 lowercase hexadecimal digits                                                     |
| `service`              | `service`: a Worker name; `entrypoint`: an exported name, optional                        |
| `durable-object`       | `className`: the class another Worker exports; `scriptName`: that Worker's name           |
| `secrets-store-secret` | `storeId`: 32 lowercase hexadecimal digits; `secretName`: letters, digits, `_` and `-`    |
| `images`               | none                                                                                      |

[Deploy to Cloudflare](/docs/deploy/cloudflare#resources-already-on-your-account) says what a deploy checks, the permissions it needs, and what is not supported yet.

### Checks

A check is a path. `upwind preview --check`, `upwind deploy` and `upwind rollback` ask it once, without following a redirect, and judge it the same way. A check fails if nothing answers it, if the edge answers that it has no deployment, or if the status is 5xx. Any 3xx or 4xx status passes, so a path that answers 404 passes a check written as a string.

To check the status too, write `{ path, expect }` with the statuses the path should answer with. The check then also fails on any other status, and the deploy prints what it expected and what it got. Use it for a redirect you mean to send, or for a 401 that a signed-out visitor should get. A 5xx status, an answer with no deployment and no answer still fail, whatever `expect` lists. `expect` accepts only statuses from `200` to `499`.

```ts title="upwind.config.ts"
export default {
  deploy: {
    checks: [
      '/',
      { path: '/checkout', expect: [200] },
      { path: '/account', expect: [307] },
      { path: '/api/private', expect: [401] },
    ],
  },
};
```

```console nocopy
/checkout was answered with 404, and deploy.checks expects 200
```

### A complete example

```ts title="upwind.config.ts"
export default {
  crons: [
    { path: '/api/nightly', schedule: '0 3 * * *' },
    { path: '/api/digest', schedule: '0 8 * * 1' },
  ],
  deploy: {
    name: 'shop',
    hostnames: ['shop.example.com'],
    keep: 10,
    storage: { DB: 'd1', SESSIONS: 'kv', UPLOADS: 'r2' },
    secrets: ['CRON_SECRET', 'AUTH_SECRET', 'STRIPE_KEY'],
    checks: ['/', '/products'],
    cspNonce: { mode: 'report-only' },
    logs: true,
  },
};
```

## functions.split

Controls whether a large app is split across several app Functions, each holding some of the routes, and into what sizes. See [Large apps](/docs/develop/large-apps).

| Value                      | With `upwind deploy` and `upwind build` :badge[Next release]{tone="next"}                                                                                      | On a host with its own `createAdapter({ functions: { split } })`                  |
| -------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------- |
| absent                     | Split only an app that is over the limit even without its largest prerendered pages. The limit is 64 MiB, or less where `UPWIND_FUNCTION_LIMIT_BYTES` says so. | The host decides. A host with `projects: 'opted-in'` does not split this project. |
| `false`                    | Never split. This also keeps Rust and Go routes in the main app Function.                                                                                      | The same.                                                                         |
| `true`                     | Split past 40 MiB, or past 20 MiB of code.                                                                                                                     | Split with the host's budgets. Needed when the host uses `projects: 'opted-in'`.  |
| `{ maxMiB?, maxCodeMiB? }` | Split past sizes of your own. A field left out is 40 or 20, and `maxMiB` is never more than the limit.                                                         | Split with budgets that are the smaller of yours and the host's.                  |

| Field        | Type   | Constraints    | Description                                                              |
| ------------ | ------ | -------------- | ------------------------------------------------------------------------ |
| `maxMiB`     | number | greater than 0 | The most a Function should weigh, in MiB.                                |
| `maxCodeMiB` | number | greater than 0 | The most code a Function should carry, in MiB (what its start compiles). |

The object is strict: any other key is an error. `functions.split` is never read from `vercel.json`. Asking for a split when the host has no split budgets is a warning: `@stayingupwind/adapter: upwind.json asks for functions.split, but this host has no size-based split budgets`. Up to 0.10.0, `upwind build` and `upwind deploy` are such hosts.

On a host with `projects: 'over-limit'`, each value does what the table says of `upwind deploy`, with the host's sizes in place of 40 and 20 :badge[Next release]{tone="next"}.

```json title="upwind.json"
{ "functions": { "split": { "maxCodeMiB": 8 } } }
```

## rootRewriteHint

For an app whose middleware usually rewrites `/` to a partially prerendered page. Naming that page lets the edge start preparing it while the middleware runs. Middleware still decides each response, including redirects and rewrites to other pages.

| Type   | Constraints                                                                                                                                                                                        |
| ------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| string | At most 1024 characters. A concrete, non-root pathname, written exactly as published (including any base path or trailing slash). Error: `expected a concrete non-root pathname such as /welcome`. |

A concrete page generated from a dynamic route qualifies. The hint is left out of the deployment if the build has no resumable page at that pathname.

```json title="upwind.json"
{ "rootRewriteHint": "/welcome" }
```

## documentRewriteHint

For middleware that usually rewrites a whole group of pages, such as `/guides/*` to `/en/guides/*`. A browser opening `/guides/setup` can then start reading the generated document for `/en/guides/setup` while middleware runs.

| Field        | Type   | Constraints                                                                       |
| ------------ | ------ | --------------------------------------------------------------------------------- |
| `fromPrefix` | string | A concrete, non-root path prefix in request-URL spelling, with no trailing slash. |
| `toPrefix`   | string | The same rules. Must differ from `fromPrefix`.                                    |

Errors: `expected a concrete non-root path prefix without a trailing slash`, `expected distinct path prefixes`.

Prefixes match whole segments and keep the rest of the path. Only anonymous HTML `GET` navigations qualify. Prefetches are skipped, and so are requests that carry cookies, an `Authorization` header or a credential header the host defines. The destination must be a concrete, resumable page of the build.

```json title="upwind.json"
{ "documentRewriteHint": { "fromPrefix": "/guides", "toPrefix": "/en/guides" } }
```

## documentRewriteHints

Several such rewrites: an array of 1 to 16 pairs, each under the rules of [`documentRewriteHint`](#documentrewritehint), with a different `fromPrefix` in each. Set one key or the other, not both.

```json title="upwind.json"
{
  "documentRewriteHints": [
    { "fromPrefix": "/guides", "toPrefix": "/en/guides" },
    { "fromPrefix": "/guides/api", "toPrefix": "/reference" }
  ]
}
```

Only the longest prefix that matches is tried, so a request reads at most one document ahead. Above, `/guides/api/auth` is taken for `/reference/auth`, never for `/en/guides/api/auth`.

Errors: `expected distinct source prefixes`, `choose either documentRewriteHint or documentRewriteHints`, and those of a single pair.

## Configuration that is not in the file

Some build inputs are environment variables, because a host sets them rather than the project. They are listed in [Environment variables reference](/docs/reference/environment-variables):

| Input                            | Variable                      |
| -------------------------------- | ----------------------------- |
| Durable Object declarations      | `UPWIND_DURABLE_OBJECTS`      |
| Cloudflare Workflow declarations | `UPWIND_CLOUDFLARE_WORKFLOWS` |
| Route gates                      | `UPWIND_ROUTE_GATES`          |
| AI binding names (local)         | `UPWIND_AI_BINDINGS`          |

Options a host passes to the adapter itself are in [Adapter reference](/docs/reference/adapter#createadapteroptions).

## Reading the file from your own tools

`@stayingupwind/adapter/project-config` exports the file lookup on its own, with its own type declarations. It uses the same order and accepts extra host file names before `vercel.json`.

```ts
import {
  findProjectConfigFile,
  readProjectConfigFile,
} from '@stayingupwind/adapter/project-config';

const name = await findProjectConfigFile(projectDir); // 'upwind.json' | undefined, without running it
const { file, value } = await readProjectConfigFile(projectDir, ['host.json']);
```

| Function                                              | Returns                                                  | Notes                                                                                                                                                                                           |
| ----------------------------------------------------- | -------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `findProjectConfigFile(projectDir, hostConfigFiles?)` | `Promise<string \| undefined>`                           | The chosen file name. Does not evaluate it.                                                                                                                                                     |
| `readProjectConfigFile(projectDir, hostConfigFiles?)` | `Promise<{ file: string \| undefined; value: unknown }>` | The raw value, unvalidated. `{ file: undefined, value: {} }` when there is no file. Evaluating `upwind.config.ts` runs project code, so give it the isolation and time limits you give a build. |

## Related

::::cards
:::card{title="Configuration" href="/docs/develop/configuration"}
The task-oriented guide to these files.
:::

:::card{title="Scheduled work" href="/docs/storage/scheduled-work"}
How cron jobs are delivered and secured.
:::

:::card{title="Upwind CLI" href="/docs/reference/cli"}
The commands that read the `deploy` block.
:::

:::card{title="Adapter reference" href="/docs/reference/adapter"}
The options a host passes, and how they interact with these keys.
:::
::::
