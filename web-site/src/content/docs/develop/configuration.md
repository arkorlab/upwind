---
title: Project configuration
sidebar: Configuration
description: What a project declares to Upwind beside `next.config` — cron jobs, how routes split across Functions, rewrite hints and deploy settings — in `upwind.jsonc` or `upwind.config.ts`.
---

Most of what Upwind does is decided by your `next.config` and your code. A few things are not things Next.js knows about: a cron schedule, the storage a deployment gets, the name it has on your account. Those go in one file of your own, beside `next.config`. Two keys do most of the work: [`crons`](#crons) declares scheduled jobs, and [`deploy`](#deploy) says how `upwind deploy` puts the app on your Cloudflare account.

The exhaustive field-by-field table, with every type and limit, is in the [configuration reference](/docs/reference/configuration).

## Before you begin

- **Nothing is required.** A project with no configuration file builds and runs. Add one only when you need one of the keys below.
- **`@stayingupwind/adapter` reads the file**, at the end of `next build`. `upwind dev` does not read it, and does not restart when it changes.

:::prompt{title="Add an Upwind config file with a cron job" description="Paste into a coding agent in your Next.js project. It adds upwind.jsonc with one cron job and a route only a request carrying CRON_SECRET may run, and checks the build and the route."}
Add an Upwind project configuration file to this Next.js project with one cron job, and check that the build accepts it and that only the job may run the route.

1. Look for an existing `upwind.config.ts`, `upwind.jsonc`, `upwind.json` or `vercel.json` directly in the project directory (beside `next.config.*`). Upwind reads only the first of these it finds, in that order, and never merges them. If one exists, edit that file instead of creating a new one, and tell me which file it was.
2. If none exists, create `upwind.jsonc` beside `next.config.*` with:
   ```jsonc
   {
     // Cron jobs: a GET to `path` on a five-field UTC schedule
     "crons": [{ "path": "/api/nightly", "schedule": "0 3 * * *" }],
   }
   ```
3. If `app/api/nightly/route.ts` does not exist, create a Route Handler there that exports `GET`. The path is public, so it answers 401 unless `process.env.CRON_SECRET` is a non-empty string and `request.headers.get('authorization')` equals `` `Bearer ${process.env.CRON_SECRET}` ``. Otherwise it returns `Response.json({ ok: true })`. If the route already exists and does not check `CRON_SECRET` this way, tell me instead of changing it.
4. Add `CRON_SECRET` with a random value of at least 32 characters to `.env.local` (create it if missing, and make sure `.env*.local` is in `.gitignore`).
5. Run the project's `build` script with the package manager this project already uses. Confirm that it succeeds, and that `.arkor/bundle.json` contains a `crons` entry for `/api/nightly`.
6. Start the dev script in the background, wait for `http://localhost:3000/__upwind/health` to answer 200, then fetch `/api/nightly` with no header and confirm 401, and with `Authorization: Bearer <the value>` and confirm 200. Stop the server.

Do not change `next.config.*` or any other route, and do not print the secret's value. Report the files you created or edited, the build's last lines and the two answers, and remind me that the deployment needs its own `CRON_SECRET` (see Scheduled work in the Upwind docs).
:::

## Where the file goes

Upwind looks for four names, **directly in the project directory** (the one with `next.config`), in this order:

| Order | File               | Format                                                          |
| ----- | ------------------ | --------------------------------------------------------------- |
| 1     | `upwind.config.ts` | TypeScript, evaluated by Node.js. Can compute what it declares. |
| 2     | `upwind.jsonc`     | JSON with comments and trailing commas.                         |
| 3     | `upwind.json`      | Plain JSON.                                                     |
| 4     | `vercel.json`      | Vercel's file. Only its `crons` is read.                        |

**The first file that exists is the only one read.** The files are not merged. A project with both an `upwind.jsonc` and a `vercel.json` gets its configuration from `upwind.jsonc` alone, and the `crons` in `vercel.json` are ignored. Merging would mean deciding which file wins a key that neither file meant to share, so Upwind does not guess.

A project that moves from Vercel can keep its `vercel.json`: its `crons` are read as they are. Everything else in it — rewrites, headers, redirects, regions, `functions` — is Vercel's and is not read. Upwind takes routing from `next.config`, where Next.js resolves it.

## Choose a format

**Use `upwind.jsonc`** unless you need to compute a value. It has comments, needs nothing installed, and cannot run code.

**Use `upwind.config.ts`** when a value depends on something, such as an environment variable. Export an object.

### `upwind.config.ts`

Node.js evaluates the file itself, with its built-in type stripping. There is no build step, and the file may import anything the project can.

- **Erasable syntax only.** Types, interfaces and `satisfies` are stripped. `enum`, namespaces and constructor parameter properties are refused by Node.js, and the build stops with Node.js's own message.
- **A default export is required.** Without one the build fails with `expected a default export`.
- **The default export may be a function** of no arguments, synchronous or `async`. Its return value is the configuration. Whatever it throws fails the build, named as this file's failure.
- **In a project whose `package.json` has no `"type": "module"`** (a `create-upwind` app has none), Node.js prints `[MODULE_TYPELESS_PACKAGE_JSON] Warning: Module type of file:///…/upwind.config.ts is not specified and it doesn't parse as CommonJS.` when it reads the file, then reads it as an ES module. The warning is harmless. :badge[Next release]{tone="next"} Upwind reads the file as an ES module from the start, and nothing is printed.
- **It runs at build time**, and again when `upwind deploy` reads its settings, after the deploy has [taken the Cloudflare credentials out of the environment](/docs/deploy/cloudflare#what-happens-to-your-credentials). :badge[Next release]{tone="next"} `upwind dev` runs it too, for [the stores it names](/docs/storage/overview#two-databases-in-one-project).
- **Set the variables that `deploy` uses in your shell or CI.** Its settings are read before Next.js loads your `.env` files.

```ts title="upwind.config.ts"
// A plain object: no import from Upwind is needed.
export default {
  crons: [{ path: '/api/nightly', schedule: '0 3 * * *' }],
};
```

```ts title="upwind.config.ts"
// A function, so a value can be computed when the build reads the file.
export default async function config() {
  const staging = process.env.STAGE === 'staging';
  return {
    crons: staging ? [] : [{ path: '/api/nightly', schedule: '0 3 * * *' }],
  };
}
```

### Check the file with TypeScript

`@stayingupwind/adapter` exports the type of this file, `UpwindConfig`. With `satisfies UpwindConfig`, your editor names a misspelled key as you type, and so does the type check of `next build`, for the files your `tsconfig.json` includes:

```ts title="upwind.config.ts"
import type { UpwindConfig } from '@stayingupwind/adapter';

export default {
  crons: [{ path: '/api/nightly', schedule: '0 3 * * *' }],
} satisfies UpwindConfig;
```

`moduleResolution` has to be `bundler`, which Next.js writes in a new project's `tsconfig.json`, or `nodenext`: both read the `types` condition of the package's `exports`. `node16` does too, but in a project without `"type": "module"` it refuses this import with `TS1541`. Under `node10` (`node`) the import fails with `TS2307`: export a plain object there, without the type.

### `upwind.jsonc` and `upwind.json`

`upwind.jsonc` allows `//` and `/* */` comments and trailing commas. `upwind.json` is strict JSON. A parse error fails the build with the position: `@stayingupwind/adapter: upwind.jsonc: CommaExpected at offset 57`.

```jsonc title="upwind.jsonc"
{
  // Nightly clean-up, 03:00 UTC
  "crons": [{ "path": "/api/nightly", "schedule": "0 3 * * *" }],
}
```

## How errors are reported

The adapter reads the file when `next build` finishes compiling, before it writes `.arkor/`. Anything it cannot read or cannot honour **fails the build**, with the file named. A schedule that cannot run fails here, rather than in a deployment where the job would quietly never fire.

```text nocopy
@stayingupwind/adapter: upwind.jsonc: crons.0.schedule: invalid cron expression "0 3 * *": expected 5 fields, found 4
```

- The prefix is always `@stayingupwind/adapter: <file>: `.
- Each problem names where in the file it is, as a dotted path (`crons.0.schedule`, `deploy.name`). Several problems are joined with `; `.
- **Unknown top-level keys are ignored**, so a `vercel.json` full of Vercel's own settings, or a file written for a later version, does not fail the build. A misspelled top-level key is therefore silently unused.
- **Inside `functions.split` and `deploy`, unknown keys fail the build**, and so do they inside `deploy.cspNonce`, an entry of `deploy.bindings` and a `{ path, expect }` check, because a misspelled one there would be a setting quietly not applied.

## Keys

| Key                                             | Read by                           | Read from `vercel.json` |
| ----------------------------------------------- | --------------------------------- | ----------------------- |
| [`crons`](#crons)                               | the build                         | yes                     |
| [`deploy`](#deploy)                             | `upwind deploy`, `upwind preview` | no                      |
| [`functions.split`](#functionssplit)            | the build                         | no                      |
| [`rootRewriteHint`](#rootrewritehint)           | the build                         | no                      |
| [`documentRewriteHint`](#documentrewritehint)   | the build                         | no                      |
| [`documentRewriteHints`](#documentrewritehints) | the build                         | no                      |

### `crons`

Cron jobs: on each firing, a `GET` request to `path`. An array of up to 100 jobs.

| Field      | Type   | Rules                                                                                                                                                   |
| ---------- | ------ | ------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `path`     | string | 1–512 characters, starting with `/`, printable ASCII with no spaces, not starting with `//`. :badge[Next release]{tone="next"} No `\` before the query. |
| `schedule` | string | Five fields (minute, hour, day of month, month, day of week), in UTC.                                                                                   |

::::tabs{sync="config-format"}
:::tab[upwind.jsonc]
```jsonc title="upwind.jsonc"
{
  "crons": [
    { "path": "/api/nightly", "schedule": "0 3 * * *" },
    { "path": "/api/reports?kind=weekly", "schedule": "30 6 * * 1" },
  ],
}
```
:::

:::tab[upwind.config.ts]
```ts title="upwind.config.ts"
export default {
  crons: [
    { path: '/api/nightly', schedule: '0 3 * * *' },
    { path: '/api/reports?kind=weekly', schedule: '30 6 * * 1' },
  ],
};
```
:::
::::

Schedules follow [Vercel's cron dialect](https://vercel.com/docs/cron-jobs), checked at build time:

- **Numbers, `*`, ranges (`1-5`), steps (`*/15`, `0-30/10`) and lists (`1,15`).** Day of week is `0`–`6`, Sunday first.
- **No names and no shortcuts.** `MON`, `JAN` and `@daily` are refused.
- **Day of month and day of week cannot both name days.** One of them must be `*`.
- **The same path on the same schedule twice** fails: `/api/nightly is scheduled twice on "0 3 * * *"`. The same path on two different schedules is fine; the request's `x-vercel-cron-schedule` header says which one fired.

Who fires them depends on where the app runs: `upwind deploy` sets them as Cloudflare Cron Triggers, `upwind preview --crons` fires them locally, the native Node.js target refuses them, and `upwind dev` never fires them. [Scheduled work](/docs/storage/scheduled-work) covers securing the route with `CRON_SECRET`.

### `deploy`

How `upwind deploy` puts the project on your own Cloudflare account, and what `upwind preview` binds. :badge[Next release]{tone="next"} `upwind dev` and `upwind build` take [the names of your local stores](/docs/storage/overview#two-databases-in-one-project) from it. Every field is optional, and an unknown field fails.

| Field        | Type             | Default                              | What it does                                                                                                                                                                                                                                                                                                                                                                                                                  |
| ------------ | ---------------- | ------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `name`       | string           | the `package.json` name, made to fit | The project's name on the account: the prefix of every Worker, namespace and bucket. 2–24 lowercase letters, digits and single hyphens, starting with a letter and ending with a letter or digit.                                                                                                                                                                                                                             |
| `workersDev` | boolean          | `true`                               | Whether the edge answers on its `workers.dev` hostname.                                                                                                                                                                                                                                                                                                                                                                       |
| `hostnames`  | string[]         | `[]`                                 | Other hostnames that reach the edge through routes or custom domains you attach. Lowercase, at least two labels. Up to 100.                                                                                                                                                                                                                                                                                                   |
| `keep`       | integer `0`–`50` | `5`                                  | Deployments kept ready to roll back to. `--keep` overrides it.                                                                                                                                                                                                                                                                                                                                                                |
| `storage`    | object           | `{}`                                 | Storage bound to every Function, by binding name: `"d1"`, `"kv"` or `"r2"`. Names match `[A-Za-z_$][A-Za-z0-9_$]*`, up to 64 characters.                                                                                                                                                                                                                                                                                      |
| `secrets`    | string[]         | `[]`                                 | Variable names read from the environment (or `--env-file`) on each deploy and given to every Function as secrets. Up to 100.                                                                                                                                                                                                                                                                                                  |
| `images`     | boolean          | `false`                              | Give `next/image` Cloudflare Images.                                                                                                                                                                                                                                                                                                                                                                                          |
| `checks`     | array            | `["/"]`                              | Paths a new deployment must answer before it goes live. 1–20 entries, each a path like a cron path, or `{ path, expect }` with the 1–10 statuses, `200` to `499`, it should answer with. See [Checks](/docs/reference/configuration#checks).                                                                                                                                                                                  |
| `cspNonce`   | object           | none                                 | A nonce the edge mints for each HTML document. `mode`: `"enforce"` (default) or `"report-only"`. `strictDynamic`: boolean, default `false`.                                                                                                                                                                                                                                                                                   |
| `logs`       | boolean          | `false`                              | Turn on Cloudflare Workers Logs for the Functions.                                                                                                                                                                                                                                                                                                                                                                            |
| `bindings`   | object           | `{}`                                 | Resources already on your account, bound to every Function by binding name: a Hyperdrive configuration, another Worker, a Durable Object namespace another Worker owns, a Secrets Store secret or Images. :badge[Next release]{tone="next"} Also [a KV namespace, an R2 bucket or a D1 database you have](/docs/deploy/cloudflare#stores-you-already-have). Up to 64. See [Bindings](/docs/reference/configuration#bindings). |

::::tabs{sync="config-format"}
:::tab[upwind.jsonc]
```jsonc title="upwind.jsonc"
{
  "deploy": {
    "name": "shop",
    "hostnames": ["shop.example.com"],
    "storage": { "UPWIND_D1": "d1", "UPWIND_KV": "kv", "UPWIND_R2": "r2" },
    "secrets": ["AUTH_SECRET", "CRON_SECRET"],
    "checks": ["/", "/api/health"],
    "keep": 5,
    "logs": true,
    "cspNonce": { "mode": "report-only" },
  },
}
```
:::

:::tab[upwind.config.ts]
```ts title="upwind.config.ts"
export default {
  deploy: {
    name: 'shop',
    hostnames: ['shop.example.com'],
    storage: { UPWIND_D1: 'd1', UPWIND_KV: 'kv', UPWIND_R2: 'r2' },
    secrets: ['AUTH_SECRET', 'CRON_SECRET'],
    checks: ['/', '/api/health'],
    keep: 5,
    logs: true,
    cspNonce: { mode: 'report-only' },
  },
};
```
:::
::::

- **The default `name`** is the package name with its scope dropped, lowercased, every run of other characters made one hyphen, started at its first letter, cut to 24 characters, and stripped of trailing hyphens: `@acme/Shop_Web` becomes `shop-web`. With the scope gone, `@acme/web` and `@other/web` come to one name: set `name` in every package that would share one ([the project name](/docs/reference/configuration#the-project-name)). When the result cannot be a name, the deploy stops with ``the project's package name cannot be a name on a Cloudflare account; set `deploy.name` in upwind.jsonc — 2 to 24 lowercase letters, digits and single hyphens, from a letter``.
- **Storage is named, never guessed.** A binding listed under `storage` is created on the account and bound to every Function. One that is not listed is not there, whatever the code reads.
- **`upwind deploy` reads the file through the project's own adapter,** which must be the same version as `upwind`: `@stayingupwind/adapter 0.8.1 is installed in <dir>, and this is upwind 0.9.0 — install the same version of both`.

[Deploy to Cloudflare](/docs/deploy/cloudflare) walks through each setting, and [Environment variables](/docs/develop/environment-variables#secrets-on-cloudflare) covers `secrets`.

### `functions.split`

When the app's routes are split across several Functions, and into what sizes. **Most projects leave it out**: `upwind deploy` splits an app that is too large for one Function without being asked :badge[Next release]{tone="next"}. Set it for smaller Functions, which start faster, or to turn the split off. [Large applications](/docs/develop/large-apps) explains the split.

| Value                              | Effect                                                                                                                     |
| ---------------------------------- | -------------------------------------------------------------------------------------------------------------------------- |
| absent                             | Split only an app that does not fit one Function.                                                                          |
| `false`                            | Never split: every route stays in one Function, whatever it weighs.                                                        |
| `true`                             | Split as soon as the app is over 40 MiB, or has over 20 MiB of code.                                                       |
| `{ "maxMiB": n, "maxCodeMiB": n }` | The same with sizes of your own, each a positive number of MiB. Both fields are optional; any other field fails the build. |

Up to 0.10.0, `upwind deploy` never splits an app by its size, whatever this key says. On a host that builds with an adapter configuration of its own, [the host sets the sizes](/docs/develop/large-apps#splitting-on-another-host), and yours can only make them smaller, unless the host splits as `upwind deploy` does (`projects: 'over-limit'`): then the table above applies, with the host's sizes in place of 40 and 20 :badge[Next release]{tone="next"}.

::::tabs{sync="config-format"}
:::tab[upwind.jsonc]
```jsonc title="upwind.jsonc"
{
  "functions": {
    "split": { "maxMiB": 24, "maxCodeMiB": 16 },
  },
}
```
:::

:::tab[upwind.config.ts]
```ts title="upwind.config.ts"
export default {
  functions: {
    split: { maxMiB: 24, maxCodeMiB: 16 },
  },
};
```
:::
::::

`functions` is never read from `vercel.json`: there it holds Vercel's per-file settings (memory, duration, regions), which mean something else.

### `rootRewriteHint`

When your middleware or `proxy.ts` commonly rewrites `/` to one partially prerendered page, name that page here. The edge then starts reading the page's prerendered document while the middleware runs, instead of after. The middleware still decides every response, including redirects and rewrites to other pages.

- **A single concrete, non-root pathname**, such as `/welcome`, up to 1,024 characters. Not `/`, no `//`, no `?`, `#`, `[`, `]`, `*` or `:`.
- **It must match the published page exactly**, including any `basePath` and trailing slash. A concrete page generated from a dynamic route qualifies.
- **The deployment drops the hint** if the build has no resumable page at that pathname: the bundle still records it, and publication leaves it out.

::::tabs{sync="config-format"}
:::tab[upwind.jsonc]
```jsonc title="upwind.jsonc"
{
  "rootRewriteHint": "/welcome",
}
```
:::

:::tab[upwind.config.ts]
```ts title="upwind.config.ts"
export default {
  rootRewriteHint: '/welcome',
};
```
:::
::::

A value it refuses fails with `expected a concrete non-root pathname such as /welcome`.

### `documentRewriteHint`

When middleware commonly rewrites a whole group of pages, such as `/guides/*` to `/en/guides/*`, name the two prefixes. A browser opening `/guides/setup` can then start reading the generated document for `/en/guides/setup` while the middleware runs.

- **Two distinct, concrete, non-root path prefixes**, `fromPrefix` and `toPrefix`, each without a trailing slash and in the spelling of a request URL.
- **They match whole segments** and keep the rest of the path.
- **Only anonymous HTML `GET` navigations qualify.** The edge skips prefetches and requests that carry cookies, an `authorization` header or a host-defined credential header.
- **The destination must be a concrete, resumable page in the build.**

::::tabs{sync="config-format"}
:::tab[upwind.jsonc]
```jsonc title="upwind.jsonc"
{
  "documentRewriteHint": { "fromPrefix": "/guides", "toPrefix": "/en/guides" },
}
```
:::

:::tab[upwind.config.ts]
```ts title="upwind.config.ts"
export default {
  documentRewriteHint: { fromPrefix: '/guides', toPrefix: '/en/guides' },
};
```
:::
::::

Refusals: `expected a concrete non-root path prefix without a trailing slash`, and `expected distinct path prefixes`.

### `documentRewriteHints`

For several groups of pages, use `documentRewriteHints` in place of `documentRewriteHint`: 1 to 16 pairs, each held to the rules above, with a different `fromPrefix` in each.

- **Only the longest prefix that matches is tried**, so a request reads at most one document ahead. Below, `/guides/api/auth` is taken for `/reference/auth`. A pair whose destination has no such page in the build is left out.
- **Set one key or the other.** Both together fail with `choose either documentRewriteHint or documentRewriteHints`, and a repeated `fromPrefix` with `expected distinct source prefixes`.

::::tabs{sync="config-format"}
:::tab[upwind.jsonc]
```jsonc title="upwind.jsonc"
{
  "documentRewriteHints": [
    { "fromPrefix": "/guides", "toPrefix": "/en/guides" },
    { "fromPrefix": "/guides/api", "toPrefix": "/reference" },
  ],
}
```
:::

:::tab[upwind.config.ts]
```ts title="upwind.config.ts"
export default {
  documentRewriteHints: [
    { fromPrefix: '/guides', toPrefix: '/en/guides' },
    { fromPrefix: '/guides/api', toPrefix: '/reference' },
  ],
};
```
:::
::::

## Keys the native Node.js target refuses

`upwind build --target=node` builds a Node.js server, which has no host scheduler, route gates, Cloudflare storage bindings or edge. A configuration that declares `crons`, route gates, `deploy.storage` or `deploy.cspNonce` fails that build with `@stayingupwind/adapter: native Node deployments do not provide host cron jobs, route gates, Cloudflare storage bindings, or edge CSP nonces`. `deploy.bindings` fails it as well, with `native Node deployments do not provide the Cloudflare resources named in deploy.bindings (<names>)`. See [Deploy on Node.js](/docs/deploy/node).

## Read the file from your own tools

`@stayingupwind/adapter/project-config` exports the adapter's own reader, with type declarations:

```ts title="scripts/show-config.ts"
import {
  findProjectConfigFile,
  readProjectConfigFile,
} from '@stayingupwind/adapter/project-config';

const name = await findProjectConfigFile(process.cwd()); // 'upwind.jsonc', or undefined
const { file, value } = await readProjectConfigFile(process.cwd());
console.log(file, value); // value is unknown: validate it yourself
```

- Both use the same file order, and accept extra host file names to look for before `vercel.json`.
- `findProjectConfigFile` returns the file name without running it.
- `readProjectConfigFile` returns `{ file, value }`, with `value` unvalidated. With no file it returns `{ file: undefined, value: {} }`.
- Reading `upwind.config.ts` runs project code. Give it the same isolation and time limits you give a build.

## Troubleshooting

:::details[A key has no effect]
Check which file is read: the first of `upwind.config.ts`, `upwind.jsonc`, `upwind.json`, `vercel.json` that exists wins, and the others are ignored. Check the spelling: unknown top-level keys are ignored.
:::

:::details[`expected a default export`]
`upwind.config.ts` must `export default` an object or a function. A named export alone is not read.
:::

:::details[`TS2307: Cannot find module '@stayingupwind/adapter'`]
Where the package is installed, `moduleResolution` is `node10`, which does not read the package's `exports`. Set it to `bundler`, or export a plain object without the type: [Check the file with TypeScript](#check-the-file-with-typescript).
:::

:::details[Node.js refuses the syntax of `upwind.config.ts`]
The file is run with Node.js's type stripping, which takes erasable TypeScript only. Replace an `enum` with an object and a union type, and constructor parameter properties with plain fields.
:::

## Related

::::cards
:::card{title="Configuration reference" href="/docs/reference/configuration"}
Every field, type, default and limit in one table.
:::

:::card{title="Scheduled work" href="/docs/storage/scheduled-work"}
Write a cron route and secure it with `CRON_SECRET`.
:::

:::card{title="Large applications" href="/docs/develop/large-apps"}
When and how routes are split across several Functions.
:::

:::card{title="Deploy to Cloudflare" href="/docs/deploy/cloudflare"}
What `deploy` settings do on your account.
:::
::::
