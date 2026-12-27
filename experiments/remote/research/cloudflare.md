# Where Cloudflare fits

A desk investigation. Nothing was deployed and no latency was measured.

| Part                                                          | Verdict                       | Why                                                                                                                                                                                                                                                                              |
| ------------------------------------------------------------- | ----------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Durable Objects for sessions and budget reservations          | **Good fit**                  | One object per account serializes reservations, so two agents cannot spend the same balance. [Price](https://developers.cloudflare.com/durable-objects/platform/pricing/): $0.15 per million requests past the first million; an idle object that hibernates accrues no duration |
| Workers for the control API                                   | **Good fit**                  | Off the edit path. Upwind already deploys to it                                                                                                                                                                                                                                  |
| R2 for caches and snapshots                                   | **Good fit**                  | [$0.0185 per GB-month, free egress](https://developers.cloudflare.com/r2/pricing/), against $0.13 per GiB-month for a balanced disk in Tokyo. A restore from R2 costs time, which is not measured                                                                                |
| Containers for dev servers                                    | **Possible, for small ones**  | See below                                                                                                                                                                                                                                                                        |
| A Worker between the browser and a dev server on Google Cloud | **Not without a measurement** | It adds a hop to every edit. A direct tunnel already gives private access                                                                                                                                                                                                        |

## Containers for a dev server

For: memory at $0.009 per GiB-hour, CPU billed only while active, and no bill while asleep
([pricing](https://developers.cloudflare.com/containers/pricing/)). The model puts one developer at 8 hours
a day at $23 a month, against $48 on Google Cloud. The first figure leaves out Workers, Durable Objects,
egress and snapshots, and assumes how much CPU is active.

Against:

- **Size.** [8 vCPU, 24 GiB and 40 GB of disk](https://developers.cloudflare.com/containers/platform/limits/)
  by default, more on request. The largest applications are the ones this product is for.
- **Disk.** [Local disk is temporary](https://developers.cloudflare.com/containers/concepts/). Snapshots are
  a [public beta since 2026-09-30](https://developers.cloudflare.com/changelog/product/containers/), free
  until general availability, at a price not yet announced. `node_modules` and the Turbopack cache must survive.
- **Place.** The `regions` constraint accepts APAC, not Tokyo, and belongs to the `default` scheduling
  policy, while snapshots need the `durable_object` policy. A restart
  [may land elsewhere](https://developers.cloudflare.com/containers/concepts/placement/). HMR depends on
  the round trip, so this is the main risk.
- **Path.** HTTP reaches a container through a Worker. Raw TCP is a public beta.
- **SDK.** Sandbox SDK 0.x gets [fixes until 2026-12-31 only](https://developers.cloudflare.com/sandbox/guides/2026-deprecation).
  Start on 1.0.

## Recommendation

Keep Google Cloud for the experiment. If a managed service follows, use Durable Objects for the budget and
sessions, and R2 for caches. Try Containers for sessions under 24 GiB only after measuring, from Japan:
the round trip across repeated starts, the time to resume from a snapshot, and HMR through the Worker.
