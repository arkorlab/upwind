# Independent check of the four historical runs

The three products registered the same cases. The historical judge then removed different rows for
each product. Upwind's zero is the number of failures left after that review. Its saved Jest files
contain 129 failures across 19 suites.

| Product and run                                                                           | Raw pass | Raw fail | Historical pass | Deploy gates | Reviewed failures set aside | Failures left |
| ----------------------------------------------------------------------------------------- | -------: | -------: | --------------: | -----------: | --------------------------: | ------------: |
| Upwind [51968340983](https://github.com/arkorlab/upwind/actions/runs/51968340983)         |    4,776 |      129 |           4,776 |           10 |                         119 |             0 |
| OpenNext [51734164043](https://github.com/arkorlab/upwind/actions/runs/51734164043)       |    3,713 |    1,192 |           3,709 |            6 |                          81 |         1,109 |
| vinext [51748103096](https://github.com/arkorlab/upwind/actions/runs/51748103096)         |    3,670 |    1,235 |           3,667 |            7 |                          84 |         1,147 |
| Earlier Upwind [51758240320](https://github.com/arkorlab/upwind/actions/runs/51758240320) |    4,775 |      130 |           4,775 |           10 |                         120 |             0 |

The judge credited the ten known inverted cases when their bodies completed. It counted a green
Jest result on these same cases as a failure, moving four OpenNext and three vinext passes to
"failures left". The historical pass total above excludes the separate deploy-gate column.

## What matches

The [reader](verify.py) derives [counts](recount.json) from 256 shard ZIPs and four log ZIPs.
Across all four runs, the reader checked each shard's listed files against its saved files,
rejected repeated paths, checked metadata, and compared complete tuples and the pending set.
It found 1,288 unique suites per run, including 322 with only pending cases. No listed file was
absent, unreadable, interrupted or marked with a runtime error. All 6,161 inactive cases were
`pending`. No case had a separate `todo`, `disabled` or `skipped` status in these files.
The [upstream deploy manifest](https://github.com/vercel/next.js/blob/975316f40fa35190800c810527eeeeba42f09310/test/deploy-tests-manifest.json)
excludes 25 entire files before this inventory. Of 18 names labelled `failed` and 33 labelled
`flakey`, 16 and 28 respectively match pending rows. The other seven names have no exact match
in the inventory. No manifest label by itself proves why a registered case was pending.

| Selection  |   Rows | Distinct (suite, full name) | Repeated pairs | Extra occurrences |
| ---------- | -----: | --------------------------: | -------------: | ----------------: |
| Registered | 11,066 |                      10,817 |            132 |               249 |
| Pending    |  6,161 |                       5,924 |            124 |               237 |
| Active     |  4,905 |                       4,893 |              8 |                12 |

The active set has 4,615 distinct full names without a suite path. Seven pairs occur twice and one
occurs six times. All occurrences of each pair have the same raw status within each run. The
one-based occurrence in result order preserves all rows. It cannot tell apart hidden parameters
that have the same test name. All four runs share the same shard assignment, ancestor titles,
titles and occurrence IDs. The active-set digest under the [audit ID rule](../../METHODOLOGY.md)
is `81415f60352a86ecb4bbaa7d91014a47dbed8c901965a47ed2a0ba1c7665bda8`.
The JSON also has the registered and pending digests, repeated active names, and joint raw statuses
in Upwind / OpenNext / vinext / earlier Upwind order.

## Why the exclusions differ

The [historical classifier](https://github.com/arkorlab/upwind/blob/fd7aef262fa5370133a86a15c667fbd394aa3853/tools/deploy-tests/src/judge.ts)
looks up a review by name or suite and checks the failure symptom and sometimes sibling cases.
The [target mapping](https://github.com/arkorlab/upwind/blob/fd7aef262fa5370133a86a15c667fbd394aa3853/tools/deploy-tests/src/reviewed.ts)
puts all three local targets on the Cloudflare branch of these rules. The symptom-dependent
selection yields different denominators even with identical case IDs.

| Outcome for the 119 Upwind exclusions   | OpenNext | vinext |
| --------------------------------------- | -------: | -----: |
| Also excluded                           |       81 |     83 |
| Passed                                  |        4 |      2 |
| Failed and retained                     |       34 |     34 |
| Additional exclusions outside these 119 |        0 |      1 |

The 34 retained OpenNext failures cover cache headers (19), log access (6), compression (5),
native addons (2) and SVG rejection (2). The 34 for vinext cover cache headers (25), native addons
(4), instrumentation (3), wildcard bot prefetch (1) and SVG rejection (1). These are the
historical review labels associated with the failures. A rejected symptom match may reflect an
earlier build stop, a different failing assertion or an unmet prerequisite. It does not prove an
adapter defect. The differing counts alone do not establish intentional favoritism.

The next table holds the ten historical gate decisions in place and varies only which IDs are
removed across all three products. Each cell counts historical passes plus credited gates. Every
other remaining row counts against the denominator, including formerly excluded failures.

| Removed IDs                        | Remaining per adapter | Upwind | OpenNext | vinext |
| ---------------------------------- | --------------------: | -----: | -------: | -----: |
| Excluded by all three (65)         |                 4,840 |  4,786 |    3,715 |  3,674 |
| Excluded by Upwind (119)           |                 4,786 |  4,786 |    3,711 |  3,672 |
| Excluded by any of the three (120) |                 4,785 |  4,785 |    3,710 |  3,672 |

These after-the-fact choices illustrate sensitivity. They keep placeholders, blocked fixtures
and undetected inversions, and cannot support a product ranking. A behavioral study needs agreed
assertions, comparable fixture setup and a separate record for failures before the assertion.

## Green results with little or inverted evidence

[The case-level table](gates.csv) joins on suite, full name and one-based occurrence. It covers
93 selected IDs, based on the pinned source and the original runs. The labels are scoped to these
runs only. Static analysis can miss conditional early returns, helpers or dynamically created cases.

- 23 empty callbacks come from `skipDeployment` in
  [nextTestSetup](https://github.com/vercel/next.js/blob/975316f40fa35190800c810527eeeeba42f09310/test/lib/e2e-utils/index.ts#L382-L390).
  The suite files contribute 27 further empty callbacks and one `expect(true).toBe(true)`.
  Two empty callbacks in `module-ids` failed during vinext setup. They remain indeterminate there.
  Fixture setup may still have run for a placeholder.
- 28 more raw passes per product follow from the
  [lazy force-gate branch](https://github.com/vercel/next.js/blob/975316f40fa35190800c810527eeeeba42f09310/test/lib/gate/runtime.ts#L281-L301).
  Thirteen native-proxy cases require either `!deploy` or `start`, both false. Two resume-data
  cases require `start`. The remaining thirteen on-demand recovery cases require Cache Components,
  disabled for that fixture in the ordinary configuration. Mixed static and config-dependent
  expressions are evaluated at runtime. A false result returns success without calling the body.
  OpenNext and vinext each logged the latter 15 warnings. The other counts are source-based
  inferences. Successful suites generally omit their console output.
- 14 inverted cases include the ten historical deploy gates, three other static conditions and
  one partial-prefetch variant. In the CSV, `expected-failure` means Jest accepted a thrown error,
  and `unexpected-pass` means the callback completed and Jest refused the success. An error
  accepted by the gate may have occurred before the intended assertion. On Upwind the four
  additional green cases concern the reserved Pages error route, GET caching, client redirects,
  and the partial-prefetch variant of cached navigation. In the last case the wrapper sets
  `__NEXT_PARTIAL_PREFETCHING=true`, making `!partialPrefetchingGlobal` false. This last reading
  assumes normal fixture config resolution. vinext's setup failed first on that case.
  The reserved-route check has a separate [control](../upwind/).

The [configuration probe](config_probe.py) used Node 24.22.3 and Next 16.5.3's own
`load-config-child.js` with copies of three fixture configs. Cache Components resolved false
for on-demand recovery. In the other two fixtures toggling the wrapper variable changed
partial prefetching from false to true. This is an offline configuration check. It cannot recover
every environment value from a historical worker.

## Timing and retries

All 1,288 suite starts in each run say `retry 0/0`. Each has one matching finish or terminal
failure. Upwind shard 56 had a saved passing native TypeScript ESM build-error test, then the
watchdog ended its Jest process after waiting 300 seconds beyond the last result. The log records
SIGKILL. That explains the 20 terminal failures versus 19 failed result files. The raw runners
exited nonzero on 17 Upwind, 63 OpenNext, 64 vinext and 16 earlier Upwind shards.

The workflow cuts long log lines and does not emit a full JSON report for every suite. In complete
inline Jest reports, all active rows had one invocation and zero retry reasons.

| Evidence                                | Upwind | OpenNext | vinext | Earlier Upwind |
| --------------------------------------- | -----: | -------: | -----: | -------------: |
| Complete inline JSON reports            |     16 |      129 |    235 |             15 |
| Active rows with invocation evidence    |    112 |      762 |  1,065 |            111 |
| Visible timestamped retry messages      |  1,187 |    1,437 |  2,015 |          1,181 |
| Truncated EXIF value test duration (ms) |  1,817 |       47 |  5,002 |          5,002 |

The visible messages include [in-test polling](https://github.com/vercel/next.js/blob/975316f40fa35190800c810527eeeeba42f09310/test/lib/next-test-utils.ts#L928-L959).
Log coverage varies with failures. These counts cannot measure comparative retry rates, and
the remaining cases lack complete invocation evidence. The only saved case outcome that changed
between the two Upwind runs was
[the truncated EXIF test](https://github.com/vercel/next.js/blob/975316f40fa35190800c810527eeeeba42f09310/test/e2e/app-dir/image-optimizer-sanitize-exif/image-optimizer-sanitize-exif.test.ts#L13).
It has a five-second request timeout and logged a timeout in the earlier run. vinext excluded
that same ID. The Upwind runs used different commits. Two observations cannot isolate a timing
effect from a source change or estimate a flake rate.

## Reproduce

From the Upwind repository root, use Python 3.10+ and a clean Next.js checkout at
`975316f40fa35190800c810527eeeeba42f09310`. Each `$EVIDENCE/<run>/` needs `1.zip` through
`64.zip` and `logs.zip`. The reader checks member CRCs. Use the [main audit](../../README.md)
for the artifact digest and job inventories. The optional final comparison checks all 14,715
historical active rows against the other reader by ID, product, shard, raw status and verdict.

```sh
stats=benchmarks/compatibility-audit/reproductions/stats
python3 "$stats/verify.py" "$EVIDENCE" "$NEXTJS" --out "$stats" \
  --compare benchmarks/compatibility-audit/results/case-matrix.csv
python3 "$stats/config_probe.py" "$NEXTJS" node_modules/.pnpm/next@16.5.3_*/node_modules
```

The configuration check needs Node and the locally installed Next.js package. It evaluates pinned
fixture configs in temporary directories. Neither command deploys an application.
