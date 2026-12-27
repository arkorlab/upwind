# What exists already

Read from each vendor's own pages. "Not stated" means the pages that were read do not say.

## Closest to the intended experience

|                                                                                 | Files stay local                   | Runs the dev server remotely | localhost             | Largest size found                                                 | Price                                                                                       | Idle                         |
| ------------------------------------------------------------------------------- | ---------------------------------- | ---------------------------- | --------------------- | ------------------------------------------------------------------ | ------------------------------------------------------------------------------------------- | ---------------------------- |
| [Gregale `dev`](https://gregale.dev/docs/dev)                                   | Yes, uploads changes               | Yes, and patches it live     | Yes, `localhost:8788` | [2 GB per app](https://gregale.dev/docs/plans), on the $99 plan    | $0 to $99 a month, then $0.05 per GB-hour, [capped](https://gregale.dev/docs/cost-controls) | Parks between requests       |
| [Docker Offload](https://docs.docker.com/offload/)                              | Yes, syncs bind mounts             | Yes, in a container          | Yes, published ports  | 16 vCPU; 32 GB on the [rate card](https://www.docker.com/pricing/) | $0.07 per vCPU-hour ¹                                                                       | Pauses after 5 min, unbilled |
| [Okteto](https://www.okteto.com/docs/development/containers/file-sync/)         | Yes, Syncthing                     | Yes, in your Kubernetes      | Not stated            | Your cluster                                                       | [Free to 5 users](https://www.okteto.com/pricing/), then by quote                           | Not stated                   |
| [Mutagen](https://mutagen.io/) with a VM                                        | Yes                                | You start it                 | Yes, forwarding       | Your VM                                                            | Free                                                                                        | None                         |
| [Coder Desktop](https://coder.com/docs/workspaces/desktop/desktop-connect-sync) | Yes, two-way; `.git` is not synced | You start it                 | Not stated            | Your infrastructure                                                | Free, or [by quote](https://coder.com/pricing)                                              | Not stated                   |

¹ Published for Docker's cloud sandboxes. Offload is part of the same subscription, but its own price is
shown only in Docker's console, so this is an inference.

## The source moves to the remote machine

|                                                                                                    | Price                                          | Notes                                                                                     |
| -------------------------------------------------------------------------------------------------- | ---------------------------------------------- | ----------------------------------------------------------------------------------------- |
| [GitHub Codespaces](https://docs.github.com/en/billing/concepts/product-billing/github-codespaces) | $0.18 an hour per 2 cores, $0.07 per GB-month  | 120 free core-hours a month on personal accounts. Stops when the quota or budget is used  |
| [Google Cloud Workstations](https://cloud.google.com/workstations/pricing)                         | $0.372 an hour for 4 vCPU and 16 GiB, in Tokyo | About twice the same E2 VM                                                                |
| [VS Code Remote SSH](https://code.visualstudio.com/docs/remote/ssh)                                | Your VM                                        | Its own page points to SSHFS or rsync for local tools                                     |
| [DevPod](https://devpod.sh/)                                                                       | Free                                           | The last commit to `loft-sh/devpod` is of 2025-11-14. A fork points to a successor, Devsy |

## Sandboxes to build on

|                                                                                | Price                                                  | Limit                                        |
| ------------------------------------------------------------------------------ | ------------------------------------------------------ | -------------------------------------------- |
| [Vercel Sandbox](https://vercel.com/docs/sandbox/pricing) (2026-12-16)         | Tokyo: $0.202 per active CPU-hour, $0.0334 per GB-hour | 8 vCPU and 16 GB on Pro, 64 GB on Enterprise |
| [E2B](https://e2b.dev/pricing)                                                 | $0.0504 per vCPU-hour, $0.0162 per GiB-hour            | 8 GiB; 32 GiB on request, on the $150 plan   |
| [Daytona](https://www.daytona.io/pricing)                                      | $0.0504 per vCPU-hour, $0.0162 per GiB-hour            | By organization tier                         |
| [Cloudflare Containers](https://developers.cloudflare.com/containers/pricing/) | $0.072 per active vCPU-hour, $0.009 per GiB-hour       | 8 vCPU and 24 GiB by default                 |

## Next.js itself is the strongest competitor

- [Memory eviction](https://nextjs.org/docs/app/api-reference/config/next-config-js/turbopackMemoryEviction)
  has been on by default since 16.3, where the development file cache is on. Vercel's
  [own figures](https://nextjs.org/blog/next-16-3-turbopack) after 50 routes: 21.5 GB to 2 GB for its
  dashboard, 4,600 to 840 MB for nextjs.org. It says that no single percentage applies to every application.
- [Worktree cache seeding](https://nextjs.org/docs/app/api-reference/config/next-config-js/turbopackSeedCacheFromWorktree)
  hard-links a warm cache into a new worktree. It is experimental, and off by default.
- The developer who motivated this project reports 16.5.0, which already evicts. What to ask first:
  whether `next dev` runs with webpack, whether the file cache is off, and which process holds the memory.

Coding agents are moving too. A [Claude Code cloud session](https://code.claude.com/docs/en/cloud-environments)
has 4 vCPU and 16 GB [without a separate charge for the VM](https://code.claude.com/docs/en/claude-code-on-the-web),
and [Cursor's cloud agents](https://docs.grok.com/build/agents-window/help/ai-features/cloud-agents.md) start
dev servers in their own VM. For ten parallel agents, that competes with moving ten dev servers.

## Is there an advantage in being specific to Next.js? (question 14)

For moving files and ports, no: Mutagen, Docker and Okteto are generic and do it. These would need to know
Next.js. All are hypotheses, and the first two would work locally as well:

1. Stop an idle `next dev` and start it on the next request, since its file cache survives. Ten worktrees
   then need the memory of the two or three in use.
2. Set up caches across worktrees: seeding, one filesystem, eviction mode.
3. Choose the machine from the application, with memory rather than cores as the first measure.
4. Handle `allowedDevOrigins`, restart on a configuration change, and hold requests during a sync.

## Can it compete, and who would pay? (questions 13 and 15)

The strongest generic alternative is **Docker Offload**; the closest in form is **Gregale**. Both leave one
gap: many gigabytes with few cores. Docker sells 2 GB per vCPU, and Gregale stops at 2 GB. A Google
`e2-highmem-4` has 8 GiB per vCPU.

A customer pays rationally only if all of these hold:

1. The application still exceeds the laptop on current Next.js with eviction on.
2. Edits feel local at the customer's real round-trip time. The prototype measures this.
3. It is needed for fewer hours than would pay for a larger laptop (see [cost-model.md](cost-model.md)).
4. Their agents do not already run in a vendor's cloud.
5. Policy allows source code on the remote machine, which bring-your-own-compute makes easier.
