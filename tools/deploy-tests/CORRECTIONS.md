# Corrections to published results

What we published from these runs and took back, with what was wrong. Nothing is removed from this file.

## 2026-12-29: the comparison of Upwind, OpenNext and vinext

**Withdrawn:** the counts below, the claim that Upwind fails none of Next.js's deployment tests, and every
ranking that rested on them. They were published from 2026-12-25 on upwind.surf, in the READMEs, on npm and
in the Agent Skill. The README of `upwind` 0.10.0 on npm still has them, since a published version cannot
be changed.

### What was published

Next.js 16.5.3, Node.js 24, each tool's own local preview on workerd, 4,905 cases in 1,288 test files.
Nothing was deployed to Cloudflare.

| Withdrawn        | Upwind 0.9.0                                                               | OpenNext 1.21.2                                                            | vinext 1.4.9                                                               |
| ---------------- | -------------------------------------------------------------------------- | -------------------------------------------------------------------------- | -------------------------------------------------------------------------- |
| Passed           | 4,786                                                                      | 3,715                                                                      | 3,674                                                                      |
| Failed           | 0                                                                          | 1,109                                                                      | 1,147                                                                      |
| Not counted      | 119                                                                        | 81                                                                         | 84                                                                         |
| Raw Jest: failed | 129                                                                        | 1,192                                                                      | 1,235                                                                      |
| Run              | [51968340983](https://github.com/arkorlab/upwind/actions/runs/51968340983) | [51734164043](https://github.com/arkorlab/upwind/actions/runs/51734164043) | [51748103096](https://github.com/arkorlab/upwind/actions/runs/51748103096) |
| Harness commit   | `fd7aef26`                                                                 | `2e6d63a5`                                                                 | `96e79f1c`                                                                 |
| Date             | 2026-12-26                                                                 | 2026-12-25                                                                 | 2026-12-25                                                                 |

For Upwind on Node.js the site gave 4,803 passed, 0 failed and 102 not counted
([51972299688](https://github.com/arkorlab/upwind/actions/runs/51972299688)). That is withdrawn too: it was
read with the same list, and `/_error` answers 200 there as well.

The counts are what the runs and the judge gave. What was wrong is what they were taken to say.

### What was wrong

**1. Our setup caused failures of the other two.**

- vinext, `deployment-skew.test.ts`: `vite preview` was not given the deployment id its build had, so the
  application was never served. Corrected in `655cb8e3`, and
  [the case passes since](https://github.com/arkorlab/upwind/actions/runs/51758237948). The count was
  published with a footnote and not measured again. This is the "one of these" of the comparison page.
- It was not the only one. Two audits of 2026-12-27 found more, for both tools: OpenNext's Worker placed
  behind its static files, our configuration file caught by an application's own type check, applications in
  a workspace built from the wrong directory, and settings of ours that reached builds they were not meant
  for. They do not agree on how many cases each accounts for.

**2. Upwind was credited with a case it fails.** `docs-route-selection.test.ts`, "keeps the reserved Pages
error route inaccessible", expects 404 for `/_error`. Next.js expects an adapter to fail it, so Jest
reports a failing body as a pass, and a passing one as a failure. The judge knew ten such cases and not
this one. Checked again on 2026-12-29 with Next.js 16.5.3 and a small application:

| `GET /_error`                                        | Status |
| ---------------------------------------------------- | ------ |
| `next build`, `next start`                           | 404    |
| `upwind build`, `upwind preview`, 0.9.0              | 200    |
| `upwind build`, `upwind preview`, 0.10.0             | 200    |
| `upwind build --target=node`, `upwind start`, 0.10.0 | 200    |

The application is [`error-route`](https://github.com/arkorlab/upwind/tree/e65c85ddaef4cb69a5d600ef194d134ecd5efa42/benchmarks/compatibility-audit/reproductions/upwind/error-route),
with the commands to run it.

**3. Cases were left out unevenly.** [REVIEWED.md](REVIEWED.md) was written from Upwind's failures, and is
matched by the error a case fails with. Another tool that fails the same case in another way is counted.
Of the 119 left out for Upwind, OpenNext had 81 left out, 34 failed and 4 passed; vinext had 83, 34 and 2.
And 21 of the 119 pass with `next start`: images with a cyclic EXIF (8), compression (5), native addons
(4), instrumentation (3) and a prefetch (1).

**4. Failed cases were read as faults.** An application that did not build or start failed the cases that
needed it, whatever they were about. A number of cases is not a number of causes.

### What was measured since

Both audits ran the suite again. Their results are **not** a replacement for the ones above:

| Failed                                                                       | Upwind 0.9.0 | OpenNext 1.21.2 | vinext 1.4.9 |
| ---------------------------------------------------------------------------- | ------------ | --------------- | ------------ |
| Audit A: the judge above, with `/_error` corrected, of 4,905                 | 1            | 1,053           | 1,109        |
| Audit B: only what `next start` passes, with nothing else left out, of 4,778 | 20           | 948             | 1,109        |

- Audit A: [Upwind](https://github.com/arkorlab/upwind/actions/runs/52062472549), [OpenNext](https://github.com/arkorlab/upwind/actions/runs/52062476253), [vinext](https://github.com/arkorlab/upwind/actions/runs/52062479394), and [its report](https://github.com/arkorlab/upwind/blob/f798aa7880a7456ef70021d900e75bd8032bfe07/benchmarks/compatibility-audit/REPORT.md)
- Audit B: [all three](https://github.com/arkorlab/upwind/actions/runs/52083649287), [`next start`](https://github.com/arkorlab/upwind/actions/runs/52083657030), and [its report](https://github.com/arkorlab/upwind/blob/e65c85ddaef4cb69a5d600ef194d134ecd5efa42/benchmarks/compatibility-audit/REPORT.md)

They corrected different things in the setup and count by different rules, and neither is merged. Audit B
counts only cases that `next start` passes in the suite, which leaves `/_error` out: Jest reports the right
answer there as a failure. So its 20 failures of Upwind do not include that one. The two put vinext at the
same number, which is also the number once published for OpenNext. All three are different counts.

### Cache Components

The site also gave "4 of 4" for Upwind and "3 of 4" for each of the others, and said that vinext failed
"Static shell arrives first". [The recorded run](../../benchmarks/build-comparison/results/2026-12-26-linux-x64-node24-0.9.0/results.json)
has vinext's shell at 12 ms and the dynamic parts at 409 ms and 1,610 ms. The check failed on its second
condition, that the build had made the shell. The score is withdrawn, and the comparison page now gives
each observation by itself.

### What is still open

- Of the setup, only the deployment id is corrected on `main`. A run of `opennext` or `vinext` from here
  still has the other faults of point 1, and the judge still has points 2 and 3.
- The two audits have not been reconciled with each other.
- Neither OpenNext's nor vinext's maintainers have reviewed the setup.
- Nothing here says how any of the three does once deployed to Cloudflare.
