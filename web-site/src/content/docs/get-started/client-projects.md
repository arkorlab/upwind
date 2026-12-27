---
title: Evaluate Upwind for a client project
sidebar: Client projects
description: For agencies and contractors — what a client gains from Upwind, a read-only review prompt for your agent, the conditions that decide a proposal, and a one-page memo to take to the client.
---

When the app belongs to a client, the question is not only whether it builds. It is who owns the account, what the client has asked for, and whether they can run it without you. This page helps you answer that before you propose anything.

:::prompt{title="Review this client project" description="Paste into a coding agent you are allowed to use on the client's project. It reads, runs nothing, changes nothing, and stops before anything is sent."}
Help me decide whether to propose Upwind (the open-source Next.js adapter, https://github.com/arkorlab/upwind) for this client's Next.js project. This is a read-only review. Use only the materials and project files I am authorized to share. Do not open secrets or `.env` files, contact external services, install software, run diagnostics or builds, edit files, deploy, or send messages. The one exception is the public Upwind guide whose address ends this prompt: you may fetch that one page, and nothing about this project goes into the request. If you cannot fetch it, say so and go on with what the project shows.

Find the constraints that would change the decision. Who owns the infrastructure? Has the client specified a cloud provider or a particular service? What is painful about the current setup? If a location requirement applies, distinguish visitor location, API processing, server rendering, storage, caches and logs. How soon must changes appear? Who takes over after delivery? Ask at most three high-impact questions if needed, then continue with unknowns marked.

Record the relevant Next.js, Node.js and Upwind versions and the build method. Using that guide, say what this client would gain, and compare keeping the current Next.js deployment with a suitable Upwind setup. Examine only dependencies that could affect this decision, such as auth, storage, scheduled work, images, invalidation across servers, staged rollout, CI, or client access. Flag anything that would need replacing if Upwind were removed. If the available evidence cannot establish support, say so.

Return three items.

1. A one-page client memo with a recommendation (keep the current setup, trial only, adopt with conditions, or do not adopt), the reason, expected benefits, first-year cost items, evidence, unknowns, who owns the next step, and what approval is needed now. Separate cloud charges from engineering time. Do not invent savings.
2. A proposed trial in an isolated copy, with observable pass criteria, a way to restore the current deployment, and a separate check that the client can rebuild without Upwind. Never mark a test that was not run as passed.
3. Only if a maintainer could resolve a blocker, one question in at most three sentences. Omit client names, people, domains, repositories, source code, raw logs and secrets. Leave it for me to review. Do not send it.
:::

## What the client gains

- **A smaller bill.** Cloudflare's Workers Paid starts at $5 a month for the whole account, and does not charge for data transfer. Vercel Pro starts at $20 a month, plus $20 for each further paid seat. [From Vercel to Cloudflare](/docs/resources/comparison#from-vercel-to-cloudflare)
- **Their own account.** The app, its domain and its data are on the client's Cloudflare account, or on a server of theirs.
- **Plain Next.js.** Any Next.js developer can take it over. It behaves as Next.js documents, with [0 failures in Next.js's own deployment tests](/docs/resources/comparison#nextjss-own-tests).
- **Releases they can undo.** A deploy switches over once the new version answers, and `upwind rollback` goes back to the one before.
- **A way out.** Removing Upwind is one small diff.

## What decides it

| The client's condition           | With Upwind                                                                                                                                                                                                                                           | Read                                                                                                                                   |
| -------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------- |
| **The client names the cloud**   | It deploys to Cloudflare Workers on an account the client owns, or builds for a Node.js server on any cloud.                                                                                                                                          | [Cloudflare](/docs/deploy/cloudflare), [Node.js](/docs/deploy/node)                                                                    |
| **Data already in KV, R2 or D1** | :badge[Next release]{tone="next"} The app binds the stores the client has, and nothing is copied. With 0.9.0, `upwind deploy` makes stores for the app and Cloudflare's tools copy the data in, or a Worker that has the store bound answers the app. | [Keep your stores](/docs/get-started/from-opennext#keep-your-stores), [Copy your data](/docs/get-started/from-opennext#copy-your-data) |
| **More than one server**         | On Cloudflare, an invalidation reaches every location. Node.js servers each keep a cache of their own, so invalidate on each of them.                                                                                                                 | [Caching](/docs/concepts/caching), [Node.js](/docs/deploy/node#what-this-target-does-not-provide)                                      |
| **Updates they can plan**        | Next.js's own deployment tests run on Upwind every night, and each release lists what changed. Pin the version you tested.                                                                                                                            | [Release status](/docs/resources/release-status)                                                                                       |
| **The client takes over**        | The app stays plain Next.js. Without Upwind it builds with `next build` alone.                                                                                                                                                                        | [Remove Upwind](/docs/get-started/existing-app#remove-upwind)                                                                          |
| **Going back after a release**   | `upwind rollback` switches to the deployment before. The data in storage stays as it is.                                                                                                                                                              | [Deployments and rollback](/docs/deploy/deployments)                                                                                   |
| **Cost**                         | Upwind is free and open source. The client pays for where it runs: Workers Paid, from $5 a month, or a server.                                                                                                                                        | [What does it cost?](/docs/resources/faq#what-does-it-cost)                                                                            |

## Try it before you propose it

The review prompt above stops before this trial. Get permission to run the commands first. You need Node.js 24.10 or later and no client account. The examples use npm.

1. From an empty directory outside the project, run the [read-only diagnosis](/docs/get-started/existing-app#let-upwind-migrate-do-it) with `npx --yes upwind@latest migrate /path/to/app --dry-run --json`. Use the app's absolute path. It proposes changes without building. Stop for any blocker except an unknown Next.js version on its own.
2. Read the scripts an install runs by itself, such as `postinstall` and `prepare`, in the app and at the workspace's root. Read them in the last commit, which is what the trial runs, such as with `git show HEAD:package.json`. If one writes outside the project, as a database migration does, stop and ask. Only with approval to run the project's code, [try it on a copy](/docs/get-started/existing-app#try-it-on-a-copy-first) from the same empty directory: `npx --yes upwind@latest try /path/to/app --path /products/1 --keep --json`. Give each dynamic page of the main journeys its own `--path`. If the app needs environment variables, write test values to a file outside the project, and add `--env-file` with its absolute path. The command copies the last commit, sets Upwind up in the copy, installs, builds and checks the pages. The client's project stays as it is, and nothing is deployed. If the diagnosis could not tell the Next.js version, and the app asks for a tag such as `latest`, clone the project first. From the same empty directory, look up the version behind that tag, such as with `npm view next@latest version`, write it into the app's `package.json` in the clone, commit it there, and try the clone.
3. Save the report. Its commit, `verified` and `notVerified` are the test record for the memo below. Continue if `verdict` is `works`. Otherwise record `error`, `check.failures` and `pages`, delete the `upwind-try-` directory that holds the copy and its logs, and stop.
4. `--keep` leaves the copy where `copy` says. In the app's directory there, from a shell without production values, start `npx upwind preview --port 0`, with the same `--env-file` if the trial had one. Open a dynamic page at the printed address, check the content and stop the server with Ctrl+C. Mark [checks that need a deployment](/docs/deploy/preview#add-your-dynamic-pages), including real sessions and revalidation across servers, as untested.
5. [Remove Upwind](/docs/get-started/existing-app#remove-upwind) from the copy and run `npx next build`, with the test values set as environment variables if the app needs them. Record what it took to build without Upwind, then delete the `upwind-try-` directory that holds the copy and its logs.

## A memo for the client

One page, in the client's terms. Copy it, fill in what you tested, and leave what you did not test marked as not tested.

```md
# [Project]: technology choice for hosting

[Date] [Author]

**Recommendation:** [keep the current setup / trial only / adopt with conditions / adopt]
**Reason:** [what the client cares about most, and the test result behind the recommendation, in two sentences]

## What we agree on first

- **Where it runs:** [current and proposed; the cloud, service and account owner the client requires]
- **Location requirements:** [which of API processing, rendering, stored data, backups and logs they cover]
- **Quality:** [how soon a change must show, the availability needed, the time allowed to recover]

## Conditions and results

- **Main journeys**
  - Passes when: [e.g. a signed-in visitor can buy]
  - Result and evidence: [pass or fail, test record]
  - Not tested yet, and who will: [next check, owner]
- **Updates**
  - Passes when: [everyone sees the same value within how long]
  - Result and evidence: [each server's answer, time taken]
  - Not tested yet, and who will: [conditions for a retest]
- **Going back**
  - Passes when: [the old setup serves again within how long]
  - Result and evidence: [time taken, any data lost]
  - Not tested yet, and who will: [steps, who does them]
- **Handover**
  - Passes when: [the client can change and redeploy it]
  - Result and evidence: [who did it, where the runbook is]
  - Not tested yet, and who will: [access, what still depends on us]

## Cost and responsibilities

- **Cost:** [monthly cost at the same usage, current and proposed; one-off migration; monthly maintenance; who pays for overages]
- **Responsibilities:** [who answers questions, who handles incidents, who updates dependencies, who takes over when the contract ends]
- **Leaving:** [what returning to plain Next.js needs replaced, any data to move, the estimate]

## The decision we need now

- **Approval:** [what is approved now, the budget limit, the owner, the date, what stays if it is declined]
- **Test record:** [environment and versions, the date, where the evidence is kept, what was not tested]
```

## Related

::::cards
:::card{title="Add Upwind to an existing app" href="/docs/get-started/existing-app"}
The diagnosis, the four changes it makes, and how to remove them.
:::

:::card{title="Upwind, OpenNext and vinext compared" href="/docs/resources/comparison"}
The same tests and the same apps on all three, and how each was measured.
:::
::::
