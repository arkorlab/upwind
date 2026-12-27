# Audit progress (working notes, so that the work can be resumed)

Branch: `claude/dazzling-knuth-ozs3o1`. Raw logs/artifacts are in the session scratchpad only
(`orig/artifacts/<run>`, `orig/logs/<run>`), fetched with `gh api .../artifacts/<id>/zip` and `.../jobs/<id>/logs`.
The session was moved to the cloud environment "upwind"; blob hosts sa0, sa5, sa6, sa7, sa8, sa10, sa12, sa14, sa17,
sa19, sa31, sa32, sa2, sa11 and sa4 were allowed, each approved by the user.
A new run's artifacts may be on another `productionresultssaN` host, which has to be allowed first.

## Done

- Phase 1 (2026-12-27): 3 x 64 shards re-aggregated independently. 1,288 suites, 11,066 cases each, 6,161 skipped,
  4,905 ran. Case-ID sets are identical. Published counts reproduce:
  Upwind 4,776 passed + 10 gates / 0 failed / 119 read; OpenNext 3,709 + 6 / 1,109 / 81; vinext 3,667 + 7 / 1,147 / 84.
  Raw Jest failures: Upwind 129, OpenNext 1,192, vinext 1,235.

- Bundler for OpenNext, 203 suites at one commit: webpack fixes 18 cases of the Turbopack run and breaks 274. Turbopack is
  the lane most favourable to OpenNext and stays. (The Turbopack repeat flipped 2 of 2,184 cases against the original.)
- Reference `next start`, no adapter, all suites: run 52062062269. 4,777 passed, 128 failed, same case IDs. The 11 cases
  upstream registers `test.failing` for deployments are all among the 128.
- ORIGINAL runs on the 4,777 cases the reference passes: Upwind 4,756 / 21 failed, OpenNext 3,706 / 1,071, vinext
  3,656 / 1,121. Upwind's 21 had been "not counted"; OpenNext passes 4 of them.
- Harness fixes, on the branch: PORT for every preview; OpenNext and vinext set up in a workspace's application; OpenNext's
  Worker ahead of its assets; its config out of a fixture's type check; the neutral comparison (`src/comparison.ts`).

- Run 52068652261 (87 suites, before the adapter-flag fix): the setup fixes turned 40 OpenNext and 13 vinext failures into
  passes. 5 OpenNext passes failed: 2 EXIF images (simulator timeouts) and one case each of prerender, docs-http-contract
  and docs-url-policy (`run_worker_first`, or flaky: to be repeated). Upwind and the reference: 1 case of 1,912 moved (EXIF).
- `NEXT_ENABLE_ADAPTER=1` reached OpenNext's and vinext's builds, and four fixtures then install a stub of a Next.js adapter.
  66 of the 1,109 OpenNext failures are that alone (measured case by case). Fixed: the builds are told 0, as upstream does.
- An application that is no package of its own (nx) is built before OpenNext, as its Nx guide says (`buildCommand: exit 0`).
- vinext can be set up with Workers Response Store, which its documentation recommends (`vinextCache`).
- Agents finished: statistics, vinext, Upwind and harness. Still running: OpenNext, Cache Components and build.
- The full suite HAS been run on a real account: 51728524661 (Upwind 0.8.1), Upwind 307 failed, OpenNext 1,338, vinext 1,307.
  Not mentioned on the site. No account run of 0.9.0 exists, and this audit may not make one.
- npm on 2026-12-27: `latest` of @opennextjs/cloudflare is 1.21.2 and of vinext 1.4.9, the versions measured.

## Decisions

- `experimental.maxPostponedStateSize` is NOT set for OpenNext in the suites: its documentation does not say to. Without it
  a resumed page fails on workerd's 128 MiB zlib limit. Reported as a bug with a one-line workaround, and measured apart.
- vinext's primary cache is KV. The plan had been the Response Store, which its documentation recommends, as long as the
  local preview could serve it. It serves it without its edge half (`ctx.cache is absent`), and 27 more comparable cases
  fail of 226 files. That is our simulation's lack, so it is not charged to vinext. Both runs are published.
- `comparable` = passes on the reference, for every adapter or none. No symptom written from an adapter's failure is used.

## Since

- 52073617895 (OpenNext, 23 suites, commit 0b0d4b96): 85 failed cases pass, none broke, 2 still fail. The adapter flag, the
  workspaces and the type check were ours.
- 52073615630 (vinext, KV) and 52073613650 (vinext, Response Store), 226 suites, commit 0b0d4b96: comparable failures 610 and
  637; the published run had 612 on the same cases.
- OpenNext's Cache Components failures, diagnosed locally with the Worker's task order patched: two causes explain 182 of the
  203 that could be tried. 21 stay unresolved.
- Cache Components checks and build times audited. "Static shell arrives first" failed vinext for something else than its name.
  The probes are split (`benchmarks/build-comparison`), and the benchmark is being run again with 10 rounds.
- The `/_error` case: Upwind answers 200 where Next.js answers 404, and the published table counts it as a pass.
- An independent rebuttal reviewer read the method, the setup and the classification. What it found was acted on: Upwind is
  measured as released (`upwindRef`), `next start` gets `VERCEL` as the adapters do, some 30 causes were filed again, and
  `results.ts` stops on a corrected failure that is still filed as ours.
- The build benchmark ran 10 rounds (`../build-comparison/results/2026-12-27-linux-x64-node24-0.9.0`), and its report is
  written again in both languages.
- `CLAIMS.md` rates what the site and the READMEs say. The wording that replaces it waits for the numbers.
- The Node.js target's published "0 failed" (run 51972299688): 4 of the cases that `next start` passes fail.

- The corrected run (52083649287, commit 80756ca8) and the second run of the reference (52083657030) are whole: 1,288 files
  and 11,066 cases in each lane, 4,905 of which ran, no shard missing, nothing retried. 4,778 cases are comparable. Upwind
  fails 20, OpenNext 948 and vinext 1,109. The workflow's own comparison (`comparison-52083649287-1`), written by other code,
  gives the same result for every case.
- Every failure of it is filed, and none is still filed as ours. Five causes were split or filed again, since the corrected
  set-up showed what had been behind the old one: `/.well-known` and the immutable service worker for OpenNext.
- With OpenNext's Edge routes written as Node.js ones (52083671900), 293 of the 371 cases behind a stopped build pass, and `next start` passes
  all 371 so (52083679298). 18 more, filed with them until then, fail there with `next start` as well, and are filed as cases of the Edge runtime.
- The site, the READMEs and the Agent Skill say the new numbers, in a commit of their own.
- A second rebuttal review counted the headline again with code of its own, got the same, and had 15 points about what was
  said around it. Each was checked before anything was changed:
  - "No code names a fixture" was false. An adapter without the two hashes passes the same 4 cases on Node.js
    (`reproductions/upwind/native-loaders`). A guess of the review, that 8 cases hang on them there, was not borne out. Our search
    had used a path pattern that matched no file; done properly, it finds these two fixtures in code and 40 suites in comments.
  - The hang on pictures was only inferred. It is shown now, without any adapter (`reproductions/shared/images-exif`).
  - 23 cases of the Node.js runtime were filed as ones of the Edge runtime, 15 of vinext's as prefetching, and one class said
    "bug" without a cause that was shown. Filed again. No count of failures changed.
  - The FAQ still said that nothing failed, the run on an account was given for Upwind alone, and the front pages gave the
    build time of the app where Upwind leads by most. All of it is corrected on the site.

- The five repeats: 101 of 105 comparable cases end the same way in all of them. Two pictures and two of vinext's focus cases do
  not. With their results Upwind would fail 20 to 22, OpenNext 946 to 948 and vinext 1,106 to 1,109.

## Runs, of commit 80756ca8, and the repeats of c7c2bef5, which has the same harness

| Run                                                         | What                                                                    | State |
| ----------------------------------------------------------- | ----------------------------------------------------------------------- | ----- |
| 52083649287                                                 | `compare`, every suite, `upwindRef=v0.9.0`: the corrected run           | Read  |
| 52083657030                                                 | `next`, every suite: the reference a second time                        | Read  |
| 52083664485                                                 | `compare`, 25 suites, `nextAdapter=0`: what is asked of an adapter only | Read  |
| 52083671900                                                 | `opennext`, 14 suites, `edgeRoutes=nodejs`: diagnosis                   | Read  |
| 52083679298                                                 | `next`, the same 14 suites, `edgeRoutes=nodejs`: its reference          | Read  |
| 52099145498 52099155179 52099166961 52099176363 52099185563 | `compare`, the 7 suites of the cases that moved: five repeats           | Read  |

## Next

Nothing is left to run. What was not resolved is in [REPORT.md](REPORT.md#12-not-resolved).

## Earlier runs and agents

- Five agents: OpenNext, vinext, Upwind and harness, statistics, Cache Components and build. Their working data is in the
  scratchpad (`shared/`), their reproductions in `reproductions/`.
- Harness changes are made in the worktree `../upwind-harness` (branch `audit-harness`, pushed to the branch above), so that
  the agents' runs of the original setup are not disturbed.
- Targeted OpenNext runs over the 203 suites with a failure, webpack against Turbopack, both from commit "choose the bundler
  the suites are built with". webpack: 52056064654 52056060758 52056056913 52056052980 52056049321 52056045417; Turbopack:
  52056066582 52056062778 52056058779 52056054946 52056051179 52056047327.

## Leads

- `reviewed.ts` symptoms are written from Upwind's failures: "native-addons-on-cloudflare" matches an Upwind-only message.
- The build benchmark gives OpenNext `experimental.maxPostponedStateSize`; the deploy-test harness does not.
- `NEXT_ENABLE_ADAPTER=1` and `IS_TURBOPACK_TEST=1` are set for all three: what do the suites expect because of them?

## Blocked

- Reading `REVIEWED.md` with a shell command was refused by the permission classifier; `reviewed.ts` was used instead.
