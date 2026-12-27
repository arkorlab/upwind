# Original evidence by unit

A case is a non-pending Jest registration. A gate can invert its result. One fixture can block many cases. Unknown independent cause counts are left open.

## A. Raw Jest and the workflow judge

| Metric | Upwind | OpenNext | vinext |
| --- | ---: | ---: | ---: |
| Total active cases | 4,905 | 4,905 | 4,905 |
| Raw passed | 4,776 | 3,713 | 3,670 |
| Raw failed | 129 | 1,192 | 1,235 |
| Pending, outside total | 6,161 | 6,161 | 6,161 |
| Passed in CI including gates | 4,786 | 3,715 | 3,674 |
| Failed in CI | 0 | 1,109 | 1,147 |
| Set aside by CI | 119 | 81 | 84 |

## B. Identical case sets

| Metric | Upwind | OpenNext | vinext |
| --- | ---: | ---: | ---: |
| Direct HTTP and browser sample | 25 | 25 | 25 |
| Ordinary reported pass or completed inverted body | 21 | 14 | 19 |
| Failed result or failed inverted body | 4 | 4 | 5 |
| Blocked | 0 | 7 | 1 |
| Original exploratory sample | 69 | 69 | 69 |
| Ordinary reported pass or completed inverted body | 65 | 47 | 60 |
| Failed result or failed inverted body | 4 | 15 | 8 |
| Blocked | 0 | 7 | 1 |
| Automated HTTP or browser candidates | 731 | 731 | 731 |
| Ordinary reported pass or completed inverted body | 729 | 594 | 636 |
| Failed result or failed inverted body | 0 | 24 | 76 |
| Blocked | 2 | 113 | 19 |

The 25 cases are a subset of 69. The separate source screen selects candidates mechanically and can include nonportable setup. See behavioral.txt, the methodology and COUNTERREVIEW. No population estimate.

## C. Local deployment and case signals

| Metric | Upwind | OpenNext | vinext |
| --- | ---: | ---: | ---: |
| Files with a stopped attempt | unrecorded | 108 | 39 |
| Of those, files with failed verdicts | unrecorded | 53 | 36 |
| Blocked by build, cases | 0 | 557 | 171 |
| Blocked by startup, cases | 4 | 0 | 4 |
| Failure with explicit expect(received) matcher | 65 | 374 | 788 |
| Explicit matcher located in source | 65 | 374 | 788 |
| Of those, expected 200 and received 500 | 0 | 57 | 29 |
| All failed assertions including non-Jest checks | unknown | unknown | unknown |
| Jest pass with inverted failed body | 4 | 7 | 5 |

Rows above overlap. A matched Jest assertion is a signal and may itself concern setup or a compiler diagnostic. A missing match does not exclude an assertion failure.

## D. Cause or scope assigned to affected cases

| Metric | Upwind | OpenNext | vinext |
| --- | ---: | ---: | ---: |
| 01. Configuration errors | 0 | 28 | 38 |
| 02. Harness errors | 1 | 1 | 3 |
| 03. Missing setup | 0 | 0 | 4 |
| 04. Implementation specific | 81 | 81 | 111 |
| 05. Vercel infrastructure | 97 | 72 | 70 |
| 06. Upstream test bug | 0 | 0 | 0 |
| 07. Local preview | 18 | 13 | 15 |
| 08. Environment or resource | 0 | 6 | 0 |
| 09. Flaky, separately attributed | 0 | 0 | 0 |
| 10. Documented unsupported scope | 0 | 538 | 41 |
| 11. Confirmed behavioral differences including public build requirements | 3 | 9 | 128 |
| 12. Confirmed adapter bug | 0 | 35 | 0 |
| 14. Unresolved | 4 | 491 | 900 |
| Pass without assigned category | 4,701 | 3,631 | 3,595 |
| Not applicable to a portable score, 04 or 05 only | 178 | 153 | 181 |
| All independent root causes | unknown | unknown | unknown |
| Isolated implementation defects, confirmed minimum | 0 | 2 | 0 |

Codes above, excluding the last three rows, partition all active cases. 13 is a separate execution flag. A recorded behavior does not identify the responsible package. A zero indicates no separate attribution at the stated threshold. EXIF variability is shown separately in targeted.csv. The scope row is an observed minimum, never a product-specific score adjustment.

## Mutually exclusive execution outcomes

| Metric | Upwind | OpenNext | vinext |
| --- | ---: | ---: | ---: |
| Ordinary reported passes | 4,693 | 3,627 | 3,588 |
| Inverted body completed | 10 | 7 | 8 |
| Empty callback | 50 | 50 | 48 |
| Constant assertion | 1 | 1 | 1 |
| Forced pass | 28 | 28 | 28 |
| Blocked | 4 | 557 | 175 |
| Inverted body failed | 4 | 7 | 5 |
| Other failed results | 115 | 628 | 1,052 |
| Total active cases | 4,905 | 4,905 | 4,905 |

The first row is a residual, not proof that each body meaningfully exercised a feature. Raw and CI outcomes remain available for every ID.
