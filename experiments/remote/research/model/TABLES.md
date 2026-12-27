# Cost model: generated tables

Written by `report.mts`; do not edit. **These are estimates**: published prices (read 2026-12-27)
times the assumptions in `assumptions.json`. Nothing here was measured. USD, Tokyo, before tax and credits.

## Provider cost a month, E2

| Customer | Machine per developer | Run hours, auto-suspend | always-on | auto-suspend | on-demand | hybrid |
| --- | --- | --- | --- | --- | --- | --- |
| A. Individual, 1 h a day | e2-standard-4 | 29 | 158.80 | 14.66 | 11.02 | 10.50 |
| B. Individual, 8 h a day | e2-standard-4 | 191 | 158.80 | 48.00 | 26.41 | 20.50 |
| C. 5 agents, intermittent | e2-highmem-4 | 145 | 206.84 | 50.13 | 42.93 | 22.99 |
| D. 10 agents, concurrent | e2-standard-16 | 191 | 572.98 | 161.65 | 145.49 | 59.54 |
| E. Startup, 5 developers | e2-standard-4 | 724 | 793.98 | 192.37 | 142.45 | 88.20 |
| F. Large app, 32 GB machine | e2-highmem-4 | 191 | 206.84 | 63.19 | 35.20 | 27.53 |
| F64. Large app, 64 GB machine | e2-highmem-8 | 191 | 392.94 | 115.82 | 61.83 | 47.03 |

## The same on C4D, auto-suspend

| Customer | Machine | E2 | C4D | Difference |
| --- | --- | --- | --- | --- |
| A | c4d-standard-4 | 14.66 | 16.84 | +15% |
| B | c4d-standard-4 | 48.00 | 62.37 | +30% |
| C | c4d-highmem-4 | 50.13 | 63.77 | +27% |
| D | c4d-standard-16 | 161.65 | 221.15 | +37% |
| E | c4d-standard-4 | 192.37 | 246.80 | +28% |
| F | c4d-highmem-4 | 63.19 | 81.19 | +28% |
| F64 | c4d-highmem-8 | 115.82 | 152.84 | +32% |

## Where the money goes, E2, auto-suspend

| Customer | Compute | Spare capacity | Disk | Suspended memory | Network | Orchestration |
| --- | --- | --- | --- | --- | --- | --- |
| A | 5.12 | 0.51 | 6.50 | 2.12 | 0.35 | 0.06 |
| B | 33.81 | 3.38 | 6.50 | 1.63 | 2.29 | 0.38 |
| C | 34.28 | 3.43 | 6.50 | 3.90 | 1.74 | 0.29 |
| D | 132.38 | 13.24 | 6.50 | 6.85 | 2.29 | 0.38 |
| E | 128.07 | 12.81 | 32.50 | 8.86 | 8.69 | 1.45 |
| F | 45.24 | 4.52 | 6.50 | 4.24 | 2.29 | 0.38 |
| F64 | 89.53 | 8.95 | 6.50 | 8.16 | 2.29 | 0.38 |

## Unit costs, E2, auto-suspend

| Customer | Running hour | Connected hour, all costs | Worktree a month | 1,000 edits | Session between two stops | Suspended hour | Start |
| --- | --- | --- | --- | --- | --- | --- | --- |
| A | 0.209 | 0.698 | 14.66 | 23.27 | 0.21 | 0.0119 | 0.0052 |
| B | 0.209 | 0.286 | 48.00 | 9.52 | 0.47 | 0.0119 | 0.0052 |
| C | 0.274 | 0.398 | 10.03 | 3.32 | 0.58 | 0.0156 | 0.0069 |
| D | 0.776 | 0.962 | 16.16 | 3.21 | 1.77 | 0.0216 | 0.0194 |
| E | 0.209 | 0.305 | 19.24 | 5.09 | 0.44 | 0.0119 | 0.0052 |
| F | 0.274 | 0.376 | 63.19 | 12.54 | 0.62 | 0.0168 | 0.0069 |
| F64 | 0.529 | 0.689 | 115.82 | 22.98 | 1.20 | 0.0240 | 0.0132 |

## Gross margin when the hour is sold at a multiple of the machine's list price

| Customer | Cost | 1.5×: revenue, margin | 2×: revenue, margin | 3×: revenue, margin |
| --- | --- | --- | --- | --- |
| A | 14.66 | 7.46, -100% | 9.95, -51% | 14.93, -2% |
| B | 48.00 | 49.28, -1% | 65.71, 23% | 98.57, 48% |
| C | 50.13 | 50.33, -3% | 67.10, 22% | 100.65, 47% |
| D | 161.65 | 197.14, 14% | 262.85, 35% | 394.27, 55% |
| E | 192.37 | 186.68, -7% | 248.90, 19% | 373.35, 45% |
| F | 63.19 | 66.43, 1% | 88.58, 25% | 132.87, 49% |
| F64 | 115.82 | 132.87, 9% | 177.16, 31% | 265.73, 53% |

## Gross margin of a flat monthly price per developer

| Customer | $5 | $10 | $20 | $50 | $100 |
| --- | --- | --- | --- | --- | --- |
| A | -197% | -50% | 23% | 67% | 82% |
| B | -864% | -384% | -144% | 0% | 48% |
| C | -906% | -405% | -154% | -4% | 46% |
| D | -3137% | -1520% | -712% | -227% | -65% |
| E | -673% | -288% | -96% | 19% | 58% |
| F | -1167% | -535% | -220% | -30% | 33% |
| F64 | -2220% | -1062% | -483% | -135% | -19% |

## Hours a month a budget buys, at a gross margin of 0% / 30% / 50%

After the card fee, a 50 GiB disk, and a full machine's memory suspended for the rest of the month.

| Machine | Memory | $5 | $10 | $20 | $50 | $100 |
| --- | --- | --- | --- | --- | --- | --- |
| e2-standard-4 | 16 GiB | 0 / 0 / 0 | 0 / 0 / 0 | 47 / 18 / 0 | 188 / 115 / 66 | 424 / 277 / 180 |
| e2-highmem-4 | 32 GiB | 0 / 0 / 0 | 0 / 0 / 0 | 24 / 2 / 0 | 133 / 77 / 39 | 314 / 202 / 126 |
| e2-highmem-8 | 64 GiB | 0 / 0 / 0 | 0 / 0 / 0 | 0 / 0 / 0 | 57 / 28 / 8 | 151 / 92 / 53 |
| c4d-standard-8 | 31 GiB | 0 / 0 / 0 | 0 / 0 / 0 | 12 / 1 / 0 | 65 / 38 / 19 | 153 / 98 / 62 |

## What the customer would pay elsewhere a month, same hours

"Upwind cost" is a cost, without margin; every other column is a selling price.

| Customer | Upwind cost | Codespaces | Docker cloud | Cloud Workstations | Daytona | E2B | Vercel Sandbox | Cloudflare | Hetzner, whole month |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| A | 14.66 | 13.92 | 16.21 | 17.26 | 11.23 | 11.23 | 12.39 | 3.45 | 127.99 |
| B | 48.00 | 72.30 | 107.02 | 77.58 | 74.13 | 74.13 | 83.58 | 23.41 | 127.99 |
| C | 50.13 | 107.73 | 162.14 | 114.19 | 88.52 | 88.52 | too small | too small | 205.99 |
| D | 161.65 | 278.68 | too small | 290.80 | 245.84 | too small | too small | too small | 401.99 |
| E | 192.37 | 278.08 | 405.35 | 301.72 | 280.78 | 280.78 | 354.38 | 102.13 | 639.95 |
| F | 63.19 | 141.09 | 214.03 | 148.65 | 131.09 | 131.09 | too small | too small | 205.99 |
| F64 | 115.82 | 278.68 | too small | 290.80 | 216.54 | too small | too small | too small | 401.99 |

## Gross margin at the price of Codespaces

| Customer | Revenue | Margin on E2 | Margin on C4D |
| --- | --- | --- | --- |
| A | 13.92 | -9% | -25% |
| B | 72.30 | 30% | 10% |
| C | 107.73 | 50% | 37% |
| D | 278.68 | 38% | 17% |
| E | 278.08 | 27% | 8% |
| F | 141.09 | 52% | 39% |
| F64 | 278.68 | 55% | 42% |

## Five worktrees, by the memory of one dev server

| GiB per dev server | GiB for five | Machine | Cost a month |
| --- | --- | --- | --- |
| 2 | 10 | e2-standard-4 | 38.83 |
| 4 | 20 | e2-highmem-4 | 50.13 |
| 8 | 40 | e2-highmem-8 | 90.58 |
| 16 | 80 | e2-highmem-16 | 171.48 |

## Against buying a laptop, over 36 months

| Laptop | A month | Machine | Break-even hours at cost | At twice the cost |
| --- | --- | --- | --- | --- |
| MacBook Air 13-inch M5, 32 GB | 47.19 | e2-highmem-4 | 127 | 38 |
| MacBook Pro 14-inch M5 Pro, 48 GB | 86.08 | e2-highmem-8 | 134 | 50 |
| MacBook Pro 16-inch M5 Pro, 64 GB | 108.31 | e2-highmem-8 | 172 | 66 |

## One build

| Build | Machine | On demand | Spot, n4d-highmem-8 | GitHub Actions, 16-core |
| --- | --- | --- | --- | --- |
| 8 GiB build, 5 min | e2-standard-8 | 0.043 | 0.015 | 0.210 |
| 30 GiB build, 15 min | e2-highmem-8 | 0.146 | 0.039 | 0.630 |
