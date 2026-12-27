# Audit progress (working notes, so that the work can be resumed)

Branch: `claude/dazzling-knuth-ozs3o1`. Raw logs/artifacts are in the session scratchpad only
(`orig/artifacts/<run>`, `orig/logs/<run>`), fetched with `gh api .../artifacts/<id>/zip` and `.../jobs/<id>/logs`.
The session was moved to the cloud environment "upwind"; five blob hosts (sa0, sa6, sa8, sa14, sa32) were allowed.
A new run's artifacts may be on another `productionresultssaN` host, which has to be allowed first.

## Done

- Phase 1 (2026-12-27): 3 x 64 shards re-aggregated independently. 1,288 suites, 11,066 cases each, 6,161 skipped,
  4,905 ran. Case-ID sets are identical. Published counts reproduce:
  Upwind 4,776 passed + 10 gates / 0 failed / 119 read; OpenNext 3,709 + 6 / 1,109 / 81; vinext 3,667 + 7 / 1,147 / 84.
  Raw Jest failures: Upwind 129, OpenNext 1,192, vinext 1,235.

## Running (2026-12-27)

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
