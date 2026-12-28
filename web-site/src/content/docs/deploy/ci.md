---
title: Deploy from CI
description: Build an Upwind app in CI without credentials, keep `.arkor/` as an artifact, test it with `upwind preview --check`, and deploy, label and roll back from GitHub Actions.
sidebar: CI/CD
---

A CI pipeline for an Upwind app has the same shape whatever it deploys to: build `.arkor/` in a job that holds no credentials, test the build, and hand it to the job — or the host — that deploys it. This page shows each step for GitHub Actions, from a build-only workflow to a full `upwind deploy` pipeline with rollback.

## Before you begin

- **A GitHub repository** with an Upwind app and a committed lockfile.
- **Node.js 24.** The workflows use `node-version: 24`, and `upwind` needs 24.10 or later; add `check-latest: true` to `actions/setup-node` if a runner's cached 24.x could be older.
- **For deploying to Cloudflare:** an API token and account ID, as in [Deploy to Cloudflare](/docs/deploy/cloudflare#create-an-api-token), stored as GitHub Actions secrets.

## Build in CI

A build needs no account and no credentials. This workflow checks every push and every pull request, and deploys nothing:

```yaml title=".github/workflows/build.yaml"
name: Build

on:
  push:
  pull_request:

permissions:
  contents: read

jobs:
  build:
    runs-on: ubuntu-latest
    timeout-minutes: 30
    env:
      NEXT_TELEMETRY_DISABLED: '1'
    steps:
      - uses: actions/checkout@3d3c42e5aac5ba805825da76410c181273ba90b1 # v7.0.1
      - uses: pnpm/action-setup@73e46992e05b19abd31f2f3c20e0e7370d762115 # v6.1.1
        with:
          version: 12 # your pnpm major; leave out if package.json has "packageManager"
      - uses: actions/setup-node@949feb2413d6458794dcd2491c4babbbce0c15c1 # v7.1.0
        with:
          node-version: 24
          cache: pnpm
      - run: pnpm install --frozen-lockfile
      - uses: actions/cache@55cc8345863c7cc4c66a329aec7e433d2d1c52a9 # v6.1.0
        with:
          path: |
            .next/cache/turbopack
            .next/cache/upwind
            .next/cache/.tsbuildinfo
          key: next-${{ runner.os }}-${{ github.sha }}
          restore-keys: next-${{ runner.os }}-
      - run: pnpm build
```

- **Every action is pinned to a full commit SHA**, with its release in a trailing comment. A tag such as `v7` can be moved to other code by the action's publisher, or by anyone who compromises the publisher; a commit cannot. These are the commits Upwind's own workflows use. Let Dependabot (`package-ecosystem: github-actions`) or Renovate propose newer ones, and read what changed before you take one.
- **`cache: pnpm`** caches pnpm's store between runs. `pnpm/action-setup` must come before `actions/setup-node` for it to find pnpm.
- **`actions/cache`** brings back what the last build compiled, so this one compiles only what has changed, and saves what this one compiled. Save only in a job like this one, which is given no secrets and whose build is not deployed: a pull request, from a fork too, can read what a build of its base branch saved. Name these three paths, because the whole of `.next/cache` also holds old answers of `fetch`. See [Build performance](/docs/develop/build-performance#keep-it-between-ci-runs).
- **`NEXT_TELEMETRY_DISABLED`** turns off Next.js's telemetry only. `upwind` sends [anonymous usage data](/docs/reference/cli#upwind-telemetry) of its own, in CI too. Set `UPWIND_TELEMETRY_DISABLED: '1'` beside it to turn that off.

With npm, Yarn or Bun, drop `pnpm/action-setup`, set `cache` to `npm` or `yarn` (or use `oven-sh/setup-bun`, pinned to a commit in the same way, for Bun), and replace the install and build commands with `npm ci && npm run build`, `yarn install --immutable && yarn build`, or `bun install --frozen-lockfile && bun run build`.

## Test the build with `upwind preview --check`

`upwind preview --check` serves `.arkor/` under Miniflare on a free port, asks every prerendered route, file and app Function of the build and each of `deploy.checks`, and exits 1 if anything answers as a deployment would not. Add it after the build:

```yaml title=".github/workflows/build.yaml (step)"
- run: pnpm exec upwind preview --check
  env:
    AUTH_SECRET: ci-preview-only
```

A preview reads `deploy.secrets` as a deploy does and stops if one is not set, so give each name a stand-in value for the check. Do not use production secrets in a job that runs for pull requests. See [Preview a build](/docs/deploy/preview#check-a-build).

## Deploy to Cloudflare from GitHub Actions

### Store the credentials

In the repository's **Settings → Secrets and variables → Actions**, add:

| Secret                        | Value                                                                                                       |
| ----------------------------- | ----------------------------------------------------------------------------------------------------------- |
| `CLOUDFLARE_API_TOKEN`        | The API token, with the permissions in [Deploy to Cloudflare](/docs/deploy/cloudflare#create-an-api-token). |
| `CLOUDFLARE_ACCOUNT_ID`       | Your account ID. Needed when the token reaches more than one account; harmless otherwise.                   |
| Each name in `deploy.secrets` | The production value, such as `AUTH_SECRET` or `CRON_SECRET`.                                               |

Better still, add them to a GitHub **environment** (for example `production`) with protection rules — required reviewers, allowed branches — and name it only in the job that deploys.

### Build without credentials, deploy with them

The safe shape is two jobs. The **build** job runs your code — `next build`, your config, every dependency's scripts — and holds no secret. The **deploy** job holds the token and builds nothing: it installs without install scripts, reads your Upwind config only after the token is out of its environment, and deploys exactly what the build job made.

So your app's code never runs where the token is. The one file of yours the deploy job evaluates is `upwind.config.ts`, with what it imports, and it can read that job's secrets: keep it small, or use `upwind.jsonc`, which runs no code.

```yaml title=".github/workflows/deploy.yaml"
name: Deploy

on:
  push:
    branches: [main]

permissions: {}

# One deploy of the project at a time, and never cancelled part way: a deploy holds a
# project lock on the account, and a cancelled run can leave it behind.
concurrency:
  group: deploy-cloudflare
  cancel-in-progress: false

jobs:
  build:
    runs-on: ubuntu-latest
    timeout-minutes: 30
    permissions:
      contents: read
    env:
      NEXT_TELEMETRY_DISABLED: '1'
    steps:
      - uses: actions/checkout@3d3c42e5aac5ba805825da76410c181273ba90b1 # v7.0.1
      - uses: pnpm/action-setup@73e46992e05b19abd31f2f3c20e0e7370d762115 # v6.1.1
        with:
          version: 12
      - uses: actions/setup-node@949feb2413d6458794dcd2491c4babbbce0c15c1 # v7.1.0
        with:
          node-version: 24
          cache: pnpm
      - run: pnpm install --frozen-lockfile
      - run: pnpm exec upwind deploy --build-only
      - run: pnpm exec upwind preview --check
        env:
          AUTH_SECRET: ci-preview-only
      - uses: actions/upload-artifact@cf430e030ddbb5b0abf93d22962f4752f3646cd9 # v7.0.2
        with:
          name: arkor
          path: .arkor
          include-hidden-files: true
          if-no-files-found: error
          retention-days: 1

  deploy:
    needs: build
    runs-on: ubuntu-latest
    timeout-minutes: 30
    environment: production
    permissions:
      contents: read
    steps:
      - uses: actions/checkout@3d3c42e5aac5ba805825da76410c181273ba90b1 # v7.0.1
      - uses: pnpm/action-setup@73e46992e05b19abd31f2f3c20e0e7370d762115 # v6.1.1
        with:
          version: 12
      - uses: actions/setup-node@949feb2413d6458794dcd2491c4babbbce0c15c1 # v7.1.0
        with:
          node-version: 24
          cache: pnpm
      # No install scripts: no dependency's code runs where the token is.
      - run: pnpm install --frozen-lockfile --ignore-scripts
      - uses: actions/download-artifact@9000827ccba6bdab643e8b6fd33ac0654aef8333 # v8.0.2
        with:
          name: arkor
          path: .arkor
      - run: pnpm exec upwind deploy --prebuilt --message "main ${GITHUB_SHA::12}"
        env:
          CLOUDFLARE_API_TOKEN: ${{ secrets.CLOUDFLARE_API_TOKEN }}
          CLOUDFLARE_ACCOUNT_ID: ${{ secrets.CLOUDFLARE_ACCOUNT_ID }}
          AUTH_SECRET: ${{ secrets.AUTH_SECRET }}
```

Why each piece is there:

- **`upwind deploy --build-only`**, not `upwind build`. A deploy's build chooses the deployment's id first, bundles the runtime cache's host into every Function, publishes no development storage while pages prerender, and writes `.arkor/upwind-deploy.json`. `--prebuilt` refuses anything else: ``--prebuilt deploys what `upwind deploy --build-only` built, and nothing it built is here; build with it first — `upwind build` leaves a build for `upwind preview`, which a deploy does not take``.
- **This build saves no cache**, because it is deployed: what it keeps can hold the keys it made for Draft Mode and Server Actions. To compile only what has changed, restore what the [check above](#build-in-ci) saved. Put `actions/cache/restore` before the build, with the same `path`, `key` and `restore-keys`. See [Build performance](/docs/develop/build-performance#who-may-read-and-write-it).
- **`include-hidden-files: true`** is needed because `.arkor` starts with a dot, and `actions/upload-artifact` leaves hidden files out by default. A bundle with missing blobs cannot be served.
- **The deploy job still installs.** `--prebuilt` reads your `upwind.config.ts` through the project's own `@stayingupwind/adapter`, so it needs the checkout and `node_modules`; it does not build. `--ignore-scripts` stops install scripts, not the config: that runs in this job, as above.
- **Secrets go to the deploy step only.** `deploy.secrets` names are read from the environment of the deploy, and uploaded with the deployment's Functions. Set each one in that step's `env`. The plan prints their names, never their values.
- **`--message`** labels the deployment; `upwind deployments` shows it. It is at most 200 characters. Passing the commit through `GITHUB_SHA` rather than interpolating a commit message into the script keeps untrusted text out of the shell.
- **Pinned actions matter most in the deploy job.** An action runs on the same runner as the steps after it, and can leave code behind for them through `$GITHUB_ENV` or `$GITHUB_PATH`. A step-scoped `env`, `contents: read` and `--ignore-scripts` do not undo that, so an action whose tag was moved to hostile code could reach the token in the deploy step. A commit SHA is what keeps the code those actions run the code you reviewed.
- **`concurrency` with `cancel-in-progress: false`.** Only one deploy, rollback or destroy of a project runs at a time; a second is refused while the project lock exists. A run cancelled or killed part way can leave the lock, which you then remove by hand — see [Deployments and rollback](/docs/deploy/deployments#one-command-at-a-time).

### A single job

If you accept running the build next to the token, one job is shorter:

```yaml title=".github/workflows/deploy.yaml (single job)"
- run: pnpm install --frozen-lockfile
- run: pnpm exec upwind deploy --message "main ${GITHUB_SHA::12}"
  env:
    CLOUDFLARE_API_TOKEN: ${{ secrets.CLOUDFLARE_API_TOKEN }}
    CLOUDFLARE_ACCOUNT_ID: ${{ secrets.CLOUDFLARE_ACCOUNT_ID }}
    AUTH_SECRET: ${{ secrets.AUTH_SECRET }}
```

`upwind deploy` removes the Cloudflare credentials from its environment before your config and your build run. For a build on a machine that never has the token, use the two jobs above.

### Exit codes in CI

| Exit code | Meaning                                                                                                                                                              | What the job does                                                                  |
| --------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------- |
| `0`       | Live and answering as the new deployment.                                                                                                                            | Passes.                                                                            |
| `1`       | Refused before the account changed, failed its checks (the old deployment stays live), or Cron Triggers not set. A failed build ends with its own exit code instead. | Fails. Read the log: every reason is printed.                                      |
| `3`       | Given the traffic, not confirmed in time.                                                                                                                            | Fails. The deployment may still be on its way; check `<site>/__upwind/deployment`. |

To treat `3` as success, run `pnpm exec upwind deploy --prebuilt || [ $? -eq 3 ]`.

To read the result in a later step, add `--json`: the run prints one JSON object on stdout, and everything else on stderr. See [the CLI reference](/docs/reference/cli#upwind-deploy) for its fields.

### Dry runs on pull requests

`upwind deploy --dry-run` builds, checks the build against the deploy's rules, and — with a token — reads the account, changing nothing and taking no lock. Without a token it still checks the build, which catches most problems (a missing secret, a Function too large, storage named as a reserved binding):

```yaml title=".github/workflows/build.yaml (step)"
- run: pnpm exec upwind deploy --dry-run
  env:
    AUTH_SECRET: ci-dry-run-only
```

Do not give pull-request workflows the token: a pull request from a fork must never see it.

A build with [Durable Objects of its own](/docs/storage/durable-objects#where-they-run) passes a dry run, which only previews them, and a deploy still refuses it. If the job must fail on a build that cannot be deployed, run the dry run with `--json`, and fail when `plan.ownedDurableObjects.deploySupported` is `false`.

:::prompt{title="Add a Cloudflare deploy workflow to this repository" description="Paste into a coding agent in your repository."}
Add a GitHub Actions workflow that deploys this Upwind app to Cloudflare on every push to the default branch, building without credentials and deploying with them.

1. Find the project's package manager from its lockfile, its pnpm major version (if pnpm) and whether package.json has a `packageManager` field. Find the default branch name. Read the Upwind config (`upwind.config.ts`, `upwind.jsonc` or `upwind.json`) for `deploy.secrets`.
2. Create `.github/workflows/deploy.yaml` with two jobs, as on this page:
   - `build` (permissions `contents: read`, no secrets): actions/checkout, pnpm/action-setup (with `version` unless `packageManager` is set; skip for other package managers), actions/setup-node with `node-version: 24` and the package manager's `cache`, a frozen-lockfile install, `upwind deploy --build-only`, `upwind preview --check` with a stand-in value in `env` for each `deploy.secrets` name, and actions/upload-artifact of `.arkor` with `include-hidden-files: true`, `if-no-files-found: error`, `retention-days: 1`.
   - `deploy` (`needs: build`, `environment: production`, permissions `contents: read`): the same setup, an install with install scripts disabled (`--ignore-scripts`), actions/download-artifact into `.arkor`, then `upwind deploy --prebuilt --message "<branch> ${GITHUB_SHA::12}"` with `CLOUDFLARE_API_TOKEN`, `CLOUDFLARE_ACCOUNT_ID` and each `deploy.secrets` name from `${{ secrets.NAME }}` in that step's `env` only.
   - Top level: `on: push` to the default branch, `permissions: {}`, and `concurrency: { group: deploy-cloudflare, cancel-in-progress: false }`.
   - Pin every action to a full 40-character commit SHA with its release in a trailing comment, never a tag such as `@v7`. Use these commits: `actions/checkout@3d3c42e5aac5ba805825da76410c181273ba90b1 # v7.0.1`, `pnpm/action-setup@73e46992e05b19abd31f2f3c20e0e7370d762115 # v6.1.1`, `actions/setup-node@949feb2413d6458794dcd2491c4babbbce0c15c1 # v7.1.0`, `actions/upload-artifact@cf430e030ddbb5b0abf93d22962f4752f3646cd9 # v7.0.2`, `actions/download-artifact@9000827ccba6bdab643e8b6fd33ac0654aef8333 # v8.0.2`. For any other action, look up the commit its release tag points to and pin that.
3. Do not commit any secret value. List for me every secret I must add in the repository's or the `production` environment's settings.
4. Check that the YAML is valid, and that the build job's commands succeed locally: `upwind deploy --build-only`, then `upwind preview --check` with the same stand-in values.

Do not change application code, next.config or the Upwind config. Report the file you created and the list of secrets.
:::

## Roll back from CI

A manual workflow gives the team a rollback button. `upwind rollback` builds nothing, but it reads your Upwind config through the project's adapter, so it needs the checkout and an install:

```yaml title=".github/workflows/rollback.yaml"
name: Roll back

on:
  workflow_dispatch:
    inputs:
      to:
        description: Deployment to go back to (dpl_…); empty for the one before
        required: false

permissions: {}

concurrency:
  group: deploy-cloudflare
  cancel-in-progress: false

jobs:
  rollback:
    runs-on: ubuntu-latest
    timeout-minutes: 20
    environment: production
    permissions:
      contents: read
    steps:
      - uses: actions/checkout@3d3c42e5aac5ba805825da76410c181273ba90b1 # v7.0.1
      - uses: pnpm/action-setup@73e46992e05b19abd31f2f3c20e0e7370d762115 # v6.1.1
        with:
          version: 12
      - uses: actions/setup-node@949feb2413d6458794dcd2491c4babbbce0c15c1 # v7.1.0
        with:
          node-version: 24
          cache: pnpm
      - run: pnpm install --frozen-lockfile --ignore-scripts
      - run: pnpm exec upwind deployments
        env:
          CLOUDFLARE_API_TOKEN: ${{ secrets.CLOUDFLARE_API_TOKEN }}
          CLOUDFLARE_ACCOUNT_ID: ${{ secrets.CLOUDFLARE_ACCOUNT_ID }}
      - run: pnpm exec upwind rollback ${TO:+--to "$TO"}
        env:
          TO: ${{ inputs.to }}
          CLOUDFLARE_API_TOKEN: ${{ secrets.CLOUDFLARE_API_TOKEN }}
          CLOUDFLARE_ACCOUNT_ID: ${{ secrets.CLOUDFLARE_ACCOUNT_ID }}
          CRON_SECRET: ${{ secrets.CRON_SECRET }}
```

- **The same concurrency group** as the deploy workflow, so a rollback and a deploy never run at once.
- **The input goes through `env`**, not straight into the script, so whatever is typed into it stays a value. `upwind rollback` refuses anything but a deployment id.
- **`CRON_SECRET`** is read as a deploy reads it, when `deploy.secrets` names it. Leave it out if the project has no cron jobs.
- **Run it on the branch you deploy from.** The rollback reads the current Upwind config: `hostnames`, `workersDev`, `checks` and the rest come from the commit the workflow runs on.

## Deploy to another host

For a host that takes `.arkor/` — not `upwind deploy` — let the host build the repository itself, or build in CI and hand the directory over. See [Other hosts](/docs/deploy/other-hosts).

To build in CI, add a second workflow like the one of [Build in CI](#build-in-ci), which runs only on the branch you deploy and has these steps after the install:

```yaml title=".github/workflows/deploy.yaml (steps, after the install)"
# Restores what the check saved, and saves nothing itself: this build is deployed.
- uses: actions/cache/restore@55cc8345863c7cc4c66a329aec7e433d2d1c52a9 # v6.1.0
  with:
    path: |
      .next/cache/turbopack
      .next/cache/upwind
      .next/cache/.tsbuildinfo
    key: next-${{ runner.os }}-${{ github.sha }}
    restore-keys: next-${{ runner.os }}-
- run: pnpm build
- uses: actions/upload-artifact@cf430e030ddbb5b0abf93d22962f4752f3646cd9 # v7.0.2
  with:
    name: arkor
    path: .arkor
    include-hidden-files: true
    if-no-files-found: error
    retention-days: 7
```

Then add the host's own upload step, or have a later job or another system deploy the artifact.

- **Build with your `build` script** (`upwind build`). `upwind deploy --build-only` exists to feed `upwind deploy --prebuilt`.
- **`.next/` and `node_modules/` are not needed** by a host: `.arkor/` holds the bundled Functions and every file they serve.

## Troubleshooting

| Problem                                                                                       | What to do                                                                                                                                                         |
| --------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| ``--prebuilt deploys what `upwind deploy --build-only` built, and nothing it built is here…`` | The artifact is missing `.arkor/upwind-deploy.json`, or the build job ran `upwind build`. Build with `--build-only`, and upload with `include-hidden-files: true`. |
| `the bundle in <dir> is <deployment>, and the deploy build note names …`                      | Something rebuilt `.arkor/` between the build and the deploy. Deploy the artifact as it was downloaded.                                                            |
| `@stayingupwind/adapter is not installed in <dir>…` in the deploy job                         | The deploy job did not install the project's dependencies. Install them, without scripts.                                                                          |
| `deploy.secrets names X, which neither the environment nor an --env-file sets…`               | Add `X` to the step's `env` from the repository's or environment's secrets.                                                                                        |
| `could not acquire the project lock … same-name recreation is blocked until …`                | Retry after the time shown. There is no bucket to delete for this error.                                                                                           |
| `could not acquire the project lock …` (other cases)                                          | Wait for any active command to finish, then retry. Follow [the recovery steps](/docs/deploy/deployments#one-command-at-a-time) only if the lock remains.           |
| `pnpm/action-setup` fails asking for a version                                                | Give it `version`, or add a `packageManager` field to package.json.                                                                                                |
| `upwind preview --check` fails only in CI                                                     | Read the failing paths it printed. A route that needs a real secret, or an external service, may need a stand-in value for the check.                              |

## Related

::::cards
:::card{title="Deploy to Cloudflare" href="/docs/deploy/cloudflare"}
Every setting and flag of `upwind deploy`.
:::

:::card{title="Build performance" href="/docs/develop/build-performance"}
What the cache step keeps, what it leaves out, and why.
:::

:::card{title="Preview a build" href="/docs/deploy/preview"}
What `upwind preview --check` asks, and what it prints.
:::

:::card{title="Deployments and rollback" href="/docs/deploy/deployments"}
List, roll back, and destroy.
:::

:::card{title="Other hosts" href="/docs/deploy/other-hosts"}
Take `.arkor/` to a host that serves it.
:::
::::
