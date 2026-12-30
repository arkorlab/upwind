---
title: Deploy to Cloudflare
description: Put your app on a Cloudflare account of your own with `upwind deploy` — what it needs, the first deploy step by step, how a new deployment goes live, the `deploy` settings, secrets, custom domains, storage and every error.
sidebar: Cloudflare
---

`upwind deploy` publishes your app to your Cloudflare account. **The first deployment goes live as soon as Cloudflare receives the edge Worker.** Upwind checks it afterward. On later deployments, Upwind checks the new version before switching traffic. If an update fails its checks, the current version keeps serving visitors. You can undo a successful update with `upwind rollback`.

```sh
npx wrangler login             # or `cf auth login`, or an API token in CLOUDFLARE_API_TOKEN
npx upwind deploy --dry-run    # builds the app and prints what a deploy would make
npx upwind deploy
```

Your app runs as Workers of its own, behind an edge Worker that sends prerendered pages and files from storage, with one runtime cache for the whole deployment. The account, the domain and the data stay yours.

## Before you begin

- **A Cloudflare account on [Workers Paid](https://developers.cloudflare.com/workers/platform/pricing/)**, from $5 a month for the whole account. A deployment is several Workers, made for that plan's limits.
- **R2, turned on for the account** in the Cloudflare dashboard. A deploy keeps its files there, and R2 has [a free tier of its own](https://developers.cloudflare.com/r2/pricing/).
- **A `workers.dev` subdomain**, chosen in the Workers settings of the dashboard. A deploy checks a new version there before it is live.
- **A login of `wrangler` or `cf`** on your own machine, or **an API token** in CI. See [Credentials](#credentials).
- **Node.js 24.10 or later**, and a project whose `next.config` names `@stayingupwind/adapter`, at the same version as `upwind`. Every app made with `create-upwind` does, and [Add Upwind to an existing app](/docs/get-started/existing-app) adds it to yours.

## Deploy for the first time

:::prompt{title="Deploy this app to Cloudflare for the first time" description="Paste into a coding agent in your project, with CLOUDFLARE_API_TOKEN set in its environment, or with a cf or Wrangler login on your machine."}
Deploy this Upwind app to my Cloudflare account with `upwind deploy`.

1. Check the tools. Read the installed versions of `upwind` and `@stayingupwind/adapter` from their `package.json` under `node_modules` (not the ranges in the project's package.json), and check that they are the same: `upwind deploy` refuses an adapter of another version.
2. Check the credentials without printing them: confirm `CLOUDFLARE_API_TOKEN` is set (for example `test -n "$CLOUDFLARE_API_TOKEN" && echo set`). If it is not, a login of `cf` or Wrangler does instead: go on, and check that the dry run in step 5 prints `upwind: reaching the account with the` and the login's name. If it does not, stop and ask me to set the token or to log in. Never write the token, or any secret value, into a file.
3. Open `upwind.config.ts` (create it at the project root if it does not exist, as `export default { … };`) and add a `deploy` section with `name` set to a name for the project on the account: 2 to 24 lowercase letters, digits and single hyphens, starting with a letter. If the project already has `upwind.jsonc` or `upwind.json`, edit that file instead — only the first of `upwind.config.ts`, `upwind.jsonc`, `upwind.json` is read. Keep any `crons` or other keys that are already there. If the project has none of these files but has a `vercel.json` with `crons`, copy those `crons` into the file you create: once an Upwind file exists, `vercel.json` is no longer read.
4. If the app signs users in, or declares cron jobs, ask me which secrets it needs (for example `AUTH_SECRET`, `CRON_SECRET`), add their names to `deploy.secrets`, and ask me to set their values in the environment.
5. Run `upwind deploy --dry-run`. It builds the project and prints the plan. If it lists problems, fix what is in the project and run it again; if a problem is about the account (no workers.dev subdomain, too many Workers, a name taken), stop and tell me.
6. Run `upwind deploy`, in the background or without a time limit, and let it finish: one stopped half way leaves the project locked. It exits 0 and prints `<deployment> is live at <url>` on success, and 3 if the edge took the traffic but did not answer in time.
7. Verify: fetch `<url>` and `<url>__upwind/deployment`; the second answers JSON whose `deploymentId` is the deployment the run printed.

Do not change application code, `next.config`, or any other file than the Upwind config. Report the project name you chose, the URL, the deployment id, and every warning the deploy printed.
:::

:::steps
1. Name the project

   Every Worker, namespace and bucket a deploy makes is named after the project. Without `deploy.name`, the name comes from `package.json`'s `name`: the scope dropped, lowercased, each run of other characters turned into one hyphen, started at its first letter, cut to 24 characters, and any trailing hyphen dropped. Set it yourself so it never changes under you:

   ```ts title="upwind.config.ts"
   export default {
     deploy: {
       name: 'shop',
     },
   };
   ```

   A name is 2 to 24 lowercase letters, digits and single hyphens, starting with a letter and ending with a letter or digit. Changing it later deploys a **new** project next to the old one; it does not rename anything.

   Two packages can come to one name: `@acme/web` and `@other/web` are both `web`. The project's artifacts bucket records the package that deployed it last, by its whole name, and `upwind deploy`, `rollback` and `destroy` of any other package stop before they change anything, unless that package's configuration sets `deploy.name`. Give the second package a name of its own there. If you renamed the package of a project, set `deploy.name` to the project's present name to go on with it. Up to 0.9.0 nothing checks this, and deploying the second package replaces the first one's site: set `deploy.name` in both.

2. Log in

   ```sh
   wrangler login   # or: cf auth login
   ```

   With an API token, set it in the environment in place of a login. Set `CLOUDFLARE_ACCOUNT_ID` too when either reaches more than one account:

   ```sh
   export CLOUDFLARE_API_TOKEN=…   # the token from "Create an API token"
   export CLOUDFLARE_ACCOUNT_ID=…
   ```

3. See the plan

   ::pm{type="exec" cmd="upwind deploy --dry-run"}

   A dry run **builds the project**, checks the build and reads the account, and prints what a deploy would make — changing nothing and taking no lock. Without a token or a login it still builds and checks, and says the account was not read:

   ```console nocopy
   upwind: shop, deployment dpl_4fJq8ZrT2mKx9WbN3cYhV
     this deployment: 1 Worker of its own — app as shop-b7kq2mx4ntz6vr3wy5pd2jhce-app
     shared by every deployment: shop-edge, shop-cache, shop-cache-read, shop-prefetch, shop-agent
     to create: 6 Workers — shop-b7kq2mx4ntz6vr3wy5pd2jhce-app, shop-edge, shop-cache, shop-cache-read, shop-prefetch, shop-agent
     at the switch: 6 Workers for this project, 9 on the account, while the live deployment keeps its Functions
     kept to roll back to: 5 earlier deployments, each with its Functions; with them, this project holds at most 12 Workers (500 is the most a deploy lets an account hold)
     upwind's own storage: KV upwind:shop:edge-state (to create), upwind:shop:cache-state (to create); R2 shop-artifacts (to create); the R2 bucket upwind--shop--deploy-lock only while a deploy runs
     reached at: https://shop-edge.example.workers.dev
     account 0123456789abcdef0123456789abcdef: 3 Workers, 0 of them this project's; with this project's at most, 15 of 500
     live: nothing yet; this would be the first deployment
   upwind: a dry run: nothing on the account was changed
     next: `upwind deploy --prebuilt` deploys this same build; `upwind deploy` builds it again
   ```

   The plan also lists `deploy.storage:`, `deploy.bindings`, `secrets:` (names only, never values), `images:` and `cron jobs:` when the project has them. It exits 0 when nothing stops the deployment, and 1 with the list of problems when something does.

4. Deploy

   ::pm{type="exec" cmd="upwind deploy"}

   ```console nocopy
   upwind: finding or making the stores
   upwind: uploaded shop-cache-read
   upwind: uploaded shop-cache
   upwind: uploaded shop-prefetch
   upwind: staging dpl_4fJq8ZrT2mKx9WbN3cYhV
   upwind: uploaded shop-b7kq2mx4ntz6vr3wy5pd2jhce-app
   upwind: checking shop-edge version 6f1c…
   upwind: dpl_4fJq8ZrT2mKx9WbN3cYhV is live at https://shop-edge.example.workers.dev/
     took 1 min 52 s
     checks: / 200, expected below 500 — passed
   upwind: kept dpl_4fJq8ZrT2mKx9WbN3cYhV
     next: `upwind deployments` lists the deployments; `upwind rollback` goes back to the one before
   ```

   The plan is printed first, as in a dry run. Then the deploy makes what the account does not have yet, uploads the Functions, and checks the new deployment before it gives it the traffic.

5. Open the site

   Open the URL the run printed. `https://shop-edge.<your-subdomain>.workers.dev/__upwind/deployment` answers JSON naming the deployment the edge serves — the same check the deploy made.
:::

:::tip
If you add a `package.json` script for it, avoid the name `deploy`: `pnpm deploy` is a command of pnpm's own and does not run your script.
:::

### What a deploy prints

**Before the build.** A deploy stops before it builds on what it can find without one: no `CLOUDFLARE_API_TOKEN` and no usable `cf` or Wrangler login for a deploy that reaches the account, an adapter that is missing or not the CLI's version, `deploy.workersDev: false` with no hostname, a binding name it cannot use, and a name in `deploy.secrets` that nothing sets. It says what is wrong, that nothing was built or changed, how to fix it, and what to run again. It never asks for the token or prints it. That holds for a value no request can carry too, such as a token pasted with a second line, or a token set as `CLOUDFLARE_ACCOUNT_ID`: the run is refused before anything of yours runs, and names the variable alone. `--dry-run` and `--build-only` still run without either; they say the account was not read.

```console nocopy
upwind: the deploy stopped before building: nothing was built, nothing on the account changed, and whatever is live stays live.
  - CLOUDFLARE_API_TOKEN is not set and no cf or wrangler login could be used, and a deploy reaches your Cloudflare account with one of them
    fix: log in with `cf auth login` or `wrangler login`; or make an API token (https://developers.cloudflare.com/fundamentals/api/get-started/create-token/) with the permissions upwind deploy needs (https://upwind.surf/docs/deploy/cloudflare#create-an-api-token), and set CLOUDFLARE_API_TOKEN in this shell's environment or your CI's secrets — never in upwind.config.ts or the repository
  then run: upwind deploy
  to see the plan without an account: upwind deploy --dry-run
```

**The plan** separates this deployment's Functions, the five Workers that every deployment shares, what this deploy creates, the earlier deployments kept for rollback, and the most Workers the project holds at a switch. A first deploy of an app with one Function creates 6 Workers. :badge[Next release]{tone="next"} One that uses the [Workflow SDK](/docs/storage/workflow-sdk) has a workflow Function too, and two more Workers that every deployment shares: 9 in all. An app too large for one Worker is split across several, and the plan then lists each with its size :badge[Next release]{tone="next"}. See [Large apps](/docs/develop/large-apps). After the first deploy, the plan's `live:` line names the deployment this one would replace: `live: dpl_4fJq8ZrT2mKx9WbN3cYhV (version 6f1c… at 100%)`. (0.9.0 prints the version alone.) Without a token or a login, a dry run marks the counts that depend on the account as estimates.

`--prebuilt` deploys only a build that `upwind deploy --build-only` or `--dry-run` made, with the note that names it. A build from `upwind build` is not one.

**The result.** The URL, the time the run took and how each check was answered come first. What the cleanup did follows:

```console nocopy
upwind: dpl_4fJq8ZrT2mKx9WbN3cYhV is live at https://shop-edge.example.workers.dev/
  took 1 min 52 s
  checks: / 200, expected below 500 — passed; /checkout 200, expected 200 — passed
upwind: kept dpl_4fJq8ZrT2mKx9WbN3cYhV
  next: `upwind deployments` lists the deployments; `upwind rollback` goes back to the one before
```

A run of a deployment that is live already says `no new deployment was made`. When a check fails, the run says which version and deployment the edge still serves, and lists the reasons. A first deployment that fails its checks says there was no earlier deployment to keep serving. A deployment that was switched to but not confirmed exits `3`, and says how to confirm it (`upwind deploy --prebuilt`) or go back (`upwind rollback`).

**`--json`** prints one JSON object on stdout, whether the run succeeds or fails: its `stage`, the `plan`, the `outcome` with each check's expected and actual status, the `problems`, `exitCode` and more ([every field](/docs/reference/cli#upwind-deploy)). Everything else, the build's output included, goes to stderr. Exit codes do not change.

**A failure's summary.** A failed run ends with a summary you can paste into an issue: the versions of Upwind and Node.js, the operating system, the command, the stage, an error identifier and the next command. It holds no message, path, account, secret or log line, and it is only printed, never sent. The CLI's anonymous usage data is separate; see [`upwind telemetry`](/docs/reference/cli#upwind-telemetry).

```console nocopy
upwind: summary of this failure, with no secrets, paths, account or log in it — yours to share if you choose:
  upwind 0.10.0 · Node.js 26.15.1 · linux x64 · command deploy · stage no-credentials · error exit-1
  next: upwind deploy --dry-run
```

## How a deployment goes live

A deploy is built for safety: nothing is routed to a deployment until it has answered. In order, a run:

1. **Builds** the project: `upwind build` with the deployment's id (`dpl_` and 21 more characters) chosen first, so every asset carries it; the runtime cache's host in every Function; and **no storage published while pages prerender**, so a deployment's pages are never rendered from your development database. It writes `.arkor/upwind-deploy.json`, a note naming the build.
2. **Checks the build and your settings** before touching the account (see [Troubleshooting](#troubleshooting) for what it refuses).
3. **Takes the project lock** and reads the account. Only one deploy, rollback or destroy of a project runs at a time.
4. **Finds or makes the stores** and uploads the cache Workers where they changed.
5. **Stages the deployment**: uploads its files to the bucket and its Functions to Workers, four at a time. The live deployment's `/_next/static` files stay served beside the new one's, so pages still open in a browser keep working. If the bucket no longer holds some of them, or no bundle of the live deployment that this version of Upwind can read, the run warns and goes on.
6. **Uploads a version of the edge** that takes none of the traffic, noted with `--message` (by default `upwind deploy <deployment>`).
7. **Checks it.** The deploy asks that version, by name, at `/__upwind/deployment` until it answers as the new deployment (up to 90 seconds), then asks it for each of `deploy.checks`. A check fails on a 5xx status, on an answer that says the edge has no deployment, or on no answer; redirects are not followed, and a 3xx or 4xx passes. A check written as `{ path, expect }` also fails on a status it does not list ([Checks](/docs/reference/configuration#checks)).
8. **Switches.** Only when everything passed does the new version get 100% of the traffic. If anything failed, the version that was live stays live, and the run says what failed.
9. **Confirms** that the site, unnamed, now answers as the new deployment (up to 60 seconds), narrows the edge's `workers.dev` reach to what `workersDev` says, and sets the Cron Triggers.
10. **Cleans up** older deployments beyond `keep`, once the new one is confirmed live, and prints what it kept and deleted (see [Deployments and rollback](/docs/deploy/deployments)).

The **first** deployment of a project has nothing to protect, so it is live as it is uploaded, and only confirmed afterwards. If it fails its checks, it stays live and the run fails.

A deploy stopped part way can be run again: what it already wrote is found again, under its digest or the deployment's id.

What a broken connection cuts off, [the deploy sends again itself](/docs/deploy/deployments#one-command-at-a-time).

### Exit codes

| Code  | Meaning                                                                                                                                                                                                                                                  |
| ----- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `0`   | The deployment is live and answers as itself. Also: a dry run with nothing in the way, and a `--build-only` build.                                                                                                                                       |
| `1`   | Anything else: a refusal before the account changed, a failed check (`failed its checks, and nothing was switched`), a first deployment that is live but failing, a run overtaken by another change of the edge, or Cron Triggers that could not be set. |
| `3`   | The new deployment was given the traffic, and the site did not answer as it in time. It may still be on its way: open `/__upwind/deployment` to see.                                                                                                     |
| other | The build failed. This is the exit code of `next build`.                                                                                                                                                                                                 |

## Credentials

On your own machine, log in once with Wrangler or `cf`. In CI, set an API token: `CLOUDFLARE_API_TOKEN` is always used before a login.

### Use a cf or Wrangler login

When `CLOUDFLARE_API_TOKEN` is not set, `upwind deploy`, `deployments`, `rollback` and `destroy` use the login that `cf auth login` left, or else the one that `wrangler login` left:

```sh
cf auth login   # or: wrangler login
upwind deploy
```

- **Which login.** `cf`'s is looked for first, then Wrangler's, and the first one found is used. The run says which, for example `upwind: reaching the account with the cf login`. A login that is there but cannot be used, because its token expired and could not be renewed or its OS keychain could not be read, is reported as a warning, and the other CLI's login is not tried in its place.
- **Which profile.** The one the CLI itself would use in the project's directory: the profile `CLOUDFLARE_AUTH_PROFILE` names, else the one bound to the directory with `cf auth activate` or `wrangler auth activate`, else the default.
- **Its token.** It is read where the CLI keeps it, in a file or the OS keychain, before your code runs. It is renewed as it expires, during a long build too, and the renewed token is written back for the CLI, as the CLI itself does.
- **Permissions and account.** Cloudflare refuses a request the login's scopes do not cover, and the run stops with Cloudflare's answer; if you narrowed them with `--scopes`, log in again without it. Set `CLOUDFLARE_ACCOUNT_ID` when the login reaches more than one account, as with a token.

`--build-only` looks for no login. In CI, use a token: a login needs a person at a browser.

### Create an API token

Create a custom token in the Cloudflare dashboard under **My Profile → API Tokens → Create Token** ([Cloudflare's guide](https://developers.cloudflare.com/fundamentals/api/get-started/create-token/)). Give it these **Account** permissions, on the account you deploy to:

| Permission                   | Needed for                                                                                                                                                                |
| ---------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Workers Scripts: Edit**    | Uploading the edge, the cache Workers, the deploy agent and each deployment's Functions; versions and deployments of the edge; its Cron Triggers and `workers.dev` reach. |
| **Workers KV Storage: Edit** | The edge's and the runtime cache's KV namespaces, and any `kv` store in `deploy.storage`.                                                                                 |
| **Workers R2 Storage: Edit** | The bucket of every deployment's files, the project lock (an empty R2 bucket), and any `r2` store in `deploy.storage`.                                                    |
| **D1: Edit**                 | Only when `deploy.storage` names a `d1` database.                                                                                                                         |

The token is read from `CLOUDFLARE_API_TOKEN`. Set `CLOUDFLARE_ACCOUNT_ID` too when the token reaches more than one account; with one account, the deploy finds it. Your account ID is shown in the Cloudflare dashboard, on the account's pages.

:::caution
Never put the token in a file the project commits, and never pass it as a flag — `upwind deploy` has no flag for it. Read it from your shell, a secret manager or your CI's secrets.
:::

### What happens to your credentials

`upwind deploy` reads `CLOUDFLARE_API_TOKEN` and `CLOUDFLARE_ACCOUNT_ID`, and then **removes them from its own environment before your `upwind.config.ts` or your build runs**. `upwind preview`, `deployments`, `rollback` and `destroy` do the same. They remove these names as well, so a stray credential does not reach your code either: `CF_ACCOUNT_ID`, `CF_API_KEY`, `CF_API_TOKEN`, `CF_EMAIL`, `CLOUDFLARE_API_KEY`, `CLOUDFLARE_API_USER_SERVICE_KEY` and `CLOUDFLARE_EMAIL`.

They also remove the others that `cf`, Wrangler, `cloudflared` and Cloudflare's SDK read a credential from: `CF_PAGES_UPLOAD_JWT`, `CLOUDFLARE_ACCESS_CLIENT_ID`, `CLOUDFLARE_ACCESS_CLIENT_SECRET`, `CLOUDFLARE_API_HEADERS`, `CLOUDFLARE_CUSTOM_HEADERS`, `TUNNEL_MANAGEMENT_TOKEN`, `TUNNEL_TOKEN`, `WRANGLER_BASIN_SQL_AUTH_TOKEN` and `WRANGLER_CF_AUTHORIZATION_TOKEN`. If your build needs one of these values itself, give it the value under another name.

A [`cf` or Wrangler login](#use-a-cf-or-wrangler-login) is never in the environment: it stays where its CLI keeps it, which code running as you can read as well.

The build still runs as you, on the machine that has the token. To keep the two apart, split the run: build with `upwind deploy --build-only` where no token is set, and deploy with `upwind deploy --prebuilt` where it is. [Deploy from CI](/docs/deploy/ci) shows the split.

## The `deploy` settings

`upwind deploy`, `upwind preview` and `upwind rollback` read the `deploy` section of your project's Upwind config; `upwind deployments` and `upwind destroy` read it for the project's name. The first of these files that exists is read, whole; the files are never merged:

1. `upwind.config.ts` — typed, and may compute what it declares or export a function that returns the config (or a promise of it). Node runs it with type stripping, so use only erasable TypeScript syntax.
2. `upwind.jsonc` — the same, with comments.
3. `upwind.json` — the same, plain.
4. `vercel.json` — only its `crons` are read; it has no `deploy` section.

```ts title="upwind.config.ts"
export default {
  crons: [{ path: '/api/cron/digest', schedule: '0 9 * * 1' }],
  deploy: {
    name: 'shop',
    hostnames: ['shop.example.com'],
    keep: 5,
    storage: { DB: 'd1', CACHE: 'kv', UPLOADS: 'r2' },
    secrets: ['AUTH_SECRET', 'CRON_SECRET'],
    checks: ['/', '/products'],
    images: true,
    logs: true,
  },
};
```

The `deploy` object is strict: a key it does not know is an error, so a typo fails the run instead of being ignored.

| Field        | Type                                                                                        | Default                      | What it does                                                                                                                                                      |
| ------------ | ------------------------------------------------------------------------------------------- | ---------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `name`       | string, 2–24 of `a-z`, `0-9`, single `-`; starts with a letter, ends with a letter or digit | From `package.json`'s `name` | The project's name on the account. Every Worker, namespace and bucket is named after it.                                                                          |
| `workersDev` | boolean                                                                                     | `true`                       | Whether the edge answers on `<name>-edge.<subdomain>.workers.dev`. Turning it off needs at least one entry in `hostnames`.                                        |
| `hostnames`  | array of hostnames, at most 100                                                             | `[]`                         | Every other hostname a custom domain or route sends to the edge. You attach them in Cloudflare yourself; listing them tells the edge they are the site's own.     |
| `keep`       | integer 0–50                                                                                | `5`                          | How many deployments before the live one stay ready to roll back to. `--keep` overrides it for one run.                                                           |
| `storage`    | object: binding name → `'d1'`, `'kv'` or `'r2'`                                             | `{}`                         | The stores every Function is bound to. A deploy makes each one the first time and finds it again afterwards.                                                      |
| `secrets`    | array of variable names, at most 100                                                        | `[]`                         | Variables read from the environment on every deploy and given to every Function as secrets.                                                                       |
| `images`     | boolean                                                                                     | `false`                      | Binds Cloudflare Images to the edge, so `next/image` transforms images. Without it, each image is served as it is.                                                |
| `bindings`   | object: binding name → an existing resource, at most 64                                     | `{}`                         | Resources already on the account, bound to every Function and never made or deleted. See [Resources already on your account](#resources-already-on-your-account). |
| `checks`     | array of paths or `{ path, expect }`, 1–20                                                  | `['/']`                      | What a new deployment is asked for before it takes the traffic. A path, or `{ path, expect: [200] }` to require a status.                                         |
| `cspNonce`   | `{ mode?: 'enforce' \| 'report-only', strictDynamic?: boolean }`                            | off                          | Has the edge mint a nonce for each document. See [Content Security Policy nonces](#content-security-policy-nonces).                                               |
| `logs`       | boolean                                                                                     | `false`                      | Turns on Workers Logs for each Function, so Cloudflare keeps their logs.                                                                                          |

Rules for the values:

- **Hostnames** are lowercase, at least two labels (`shop.example.com`, not `localhost`), at most 253 characters.
- **Binding names** in `storage` and `bindings` start with a letter, `_` or `$`, followed by up to 63 letters, digits, `_` or `$`. They must not be a name the deployment binds for itself (see [Secrets](#secrets) for the list).
- **Secret names** start with a letter or `_`, followed by up to 127 letters, digits or `_`.
- **Check paths** start with `/` but not `//`, are printable ASCII without spaces, and are at most 512 characters. A query string is allowed. A `\` is allowed only in it, since a URL reads one before it as `/`. `expect` lists 1 to 10 statuses from 200 to 499.

A config file that does not match prints `@stayingupwind/adapter: <file>: <where>: <what>` and stops the run.

:::tip
With the `UpwindConfig` type that the adapter exports, TypeScript checks what you write in this file: see [Check the file with TypeScript](/docs/develop/configuration#check-the-file-with-typescript).
:::

## What a deploy makes

For a project named `shop`, a deploy makes and keeps these on the account. It uses nothing of these names that it did not make itself: the artifacts bucket holds a mark (`upwind/owner.json`) saying whose it is, and every store it made is recorded there. A Worker is known by the tag a deploy leaves on each version it uploads: where none of a Worker's versions has one, `deploy`, `rollback` and `destroy` stop before anything changes and name it, so a Worker of your own under one of these names is neither overwritten nor deleted.

| Name                                                | Kind                   | What it is                                                                                                                                                                                                                                                        |
| --------------------------------------------------- | ---------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `shop-edge`                                         | Worker                 | The edge. Every deployment is a **version** of it, with that deployment's pointer fixed in it. On `workers.dev` unless `workersDev` is `false`.                                                                                                                   |
| `shop-<label>-app`, `-app-2`…, `-mw`, `-go-proxy`   | Workers                | Each deployment's Functions: the app (split into several when it is [too large for one](/docs/develop/large-apps)), the middleware or proxy, and the Go Proxy where the project has one. On neither `workers.dev` nor a preview URL — only the edge reaches them. |
| `shop-cache`, `shop-cache-read`                     | Workers                | The runtime cache's authority and read gateway, reached by service bindings alone.                                                                                                                                                                                |
| `shop-prefetch`                                     | Worker                 | What a Function reads the files its build left out of it from.                                                                                                                                                                                                    |
| `shop-agent`                                        | Worker                 | What a deploy writes the stores through. On `workers.dev`, answering only a key the running deploy set. The key is good only for the deployments that run makes or deletes.                                                                                       |
| `upwind:shop:edge-state`, `upwind:shop:cache-state` | KV namespaces          | What the edge serves by, and the runtime cache's state.                                                                                                                                                                                                           |
| `shop-artifacts`                                    | R2 bucket              | Every deployment's files. They stay here after a deployment is cleaned up.                                                                                                                                                                                        |
| `upwind:shop:kv:<BINDING>`                          | KV namespace           | A `kv` store from `deploy.storage`.                                                                                                                                                                                                                               |
| `shop-d1-<binding>`, `shop-r2-<binding>`            | D1 database, R2 bucket | A `d1` or `r2` store from `deploy.storage`, the binding name lowercased with other characters turned into hyphens.                                                                                                                                                |
| `upwind--shop--deploy-lock`                         | R2 bucket              | The project lock, only while a deploy, rollback or destroy runs.                                                                                                                                                                                                  |
| `shop-static`                                       | Worker                 | :badge[Next release]{tone="next"} The site `upwind deploy --static-assets` makes, and all it makes. See [Deploy a static site](#deploy-a-static-site).                                                                                                            |

A deploy runs no database migrations: a `d1` store starts empty, and the next deploy finds the same database with its data.

The edge also gets **Cron Triggers** for the project's cron jobs. See [Cron jobs](#cron-jobs).

:badge[Next release]{tone="next"} An app that uses the Workflow SDK has three Workers more: `shop-workflow`, which keeps its runs in Durable Objects, `shop-workflow-dispatch`, and `shop-<label>-wf` for each deployment. See [Workflow SDK](/docs/storage/workflow-sdk#what-a-deploy-makes).

### How many Workers a project holds

At most `functions × (keep + 2) + 5` Workers: each kept deployment's Functions, the live one's, the new one's while it is checked, and the five above. An app with one Function and the default `keep` of 5 holds up to 12. :badge[Next release]{tone="next"} With the [Workflow SDK](/docs/storage/workflow-sdk), the workflow Function counts among the Functions and seven Workers are shared, so the same app holds up to 21, and one more for each older deployment whose runs have not ended. The plan prints this number, and a deploy is refused before anything changes when it would take the account past 500:

- at its peak, before older deployments are cleaned up — delete Workers the account no longer needs;
- or once cleaned up — lower `deploy.keep` (or `--keep`), or delete Workers the account no longer needs.

## Flags

`upwind deploy [directory]` takes the project directory (default: the current one) and these flags. Unknown flags are errors.

| Flag                | Default                      | What it does                                                                                                                                                                              |
| ------------------- | ---------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `--dry-run`         | off                          | Build, check the build and read the account; print the plan; change nothing. Takes no lock. Without a token or a usable login, the account is not read.                                   |
| `--build-only`      | off                          | Build for a deploy and stop. Prints `built <deployment> for a deploy; the account was not read, and nothing on it was checked`. Needs no credentials, and does not read `deploy.secrets`. |
| `--prebuilt`        | off                          | Deploy what `--build-only` or `--dry-run` built, without building. Refused unless `.arkor/upwind-deploy.json` names the bundle in `.arkor/`. Cannot be combined with `--build-only`.      |
| `--webpack`         | off                          | :badge[Next release]{tone="next"} Build with webpack: the build runs `next build --webpack`. Cannot be combined with `--prebuilt`. See [Webpack](/docs/get-started/existing-app#webpack). |
| `--env-file <file>` | none                         | Give every variable in the file to every Function as a secret. May repeat; a later file wins. See [Secrets](#secrets).                                                                    |
| `--keep <n>`        | `deploy.keep`, else `5`      | How many deployments before the live one to keep for this run. A whole number from 0 to 50.                                                                                               |
| `--message <text>`  | `upwind deploy <deployment>` | What the edge's new version is noted as, and what `upwind deployments` shows. At most 200 characters.                                                                                     |
| `--reset-cache-key` | off                          | Give the runtime cache a new key. See [Resetting the cache key](#resetting-the-cache-key).                                                                                                |
| `--static-assets`   | off                          | :badge[Next release]{tone="next"} Deploy an app of prerendered pages as files alone, as the site `<name>-static`. See [Deploy a static site](#deploy-a-static-site).                      |
| `--json`            | off                          | Print one JSON result on stdout, and everything else on stderr. See [What a deploy prints](#what-a-deploy-prints).                                                                        |
| `-h`, `--help`      |                              | Print the help of `upwind deploy`, with the flags most runs need.                                                                                                                         |
| `--help-all`        |                              | Print the same help with every flag.                                                                                                                                                      |
| `-v`, `--version`   |                              | Print Upwind's version.                                                                                                                                                                   |

`--dry-run` combines with `--prebuilt` to check a build without building it again. Everything after `--` is the directory.

## Secrets

Your Functions get the values you name, as Cloudflare secrets, and nothing else of your machine's environment. There are two sources:

- **`deploy.secrets`** names variables read from the environment of the deploy. A name the environment does not set (and no `--env-file` sets) stops the run, since a Function deployed without it would fail on the first request that read it.
- **`--env-file <file>`** gives every variable in the file. Files are read in order, a later one winning; then a name in `deploy.secrets` that the environment sets wins over the files.

```ts title="upwind.config.ts"
export default {
  deploy: {
    name: 'shop',
    secrets: ['AUTH_SECRET', 'STRIPE_SECRET_KEY'],
  },
};
```

```sh
AUTH_SECRET=… STRIPE_SECRET_KEY=… pnpm exec upwind deploy
# or
pnpm exec upwind deploy --env-file .env.production
```

Your code reads them from `process.env`, as in development. The plan prints their names, never their values.

| Rule                                                                                                                                                                                                | Message when broken                                                                                                |
| --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------ |
| A valid variable name                                                                                                                                                                               | `X is not a name a Worker's variable can have`                                                                     |
| At most 5,120 bytes                                                                                                                                                                                 | `X is over the 5120 bytes a Worker's variable may hold`                                                            |
| Not a Cloudflare credential (`CLOUDFLARE_*` and the names in [What happens to your credentials](#what-happens-to-your-credentials))                                                                 | `X is a Cloudflare credential, and a deploy never hands one to a Function — rename it if the application needs it` |
| Not a name the deployment binds itself                                                                                                                                                              | `X is a name the deployment binds for itself, so a secret cannot be called that`                                   |
| No `__proto__` line in an env file                                                                                                                                                                  | ``<file> declares `__proto__`, which no Worker binding can be called``                                             |
| At most 128 variables per Function, counting 4 the deployment binds, your secrets, and 1 more when `deploy.storage` names anything or `deploy.bindings` names a store, a Worker or a Durable Object | `each Function would hold N variables and secrets, over the 128 a Worker may on Workers Paid`                      |

The names a deployment binds for itself are `ARKOR_CACHE`, `ARKOR_CACHE_READ`, `ARKOR_CACHE_GATEWAY_URL`, `ARKOR_CACHE_READ_GATEWAY_URL`, `ARKOR_CACHE_TOKEN`, `ARKOR_RUNTIME`, `ARKOR_PREFETCH`, `ARKOR_RESOURCE_CHANGES`, `ARKOR_RESOURCES`, `NEXT_PRIVATE_RESPONSE_CACHE_TTL`, `NEXT_DEPLOYMENT_ID`, and the binding names in `deploy.storage`. :badge[Next release]{tone="next"} Only builds with a workflow Function also reserve `UPWIND_WORKFLOW_RUN`, `UPWIND_WORKFLOW_HOOK_TOKEN` and `UPWIND_WORKFLOW_PROJECT`.

**A new secret value reaches your Functions only with a new deployment.** Secrets are uploaded with each deployment's Functions. Run `upwind deploy` again — it builds a new deployment. Deploying the live build again with `--prebuilt` changes nothing; a rolled-back deployment keeps the values it was deployed with.

Some warnings point at secrets that are likely missing or wrong. They do not stop the deploy:

- A project that signs users in, with none of `AUTH_SECRET`, `BETTER_AUTH_SECRET` or `BETTER_AUTH_SECRETS` among the secrets: unless its auth configuration names its secret itself, sign-in refuses to answer. See [Auth](/docs/storage/auth).
- A project with cron jobs and no `CRON_SECRET`: the jobs are sent without an `Authorization` header, and a route that checks it answers them 401.
- A project with cron jobs and a `CRON_SECRET` that a header does not carry as it is written, such as one with a line break after it: see [Scheduled work](/docs/storage/scheduled-work#cron_secret).

:::prompt{title="Add a secret to the deployed app" description="Paste into a coding agent in your project. Replace the name and say where the value comes from."}
Give the deployed app a new secret named `STRIPE_SECRET_KEY` (replace with the real name).

1. In the project's Upwind config (`upwind.config.ts`, or `upwind.jsonc`/`upwind.json` if that is the one the project has), add `'STRIPE_SECRET_KEY'` to `deploy.secrets`, creating the array if it is missing. Keep every other entry.
2. Do not write the value anywhere in the repository. Ask me to set it in the environment of the deploy (my shell, or the CI's secrets), or to point you at an env file outside version control that holds it and pass it with `--env-file`.
3. Make sure the application reads it as `process.env.STRIPE_SECRET_KEY` on the server only; never in client components or `NEXT_PUBLIC_` variables.
4. Run `upwind deploy --dry-run` with this project's package manager and confirm the plan's `secrets:` line lists the name and that no problem is printed.
5. Run `upwind deploy`, and confirm it ends with `is live at`.

Do not change any other setting. Report the files you changed and the deployment id.
:::

## Custom domains

The edge answers on `workers.dev` by default. To serve the site on your own domain, attach the domain to the edge Worker in Cloudflare, then tell the deploy about it.

:::steps
1. Deploy once with `workersDev` on

   Keep the default for the first deploy, so the deploy's checks reach the edge on `workers.dev` while your domain is not attached yet.

2. Attach the domain to `<name>-edge`

   In the Cloudflare dashboard, open **Workers & Pages**, choose `shop-edge`, then **Settings → Domains & Routes → Add → Custom domain**, and enter the hostname. The domain's zone must be on Cloudflare. A route on a zone works too. See Cloudflare's [Custom Domains](https://developers.cloudflare.com/workers/configuration/routing/custom-domains/).

3. Name it in `deploy.hostnames`

   ```ts title="upwind.config.ts" {4}
   export default {
     deploy: {
       name: 'shop',
       hostnames: ['shop.example.com'],
     },
   };
   ```

   The edge treats these hostnames as the site's own — for image sources and rewrites that point at them, among others — and cron jobs are sent to the first hostname the site is reached on.

4. Deploy again

   ::pm{type="exec" cmd="upwind deploy"}

   The plan's `reached at:` line lists both addresses. Check `https://shop.example.com/__upwind/deployment`.

5. Optionally, turn off `workers.dev`

   Set `workersDev: false` once the domain answers. The deploy then checks new deployments on the first entry of `hostnames`, and narrows the edge's `workers.dev` reach after the switch. With `workersDev: false` and no hostnames, the deploy is refused: nothing would reach the edge.
:::

:::caution
With `workersDev: false`, a hostname that is not attached yet means the checks cannot reach the new deployment: an established project keeps its live deployment (exit 1), and a first deployment ends unconfirmed (exit 3). Attach the domain before you turn `workers.dev` off.
:::

Any other hostname on the same zone is another site. What your app fetches from it, such as a rewrite's target or a remote image, goes through the zone's Workers and security as a visitor's request does. That includes what the edge [fetches itself](/docs/concepts/requests#fetching-from-your-own-zone). So with a wildcard route to the edge, such as `*.example.com/*`, a rewrite to `legacy.example.com` comes back to the edge. Give that hostname a more specific route of its own; Cloudflare accepts [one without a Worker](https://developers.cloudflare.com/workers/configuration/routing/routes/), which sends the request to the hostname's origin.

:::prompt{title="Serve the deployed app on a custom domain" description="Paste into a coding agent in your project after attaching the domain to the edge Worker in the Cloudflare dashboard."}
I have attached `shop.example.com` (replace with my hostname) as a custom domain of this project's edge Worker, `<deploy.name>-edge`, in the Cloudflare dashboard.

1. In the project's Upwind config, add the hostname to `deploy.hostnames` (create the array if needed; lowercase; keep existing entries). Do not change `deploy.workersDev`.
2. Run `upwind deploy --dry-run` with this project's package manager and confirm the `reached at:` line lists `https://shop.example.com`.
3. Run `upwind deploy` and confirm it ends with `is live at`.
4. Fetch `https://shop.example.com/__upwind/deployment` and confirm its `deploymentId` is the one the deploy printed. If the hostname does not answer, tell me — the domain may not be attached yet, or its DNS may still be changing.

Change nothing else. Report the config change and the result of step 4.
:::

## Storage

Use `deploy.storage` to create new D1 databases, KV namespaces and R2 buckets and bind them to every Function. For [stores you already have](#stores-you-already-have), use `deploy.bindings`.

```ts title="upwind.config.ts"
export default {
  deploy: {
    name: 'shop',
    storage: { DB: 'd1', SESSIONS: 'kv', UPLOADS: 'r2' },
  },
};
```

- **A deploy makes each one, empty, the first time.** A store you already have goes in [`deploy.bindings`](#stores-you-already-have) instead, with its data.
- **Nothing is guessed from your code.** Storage your project does not name is not made. A storage SDK accessor that finds no store of its kind fails at the line that wanted one.
- **Where there is one store of a kind, the SDK's accessors reach it whatever its binding name.** Name more than one of a kind and you choose between them in code. See [Storage](/docs/storage/overview).
- **The data stays across deployments.** A rollback does not roll data back, and `upwind destroy` deletes the stores only with `--include-storage`.
- **Pages are not prerendered from storage.** A deploy's build publishes no storage, so a page that reads storage while it prerenders fails the build with the SDK's `found no storage published in this run` error. Read storage at request time in those pages.

## Resources already on your account

`deploy.bindings` binds every Function to resources that already exist on the account, under the names your code reads them by. A deploy never creates, changes or deletes them. A rollback, the cleanup of older deployments and `upwind destroy --include-storage` leave them as they are, because upwind never records them as its own.

```ts title="upwind.config.ts"
export default {
  deploy: {
    name: 'shop',
    bindings: {
      DB: { type: 'hyperdrive', id: '0123456789abcdef0123456789abcdef' },
      IMAGES_API: { type: 'service', service: 'image-worker', entrypoint: 'ImageApi' },
      REPOS: { type: 'durable-object', className: 'Repository', scriptName: 'git-worker' },
      STRIPE_KEY: {
        type: 'secrets-store-secret',
        storeId: 'fedcba9876543210fedcba9876543210',
        secretName: 'stripe_key',
      },
      IMAGES: { type: 'images' },
    },
  },
};
```

| `type`                 | Fields                                                                      | Bound as (Workers upload API)                                                  |
| ---------------------- | --------------------------------------------------------------------------- | ------------------------------------------------------------------------------ |
| `kv`                   | `id`: the namespace's 32-hex id                                             | `kv_namespace`                                                                 |
| `r2`                   | `bucket`: its name; `jurisdiction`?, such as `eu`, for a bucket made in one | `r2_bucket`                                                                    |
| `d1`                   | `id`: the database's id, a UUID                                             | `d1`                                                                           |
| `hyperdrive`           | `id`: the configuration's 32-hex id                                         | `hyperdrive`                                                                   |
| `service`              | `service`: a Worker; `entrypoint`?                                          | `service`                                                                      |
| `durable-object`       | `className`, `scriptName`                                                   | `durable_object_namespace` with `script_name`, a namespace another Worker owns |
| `secrets-store-secret` | `storeId`, `secretName`                                                     | `secrets_store_secret`; your code calls `await env.NAME.get()`                 |
| `images`               | none                                                                        | `images`, for your own code; `deploy.images` still binds Images to the edge    |

### Stores you already have

**Your app keeps the data it has.** Name a KV namespace or a D1 database by its id, and an R2 bucket by its name:

```ts title="upwind.config.ts"
export default {
  deploy: {
    name: 'shop',
    bindings: {
      SESSIONS: { type: 'kv', id: '00112233445566778899aabbccddeeff' },
      UPLOADS: { type: 'r2', bucket: 'shop-uploads' },
      DB: { type: 'd1', id: '0a1b2c3d-4e5f-4a6b-8c7d-0e1f2a3b4c5d' },
    },
  },
};
```

- **Your code reads them as any other store,** through `@stayingupwind/sdk`: `import db from '@stayingupwind/sdk/db'` for the only database, `kv('SESSIONS')` for one namespace of several. See [Storage](/docs/storage/overview).
- **Other Workers can go on using them.** Whatever has the store bound reads and writes the same data. So an app [moves from OpenNext](/docs/get-started/from-opennext#keep-your-stores), or from any other Worker, with nothing copied, while the old deployment keeps serving.
- **Your machine has its own stores under the same names.** `upwind dev`, `upwind build` and `upwind preview` bind one for each, and never reach your account's data.
- **A write by your app refreshes the cached pages that read its database,** [as with any D1 database](/docs/storage/database#cached-pages-that-read-the-database). After a write by another Worker, call `revalidateTag` or `revalidatePath` in your app.

### Read a binding in your code

A Function's bindings are on `env`, from Cloudflare's own `cloudflare:workers` module. Import it inside the function that uses it:

```ts title="lib/database-url.ts"
/** Hyperdrive's address once deployed, and DATABASE_URL on your machine. */
export async function databaseUrl(): Promise<string> {
  if (process.env.DATABASE_URL !== undefined) return process.env.DATABASE_URL;
  const { env } = await import(/* turbopackIgnore: true */ 'cloudflare:workers');
  return env.DB.connectionString;
}
```

```ts title="cloudflare.d.ts"
declare module 'cloudflare:workers' {
  /** The bindings of `deploy.bindings` that this app reads. */
  export const env: {
    DB: { connectionString: string };
  };
}
```

`next build` and `upwind dev` load your code on Node.js, which has no such module. So an `import` at the top of a file fails the build, and development needs another way to the same thing, as `DATABASE_URL` is here. The declaration tells TypeScript what your app reads.

`@stayingupwind/sdk` finds your stores, `service('IMAGES_API')` and `durableObject('REPOS')` by name, with nothing to import dynamically. On your machine, the last two are `undefined`.

### What a deploy checks

Before it builds, a deploy refuses a binding name that is also a storage name, a secret's name, or a name the deployment binds itself. It also refuses a `service` or `durable-object` that names one of the Workers upwind makes for the project. With a token, before it takes the project lock, it reads the account and refuses a reference that is not there: a KV namespace, an R2 bucket, a D1 database, a Worker, a Hyperdrive configuration, or a secret whose store does not hold it or whose scopes leave out Workers. It also refuses a store that Upwind made for the project, which belongs in `deploy.storage`. It reads only metadata, never a secret's value or what a store holds. If the token cannot read a reference, the deploy says it was not checked and continues; Cloudflare checks it when it takes the upload.

**The project's own edge.** A `service` binding to `<name>-edge` reaches the Worker that every request to the site goes through. A project's first deploy uploads its Functions before its edge, so a first deploy refuses it: deploy once without it, then add it.

**Permissions.** KV and R2 need nothing beyond [what every deploy does](#create-an-api-token). Checking a D1 database needs **D1: Read**, checking a Hyperdrive configuration needs **Hyperdrive: Read**, and checking a secret needs **Secrets Store: Read**. Cloudflare's [Secrets Store documentation](https://developers.cloudflare.com/secrets-store/access-control/) says that a token deploying a Worker with a Secrets Store binding needs **Account Secrets Store: Edit**, and that the secret's scopes must include Workers. Upwind never writes a secret.

**On your machine**, `upwind dev` and `upwind preview` use local storage for [each store you name](#stores-you-already-have). They have no access to your account and leave the other bindings unset. Test code that needs those bindings on the deployment's `workers.dev` address before pointing your domain at it.

**Anything else, through a Worker.** Reach a queue, or any other resource you already have, through a Worker that has it bound, with a `service` binding.

## Cron jobs

The cron jobs your project declares (`crons` in the Upwind config, or in `vercel.json` when there is no Upwind config) run on the edge's Cloudflare Cron Triggers, as Vercel runs them: each one a `GET` of its path on the site, on its schedule, in UTC. See [Scheduled work](/docs/storage/scheduled-work) for declaring them.

- **Each schedule becomes the Cron Trigger that fires when it does.** Cloudflare counts days of the week from 1, so `0 9 * * 1` (Monday) is `0 9 * * 2` there. Schedules that select the same minutes share a trigger. A schedule Cloudflare would fire at other times, or refuses, stops the deploy before the account changes.
- **A job goes through the edge like a visitor's request**, to the first hostname the site is reached on, with `user-agent: upwind-cron/1.0`, the schedule in `x-vercel-cron-schedule`, and `Authorization: Bearer <CRON_SECRET>` when `CRON_SECRET` is among the secrets.
- **It is tried once**, and its answer is read to the end. Nothing is retried, and a run can be missed, so write a job that does not mind running twice or not at all. The edge's logs show what each job was answered.
- **Triggers are set once the new deployment has the traffic**, and a rollback sets them back to its deployment's jobs. Where they cannot be set, the deployment is still live, the run fails, and deploying the live deployment again sets them.
- **Limits:** Cloudflare documents that a trigger it was just given may take up to 15 minutes to fire, and that an account holds 5 Cron Triggers on Workers Free and 250 on Workers Paid, across all its Workers. See Cloudflare's [Cron Triggers](https://developers.cloudflare.com/workers/configuration/cron-triggers/).

## Content Security Policy nonces

`deploy.cspNonce` has the edge mint a fresh 128-bit nonce for each document whose response carries a Content Security Policy (or a report-only one) that accepts a nonce. The edge stamps it on every `<script>` and script preload, and hands it to Next.js's render.

| Field           | Values                       | Default     | What it does                                                                                                                     |
| --------------- | ---------------------------- | ----------- | -------------------------------------------------------------------------------------------------------------------------------- |
| `mode`          | `'enforce'`, `'report-only'` | `'enforce'` | `'report-only'` trials the enforcing policy with the nonce in a report-only header, so you can watch reports before you enforce. |
| `strictDynamic` | boolean                      | `false`     | Adds `'strict-dynamic'` beside the nonce in the script directives.                                                               |

```ts title="upwind.config.ts"
export default {
  deploy: {
    name: 'shop',
    cspNonce: { mode: 'report-only' },
  },
};
```

:::caution[The nonce does not make inserted HTML safe]
A page the edge serves from storage — prerendered by the build, regenerated since, or the shell of a partially prerendered page — was rendered before its nonce existed. The edge stamps every `<script>` in it, and cannot tell one your components wrote from one that came in HTML you insert as is, such as `dangerouslySetInnerHTML` with a CMS field or a visitor's comment. The policy then lets that script run too. Sanitize such HTML before you render it. In the part of a page that is rendered for the request, Next.js puts the nonce on [its own scripts and on each `<Script>` you pass it to](https://nextjs.org/docs/app/guides/content-security-policy#how-nonces-work-in-nextjs), and on nothing else.
:::

## Resetting the cache key

`shop-cache` and `shop-cache-read` share a key that every deployment's Functions hold a token of. If the two ever hold different keys while a deployment is live, a deploy stops with:

```text nocopy
upwind: shop-cache and shop-cache-read do not hold the same key, and a deployment is live; deploy with --reset-cache-key to give both a new one, which closes the runtime cache to every deployment but the one being made
```

`--reset-cache-key` always makes a new key. Every earlier deployment is then shown as `key reset` by `upwind deployments`, and **cannot be rolled back to**: its Functions hold a token of the old key. Use it only when you have to.

## Deploy a static site :badge[Next release]{tone="next"}

`upwind deploy --static-assets` deploys an app whose every page is finished at build time as files, on [Workers Static Assets](https://developers.cloudflare.com/workers/static-assets/), with one small Worker that picks between a page's HTML and what the Next.js router asks for at the same URL. It makes no Function, KV namespace or R2 bucket, so of [Before you begin](#before-you-begin) it does not need Workers Paid, KV or R2. Without the flag, a deploy is the standard one.

::pm{type="exec" cmd="upwind deploy --static-assets --dry-run"}

::pm{type="exec" cmd="upwind deploy --static-assets"}

- **It is a second site, beside the standard one.** For a project named `shop` it is the Worker `shop-static`, at `https://shop-static.<subdomain>.workers.dev`. Neither kind of deploy reads or changes the other's site, and moving a domain from one to the other is up to you.
- **It is on `workers.dev` only.** The account needs a `workers.dev` subdomain. The token needs only **Workers Scripts: Edit**.
- **It goes live at once.** `deploy.checks` do not run, and there is no version to switch from. Open the site and check it yourself. A failed build passes through its exit code, including `3`. Here `3` means the build failed before publication, not that a switch was unconfirmed.
- Run static deploys one at a time. They take no project lock, so an older build can finish last and replace a newer one.
- **A Worker of that name that Upwind did not make is never replaced.** Upwind tags its own with `upwind-static-assets`. Choose another `deploy.name` if `<name>-static` is taken. The first deploy makes the Worker before it sends the files, so one that stops on the way leaves it with nothing in it, for the next deploy to fill or `upwind destroy` to delete.

`--json` and the project directory work as they do for a standard deploy. `--dry-run` builds, checks the build and prints the plan, and never reads the account, with a token or without: a taken name or a missing `workers.dev` subdomain is found by the deploy itself. `--build-only`, `--prebuilt`, `--env-file`, `--keep`, `--message` and `--reset-cache-key` are refused with `--static-assets`.

### What a static site supports

- App Router pages that are fully prerendered, at the default URL settings, with client components, `<Link>` navigation and prefetching.
- Dynamic routes whose every parameter `generateStaticParams` returns, with `export const dynamicParams = false`. Next.js refuses that setting with `cacheComponents`, so an app that turns it on can have no dynamic route.
- Pages that called `notFound()` (served with a 404) or `redirect()` (served as the redirect) while they were built, and your own `app/not-found` for every path with nothing at it.
- Files in `public/`, whatever their names, and metadata the build finishes as a file: `robots`, `sitemap`, `manifest`, `favicon.ico`, and icon and Open Graph image files.
- `next/image` with the `unoptimized` prop, or `images.unoptimized: true` in `next.config`.

The site redirects a trailing slash as Next.js does. Files under `/_next/static/` are cached for a year, and a browser asks again for each page and gets a 304 if it has not changed. Cloudflare redirects some other spellings of a file's name (`/%73ample.txt`) to the usual one. Pages and files answer `GET` and `HEAD` only.

### What a static site refuses

Settings are checked before the build, and the build before the account is read. Each of these stops the deploy with a message that names it:

| What the project has                                                                                                        | The message says                                                                                            |
| --------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------- |
| A page rendered on demand                                                                                                   | `no complete static page and client payload found for …`                                                    |
| A dynamic route, or part of one, open to parameters the build did not list                                                  | `rendered on demand for parameters the build did not list: …`                                               |
| ISR: a `revalidate` time                                                                                                    | `ISR requires a runtime for …`                                                                              |
| Route Handlers (`route.ts`) and generated images (`opengraph-image.tsx`)                                                    | `route handlers and generated metadata images are not supported: …`                                         |
| Pages Router pages and API routes                                                                                           | `only App Router pages are supported: …`                                                                    |
| Server Actions                                                                                                              | `Next.js Server Actions require a runtime`                                                                  |
| `redirects`, `rewrites` or `headers` in `next.config`, and intercepting routes                                              | `Static Assets applies no redirect, rewrite or header rule, …`                                              |
| `basePath`, `assetPrefix`, `trailingSlash`, `skipTrailingSlashRedirect` or `i18n`                                           | `Static Assets supports the default URL settings only, …`                                                   |
| Middleware (`proxy.ts`), cron jobs, workflows, Durable Objects or route gates                                               | `the build has …, which need a runtime`                                                                     |
| `output: 'export'`                                                                                                          | `the build has no routes, which is what output: 'export' leaves. …`                                         |
| `app/not-found` rendered on demand                                                                                          | `the build has no finished not-found page to answer a path with nothing at it: …`                           |
| An image for the optimizer                                                                                                  | `Static Assets cannot optimize next/image at …`                                                             |
| `deploy.hostnames`, `storage`, `bindings`, `secrets`, `cspNonce`, `images`, `workersDev: false`, or `checks` other than `/` | `Static Assets supports workers.dev without custom domains, bindings, secrets or other runtime settings, …` |
| A file over 25 MiB, or more than 100,000 files                                                                              | `… bytes, and Cloudflare takes files of up to …` or `… files, and Cloudflare takes up to …`                 |

The image check reads the HTML the build wrote, so it cannot see an image that only appears in the browser. On Workers Free, Cloudflare takes 20,000 files; a deploy warns past that. Paths under `/__upwind_static/` are the site's own.

### Roll back or remove a static site

- **Roll back in Cloudflare.** Every deploy is a version of the Worker `<name>-static`. Open it in the Cloudflare dashboard, then **Deployments**, and [roll back](https://developers.cloudflare.com/workers/configuration/versions-and-deployments/rollbacks/) to an earlier one. Let a deploy that is still running end first: it goes live when it is done, over the version you went back to. `upwind deployments` and `upwind rollback` do not cover a static site, and `deploy.keep` and `deploy.logs` have no effect on it.
- **A tab from before a deploy may miss its files.** A deploy replaces every file, so a page opened earlier can ask for a script of the old build and get a 404. Loading the page again fixes it.
- **An upload with no answer may have gone through.** If the connection is lost while the site is published, the deploy fails with `<name>-static may already have this build: …`. Check the Worker’s deployments and your build inputs before retrying. A retry rebuilds the current project and may publish different content. A first deploy turns the address on only after the upload is answered. When Cloudflare refuses a file or the upload, the message starts with `nothing was published`.
- **A deploy never brings back a deleted site.** If `<name>-static` is deleted while a deploy of it runs, the deploy fails with `nothing was published: <name>-static was deleted while this deploy ran. …`. Only a deploy that starts with no such Worker makes one. Another Worker that has taken the name by then is left as it is.
- **`upwind destroy --yes` removes it**, with everything else of the project. A project that only has a static site can be destroyed too.

## Limits

| Limit                                | Value                     | Source                                                                                                                                                                                                                                                                                      |
| ------------------------------------ | ------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Workers per account                  | 500                       | Workers Paid; a deploy refuses to go past it.                                                                                                                                                                                                                                               |
| Variables and secrets per Function   | 128                       | Workers Paid.                                                                                                                                                                                                                                                                               |
| Size of one variable or secret       | 5,120 bytes               | Cloudflare.                                                                                                                                                                                                                                                                                 |
| Size of one Function, unpacked       | 64 MiB (67,108,864 bytes) | Cloudflare, on every plan. `upwind deploy` leaves the largest prerendered pages out of a Function over it, and splits an app that is still over it across several :badge[Next release]{tone="next"}. Up to 0.10.0, such an app fails the build. See [Large apps](/docs/develop/large-apps). |
| Start of one Function                | 1 second of CPU time      | Cloudflare, on every plan: an upload that takes longer to start is refused. It grows with the code in the Function. See [What a split costs](/docs/develop/large-apps#what-a-split-costs).                                                                                                  |
| Edge versions Cloudflare keeps       | the newest 100            | Older deployments cannot be rolled back to, whatever `keep` says.                                                                                                                                                                                                                           |
| Cron Triggers per account            | 5 (Free), 250 (Paid)      | Cloudflare.                                                                                                                                                                                                                                                                                 |
| `deploy.keep` / `--keep`             | 0–50                      | Upwind.                                                                                                                                                                                                                                                                                     |
| `deploy.hostnames`, `deploy.secrets` | 100 each                  | Upwind.                                                                                                                                                                                                                                                                                     |
| `deploy.bindings`                    | 64                        | Upwind.                                                                                                                                                                                                                                                                                     |
| `deploy.checks`                      | 1–20                      | Upwind.                                                                                                                                                                                                                                                                                     |
| `--message`                          | 200 characters            | Upwind.                                                                                                                                                                                                                                                                                     |
| Cron jobs per project                | 100                       | Upwind.                                                                                                                                                                                                                                                                                     |

The project lock uses one R2 bucket while a command holds it, and two more management API requests per command, against [R2's limits](https://developers.cloudflare.com/r2/platform/limits/). Cloudflare bills Workers, KV, R2, D1 and Images usage on your account as it bills any other.

## Builds a deploy refuses

These stop a deploy before the account is changed, each with its own message:

- **Durable Objects of your own:** `the build has Durable Objects of its own (…), which a self-hosted deployment does not bind yet`. Deploy the classes in a Worker of their own, and bind its namespace with `deploy.bindings` (`type: 'durable-object'`, with `scriptName`). `upwind deploy --dry-run` proposes how to divide them: the Worker each class would live in, and the SQLite setup it would need.
- **Workflows** with the Workflow SDK. Upwind 0.10.0 and earlier report `the build runs workflows, and a self-hosted deployment runs no workflow World yet`. :badge[Next release]{tone="next"} A deploy runs them: see [Workflow SDK](/docs/storage/workflow-sdk).
- **Cloudflare Workflows:** `the build has Cloudflare Workflows, which require a host that provisions a scoped Workflow execution service`.
- **Route gates:** ``the build declares route gates, which `upwind deploy` does not bind yet; deploy it with a host that binds those gates``.
- **Functions that need a Container** (native dependencies): `Native-dependent Functions require a Container-capable host. Automatic Container image construction and deployment are not supported by this CLI yet.` :badge[Next release]{tone="next"} The build stops first, and names [what to use in place of the addon](/docs/develop/npm-packages#native-addons).
- **A native Node.js build** (`upwind build --target=node`): ``this is a native Node artifact; use `upwind start`, or rebuild for Cloudflare before deploying``. See [Deploy on Node.js](/docs/deploy/node).

## Troubleshooting

What a deploy can find without a build is listed under `upwind: the deploy stopped before building: …`, each problem with its `fix:`. What it finds after the build is listed under `upwind: one thing stops this deployment:` or `upwind: N things stop this deployment:`.

| Message                                                                                                                                                                                              | What to do                                                                                                                                                                                                                                                       |
| ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `CLOUDFLARE_API_TOKEN is not set and no cf or wrangler login could be used, and a deploy reaches your Cloudflare account with one of them`                                                           | Set `CLOUDFLARE_API_TOKEN` in the environment of the run, or log in with [`cf` or Wrangler](#use-a-cf-or-wrangler-login) on your own machine.                                                                                                                    |
| `the API token reaches no account; give it access to the one to deploy to`                                                                                                                           | Edit the token's account resources in Cloudflare.                                                                                                                                                                                                                |
| `the API token reaches N accounts; name one in CLOUDFLARE_ACCOUNT_ID`                                                                                                                                | Set `CLOUDFLARE_ACCOUNT_ID`.                                                                                                                                                                                                                                     |
| ``the project's package name cannot be a name on a Cloudflare account; set `deploy.name` in …``                                                                                                      | Set `deploy.name`.                                                                                                                                                                                                                                               |
| `@stayingupwind/adapter is not installed in <dir>, and a deployment is built with it — install it`                                                                                                   | Add `@stayingupwind/adapter` as a dev dependency.                                                                                                                                                                                                                |
| `the @stayingupwind/adapter installed in <dir> cannot read a deploy configuration; install matching upwind packages`                                                                                 | Your adapter is older than your CLI. Use both from the same release or checkout.                                                                                                                                                                                 |
| `@stayingupwind/adapter <v> is installed in <dir>, and this is upwind <v> — install the same version of both`                                                                                        | Install the same version of `upwind` and `@stayingupwind/adapter`.                                                                                                                                                                                               |
| `the build finished, and .arkor/bundle.json is …, not <deployment>'s: the project's next.config has to name @stayingupwind/adapter…`                                                                 | Set `adapterPath` in `next.config` (see [Configuration](/docs/develop/configuration)).                                                                                                                                                                           |
| ``--prebuilt deploys what `upwind deploy --build-only` built, and nothing it built is here; build with it first — `upwind build` leaves a build for `upwind preview`, which a deploy does not take`` | Run `upwind deploy --build-only` first, or deploy without `--prebuilt`.                                                                                                                                                                                          |
| `` the bundle in <dir> is <deployment>, and the deploy build note names …; build it again with `upwind deploy --build-only` ``                                                                       | `.arkor/` was rebuilt by something else after `--build-only`. Build it again.                                                                                                                                                                                    |
| `the <name> Function was built without the runtime cache's host, so it would answer every cache read a miss…`                                                                                        | Deploy a build made by `upwind deploy` or `upwind deploy --build-only`, not `upwind build` or `next build`.                                                                                                                                                      |
| :badge[Next release]{tone="next"} `the build uses the Workflow SDK, and was built without the World a deployment runs it on, so no workflow would start; …`                                          | Deploy a build made by `upwind deploy` or `upwind deploy --build-only`, not `next build`. See [Workflow SDK](/docs/storage/workflow-sdk).                                                                                                                        |
| `deploy.secrets names X, which neither the environment nor an --env-file sets…`                                                                                                                      | Set `X` in the environment or an env file, or remove it from `deploy.secrets`.                                                                                                                                                                                   |
| `deploy.workersDev is false and deploy.hostnames names nothing, so nothing would reach the edge`                                                                                                     | Add a hostname, or turn `workersDev` back on.                                                                                                                                                                                                                    |
| `deploy.storage names X, which the host binds in every Function itself`                                                                                                                              | Rename the binding.                                                                                                                                                                                                                                              |
| `deploy.bindings names X, which the deployment binds in every Function itself; …`, `deploy.bindings and deploy.storage both name X; …`, `deploy.bindings names X, which is also a secret's name; …`  | Rename the binding in `deploy.bindings`.                                                                                                                                                                                                                         |
| `deploy.bindings.X refers to …, which the account does not hold; …`                                                                                                                                  | Create the resource on the account, or correct its id or name. A deploy does not make it. For an R2 bucket made in a jurisdiction, name the `jurisdiction` too.                                                                                                  |
| `deploy.bindings.X refers to …, which upwind deploy made for deploy.storage's Y and deletes with the project's storage; …`                                                                           | The store is the project's own. Keep it in `deploy.storage`, and take it out of `deploy.bindings`.                                                                                                                                                               |
| `deploy.storage's A and B would both be <name>; rename one`                                                                                                                                          | Two binding names turn into the same store name. Rename one.                                                                                                                                                                                                     |
| `the <name> Function is N bytes, over the 67108864 a Worker may be`                                                                                                                                  | The Function is too large for a Worker. See [Large apps](/docs/develop/large-apps).                                                                                                                                                                              |
| `keeping K deployments of F Functions each would take W Workers, over the 500…; lower deploy.keep`                                                                                                   | Lower `deploy.keep`.                                                                                                                                                                                                                                             |
| `the account has no workers.dev subdomain…`                                                                                                                                                          | Choose a `workers.dev` subdomain in the Workers settings of the dashboard.                                                                                                                                                                                       |
| `the project <name> was last deployed by the package <other>, and this is the package <this>, whose name comes to the same project name…`                                                            | Two packages come to one project name. Set `deploy.name` in this one: to a name of its own, or, where this is the same project and its package was renamed, to `<name>`.                                                                                         |
| `the Worker <worker> is already on the account, and was not made by upwind deploy for <name>…`                                                                                                       | A Worker of that name exists, and none of its versions was uploaded by a deploy. Give it another name or delete it, or choose another `deploy.name`. `rollback` and `destroy` stop at it too.                                                                    |
| `the bucket <name>-artifacts is already on the account, and was not made by upwind deploy for <name>…`                                                                                               | A bucket of that name exists and a deploy of this project did not mark it as its own. If a first deploy stopped while making it (the message says it holds no owner mark), the bucket is empty: delete it and run again. Otherwise choose another `deploy.name`. |
| `… was made by another run as this one went to make it…`                                                                                                                                             | Another deploy of the project is running. Let it finish, then run again.                                                                                                                                                                                         |
| `could not acquire the project lock upwind--<name>--deploy-lock…`                                                                                                                                    | See [Deployments and rollback](/docs/deploy/deployments).                                                                                                                                                                                                        |
| `<deployment> failed its checks, and nothing was switched: the edge serves version <id>, of <deployment> as before`                                                                                  | The new deployment answered a check with a 5xx, with a status its `expect` does not list, or not at all. The reasons are listed below the line. Fix the app, and deploy again.                                                                                   |
| `<deployment> was given the edge's traffic, and <host> did not answer as it in time; it may still be on its way`                                                                                     | Exit 3. Open `/__upwind/deployment` on the site in a minute, or run `upwind deploy --prebuilt`, which confirms it without deploying it again. On a first deployment, a new `workers.dev` name can take a while to resolve.                                       |
| `the edge's traffic is split (…); a deploy switches from one version that takes all of it`                                                                                                           | Someone split the edge's traffic in the dashboard. Give one version 100% and run again.                                                                                                                                                                          |
| `the edge's deployment changed while this run checked …; this run switched nothing and put nothing back — run it again`                                                                              | Someone else changed the edge during the run. Run again.                                                                                                                                                                                                         |
| `<METHOD> <path> did not reach Cloudflare: fetch failed` or `the deploy agent could not be reached for <METHOD> <path>`                                                                              | The connection broke off. For a `GET`, check the network. For an upload, use Node.js 24 (`npx -y -p node@24 -c "upwind deploy"`): Node.js 26 can repeat it every time. If the lock refuses that, [release it](/docs/deploy/deployments#one-command-at-a-time).   |
| `<host> could not be reached: …; trying again` or `the connection to <host> broke off after … MB: …; trying again`                                                                                   | Nothing to do while the deploy tries again, for at least two minutes. If it ends there, check the network it runs on, a VPN or proxy included, and run it again.                                                                                                 |
| `Cloudflare answered <METHOD> <path> with <status>: …`                                                                                                                                               | Cloudflare refused a request. A 403 usually means a permission is missing from the token. A read, or a write that is safe to repeat, answered 429 or 5xx was already tried up to 5 times.                                                                        |
| `warning: the files of <deployment>, the live deployment, are not carried over (…); its pages still open may lose them`                                                                              | The deploy went on; a page opened before it may need a reload. When the reason is a bundle's version, a newer Upwind made the live deployment: deploy with one version everywhere.                                                                               |
| `warning: the deployment is live, and older ones were not cleaned up: …; the next deploy tries again`                                                                                                | Nothing to do; the next deploy cleans up.                                                                                                                                                                                                                        |

## Related

::::cards
:::card{title="Preview a build" href="/docs/deploy/preview"}
Serve `.arkor/` locally the way a deployment serves it, and run the deploy's checks in CI.
:::

:::card{title="Deployments and rollback" href="/docs/deploy/deployments"}
List deployments, roll back, and delete everything a deploy made.
:::

:::card{title="Deploy from CI" href="/docs/deploy/ci"}
Build without credentials, deploy with them, from GitHub Actions.
:::

:::card{title="CLI reference" href="/docs/reference/cli"}
Every command and flag of `upwind`.
:::
::::
