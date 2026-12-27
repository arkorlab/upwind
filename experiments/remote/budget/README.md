# Budget controller prototype

An experiment for Upwind Remote: can a developer set a maximum spend, such as USD 20, and be sure of
it? Nothing here is part of `upwind`, talks to a cloud, or has been deployed. The provider is a mock.

**Finding:** yes, for the bill. A customer's charge can be held to a cap exactly, through every failure
tested here, by reserving money before the compute it pays for runs. What the operator pays the
provider cannot be held to the same number. It can be bounded, and the difference is the operator's.

```bash
# Node.js 24 or later, and nothing to install
npm test
npm run simulate    # writes results/simulation.json
npm run typecheck   # needs `pnpm install` at the root of the repository
```

These are not in the repository's CI.

## How it works

A session runs on a **lease**: five minutes, approved one at a time.

1. `Ledger.open` checks every cap and reserves the price of the first lease, one minute of grace to
   stop the machine in, and the price of keeping its saved state. This is one SQLite transaction. Only
   then may a machine be created.
2. The worker on the machine renews each minute. A renewal reserves up to the new end of the lease. If
   the whole lease does not fit, it is given the part that does, and the developer is warned.
3. When a lease ends, the worker saves the session's state and turns the machine off.
4. The provider's meter says how long the machine ran. That is charged **out of the reservation**, and
   the rest is given back once the machine has stopped and all of its usage is in.

The rule that makes the cap hold: for every cap, `charged + reserved <= cap`, checked in the
transaction that reserves. The database refuses a charge above its own reservation (a `CHECK`).

Three things stop a machine, and each works without the ones before it:

| What                     | Stops it                           | Works when                                  |
| ------------------------ | ---------------------------------- | ------------------------------------------- |
| Worker, on the machine   | 30 seconds before the lease ends   | the controller cannot be reached            |
| Supervisor, off it       | on the first sweep after the lease | the worker has crashed or been killed       |
| The provider's own limit | at the session's maximum duration  | the worker and the controller are both gone |

`ledger.ts` decides, `supervisor.ts` makes the machines agree with it, `worker.ts` runs beside the
development server, and `mock-provider.ts` fails on demand.

## What was asked, and what happens

| Failure                               | Result                                                                                                                                          |
| ------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------- |
| Many agents ask for the last budget   | 16 operating-system processes ask at one moment for a balance that fits 5. Five are granted. With the transaction taken out, all 16 are.        |
| Network interruption                  | The session survives one of up to 3 min 28 s (simulated). In a longer one, the worker stops the machine within the lease.                       |
| Delayed metering                      | The reservation stays until the usage is in, so nobody else can spend it. There is no timeout: releasing it early is how a cap would be broken. |
| Duplicate usage events                | Usage is stretches of time, merged. Repeated, reordered and overlapping records charge once.                                                    |
| Worker crash                          | The supervisor stops the machine when its lease ends. Its unsaved remote state is lost.                                                         |
| Failed shutdown                       | The charge stops at the lease and its grace. The operator pays for the rest, up to the provider's own limit.                                    |
| Budget runs out during a session      | A warning, then the state is saved, then the machine stops. Money added after the warning lets it go on.                                        |
| No balance at the start               | Refused, naming the cap in the way. Nothing is created, and the caller can run locally.                                                         |
| Controller killed after reserving     | The next sweep finds no machine and gives the money back.                                                                                       |
| Machine created after it was given up | It is stopped, and nobody is charged.                                                                                                           |

`test/random.test.ts` then mixes these in 200 seeded runs, and checks the caps after every step.

The caps are prepaid balance, monthly limits for the account, a project and an agent, a maximum for one
session, a maximum duration and a number of sessions at once. Idle sessions are suspended. Automatic
top-up is off until it is turned on, has its own monthly maximum, and turns itself off when a payment is
declined. `Ledger.estimate` answers the price and the remaining time before anything starts.

**Local files:** no part of this reads or writes the developer's source tree, so running out of budget
cannot touch it. The saved state is the remote machine's, and a save that fails is reported as no save.
What resuming from it needs is the session prototype's to build, and is not tested here.

## What it costs

Simulated, at a made-up USD 0.60 an hour (`results/simulation.json`). These are not measurements.

| Lease  | Reserved for one session | Renewals an hour | Longest outage survived | Worker crash: runs on for |
| ------ | ------------------------ | ---------------- | ----------------------- | ------------------------- |
| 1 min  | $0.02                    | 241              | 14 s                    | 1 min                     |
| 2 min  | $0.03                    | 121              | 58 s                    | 2 min                     |
| 5 min  | $0.06                    | 61               | 3 min 28 s              | 5 min                     |
| 10 min | $0.11                    | 61               | 8 min 28 s              | 10 min                    |
| 15 min | $0.16                    | 61               | 13 min 28 s             | 15 min                    |

- **Five minutes** is the default: it outlives a short network failure and ties up little money.
- The lease does not change how much of a budget is usable. One session spends $0.985 of $1, and five
  spend $0.927. What is left is the grace and the time to save, about 1.5 minutes for each session.
- If the worker and the controller are both gone, the machine runs until the provider's limit. With a
  maximum of 8 hours, the customer is charged $0.16 or less and the provider bills $4.81. **The maximum
  duration, and not the lease, decides the operator's worst loss.**

Reading the meter and stopping at the limit, for the same $1:

| Metering delay | 1 session | 5 sessions |
| -------------- | --------- | ---------- |
| none           | $1.00     | $1.00      |
| 10 min         | $1.10     | $1.50      |
| 60 min         | $1.60     | $4.00      |

The overrun is the delay, times the price, times the number of agents.

## What Google Cloud does already

Read on 27 December 2026.

- Budgets [do not cap spending](https://docs.cloud.google.com/billing/docs/how-to/budgets), and their
  notifications can be hours late.
- [Spend caps](https://docs.cloud.google.com/billing/docs/how-to/budgets-spend-caps) do pause a service,
  but Compute Engine is not among the services listed, and overage from the delay is billed.
- A VM can be given [a time to end](https://docs.cloud.google.com/compute/docs/instances/limit-vm-runtime),
  30 seconds to 120 days ahead, and may end up to 30 seconds late. Use `terminationTime` and not
  `maxRunDuration`, which starts again when a stopped VM is started.
- A VM is billed for [at least one minute](https://cloud.google.com/products/compute/pricing). The mock
  bills this to the operator, not to the customer.

## Decisions

| Decision                                     | Rejected                       | Why                                                                                                             |
| -------------------------------------------- | ------------------------------ | --------------------------------------------------------------------------------------------------------------- |
| Charge what the provider metered             | What the worker reports        | The machine's user has root on it, and could report nothing.                                                    |
| Set a lease to a time                        | Add minutes to it              | A renewal delivered twice would reserve twice.                                                                  |
| Send a lease as a duration                   | A time of day                  | The two clocks may disagree. The worker counts from before it asked, so a slow answer only shortens the lease.  |
| Keep the reservation until the machine stops | Release it when the lease ends | The machine may still be running.                                                                               |
| Reserve for saved state at the start         | Charge for it after            | A session that ends for lack of money would have none left to keep its state with.                              |
| SQLite                                       | A server database              | The model needs one serialized transaction and no more. A Durable Object's SQLite storage should fit; untested. |

## What is not solved

- **Network traffic.** Time has a maximum price, and traffic does not: at 1 Gbps a machine can send
  450 GB in an hour. The hourly price has to include a traffic allowance, and something outside the
  machine has to enforce it. Without that, the operator's cost has no useful bound.
- **Saved state is not deleted here.** Its price is reserved for a fixed time, and nothing yet removes it
  when that time is over.
- **A real provider.** Late metering, API errors and slow stops are imitated, and Compute Engine was not
  used. The first real test is to kill the worker and the controller and see that the VM ends.
- **Holds with no end.** If final usage never arrives, the money stays reserved until a person looks.
- **Access.** Nothing authenticates a worker. It must be able to renew its own session and nothing else.
- Payments, refunds, taxes and invoices.

## Next

Put `Provider` over Compute Engine in the session prototype, with `terminationTime` set on every VM, and
repeat the worker crash and the failed shutdown there within the experiment's budget.
