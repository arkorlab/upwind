# Corrected evidence by unit

A case is a non-pending Jest registration. A gate can invert its result. One fixture can block many cases. Unknown independent cause counts are left open.

## A. Raw Jest and the workflow judge

| Metric | Upwind | OpenNext | vinext |
| --- | ---: | ---: | ---: |
| Total active cases | 4,905 | 4,905 | 4,905 |
| Raw passed | 4,777 | 3,766 | 3,707 |
| Raw failed | 128 | 1,139 | 1,198 |
| Pending, outside total | 6,161 | 6,161 | 6,161 |
| Passed in CI including gates | 4,786 | 3,769 | 3,712 |
| Failed in CI | 1 | 1,053 | 1,109 |
| Set aside by CI | 118 | 83 | 84 |

## B. Identical case sets

| Metric | Upwind | OpenNext | vinext |
| --- | ---: | ---: | ---: |
| Direct HTTP and browser sample | 25 | 25 | 25 |
| Ordinary reported pass or completed inverted body | 21 | 21 | 20 |
| Failed result or failed inverted body | 4 | 4 | 5 |
| Blocked | 0 | 0 | 0 |
| Original exploratory sample | 69 | 69 | 69 |
| Ordinary reported pass or completed inverted body | 65 | 61 | 61 |
| Failed result or failed inverted body | 4 | 8 | 8 |
| Blocked | 0 | 0 | 0 |
| Automated HTTP or browser candidates | 731 | 731 | 731 |
| Ordinary reported pass or completed inverted body | 729 | 614 | 636 |
| Failed result or failed inverted body | 0 | 19 | 76 |
| Blocked | 2 | 98 | 19 |

The 25 cases are a subset of 69. The separate source screen selects candidates mechanically and can include nonportable setup. See behavioral.txt, the methodology and COUNTERREVIEW. No population estimate.

## C. Local deployment and case signals

| Metric | Upwind | OpenNext | vinext |
| --- | ---: | ---: | ---: |
| Files with a stopped attempt | 58 | 103 | 38 |
| Of those, files with failed verdicts | 0 | 48 | 35 |
| Failed build attempts | 69 | 121 | 43 |
| Failed launch attempts | 2 | 1 | 1 |
| Served attempts | 1,024 | 973 | 1,051 |
| Files with served and stopped attempts | 7 | 11 | 2 |
| Blocked by build, cases | 0 | 538 | 171 |
| Blocked by startup, cases | 4 | 1 | 3 |
| Failure with explicit expect(received) matcher | 65 | 349 | 746 |
| Explicit matcher located in source | 65 | 349 | 746 |
| Of those, expected 200 and received 500 | 0 | 57 | 29 |
| All failed assertions including non-Jest checks | unknown | unknown | unknown |
| Jest pass with inverted failed body | 4 | 7 | 5 |
| Jest pass with zero passing assertions | 276 | 235 | 230 |
| Multiple Jest invocations | 0 | 0 | 0 |

Rows above overlap. A matched Jest assertion is a signal and may itself concern setup or a compiler diagnostic. A missing match does not exclude an assertion failure.

## D. Cause or scope assigned to affected cases

| Metric | Upwind | OpenNext | vinext |
| --- | ---: | ---: | ---: |
| 01. Configuration errors | 0 | 0 | 0 |
| 02. Harness errors | 0 | 0 | 1 |
| 03. Missing setup | 0 | 0 | 4 |
| 04. Implementation specific | 81 | 81 | 111 |
| 05. Vercel infrastructure | 97 | 72 | 70 |
| 06. Upstream test bug | 0 | 0 | 0 |
| 07. Local preview | 17 | 15 | 15 |
| 08. Environment or resource | 0 | 1 | 0 |
| 09. Flaky, separately attributed | 0 | 0 | 0 |
| 10. Documented unsupported scope | 0 | 538 | 41 |
| 11. Confirmed behavioral differences including public build requirements | 4 | 9 | 128 |
| 12. Confirmed adapter bug | 0 | 35 | 0 |
| 14. Unresolved | 4 | 469 | 902 |
| Pass without assigned category | 4,702 | 3,685 | 3,633 |
| Not applicable to a portable score, 04 or 05 only | 178 | 153 | 181 |
| All independent root causes | unknown | unknown | unknown |
| Isolated implementation defects, confirmed minimum | 0 | 2 | 0 |

Codes above, excluding the last three rows, partition all active cases. 13 is a separate execution flag. A recorded behavior does not identify the responsible package. A zero indicates no separate attribution at the stated threshold. EXIF variability is shown separately in targeted.csv. The scope row is an observed minimum, never a product-specific score adjustment.

## Mutually exclusive execution outcomes

| Metric | Upwind | OpenNext | vinext |
| --- | ---: | ---: | ---: |
| Ordinary reported passes | 4,694 | 3,680 | 3,625 |
| Inverted body completed | 10 | 7 | 8 |
| Empty callback | 50 | 50 | 48 |
| Constant assertion | 1 | 1 | 1 |
| Forced pass | 28 | 28 | 28 |
| Blocked | 4 | 539 | 174 |
| Inverted body failed | 4 | 7 | 5 |
| Other failed results | 114 | 593 | 1,016 |
| Total active cases | 4,905 | 4,905 | 4,905 |

The first row is a residual, not proof that each body meaningfully exercised a feature. Raw and CI outcomes remain available for every ID.
