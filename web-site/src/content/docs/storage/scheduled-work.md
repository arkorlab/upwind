---
title: Cron jobs
sidebar: Cron jobs
description: Run a route on a schedule — declaring `crons` in `upwind.config.ts` or `vercel.json`, the exact schedule syntax the build accepts, securing the route with `CRON_SECRET`, testing, and how Cloudflare Cron Triggers fire them.
---

A cron job is a `GET` request to one of your app's routes, sent on a schedule: a nightly cleanup, an hourly sync, a weekly digest. You declare the jobs beside `next.config` in the same shape as Vercel's `crons`, and the build checks every schedule and carries the jobs into the deployment bundle. A host fires them; `upwind deploy` sets them as Cloudflare Cron Triggers, and `upwind preview --crons` fires them on your machine. This page covers declaring jobs, the schedule syntax, writing and securing the route, and how they fire.

```ts title="upwind.config.ts"
export default {
  crons: [{ path: '/api/nightly', schedule: '0 3 * * *' }],
};
```

## Before you begin

- **An Upwind app**, with the adapter set in `next.config` (`adapterPath`): the adapter is what reads the jobs and checks them.
- **A route for each job** that answers `GET`. Usually a Route Handler under `app/api/`.
- **Something to fire them**: a host that schedules the bundle's jobs, or `upwind deploy`. Nothing fires them under `upwind dev`.

:::prompt{title="Add a nightly cron job" description="Paste into a coding agent in an Upwind app. It declares a job, writes a route that only a request carrying CRON_SECRET may run, and checks both the build and the route."}
Add a nightly cron job to this Upwind (Next.js) app.

1. Look for an existing `upwind.config.ts`, `upwind.jsonc`, `upwind.json` or `vercel.json` beside `next.config`. Only the first of those that exists is read; add the job to that file. If none exists, create `upwind.config.ts` with `export default { crons: [] }` (no type annotation, no imports).
2. Add `{ "path": "/api/cron/nightly", "schedule": "0 3 * * *" }` to `crons` (03:00 UTC every day).
3. Create `app/api/cron/nightly/route.ts` with a `GET` that answers 401 unless `request.headers.get('authorization')` equals `` `Bearer ${process.env.CRON_SECRET}` `` and `process.env.CRON_SECRET` is a non-empty string. Otherwise do the nightly work (for now, log `request.headers.get('x-vercel-cron-schedule')`) and return `Response.json({ ok: true })`. The work must be safe to run twice or not at all.
4. Add `CRON_SECRET` with a random value of at least 32 characters to `.env.local` (create it if missing, and make sure `.env*.local` is in `.gitignore`).
5. Start the dev script, wait for `http://localhost:3000/__upwind/health` to answer 200, then: fetch `/api/cron/nightly` with no header and confirm 401; fetch it with `Authorization: Bearer <the value>` and `x-vercel-cron-schedule: 0 3 * * *` and confirm 200. Stop the server.
6. Run the build script and confirm it succeeds and that `.arkor/bundle.json` has a `crons` array with the job.

Do not change other routes or configuration, and do not print the secret's value. Report the files you changed and the results of each check.
:::

## Declare jobs

The adapter reads the project's configuration from the first of these files it finds beside `next.config`, and only that one; they are not merged:

| Order | File               | Notes                                                                                                                                                      |
| ----- | ------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1     | `upwind.config.ts` | Evaluated by Node.js's own TypeScript type stripping, so only erasable syntax. It may export an object, or a function returning one (or a promise of one). |
| 2     | `upwind.jsonc`     | JSON with comments.                                                                                                                                        |
| 3     | `upwind.json`      | JSON.                                                                                                                                                      |
| 4     | `vercel.json`      | Only its `crons` is read. A project moving from Vercel keeps its file as it is.                                                                            |

```ts title="upwind.config.ts"
export default {
  crons: [
    { path: '/api/cron/nightly', schedule: '0 3 * * *' },
    { path: '/api/cron/sync', schedule: '*/15 * * * *' },
    { path: '/api/cron/digest', schedule: '0 8 * * 1' },
    { path: '/api/cron/digest', schedule: '0 8 1 * *' },
  ],
};
```

```json title="vercel.json"
{
  "crons": [{ "path": "/api/cron/nightly", "schedule": "0 3 * * *" }]
}
```

Each job has exactly two fields:

| Field      | Rules                                                                                                                                                                                                                                                                                 |
| ---------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `path`     | Starts with `/`, then printable ASCII with no spaces (`!` to `~`); not `//…`; at most 512 characters. A query string is allowed (`/api/cron/sync?full=1`). It is a path, never a URL: the host decides where it is sent. No `\` before the query, since a URL reads one there as `/`. |
| `schedule` | A cron expression in the dialect below, read in UTC.                                                                                                                                                                                                                                  |

- **At most 100 jobs** per project.
- **The same path may run on several schedules** (as `/api/cron/digest` does above), but not twice on the same schedule: `/api/cron/digest is scheduled twice on "0 8 * * 1"`.
- **A mistake fails the build**, naming the file and where in it: `@stayingupwind/adapter: upwind.config.ts: crons.1.schedule: invalid cron expression "*/15 * * * * *": expected 5 fields, found 6`. Several mistakes are listed together, separated by `; `.
- **Other keys are ignored.** A `vercel.json` full of Vercel's settings is fine; only `crons` is read from it.

`satisfies UpwindConfig`, a type `@stayingupwind/adapter` exports, checks the object as you write it: [Check the file with TypeScript](/docs/develop/configuration#check-the-file-with-typescript).

## The schedule syntax

Five fields separated by spaces, in UTC — Vercel's dialect, exactly:

| Field        | Values                 |
| ------------ | ---------------------- |
| minute       | `0`–`59`               |
| hour         | `0`–`23`               |
| day of month | `1`–`31`               |
| month        | `1`–`12`               |
| day of week  | `0`–`6`, Sunday is `0` |

Each field is a comma-separated list of terms, and a term is one of:

| Term    | Means                             | Example                                         |
| ------- | --------------------------------- | ----------------------------------------------- |
| `*`     | Every value                       | `* * * * *`, every minute                       |
| `a`     | One value                         | `30 * * * *`, at minute 30 of every hour        |
| `a-b`   | A range, `b` not before `a`       | `0 9-17 * * *`, on the hour from 09:00 to 17:00 |
| `*/n`   | Every `n`th value from the lowest | `*/15 * * * *`, every 15 minutes                |
| `a-b/n` | Every `n`th value from `a` to `b` | `0 8-18/2 * * *`, 08:00, 10:00 … 18:00          |
| `x,y,…` | Any of these terms                | `0 9,13 * * 1-5`, 09:00 and 13:00 on weekdays   |

:badge[Next release]{tone="next"} `a/n` is every `n`th value from `a` to the field's last, so `0/5 * * * *` is every 5 minutes. Up to 0.11.0 it is read as `a` alone: `0/5 * * * *` is accepted, and fires once an hour. Write `*/5` there, or `5-59/20` to start later than the first minute.

What is refused, and why:

- **Not five fields.** `@daily`, `@hourly`, a seconds field and a year field are all refused: `expected 5 fields, found <n>`.
- **Names.** `MON`, `JAN` and other names are not numbers: `day of week: "MON" is not a number`. Numbers are one or two decimal digits.
- **Other special characters.** `L`, `W`, `#` and `?` are refused in the same way.
- **Out of range.** `day of week: 7-7 is outside 0-6` — Sunday is `0` only. `minute: 60-60 is outside 0-59`.
- **A backwards range.** `hour: the range 17-9 ends before it begins`.
- **A step of `0`, or not a number.** `minute: "0" is not a step`.
- **Both day fields restricted.** When day of month names days, day of week must be `*`, and the other way round: `day of month and day of week cannot both name days; one of them must be "*"`. Ordinary cron would run on either; this dialect refuses the ambiguity. A step counts as naming days (`*/2`), and so does a full range (`0-6`); `*/1` is `*`. To run on the 1st and on Mondays, declare two jobs.
- **Tabs, new lines and non-ASCII characters**: `expected printable ASCII with spaces between the fields`. Extra spaces between, before or after the fields are fine.

Every message starts `invalid cron expression "<schedule>": `. A day no month has, such as `0 0 30 2 *`, is accepted and never fires.

## Write the route

A job is a plain `GET` to its path. Write it as a Route Handler:

```ts title="app/api/cron/nightly/route.ts"
import db from '@stayingupwind/sdk/db';

export async function GET(request: Request) {
  const secret = process.env.CRON_SECRET;
  if (!secret || request.headers.get('authorization') !== `Bearer ${secret}`) {
    return new Response('Unauthorized', { status: 401 });
  }

  const schedule = request.headers.get('x-vercel-cron-schedule'); // "0 3 * * *"
  const { meta } = await db
    .prepare("delete from sessions where expires_at < datetime('now')")
    .run();
  console.log(`nightly (${schedule}): removed ${meta.changes} expired sessions`);
  return Response.json({ removed: meta.changes });
}
```

- **Check `CRON_SECRET`.** The path is public: anyone can request it. The firing sends `Authorization: Bearer <CRON_SECRET>` when the deployment has the secret, and your route should refuse everything else.
- **Make it safe to repeat and to miss.** A firing is tried once and never retried, and one can be missed; another can overlap a slow previous one. Write work that does the right thing if it runs twice or not at all.
- **Finish within the request.** The firing reads your answer to its end: a job is done when its answer is. Do the work before you answer.
- **Tell schedules apart** with `x-vercel-cron-schedule`, which holds the schedule exactly as you wrote it, when one path has several.
- **Do not cache it.** A Route Handler that reads the request's headers, as this one does, runs on every request.

## What a firing sends

`upwind deploy` and `upwind preview --crons` send each job as Vercel does:

|                          | Value                                                                                                        |
| ------------------------ | ------------------------------------------------------------------------------------------------------------ |
| Method                   | `GET`                                                                                                        |
| URL                      | The job's path on the site: the first of its hostnames for a deployment, the preview's address for a preview |
| `user-agent`             | `upwind-cron/1.0`                                                                                            |
| `x-vercel-cron-schedule` | The schedule, as written in your configuration                                                               |
| `authorization`          | `Bearer <CRON_SECRET>`, when the deployment's secrets hold a `CRON_SECRET` with a value; absent otherwise    |

A job goes through the edge like a visitor's request, and its answer is read to the end and logged: `upwind cron: GET /api/cron/nightly on "0 3 * * *" answered 200`, or `… failed: <reason>`. Redirects are not followed.

A host other than `upwind deploy` fires the bundle's jobs in its own way; read its documentation.

## Test a job

Nothing fires under `upwind dev`. Request the route yourself, as a firing would:

```console
$ curl -i -H "Authorization: Bearer $CRON_SECRET" -H 'x-vercel-cron-schedule: 0 3 * * *' http://localhost:3000/api/cron/nightly
HTTP/1.1 200 OK
…
```

To see a build's jobs fire on their schedules, serve the build with `upwind preview --crons`:

```console
$ upwind build
$ upwind preview --crons
upwind: firing 4 cron jobs on their schedules, in UTC — the first on "*/15 * * * *", at 2026-12-05T10:15:00.000Z
```

- **Only with `--crons`.** A preview beside a deployment of the same project would otherwise run every job twice. Without it, a preview of a build with jobs warns: `the build declares 4 cron jobs, which a preview fires only with --crons`.
- **On schedule, in UTC**, for as long as the preview serves. A firing the machine missed (asleep, say) is not made up; nothing is retried.
- **`CRON_SECRET`** comes from the preview's secrets — the environment where `deploy.secrets` names it, or an `--env-file`.
- **`--crons` with `--check`** is refused: one serves, the other does not.

## On Cloudflare with `upwind deploy`

`upwind deploy` sets each schedule as a [Cron Trigger](https://developers.cloudflare.com/workers/configuration/cron-triggers/) on the project's edge Worker:

- **Written as the trigger that fires when the schedule does.** Cloudflare counts the days of the week from 1, so `0 9 * * 1` (Monday) becomes the trigger `0 9 * * 2`. Schedules that select the same minutes share one trigger.
- **Checked before anything is deployed.** A job whose trigger Cloudflare would refuse, or would fire at other times than the schedule, fails the deploy: `the cron job of <path> on "<schedule>" would be the Cron Trigger "<trigger>", which Cloudflare fires at other times`. So does one too long for the edge to hold: `… is over the 5000 bytes the edge holds of one job; shorten its path or its schedule`.
- **Set when the deployment gets the traffic.** The edge's version for a deployment holds its jobs; the triggers are set once that version is live. A rollback sets them back to the deployment it returns to.
- **A failed job is a failed event.** :badge[Next release]{tone="next"} Where a job is answered 400 or more, or its answer breaks off, Cloudflare lists the firing as failed among the edge's [past Cron Events](https://developers.cloudflare.com/workers/configuration/cron-triggers/#view-past-events), once the trigger's other jobs are done. Up to 0.11.0 it is listed as a success, and only the edge's logs show what the job was answered. Neither tries anything again.
- **Cloudflare's timing.** Cloudflare documents that a trigger that was just set may take up to 15 minutes to fire, and that an account holds 5 Cron Triggers on Workers Free and 1,000 on Workers Paid, across all its Workers; `upwind deploy` repeats both in its output.
- **If the triggers cannot be set**, the deployment is still live, and the run says so and fails. Deploying the live deployment again sets them.

### `CRON_SECRET`

Name it in `deploy.secrets`, and give it a value in the environment of `upwind deploy` or an `--env-file`:

```ts title="upwind.config.ts"
export default {
  crons: [{ path: '/api/cron/nightly', schedule: '0 3 * * *' }],
  deploy: {
    name: 'shop',
    secrets: ['CRON_SECRET'],
  },
};
```

```console
$ CRON_SECRET=… CLOUDFLARE_API_TOKEN=… upwind deploy
```

The same secret reaches your Functions, where the route compares it. A deploy of a project with jobs and no `CRON_SECRET` warns: `the project declares cron jobs, and CRON_SECRET is not among the secrets with a value, so they are sent with no Authorization header; a route that checks it answers them 401 — name CRON_SECRET in deploy.secrets`.

Use letters and digits alone. A job is sent the value in a header, which cannot hold a line break or, on every host, a character beyond ASCII, and which drops a space or a line break at its end, so that your route compares two different values and answers 401. A deploy or a rollback of a project with jobs warns of such a value, `upwind preview --crons` refuses it, and neither prints it.

A rollback reads `CRON_SECRET` the same way. Where neither the environment nor an `--env-file` sets it, the rollback keeps the value the edge's newest version holds, and says so. A deployment gone back to across a change of `CRON_SECRET` compares jobs against the value it was deployed with, and refuses them until it is deployed again.

## Elsewhere

| Where                         | Cron jobs                                                                                                                                                                                         |
| ----------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `upwind dev`                  | Never fired.                                                                                                                                                                                      |
| `upwind build`                | Checked, and carried into `.arkor/bundle.json` as `crons`.                                                                                                                                        |
| A host that schedules bundles | Fired by the host.                                                                                                                                                                                |
| Vercel                        | Vercel's own cron jobs, from `vercel.json`: a Vercel build does not use the adapter.                                                                                                              |
| `upwind build --target=node`  | Refused: `@stayingupwind/adapter: native Node deployments do not provide host cron jobs, route gates, Cloudflare storage bindings, or edge CSP nonces`. Schedule requests to the server yourself. |

## Limits

| Limit                                           | Value                                                                                  |
| ----------------------------------------------- | -------------------------------------------------------------------------------------- |
| Jobs per project                                | 100                                                                                    |
| Path                                            | 512 characters, printable ASCII without spaces                                         |
| One job, as the edge holds it (`upwind deploy`) | 5000 bytes                                                                             |
| Cron Triggers per Cloudflare account            | 5 on Workers Free, 1,000 on Workers Paid, across its Workers (as Cloudflare documents) |
| Delay before a new trigger fires                | Up to 15 minutes (as Cloudflare documents)                                             |
| Retries                                         | None                                                                                   |
| Time zone                                       | UTC only                                                                               |

## Troubleshooting

| You see                                                                                                                 | Why                                                                                                                          | Fix                                                                               |
| ----------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------- |
| `@stayingupwind/adapter: <file>: crons.<n>.schedule: invalid cron expression …`                                         | The schedule is outside the dialect.                                                                                         | Rewrite it as above; for both a day of the month and a weekday, declare two jobs. |
| `@stayingupwind/adapter: <file>: crons.<n>.path: expected a path beginning with "/"`                                    | The path is a URL, is relative, or has a space or non-ASCII character.                                                       | Write the path alone, percent-encoded.                                            |
| `@stayingupwind/adapter: <file>: crons.<n>.path: expected no "\" in the path, which a URL reads as "/"`                 | The path has a backslash.                                                                                                    | Write `/` there, or `%5C` for a backslash that belongs to a name.                 |
| `[MODULE_TYPELESS_PACKAGE_JSON] Warning: Module type of file:///…/upwind.config.ts is not specified …` during the build | The project's `package.json` has no `"type"`, so Node.js reparses `upwind.config.ts` as an ES module once it finds `export`. | No action needed. The jobs still load. Upwind 0.10.0 resolves the warning.        |
| Jobs in `vercel.json` are ignored                                                                                       | An `upwind.config.ts`, `upwind.jsonc` or `upwind.json` exists, and only the first file found is read.                        | Move the jobs into that file.                                                     |
| The route answers 401 to every firing                                                                                   | `CRON_SECRET` is not in `deploy.secrets`, or has no value when deploying.                                                    | Name it in `deploy.secrets` and set it.                                           |
| A job did not run right after deploying                                                                                 | Cloudflare may take up to 15 minutes to start a new trigger.                                                                 | Wait; `wrangler tail <project>-edge` shows an `upwind cron:` line per firing.     |
| `upwind deploy` fails on the account's Cron Triggers                                                                    | The account is at its limit.                                                                                                 | Remove triggers from other Workers, merge schedules, or move to Workers Paid.     |

## Related

::::cards
:::card{title="Configuration" href="/docs/develop/configuration"}
`upwind.config.ts` and the other files beside `next.config`.
:::

:::card{title="Deploy to Cloudflare" href="/docs/deploy/cloudflare"}
`upwind deploy`, `deploy.secrets` and the edge that fires your jobs.
:::

:::card{title="Preview the build" href="/docs/deploy/preview"}
`upwind preview --crons`, and the rest of the local stack.
:::

:::card{title="Workflows" href="/docs/storage/workflows"}
Work with many steps, sleeps and waits, beyond one request.
:::
::::
