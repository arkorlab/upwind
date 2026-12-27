# Locating historical Jest failures

[locations.csv](locations.csv) indexes **all 2,556 reported failures** from the three original full runs, one row per adapter and case ID. The lookup key in [the matrix](../../results/case-matrix.csv) is `(adapter, id)`. A location can explain where a mismatch was reported while its cause is still unknown. The index is independent of adapter-specific scoring rules. It does not replace any test outcome.

| Observation from the first diagnostic per unique registration | Upwind | OpenNext | vinext |
| ------------------------------------------------------------- | -----: | -------: | -----: |
| Raw failed registrations, including ambiguous titles          |    129 |    1,192 |  1,235 |
| Matched exactly one diagnostic heading                        |    129 |    1,178 |  1,222 |
| Multiple diagnostics under one unique registration            |      0 |        8 |     13 |
| Repeated title, individual assignment withheld                |      0 |        6 |      0 |
| Location with a frame in an allowed file                      |    120 |    1,170 |  1,220 |
| Also has a marked statement matched against pinned source     |    116 |    1,071 |  1,210 |
| Explicit Jest matcher with both frame and source statement    |     65 |      374 |    788 |
| Of these, direct numeric status pairs extracted               |      1 |       68 |     65 |
| Of those pairs, expected 200 and received 500                 |      0 |       57 |     29 |

Only the three heading categories partition these rows. Matching the first diagnostic means the first one printed for that heading. The log order cannot establish causal ordering. For example, vinext has 12 cases with deployment script errors followed by an uninitialized instance and OpenNext has six. These are 18 affected registrations. There are also two OpenNext registrations with multiple Jest matcher failures each. Counts refer to cases containing a matched assertion and give a lower bound on **reported assertion failures**. This excludes custom checks, cases suppressed by expected-failure semantics, and browser exceptions without a matcher. The checks can concern build systems, infrastructure or expected diagnostics. No count here is a number of product defects.

## How to interpret a row

- Use `job` and `log_line` in the full text of the job from the Actions logs ZIP. Numbers are one-based. A pipe separates candidate headings. The script verifies the ordered candidate list against the matrix, including all six ambiguous registrations of one title. Those six OpenNext rows are deliberately left without separate cause or location readings in this table. Zero rows lacked headings.
- A parent-runner message split two case titles and 28 first diagnostics. Only a paired, exact suite-specific failure line and zero-retry suffix can be removed to rejoin the text. The two `restored` fields record this. Source and heading references always point to the original log, including when a split is repaired.
- `first_kind` and `additional_kinds` are labels from a fixed vocabulary. A matcher must open the diagnostic. A matcher appearing inside a build transcript does not qualify. Matching a frame requires an exact path under the pinned Next.js `test/` tree with a valid line. `source_role=self` means the suite file. `import` allows a direct sibling test required by a wrapper and the imported trailing-slash helper. `helper` is a short list of Next test utilities. The latter two use `other_path` relative to `test/`. Unmatched fields are empty. The script stops at a nested cause to avoid misreading a secondary URL-parsing error in the deployment wrapper.
- `frame_log_line` and `echo_log_line` distinguish the stack frame from the marked line printed by Jest. Preference goes to a frame with a matching source line and caret. Ties prefer test code over a shared helper, then the first frame. The script compares the trimmed line with the Git blob from [Next.js 16.5.3](https://github.com/vercel/next.js/tree/975316f40fa35190800c810527eeeeba42f09310/test). A frame without an echo is a lead only. `matcher_statement=1` further requires an explicit Jest matcher heading and a source line containing the assertion call or matching method. Five OpenNext readings point to shared assertions in `test/lib/next-test-utils.ts` lines 2092 and 2224. The other 1,222 point to suite or directly imported code.
- Status values require a direct `expect(res.status).toBe(200)` style literal on the matched line, a matching expected value and two consecutive numeric expected/received lines in the first nine lines. A small allowlist also recognizes `r`, `resp`, `response` and `statusCode`. Other forms are omitted. This records what the test compared. It cannot establish the status seen by another client or the underlying cause. Neither raw messages nor HTML are exported.

## Two checks on attribution

The vinext deployment-skew failure `604ee25f81641f8113d96b04` links to job 159974810660 line 2172. Its test-file frame at log line 2435 is [the beforeAll start call](https://github.com/vercel/next.js/blob/975316f40fa35190800c810527eeeeba42f09310/test/e2e/app-dir/segment-cache/deployment-skew/deployment-skew.test.ts#L70-L76). It does not show an executed header assertion. Parent stack frames link the same case to the custom-deploy wrapper at `lib/next-modes/next-deploy.ts:229`.

All three products hit the Vercel-only runtime-log refusal on all 30 middleware trace registrations. OpenNext cases `6372a7c5282db568705b623e` and `a19d44d3182c086ab55e703b` nevertheless received failed verdicts while the other products were set aside. In OpenNext job 159930228081, lines 3000–3035 and 3887–3922 show every one of 36 polls refused for each case. The old symptom matcher required the incomplete-capture message. Next emitted the other [span-collection diagnostic](https://github.com/vercel/next.js/blob/975316f40fa35190800c810527eeeeba42f09310/test/lib/otel-span-capture.ts#L357-L368) because the trace-ID list was empty. There is a separate application-level signal. The [external rewrite assertions](https://github.com/vercel/next.js/blob/975316f40fa35190800c810527eeeeba42f09310/test/e2e/app-dir/otel-middleware-trace/otel-middleware-trace.test.ts#L981-L988) reached the span check after the HTTP status and internal-header checks. With body mode `none`, an empty list indicates a missing or empty `x-mw-trace-id` [response header](https://github.com/vercel/next.js/blob/975316f40fa35190800c810527eeeeba42f09310/test/e2e/app-dir/otel-middleware-trace/otel-middleware-trace.test.ts#L166-L179). The unavailable log reader prevents a same-oracle span comparison. These observations cannot identify which component altered the header.

## Reproduction

Run in the audit directory with Python 3.11+, Git, the evidence folder and a Next.js checkout as in the [audit README](../../README.md). The diagnostic matrix must already exist. The script reads the extracted job logs and `jobs` metadata. It does not independently authenticate them. Run the historical and corrected cohorts separately. It prints a separate tally for rows currently coded 14 without using that category to select locations.

```sh
python3 reproductions/assertions/test_locations.py
python3 reproductions/assertions/inspect_failures.py "$D" "$N" results/case-matrix.csv "$D/locations.csv"
cmp "$D/locations.csv" reproductions/assertions/locations.csv
python3 reproductions/assertions/inspect_failures.py "$D" "$N" results/corrected/case-matrix.csv "$D/corrected-locations.csv"
```
