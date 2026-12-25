---
title: Evaluate Upwind for a client project
sidebar: Client projects
description: For agencies and contractors — a read-only review prompt for your agent, the constraints that decide whether Upwind fits a client's project, and a one-page memo to take to the client.
---

When the app belongs to a client, the question is not only whether it builds. It is who owns the account, what the client has asked for, and whether they can run it without you. This page helps you answer that before you propose anything.

:::prompt{title="Review this client project" description="Paste into a coding agent you are allowed to use on the client's project. It reads, runs nothing, changes nothing, and stops before anything is sent."}
Help me decide whether to propose Upwind (the open-source Next.js adapter, https://github.com/arkorlab/upwind) for this client's Next.js project. This is a read-only review. Use only the materials and project files I am authorized to share. Do not open secrets or `.env` files, contact external services, install software, run diagnostics or builds, edit files, deploy, or send messages. The one exception is the public Upwind guide whose address ends this prompt: you may fetch that one page, and nothing about this project goes into the request. If you cannot fetch it, say so and go on with what the project shows.

Find the constraints that would change the decision. Who owns the infrastructure? Has the client specified a cloud provider or a particular service? What is painful about the current setup? If a location requirement applies, distinguish visitor location, API processing, server rendering, storage, caches and logs. How soon must changes appear? Who takes over after delivery? Ask at most three high-impact questions if needed, then continue with unknowns marked.

Record the relevant Next.js, Node.js and Upwind versions and the build method. Using that guide, compare keeping the current Next.js deployment with a suitable Upwind setup. Examine only dependencies that could affect this decision, such as auth, storage, scheduled work, images, invalidation across servers, staged rollout, CI, or client access. Flag anything that would need replacing if Upwind were removed. If the available evidence cannot establish support, say so.

Return three items.

1. A one-page client memo with a recommendation (keep the current setup, trial only, adopt with conditions, or do not adopt), the reason, expected benefits, first-year cost items, evidence, unknowns, who owns the next step, and what approval is needed now. Separate cloud charges from engineering time. Do not invent savings.
2. A proposed trial in an isolated copy, with observable pass criteria, a way to restore the current deployment, and a separate check that the client can rebuild without Upwind. Never mark a test that was not run as passed.
3. Only if a maintainer could resolve a blocker, one question in at most three sentences. Omit client names, people, domains, repositories, source code, raw logs and secrets. Leave it for me to review. Do not send it.
:::

## What decides it

| The client's constraint          | What Upwind does today                                                                                                                                   | Read                                                                                                          |
| -------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------- |
| **The client names the cloud**   | It deploys to Cloudflare Workers on an account the client owns, or builds for a Node.js server on any cloud.                                             | [Cloudflare](/docs/deploy/cloudflare), [Node.js](/docs/deploy/node)                                           |
| **More than one Node.js server** | Each server keeps its own cache, and a tag invalidated on one is not invalidated on the others. Do not cache what every visitor must see change at once. | [What the Node.js target does not provide](/docs/deploy/node#what-this-target-does-not-provide)               |
| **Data already in KV, R2 or D1** | `upwind deploy` creates new, empty stores and does not adopt existing ones.                                                                              | [Existing KV, R2 and D1](/docs/resources/faq#can-i-connect-my-existing-kv-namespace-r2-bucket-or-d1-database) |
| **A promise of stability**       | Upwind is before 1.0, and its bundle format can change between minor versions. Pin the version you tested.                                               | [Release status](/docs/resources/release-status)                                                              |
| **The client takes over**        | The app stays plain Next.js. Removing Upwind is the setup's diff in reverse, and the app then builds with `next build` alone.                            | [Remove Upwind](/docs/get-started/existing-app#remove-upwind)                                                 |
| **Going back after a release**   | `upwind rollback` switches to the deployment before. It never rolls storage data back.                                                                   | [Deployments and rollback](/docs/deploy/deployments)                                                          |
| **Cost**                         | Upwind is free. The client pays for where it runs, and `upwind deploy` to Cloudflare is written for Workers Paid.                                        | [What does it cost?](/docs/resources/faq#what-does-it-cost)                                                   |

## Try it before you propose it

Nothing here touches the client's deployment or needs their account.

1. Run the [read-only diagnosis](/docs/get-started/existing-app#let-upwind-migrate-do-it), `upwind migrate --dry-run`. It writes nothing, so it shows what would change and builds nothing. A preview is not possible yet: the app has no adapter, and its build writes no `.arkor/` for the preview to read.
2. Go on only once a trial is agreed and you may run the project's code. Make a disposable copy of the app, and do the rest there. [Try it on a copy](/docs/get-started/existing-app#try-it-on-a-copy) has the whole procedure, with what to take out of the copy first.
3. In the copy only, apply the migration with `upwind migrate --apply`, do the steps it lists under `manual` that the install or the build needs, install, and build with the project's own `build` script. That build writes `.arkor/bundle.json`.
4. Run [`upwind preview --check`](/docs/deploy/preview#check-a-build) in the copy.
5. Look at what a status code cannot tell you: the content of a dynamic page, a page before and after signing in, and a value after it is revalidated. See [what a passing check does not show](/docs/deploy/preview#what-a-passing-check-does-not-show).
6. [Remove Upwind](/docs/get-started/existing-app#remove-upwind) from the copy and build it with `next build`, so that you can tell the client what going back takes.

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
What each one builds with, what we measured, and when to choose something other than Upwind.
:::
::::
