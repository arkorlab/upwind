---
title: Deployments and rollback
description: List what `upwind deploy` made with `upwind deployments`, give the traffic back to an older deployment with `upwind rollback`, choose how many are kept, and delete everything with `upwind destroy`.
sidebar: Deployments and rollback
---

**`upwind rollback` puts an earlier deployment back without building it again.** Every `upwind deploy` makes a new **deployment**: a version of the project's edge Worker, with Functions of its own. The older ones stay on your Cloudflare account, ready to take the traffic again, until a later deploy cleans them up. This page covers the three commands that manage them — `upwind deployments`, `upwind rollback` and `upwind destroy` — and the `keep` setting that decides how far back you can go.

:badge[Next release]{tone="next"} A site made with `upwind deploy --static-assets` has no deployments in this sense: only `upwind destroy` covers it. Its versions are in the Cloudflare dashboard. See [Roll back or remove a static site](/docs/deploy/cloudflare#roll-back-or-remove-a-static-site).

## Before you begin

- **A project deployed with `upwind deploy`.** These commands find everything by the project's name on the account, so run them in the project directory (or pass it), with the same `deploy.name`. `rollback` and `destroy` refuse a project that another package deployed last, unless `deploy.name` says it is the one you mean ([The project name](/docs/reference/configuration#the-project-name)).
- **The same API token** as for a deploy, in `CLOUDFLARE_API_TOKEN`, and `CLOUDFLARE_ACCOUNT_ID` when the token reaches more than one account. See [Create an API token](/docs/deploy/cloudflare#create-an-api-token). On your own machine, a [`cf` or Wrangler login](/docs/deploy/cloudflare#use-a-cf-or-wrangler-login) does instead.
- **The project's dependencies installed.** Each command reads your Upwind config through the project's `@stayingupwind/adapter`, which must be the CLI's version.

## List deployments

::pm{type="exec" cmd="upwind deployments"}

```console nocopy
upwind: shop, 4 deployments on shop-edge
  dpl_9vRk2LmQ7xTn4WcJ8bYhP  live          version 1f0e7c2a… (#14)  Fix checkout (3c9a1e2)
  dpl_4fJq8ZrT2mKx9WbN3cYhV  kept          version 7a2b91d4… (#13)  upwind deploy dpl_4fJq8ZrT2mKx9WbN3cYhV
  dpl_7HsWq3NxK2pLm9RtV4zYc  kept          version 03dd5e88… (#12)  upwind deploy dpl_7HsWq3NxK2pLm9RtV4zYc
  dpl_2BnTy6GvX8kQs5MhR3wJd  cleaned up    version c41e0b97… (#9)  upwind deploy dpl_2BnTy6GvX8kQs5MhR3wJd
```

Each line is a deployment, its status, the edge version that serves it (with Cloudflare's version number), and the message it was deployed with (`--message`, or `upwind deploy <deployment>` by default; a rollback's version is noted `upwind rollback to <deployment>`). Deployments are listed by when they were **first** deployed, newest first: a deployment you rolled back to does not move up.

| Status         | Meaning                                                                                                                                                                                                    |
| -------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `live`         | The edge gives it all the traffic.                                                                                                                                                                         |
| `live N%`      | The edge gives it N% of the traffic. Only a split someone made by hand looks like this; a deploy refuses to run while the traffic is split.                                                                |
| `waiting`      | Held at 0% of the traffic beside the live one, while a deploy or rollback checks it.                                                                                                                       |
| `kept`         | Its edge version and all its Functions are still there, so a rollback can try it.                                                                                                                          |
| `cleaned up`   | Its Functions are gone. It cannot be rolled back to; deploy its build again instead.                                                                                                                       |
| `runs left`    | :badge[Next release]{tone="next"} Its Functions are gone but for the one its [workflows](/docs/storage/workflow-sdk) run on, kept until the runs that began on it have ended. It cannot be rolled back to. |
| `key reset`    | Deployed before `--reset-cache-key` gave the runtime cache a new key. Its Functions hold a token the cache no longer takes, so it cannot be rolled back to.                                                |
| `unreadable`   | A newer Upwind made it, in a form this one cannot read. A deploy leaves it alone; roll back to it with that version.                                                                                       |
| `out of reach` | Its edge version is older than the newest 100 that Cloudflare lets a deployment of a Worker choose from.                                                                                                   |

`upwind deployments` reads the Workers API and **changes nothing**. It takes no lock, so it runs even while a deploy does. It does not read the bucket or the runtime cache, so a deployment it lists as `kept` can still be refused by a rollback — for a bundle the bucket no longer keeps, or a cache scope a stopped cleanup retired. The rollback then says why.

A project with no deployments prints `upwind: shop has no deployments on the account` and exits 0.

For a script, `upwind deployments --json` prints one JSON object on stdout, with `project` and a `deployments` array: `deploymentId`, `status`, `versionId`, `number` and `message` for each.

## How many deployments are kept

After a new deployment goes live, the deploy keeps:

- every deployment the edge's traffic is with,
- the deployment it just made,
- and the newest `deploy.keep` others that a rollback could still go back to, in the order a rollback would try them: those the edge served most recently first, then the newest deployed.

Every other deployment first loses its scope of the runtime cache, then its Functions. The run prints `kept …` and `deleted the Functions of …`. Functions that no edge version names — left by a deploy that stopped after uploading them — are deleted once they are an hour old (`deleted …, which no deployment named`), so a run still in progress keeps its own.

A deployment that this version of Upwind cannot read, because a newer one made it, is left as it is whatever `keep` says, and the run prints `left <deployment> alone: …`. The version that made it cleans it up.

:badge[Next release]{tone="next"} A deployment whose [workflow runs](/docs/storage/workflow-sdk#when-you-deploy-again) have not all ended keeps the Function they run on, whatever `keep` says. Every deploy asks again, and deletes it once they have.

| Setting                            | Values | Default       | What it does                                                         |
| ---------------------------------- | ------ | ------------- | -------------------------------------------------------------------- |
| `deploy.keep` in the Upwind config | 0–50   | `5`           | How many deployments before the live one stay ready to roll back to. |
| `upwind deploy --keep <n>`         | 0–50   | `deploy.keep` | The same, for one run.                                               |

```ts title="upwind.config.ts"
export default {
  deploy: {
    name: 'shop',
    keep: 10,
  },
};
```

What limits `keep`:

- **Workers.** A project holds up to `functions × (keep + 2) + 5` Workers (:badge[Next release]{tone="next"} `+ 7` with the [Workflow SDK](/docs/storage/workflow-sdk)), and an account at most 500. [An app split into several Functions](/docs/develop/large-apps) multiplies quickly: with the default `keep` of 5, one of 8 Functions holds up to 61. A deploy refuses a `keep` the account cannot hold.
- **Cloudflare's 100 versions.** Cloudflare keeps the newest 100 versions of the edge for a deployment to choose from. Nothing older can be rolled back to, whatever `keep` says.
- **Files are never deleted.** Every deployment's files stay in the `<name>-artifacts` bucket, because what one deployment's pages ask for may be another's too. The bucket grows with every deploy; it is deleted only by `upwind destroy`.

`keep: 0` keeps no older deployment: you can still roll back to one only while it has not been cleaned up.

Cleanup is best effort. If it fails, the deployment is still live, the run warns `the deployment is live, and older ones were not cleaned up: …; the next deploy tries again`, and exits 0.

## Roll back

`upwind rollback` gives the edge's traffic back to an older deployment.

::pm{type="exec" cmd="upwind rollback"}

```console nocopy
upwind: checking shop-edge version 9b7c…, of dpl_4fJq8ZrT2mKx9WbN3cYhV
upwind: dpl_4fJq8ZrT2mKx9WbN3cYhV is live at https://shop-edge.example.workers.dev/
```

### Which deployment it goes back to

- **Without `--to`**, it goes back to a deployment first deployed **before** the live one — among those, the one the edge served most recently first. Run it again and it goes further back: a deployment you rolled back to is no newer for it.
- **With `--to <deployment>`**, it goes back to that one: `dpl_` and 21 more characters, as `upwind deployments` lists it.

::pm{type="exec" cmd="upwind rollback --to dpl_7HsWq3NxK2pLm9RtV4zYc"}

A deployment that cannot be rolled back to is **passed over** when you did not name it, and **refused** when you did. It cannot be rolled back to when:

- its edge version is older than the 100 Cloudflare keeps, or holds no pointer that this version of Upwind can read;
- its Functions are no longer on the account (`cleaned up`);
- it was deployed before `--reset-cache-key` (`key reset`);
- the bucket keeps no bundle of it, or one this version of Upwind cannot read;
- its cache scope was retired by a cleanup that stopped before deleting its Functions;
- its build declares route gates, which a rollback binds none of;
- :badge[Next release]{tone="next"} its workflows run on a Worker that is no longer on the account.

The first three are read from the account, and a deployment they rule out is passed over without a word. The rest are found only when the rollback tries to publish the deployment again; one passed over for them is named, with `warning: <why>; trying the deployment before it`.

When no candidate is left, the rollback fails with `no deployment before the live one can be rolled back to` — followed by `; each one tried was passed over:` and the reasons, when it tried to publish any. Deploy the build you want again instead.

### What a rollback changes, and what it does not

A rollback builds nothing and uploads no Function. It publishes the older deployment's bundle again (kept in the bucket) against the live one, uploads **one new version of the edge** for it, and then checks and switches exactly as a deploy does: the version takes no traffic until it answers as itself and passes `deploy.checks`; if it does not, the live deployment stays live.

|                        | After a rollback                                                                                                                                                                                            |
| ---------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **The edge's traffic** | Goes to the older deployment.                                                                                                                                                                               |
| **Functions**          | The older deployment's own, as they were deployed — with **the secrets and storage bindings they were deployed with**. A secret you changed since is not in them.                                           |
| **Your Upwind config** | Read as it is **now**: `hostnames`, `workersDev`, `checks`, `images` and `cspNonce` come from the current file, not from the deployment.                                                                    |
| **Storage data**       | Unchanged. A rollback never rolls data back; a schema change the newer deployment made stays.                                                                                                               |
| **Files**              | The live deployment's files stay served beside the older one's, so pages still open in a browser keep working. If the bucket no longer holds some of them, the rollback warns and goes on.                  |
| **Cron jobs**          | The Cron Triggers are set to the older deployment's jobs.                                                                                                                                                   |
| **`CRON_SECRET`**      | Read as a deploy reads it — from the environment when `deploy.secrets` names it, and from each `--env-file`. When neither sets it, the edge keeps the one its newest version holds, and the rollback warns. |
| **Cleanup**            | None. A rollback deletes nothing.                                                                                                                                                                           |
| **Workflow runs**      | :badge[Next release]{tone="next"} New runs start on the older deployment. The ones that began on the newer one finish there.                                                                                |

A deployment rolled back to past a change of `CRON_SECRET` checks its cron requests against the value it was deployed with, while the edge sends the current one, so its routes refuse the jobs until you deploy again. Pass the old value to the rollback, or deploy again.

### Flags

`upwind rollback [directory] [--to <deployment>] [--env-file <file>]...`

| Flag                | Default        | What it does                                                                                                                                         |
| ------------------- | -------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------- |
| `--to <deployment>` | the one before | The deployment to go back to. Refused unless it is `dpl_` and 21 more characters: `--to takes a deployment's id, dpl_ and 21 more, and was given …`. |
| `--env-file <file>` | none           | Where `CRON_SECRET` is read from, beside the environment. May repeat. Nothing else in the file is used.                                              |
| `-h`, `--help`      |                | Print the help of `upwind rollback`. `--help-all` adds the flags this one leaves out.                                                                |
| `-v`, `--version`   |                | Print Upwind's version.                                                                                                                              |

Exit codes are a deploy's: `0` live, `1` refused or failed its checks (`failed its checks, and nothing was switched`), `3` switched but not confirmed in time. If the Cron Triggers could not be set, the deployment is still live and the rollback exits 1.

:::prompt{title="Roll back the deployed app" description="Paste into a coding agent in your project, with CLOUDFLARE_API_TOKEN set in its environment."}
Roll this app's Cloudflare deployment back to the previous one with `upwind rollback`.

1. Confirm `CLOUDFLARE_API_TOKEN` is set without printing it. If it is not, stop and ask me.
2. Run `upwind deployments` with this project's package manager (`pnpm exec`, `npx`, `yarn` or `bunx`) and show me the list.
3. If I named a deployment, run `upwind rollback --to <that dpl_ id>`. Otherwise run `upwind rollback`. If the project has cron jobs and `CRON_SECRET` is not in the environment, ask me whether to pass `--env-file <file>` that holds it.
4. Exit 0 means the older deployment is live. Exit 3 means it took the traffic but did not answer in time: fetch `<site>/__upwind/deployment` after a minute and check its `deploymentId`. Exit 1 usually means nothing was switched, but not if only the Cron Triggers could not be set: report every reason printed.
5. Run `upwind deployments` again and confirm which deployment is `live`.

Do not run `upwind deploy` or `upwind destroy`, and do not change any file. Report the deployment that is live now and any warning printed.
:::

## One command at a time

`upwind deploy`, `upwind rollback` and `upwind destroy` each take the **project lock** before they read the account, and hold it through provisioning, activation and cleanup. Another of these commands, from any machine, is refused while the lock exists. Dry runs and `upwind deployments` take no lock.

The lock is an empty, private R2 bucket named `upwind--<name>--deploy-lock`, created once at the start of a command and deleted at its end, with your API token. No Worker or visitor ever touches it. It uses one bucket slot while held and two more management API requests per command, against [R2's limits](https://developers.cloudflare.com/r2/platform/limits/). Every machine that deploys the project must use an Upwind with this lock; an older one does not honour it.

There is **no expiry and no automatic takeover**. A command that crashed, lost the answer to the lock's creation, or failed to release it leaves the bucket, and every later command is refused:

```text nocopy
upwind: could not acquire the project lock upwind--shop--deploy-lock: …. Another command may hold it, or an interrupted command may have left it; after confirming every deploy, rollback and destroy of this project has stopped and any uncertain provider-side mutation has settled, delete the empty R2 bucket upwind--shop--deploy-lock by hand before running one again; never delete it while a command may still be running
```

A request whose outcome is unknown (a timeout on a write, for example) also keeps the lock, stops further writes, and is not retried, because it may still complete after the command stopped waiting. The one write still made takes the deploy agent's key away — or, in a `destroy`, deletes the agent — so that the key of a command that failed does not go on working. The command prints `retained the project lock …` with the requests in doubt.

**What a broken connection cuts off is sent again**, as when a laptop changes networks, on a new connection and for at least two minutes. Cloudflare carries out no request it did not receive in full, so such a request never keeps the lock. The new deployment's files and Functions are also sent again when their answer is lost, because sending them twice changes nothing. On a slow connection, an upload has an hour, and the deploy says how far it is every 30 seconds. One that stops moving is sent again.

:::caution[Releasing a stuck lock]
1. Stop every deploy, rollback and destroy of the project on every machine, including CI jobs that may resume or retry.
2. If the message named an uncertain write, wait until you are sure it has settled. A read that shows nothing is not proof that it finished.
3. Check that the bucket `upwind--<name>--deploy-lock` is empty, and delete it in the R2 section of the Cloudflare dashboard.

Never delete it while a command may still be running: two commands at once can leave the project's edge and stores inconsistent.
:::

## Destroy a project

`upwind destroy` deletes everything `upwind deploy` made for the project.

:::danger
`upwind destroy --yes` deletes the site, every deployment and every file they serve. :badge[Next release]{tone="next"} It deletes every run of the project's [workflows](/docs/storage/workflow-sdk) too, finished or not. It cannot be undone. Your application's storage is kept unless you also pass `--include-storage`, which deletes it **with its data**.
:::

::pm{type="exec" cmd="upwind destroy --yes"}

```console nocopy
upwind: emptied shop-artifacts of 1824 objects
upwind: destroyed shop
upwind: the application's storage is left as it is, and shop-artifacts with the record of it (--include-storage deletes them):
  d1:DB (3f6c…)
```

Each store left is listed by its kind and binding name, with its ID on the account. With `--include-storage`, each store deleted is printed instead, as `deleted d1:DB`.

Without `--yes` it does nothing, and says what it would delete: `destroy deletes the project's site, every deployment of it and every file they serve; run it with --yes`. :badge[Next release]{tone="next"} The runs of its workflows are named there too.

In order, it deletes the edge first (so nothing is served half-deleted), the Functions, the Workers its workflows run on, with every run in them (:badge[Next release]{tone="next"} `<name>-workflow`, `<name>-workflow-dispatch`), the cache Workers (`<name>-cache-read`, `<name>-prefetch`, `<name>-cache` with its Durable Objects), every object in `<name>-artifacts` (through the deploy agent), the agent, and the edge's and cache's KV namespaces. Then:

|                                                      | Without `--include-storage`                                                             | With `--include-storage`                                                                                                    |
| ---------------------------------------------------- | --------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------- |
| D1 databases and KV namespaces from `deploy.storage` | Kept, with their data                                                                   | Deleted, with their data                                                                                                    |
| R2 buckets from `deploy.storage`                     | Kept                                                                                    | Deleted if empty; one that still holds objects is kept and listed `which still holds objects: empty it, and run this again` |
| `<name>-artifacts`                                   | Kept, empty, with the record of the storage left; deleted when there is no such storage | Deleted, unless storage was left                                                                                            |

The resources `deploy.bindings` names are never deleted, with or without `--include-storage`. `destroy` refuses to touch what Upwind did not make: `<name>-artifacts was not made by upwind deploy for <name>, so nothing of it is destroyed`, or, with Workers named for the project but no bucket, `the account has Workers named for <name> and no <name>-artifacts saying they are its; delete them by hand if they are`. It also deletes nothing where a Worker under one of the project's names has no version a deploy uploaded: `nothing is destroyed: the Worker <worker> is already on the account, and was not made by upwind deploy for <name>…`. Give that Worker another name or delete it, and run `destroy` again.

:badge[Next release]{tone="next"} The static site `upwind deploy --static-assets` made, the Worker `<name>-static`, is deleted first (`deleted shop-static, the static site`), also when the project has nothing else. A Worker of that name that Upwind did not make is left: `left shop-static as it is: it does not carry the tag upwind-static-assets, …`. If the token cannot use R2, only the static site is deleted. When the account also has Workers with the project's other names, they are left, the command prints `left …: only <name>-artifacts, in R2, says whether a deploy of <name> made them, …` and exits `1`. With `--include-storage` it exits `1` as well, because the record of the application's storage is in R2: `deleted none of the application's storage: only <name>-artifacts, in R2, says what …`.

A destroy stopped part way can be run again; it finds what is left. It takes the project lock like a deploy.

| Flag                | What it does                                                   |
| ------------------- | -------------------------------------------------------------- |
| `--yes`             | Required. Without it nothing is deleted.                       |
| `--include-storage` | Also delete the storage `deploy.storage` names, with its data. |

## Troubleshooting

| Message                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          | What to do                                                                                                         |
| -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------ |
| ``deployments reads the account with CLOUDFLARE_API_TOKEN or a cf or wrangler login, and CLOUDFLARE_API_TOKEN is not set and no cf or wrangler login could be used; set the token in the environment or log in, as for `upwind deploy` ``, `rollback reaches the account with CLOUDFLARE_API_TOKEN or a cf or wrangler login, and CLOUDFLARE_API_TOKEN is not set and no cf or wrangler login could be used` or `destroy reaches the account with CLOUDFLARE_API_TOKEN or a cf or wrangler login, and CLOUDFLARE_API_TOKEN is not set and no cf or wrangler login could be used` | Set `CLOUDFLARE_API_TOKEN`, or log in with [`cf` or Wrangler](/docs/deploy/cloudflare#use-a-cf-or-wrangler-login). |
| `<name>-edge serves no deployment, so there is nothing to roll back`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             | Nothing is deployed.                                                                                               |
| `<deployment> is the deployment the edge serves`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 | `--to` named the live one. Name another.                                                                           |
| `no version of <name>-edge serves <deployment>`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  | `--to` named a deployment the edge has no version of. Check `upwind deployments`.                                  |
| `<name>-edge's live version <id> is not one upwind deploy made, so which deployment came before it is not known; name one with --to`                                                                                                                                                                                                                                                                                                                                                                                                                                             | Someone deployed the edge another way. Name a deployment with `--to`.                                              |
| `<deployment> was deployed before <name>-cache's key was reset…; deploy its build again instead`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 | `key reset`. Check out that commit and deploy it again.                                                            |
| `<name>-artifacts keeps no bundle of <deployment>…; deploy its build again instead`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              | The bundle is gone. Deploy that build again.                                                                       |
| `the owner mark in <name>-artifacts records none of the project's namespaces; deploy again before rolling back`                                                                                                                                                                                                                                                                                                                                                                                                                                                                  | The project was deployed by an older Upwind. Deploy once with this one first.                                      |
| `the edge's traffic is split (…); a deploy switches from one version that takes all of it`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       | Give one version 100% in the dashboard, then run again.                                                            |
| `could not acquire the project lock …`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           | See [One command at a time](#one-command-at-a-time).                                                               |
| `the account has no workers.dev subdomain, where the agent that empties the bucket is reached…`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  | Choose a `workers.dev` subdomain in the Workers settings of the dashboard, then destroy again.                     |
| `warning: CRON_SECRET is in neither the environment nor an --env-file…`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          | Pass `CRON_SECRET` if the deployment you go back to was deployed with another value.                               |

## Related

::::cards
:::card{title="Deploy to Cloudflare" href="/docs/deploy/cloudflare"}
What a deploy makes, and how a deployment goes live.
:::

:::card{title="Deploy from CI" href="/docs/deploy/ci"}
Deploy and roll back from GitHub Actions.
:::

:::card{title="CLI reference" href="/docs/reference/cli"}
Every command and flag of `upwind`.
:::
::::
