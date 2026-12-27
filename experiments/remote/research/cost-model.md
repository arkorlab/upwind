# Cost and margin model

**These are estimates.** They multiply published prices by assumptions about use; no session was measured.
The numbers are in [model/TABLES.md](model/TABLES.md) and [model/results.json](model/results.json).

```sh
cd experiments/remote/research/model
node report.mts               # after changing prices.json or assumptions.json
node --test cost-model.test.mts
```

## How it works

One Google Cloud VM in Tokyo per developer holds all of that developer's worktrees. The model picks the
cheapest machine with enough memory and cores, then adds spare capacity (10%), a 50 GiB disk, suspended
memory, an IPv4 address, egress and orchestration. Four policies set the hours: always on; suspended after
15 minutes idle; billed only while something compiles, which is a floor; and hybrid, where 30% of the hours
are remote.

The assumptions that move the result most, and what should replace them:

| Assumption                               | Value                                                                  | Replace with                               |
| ---------------------------------------- | ---------------------------------------------------------------------- | ------------------------------------------ |
| Memory of one dev server                 | 4 GiB with agents, 8 GiB alone, 24 or 48 GiB for the large application | Peak of the process tree, with eviction on |
| Connected hours with something compiling | 40 to 50%                                                              | CPU time from the concurrency tests        |
| Busy worktrees need                      | 2 vCPU each                                                            | HMR latency against cores                  |
| Edits per busy worktree-hour             | 60                                                                     | Edits from real agent sessions             |
| Egress per hour                          | 0.1 GiB                                                                | Bytes counted at the tunnel                |

## Results (E2, suspended when idle)

| Customer                  | Machine            | Cost a month | At the price of Codespaces | Gross margin at that price |
| ------------------------- | ------------------ | ------------ | -------------------------- | -------------------------- |
| A. 1 h a day              | 4 vCPU, 16 GiB     | $15          | $14                        | −9%                        |
| B. 8 h a day              | 4 vCPU, 16 GiB     | $48          | $72                        | 30%                        |
| C. 5 agents, intermittent | 4 vCPU, 32 GiB     | $50          | $108                       | 50%                        |
| D. 10 agents              | 16 vCPU, 64 GiB    | $162         | $279                       | 38%                        |
| E. 5 developers           | 5 × 4 vCPU, 16 GiB | $192         | $278                       | 27%                        |
| F. Large application      | 4 vCPU, 32 GiB     | $63          | $141                       | 52%                        |
| F. Large application      | 8 vCPU, 64 GiB     | $116         | $279                       | 55%                        |

Margins are after a 3.6% card fee and before salaries, support, tax and free trials. On C4D, which HMR may
need, costs rise by 15 to 37% and B's margin falls to 10%.

- **The margin is in memory, not in cores.** C and F earn 50% because they take 8 GiB per vCPU, while
  Codespaces sells 4. That depends on four vCPUs being enough, which is not measured.
- **Standing cost sinks the light user.** Disk and suspended memory are 59% of A's bill. A 50 GiB disk alone
  is $6.50, more than a $5 plan. Moving idle sessions to snapshots ($0.064 per GiB-month) or R2
  ($0.0185 per GB-month) is needed for any plan under $20.
- **Always-on costs 3 to 11 times as much** for one developer. Suspension is a requirement.
- **Commitments do not help yet.** One year saves 28% only on machines used more than 72% of the time. B
  uses 26%.

## What a monthly budget buys, at a 30% margin

| Machine             | $5  | $10 | $20  | $50   | $100  |
| ------------------- | --- | --- | ---- | ----- | ----- |
| 4 vCPU, 16 GiB      | 0 h | 0 h | 18 h | 115 h | 277 h |
| 4 vCPU, 32 GiB      | 0 h | 0 h | 2 h  | 77 h  | 202 h |
| 8 vCPU, 64 GiB      | 0 h | 0 h | 0 h  | 28 h  | 92 h  |
| 8 vCPU, 31 GiB, C4D | 0 h | 0 h | 1 h  | 38 h  | 98 h  |

A working month at 8 hours a day is 168 hours. This keeps the disk and a full machine's suspended memory
all month, which leaves $10 with nothing to spend even at no margin. Without that standing cost, $20 would
still be a budget for occasional large jobs, not for daily work.

## Where remote compute makes no sense

- **Daily use of a machine a laptop could match.** A 48 GB MacBook Pro at $3,099 is $86 a month over three
  years. Against a 64 GiB VM, with its disk and suspended memory, it is cheaper beyond 134 running
  hours a month at our cost, or 50 at twice our cost. Eight hours a day is about 190 running hours.
  The comparison favours remote, since the customer owns some laptop anyway.
- **One hour a day**, unless the standing cost is removed.
- **Applications that fit after eviction.** Five dev servers of 2 GiB need 10 GiB in all.

For it: memory is dearer than it was. Apple
[raised Mac prices in June 2026](https://macrumors.com/2026/06/29/apple-raised-prices-on-14-products/), and
Hetzner [raised cloud prices](https://docs.hetzner.com/general/infrastructure-and-availability/price-adjustment/).
The same pressure could raise our own costs.

## Build compute

A 30 GiB, 15-minute build costs $0.15 on demand on a 64 GiB machine, or $0.04 on a Spot N4D, against $0.63
of list price on a 16-core GitHub runner. It is finite, needs no HMR and leaves nothing running, so it carries
less technical risk. The amounts are small, though: ten such builds a day are about $31 a month of cost.
GitHub and others sell the same thing, so the reason to buy would be integration with `upwind build`.

## Limits of the model

- It uses list prices. Startup credits and discounts are left out on purpose.
- Competitors' prices are for the same hours and the nearest size that fits, not for equal speed.
- It has no VM shared between customers. That is the main way to raise the margin, and it needs isolation
  that is not designed yet.
- Laptop prices come from a secondary source and are for the United States.
