# Next.js's deployment tests, on three adapters

Records of how Upwind, [OpenNext](https://opennext.js.org/cloudflare) and
[vinext](https://github.com/cloudflare/vinext) do in the suite Next.js runs against a deployed application.
We make Upwind. Every application was served on one machine by its adapter's own local preview, and none was
deployed.

- [`RESULTS.md`](RESULTS.md) ([日本語](RESULTS.ja.md)): the current record, with every cause of a failure.
- [`records/`](records): every record there is, those that were wrong included.
- [`auxiliary/`](auxiliary): small checks of what stands behind a group of failures.
- [`CORRECTIONS.md`](../../tools/deploy-tests/CORRECTIONS.md): what we published before and took back.

## Which cases count

A case counts for all three, or for none. It counts where `next build` and `next start`, with no adapter,
pass it in the same run. No result of an adapter has a say in it, and neither has the reason an adapter
failed: a limit of Cloudflare's runtime or of the local preview is a failure of whoever meets it, and its
class says so.

A few cases Next.js expects to fail once an adapter has deployed them (`test.failing`). Jest passes one of
them where the behaviour is wrong. They are counted apart, by the behaviour.

## How to read a failure

Each failure has one cause, and each cause one class:

| Class | Meaning                                                 |
| ----- | ------------------------------------------------------- |
| A     | Behaves otherwise than Next.js                          |
| B     | The adapter documents it as unsupported or incomplete   |
| C     | The application was not built                           |
| D     | The application was built and did not start             |
| E     | Follows from the setup we chose, among those documented |
| F     | A fault of our harness                                  |
| G     | Asks for Next.js's own internals, files or wording      |
| H     | A limit of the local preview, and not of a deployment   |
| I     | Differs from run to run                                 |
| J     | Not determined                                          |

A class is of the cause: an application that was not built because it has an Edge route, which OpenNext
documents as unsupported, is B. How many failures met no application at all is counted beside the classes.

`certainty` in `causes.json` says what a cause rests on: `shown` by a reproduction or by a change that ended
it, `read` from the error and the source, `several` for a heading over like failures that were not told
apart, and `none`. Most causes were first read in an audit of 2026-12-27
([its report](https://github.com/arkorlab/upwind/blob/e65c85ddaef4cb69a5d600ef194d134ecd5efa42/benchmarks/compatibility-audit/REPORT.md)),
whose own review found about one in five of the causes it drew filed wrong. The class is safer than the
cause, and the counts depend on neither.

## A record

| File              | What it has                                                                                                                                                      |
| ----------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `record.json`     | Its status, the date, the versions, the runs, and why it does not stand                                                                                          |
| `comparison.json` | The counts, the commits and the pinned packages, and the digest of `cases.txt`                                                                                   |
| `cases.txt`       | A line for each case that some adapter failed or that does not count: its id, its standing, in how many runs `next start` passed it, who failed it, and its name |
| `causes.json`     | Every cause, with its class and evidence, and the cause of each failure                                                                                          |

`status` is `current` for the one a count may be published from, `corrected` where the releases of a
withdrawn record were measured again, `superseded`, or `withdrawn`. No record is removed.

`tools/deploy-tests/test/records.test.ts` holds each record to its own counts, digest and causes, and
`RESULTS.md` and the documentation to the current one. It fails where a page a reader is shown gives a count
of any record in another place.

## Make a record

```console
$ gh workflow run deploy-tests.yaml --ref <branch> -f target=compare -f tests=all -f upwindRef=v0.10.0
$ gh api repos/arkorlab/upwind/actions/jobs/<id of the job "report">/logs > report.log
$ node tools/deploy-tests/src/record-comparison.ts --log report.log --output benchmarks/deployment-tests/records/<id>
```

Then write `record.json` and `causes.json`, and set the status of the record before to `superseded`. A
failure whose cause nobody has looked for is `undetermined`, and never left out.

```console
$ node tools/deploy-tests/src/write-results.ts && pnpm format:write
$ pnpm test tools/deploy-tests
```

The run takes some two hours in a fork as well, and needs no credential.
[`tools/deploy-tests`](../../tools/deploy-tests#to-compare-with) says how each adapter is set up.

## What this does not say

- How any of the three does on Cloudflare itself. Compression, image optimization and the global cache are
  simulated or absent here.
- How an application of yours does. The suite covers what Next.js's maintainers test, and leans to what is new.
- That a feature is unusable. One precondition may fail every case of a file; `auxiliary/` has examples.
