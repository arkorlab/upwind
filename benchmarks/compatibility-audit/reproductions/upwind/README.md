# Upwind controls

## Reserved Pages route

Start from the repository root. The second argument must be a new path outside any workspace. Use Node 24.24.0 and pnpm 12.18.0. The first path is the Next.js checkout at 975316f40fa35190800c810527eeeeba42f09310.

```sh
bash benchmarks/compatibility-audit/reproductions/upwind/error-route.sh ../nextjs ../reserved-control
```

The test copies the unmodified app, pages and public files from [docs-route-selection](https://github.com/vercel/next.js/blob/975316f40fa35190800c810527eeeeba42f09310/test/e2e/routing-server/router/docs-route-selection/docs-route-selection.test.ts#L72-L79), uses the first describe's image settings and serves it locally. Measured with npm Next 16.5.3, React and React DOM 19.3.1, TypeScript 6.0.3, Upwind and adapter 0.9.0. The two builds run in order in the same directory. These are response checks, not timings.

| GET      | next build + next start | upwind build + upwind preview |
| -------- | ----------------------: | ----------------------------: |
| /about   |                     200 |                           200 |
| /_error  |                     404 |                           200 |
| /missing |                     404 |                           404 |

All six returned HTML. Next titled the reserved path “404: This page could not be found.” Upwind titled it “200: An unexpected error has occurred”. Its bundle includes a Pages entrypoint with both id and pathname `/_error`. The direct path reaches an error renderer at success status. Check the public routing decision before rendering, preserving internal errors, custom error pages, i18n and base paths. This audit changes the score, not the released runtime.

Caveats: Upwind generated an ID at build, and warned that assets had no deployment ID. The local log warned about delivery record timeouts and two newer files (our build and preview logs). No production claim. The independent deploy harness at release tag [job 160677316105](https://github.com/arkorlab/upwind/actions/runs/51968340983/job/160677316105) records the expected failure. It discards its underlying exception, so recover the 200 only from the HTTP control.

## Five repeat runs

See [targeted.csv](../../results/targeted.csv), filtered to ff69039c. Each job ran the same four suites without Jest retries. The EXIF suite is [ten requests with 5 second timeouts](https://github.com/vercel/next.js/blob/975316f40fa35190800c810527eeeeba42f09310/test/e2e/app-dir/image-optimizer-sanitize-exif/image-optimizer-sanitize-exif.test.ts#L6-L17). The other suites exercise injected instrumentation, subresource 404 responses and wildcard bots.

| Run         | EXIF timeouts | Other reviewed results | Ordinary passes |
| ----------- | ------------: | ---------------------: | --------------: |
| 52055515912 |            10 |                      6 |               9 |
| 52055525033 |             8 |                      6 |              11 |
| 52055533423 |            10 |                      6 |               9 |
| 52055540853 |            10 |                      6 |               9 |
| 52055547400 |            10 |                      6 |               9 |

The five repeats add evidence for timing variability, not an estimate of production reliability. Three instrumentation cases repeatedly expose extra registrations over HTTP, although the legacy verdict labels them Vercel. The other two adapters must answer the same JSON expectations. Keep the two subresource response differences and the navigation request visible too.

## Instrumentation crossover

The [upstream test](https://github.com/vercel/next.js/blob/975316f40fa35190800c810527eeeeba42f09310/test/e2e/app-dir/inject-instrumentation/inject-instrumentation.test.ts#L103-L123) reads JSON from a Node route and Edge middleware. The application records its registrations on globalThis. Copy the exact first inject configuration, app tree, injected files and middleware. Build the published npm packages in separate directories. Use an unused port and never reuse the directories from another build.

```sh
bash benchmarks/compatibility-audit/reproductions/upwind/instrumentation.sh ../nextjs ../inject-control
bash benchmarks/compatibility-audit/reproductions/upwind/repeat.sh ../inject-control
```

The first trial, alternating Node then Edge five times, saw one pair at the first request and two pairs starting with the second request on Upwind. Next returned one pair throughout. In the [crossover](sequences.csv) we started a fresh process for each of five runs per order and server, 80 HTTP responses in all. Every response was 200. Every Next response listed `first, second`. Each Upwind process reported one pair on its first request, **two** pairs on switching runtimes and two pairs on both later requests. This held in both directions across all ten fresh Upwind processes. Its log records one pair of registrations tagged nodejs and another tagged edge. The same global state is exposed to the two handlers. This experiment concerns the behavior of these specific routes. It does not imply duplicated execution of every hook in production.
