# Compatibility audit

**English report:** [REPORT.md](REPORT.md) · **日本語の報告：** [REPORT.ja.md](REPORT.ja.md)

An audit of the comparison of Upwind 0.9.0, `@opennextjs/cloudflare` 1.21.2 and vinext 1.4.9 on Next.js
16.5.3 that upwind.surf had published until 2026-12-27, and the same measurement made again with our mistakes
put right. We make Upwind.

Of the 4,778 cases of Next.js's deployment tests that `next start` passes, **Upwind fails 20, OpenNext 948 and
vinext 1,109**, each in its local preview. Published before: 0, 1,109 and 1,147.

| File                                   | What it holds                                                                                          |
| -------------------------------------- | ------------------------------------------------------------------------------------------------------ |
| [REPORT.md](REPORT.md)                 | What was wrong, the corrected numbers, whose each failure is, and what may be said                     |
| [METHODOLOGY.md](METHODOLOGY.md)       | Which cases count, how each tool was set up, how causes were found, and what is not covered            |
| [FINDINGS.md](FINDINGS.md)             | Every cause of a failure: its error, evidence, and what is uncertain. Written by `scripts/findings.ts` |
| [CLAIMS.md](CLAIMS.md)                 | Every sentence we had published about the three, rated, with what replaces it                          |
| [AUDIT_PROGRESS.md](AUDIT_PROGRESS.md) | The log of the work: runs, decisions and what was blocked                                              |
| [`results/`](results)                  | One line a case, before and after, and the tables as JSON                                              |
| [`classification/`](classification)    | The causes as we wrote them, which `scripts/results.ts` reads                                          |
| [`reproductions/`](reproductions)      | Small applications that show a cause apart from the suite                                              |
| [`scripts/`](scripts)                  | What makes `results/` from the artifacts of the runs                                                   |

## Look up a case

[`results/case-matrix.csv`](results/case-matrix.csv) has a line for each of the 4,905 cases that ran: whether
`next start` passes it, what each tool did in the published run and in the corrected one, and the ID of the
cause, which [FINDINGS.md](FINDINGS.md) explains.

| File                                                       | What it holds                                                  |
| ---------------------------------------------------------- | -------------------------------------------------------------- |
| [`original-summary.json`](results/original-summary.json)   | The published runs, counted again from their artifacts         |
| [`corrected-summary.json`](results/corrected-summary.json) | The corrected run, by every way of counting in the methodology |
| [`root-causes.json`](results/root-causes.json)             | Every cause with its cases                                     |
| [`excluded-cases.csv`](results/excluded-cases.csv)         | The cases that count for nobody, with the reason               |
| [`unresolved-cases.csv`](results/unresolved-cases.csv)     | The failures whose cause we did not find                       |
| [`diagnostics/`](results/diagnostics)                      | Experiments. None of them is a result of the comparison        |

## Check it

[The report](REPORT.md#10-how-to-reproduce-it) has the commands. If you maintain OpenNext or vinext and we have
set your tool up otherwise than you would, or filed a failure under a wrong cause,
[an issue](https://github.com/arkorlab/upwind/issues) with the case's ID is all we need.
