# Upwind Remote: market, cost and Cloudflare research

Desk research for the Upwind Remote experiment. It ships in no package and changes no command.
Prices and documentation were read on 2026-12-27 unless a line says otherwise.

| Document                         | Question                                                                                          |
| -------------------------------- | ------------------------------------------------------------------------------------------------- |
| [competitors.md](competitors.md) | What already exists, and what a Next.js-specific product could add                                |
| [cost-model.md](cost-model.md)   | What a session costs, and whether anyone can be charged for it                                    |
| [cloudflare.md](cloudflare.md)   | Where Cloudflare fits                                                                             |
| [model/](model/)                 | The model: `prices.json`, `assumptions.json`, code, tests and [generated tables](model/TABLES.md) |

## What this research says so far

1. **The premise has weakened since it was written.** Next.js 16.3 evicts Turbopack's development
   memory by default. Vercel reports its dashboard going from 21.5 GB to 2 GB. Whether large
   applications still exhaust a laptop has to be measured before anything is sold.
2. **The experience is not new.** `gregale dev` and Docker Offload both keep files local, run the work
   remotely and answer on localhost. Gregale stops at 2 GB per app; Docker's is generic and sells 2 GB per vCPU.
3. **A managed service is a thin business for ordinary sessions and a reasonable one for large-memory
   ones.** At the price of Codespaces, the modelled gross margin is 30% for one developer at 8 hours a
   day on E2, 10% on the faster C4D, and 50% or more where the need is memory and not cores.
4. **A flat $20 a month cannot cover daily use.** The modelled cost of 8 hours a day is $48.
5. **Recommendation, before HMR results:** local optimization first, then bring-your-own-compute. Hold
   the managed service until measurements show a need that eviction does not meet.

## Research log

| Question                                   | Hypothesis                             | What was done                           | Result                                                                                    | Decision                                                                         |
| ------------------------------------------ | -------------------------------------- | --------------------------------------- | ----------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------- |
| Does the experience exist already?         | Remote tools make you move your source | Read each product's documentation       | Not so for Gregale, Docker Offload, Okteto and Mutagen                                    | Do not position on "keep your files local" alone                                 |
| Is a custom sync justified?                | Mature tools are good enough           | Read Mutagen's documentation and source | Open: on a Linux host it polls every 10 s, with native watches for recently changed files | Measured by the prototype                                                        |
| Can the official Mutagen build be bundled? | It is MIT                              | Read its `LICENSE`                      | Official builds since 0.17 include SSPL code; an MIT build is possible                    | Ask the user to install it, or build without `--sspl`; have the license reviewed |
| Does a flat price work?                    | $20 covers a developer                 | Model                                   | Rejected at 8 hours a day, −144% margin                                                   | Meter hours against a prepaid balance                                            |
| Do commitments fix the margin?             | A one-year commitment lowers cost      | 28% discount against modelled use       | Only above 72% use; one developer at 8 hours a day uses 26%                               | On demand until sessions can be pooled                                           |
| Is Cloudflare cheaper?                     | Yes, it bills CPU only when active     | Model                                   | Yes for sessions under 24 GiB; larger ones do not fit by default                          | Not on the HMR path without measurements                                         |

## Not established

- Every use figure is an assumption. No session was measured here, and nobody was asked what they would pay.
- The regions, and so the latency from Japan, of Docker Offload, Gregale and Codespaces.
- Whether the C4D, N4D and E2 series can all be suspended. The page on suspending does not list them in the part that was read.
- Three public pull requests about Turbopack memory in other projects could not be opened. The title of
  one says that full eviction was "measured: no help"
  ([6529seize-frontend#4684](https://github.com/6529-Collections/6529seize-frontend/pull/4684)), which is
  a reason to measure rather than to rely on Vercel's figure.
