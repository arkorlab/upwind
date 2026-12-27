# What the Cache Components audit measured

Raw output, on 2026-12-27, of the scripts in
[`reproductions/*/cache-components`](../../reproductions), on the `cache-components` fixture of
[`benchmarks/build-comparison`](../../../build-comparison). One JSON line per trial, or the script's own
lines. Everything ran locally: `next start` on Node.js, and `workerd` for the other three.

| File                                                                    | What it is                                                                                                               |
| ----------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------ |
| `ttfb-root.jsonl`                                                       | When each part of `/` arrived, 5 fresh servers per target (`timing.mjs`)                                                 |
| `ttfb-slow.jsonl`                                                       | The same, of a page whose cached data takes 1 s                                                                          |
| `on-baseline-fresh.jsonl`, `on-baseline.jsonl`, `on-long.jsonl`         | OpenNext as the benchmark sets it up: revalidating the shell's tag on fresh servers, on one server, and polled for 240 s |
| `on-webpack.jsonl`, `on-dotag.jsonl`, `on-memq.jsonl`, `on-nomax.jsonl` | One change each: webpack, the sharded Durable Object tag cache, the memory queue, no `maxPostponedStateSize`             |
| `variants-run.txt`                                                      | `variants.sh` for webpack and the older compatibility date, 5 fresh servers each                                         |
| `on-routes-fresh.jsonl`, `next-routes.jsonl`                            | Seven shapes of page, on OpenNext and with `next start`                                                                  |
| `pr1318-run.txt`                                                        | **Diagnosis, not a release:** OpenNext built from its open pull request 1318                                             |
| `browser-on-*.txt`, `visible.txt`                                       | The document the server sends beside what Chromium shows, with and without `maxPostponedStateSize`                       |
| `pw-theirs-max.txt`                                                     | OpenNext's own end-to-end test of this, and the document on the same build                                               |
| `vx-*.tags.jsonl`, `caches-run.txt`                                     | vinext with prerendering on and each of its four caches                                                                  |
