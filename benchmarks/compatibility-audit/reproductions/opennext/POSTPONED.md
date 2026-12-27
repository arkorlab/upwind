# Partial prerendering under the default and reduced limits

This independent control covers [sub-shell-generation](https://github.com/vercel/next.js/tree/975316f40fa35190800c810527eeeeba42f09310/test/e2e/app-dir/sub-shell-generation). It preserves the CI verdicts. The audit classifies six matching HTTP differences under code 11 when both the page diff and the decoder diagnostics are present. The [25mb branch](../postponed-limit.patch) changes an application setting. It cannot replace the original suite or supply new passes for a default-settings comparison.

## Archived evidence

The [upstream deployment assertions](https://github.com/vercel/next.js/blob/975316f40fa35190800c810527eeeeba42f09310/test/e2e/app-dir/sub-shell-generation/sub-shell-generation.test.ts#L58-L81) require HTTP 200 and compare text in three HTML elements. The additional x-nextjs-postponed header assertion applies outside deploy mode. The root layout always comes from the build. The language layout and page vary by route.

- [Original run 51734164043](https://github.com/arkorlab/upwind/actions/runs/51734164043/job/159930227628), [artifact 17827674977](https://github.com/arkorlab/upwind/actions/runs/51734164043/artifacts/17827674977). Shard 4 lines 1702–1708 show seven HTTP 200 responses. Lines 1709–1874 include twelve postponed-state diagnostics with ERR_OUT_OF_RANGE, complete length prefixes and non-null cache tails. The six failures at lines 1896–2041 show missing page text. Both /es paths also lacked language layout text. Only the fully prebuilt /fr/1 passed. The diagnostics appear twice and are batched after the requests. A single error log cannot be assigned to an individual request by adjacency.
- [Diagnostic run 52057311361](https://github.com/arkorlab/upwind/actions/runs/52057311361/job/160969573114), [artifact 17956013521](https://github.com/arkorlab/upwind/actions/runs/52057311361/artifacts/17956013521). The same seven full names passed with one invocation and two assertions each. Lines 1565–1566 show retry 0/0. The workflow omits individual GET logs for a passing file. This is evidence from the assertions, with no direct wire capture in that run. The harness revisions also differ between those two runs. The local controls hold the wrapper constant.

[postponed.json](postponed.json) includes exact case names, original GET and failure line numbers, artifact digests, HTTP observations and the independent engine probe. [subshell_evidence.py](subshell_evidence.py) verifies both source archives and the two CI log extracts.

## What reaches the runtime

1. The fixture only sets cacheComponents. The [Next.js 16.5.3 experimental setting](https://github.com/vercel/next.js/blob/975316f40fa35190800c810527eeeeba42f09310/packages/next/src/server/config-shared.ts#L1489-L1495) defaults to [104,857,600 bytes](https://github.com/vercel/next.js/blob/975316f40fa35190800c810527eeeeba42f09310/packages/next/src/shared/lib/size-limit.ts#L3-L26) for postponed-state input.
2. Next [passes five times that amount](https://github.com/vercel/next.js/blob/975316f40fa35190800c810527eeeeba42f09310/packages/next/src/server/resume-data-cache/resume-data-cache.ts#L281-L315) as maxOutputLength to node:zlib inflateSync for the resume data cache. [The exception handler](https://github.com/vercel/next.js/blob/975316f40fa35190800c810527eeeeba42f09310/packages/next/src/server/app-render/postponed-state.ts#L300-L323) logs a parse error and returns the data-only fallback with empty resume cache on outer failure.
3. The tested workerd tag [defines Z_MAX_CHUNK at 128 MiB](https://github.com/cloudflare/workerd/blob/v1.20261217.1/src/workerd/api/node/zlib-util.h#L25), [checks maxOutputLength](https://github.com/cloudflare/workerd/blob/v1.20261217.1/src/workerd/api/node/zlib-util.c%2B%2B#L272-L275) and [calls that check before processing data](https://github.com/cloudflare/workerd/blob/v1.20261217.1/src/workerd/api/node/zlib-util.c%2B%2B#L1023-L1032). The same bound appears on [a later main revision](https://github.com/cloudflare/workerd/blob/d414dccaea47e4ce00b4e9019739efab0c1120f6/src/workerd/api/node/zlib-util.h#L25). The public Buffer length constant is a different limit.

A standalone Worker imported only Node-compatible built-ins and local fixture bytes. No Next runtime, OpenNext, Miniflare, Wrangler or HTTP cache was involved in its decoding. [inflate.py](inflate.py) extracted the actual base64 tail from the OpenNext default build's .next/server/app/[lang]/[slug].meta. It was 553 bytes compressed and 798 bytes decoded. A second control used an 18-byte string. Both engines received the same fixture bytes. Five separate engine starts returned identical results for both inputs. Five earlier starts before adding the exact-bound check agreed on the first three rows. No large payload was needed.

| Requested setting                    | inflateSync maxOutputLength | Node 24.24.0  | workerd 1.20261217.1        |
| ------------------------------------ | --------------------------: | ------------- | --------------------------- |
| Next default                         |                 524,288,000 | correct bytes | RangeError ERR_OUT_OF_RANGE |
| 25mb                                 |                 131,072,000 | correct bytes | correct bytes               |
| 26mb                                 |                 136,314,880 | correct bytes | RangeError ERR_OUT_OF_RANGE |
| Direct check of 128 MiB output bound |                 134,217,728 | correct bytes | correct bytes               |

The standalone experiment establishes that this runtime rejects the **requested option** before decoding even small data. It rules out a need for oversized fixture content or preview storage to reproduce the error. It does not measure production Workers, distributed cache behavior, memory exhaustion or whether a real Worker can hold 128 MiB of decompressed output. The upper bound is an API limit.

## Independent HTTP control

[The independent runner](subshell.py) copied the complete upstream directory. It used fresh installs with identical generated pnpm-lock.yaml SHA-256 digests across all four arms. It kept Next 16.5.3, React 19.3.1, OpenNext 1.21.2, AWS 4.3.1, Wrangler 4.177.0 and workerd 1.20261217.1. Within each product the only application change was adding the 25mb limit for the diagnostic arm. The native control ran next build and next start. The OpenNext controls used the same local preview configuration in both arms, including worker-first assets, .mjs config, local R2 and Durable Objects. Each used one fresh build, one server and five sweeps of the seven upstream routes in their original order. These are repeated requests, not five independent builds.

| Arm              | Sweep 1 | Sweep 2 | Sweep 3 | Sweep 4 | Sweep 5 | Range errors before log replay |
| ---------------- | ------: | ------: | ------: | ------: | ------: | -----------------------------: |
| Next default     |     7/7 |     7/7 |     7/7 |     7/7 |     7/7 |                              0 |
| OpenNext default |     1/7 |     1/7 |     1/7 |     1/7 |     1/7 |                             30 |
| OpenNext 25mb    |     7/7 |     7/7 |     7/7 |     7/7 |     7/7 |                              0 |
| Next 25mb        |     7/7 |     7/7 |     7/7 |     7/7 |     7/7 |                              0 |

All 140 GETs returned HTTP 200. Both native arms also had the expected postponed headers. The unmodified OpenNext responses preserved the build-time markers but lacked the page text on /es/1, /es/2, /en/1, /en/2, /fr/2 and /fr/3. Both /es documents lacked the runtime language text as well. /fr/1 had all three build-time markers. Local stderr contained 30 range errors and 30 repeats following the Wrangler shutdown message, exactly as the original six were replayed after CI line 1793. Both OpenNext builds warned about Cache Components, and both previews warned about setTimeout behavior. The 25mb arm produced all marker values despite those warnings. This isolates the specific HTML symptom without claiming that all other runtime limitations are gone. The checks read HTML text in the response, with no browser hydration or visual timing measurement.

## Interpretation for the comparison

- The 25mb app accepts at most one quarter of the default postponed-state input. Its requested inflate bound falls from 500 to 125 MiB. This setting is available in Next. No requirement to set it was found in the [release example](https://github.com/opennextjs/opennextjs-cloudflare/blob/9b00e2ce96c1d02fa52b6ed7346995bd48a8f71f/examples/e2e/cache-components/next.config.ts) or [contemporaneous deployment guide](https://github.com/opennextjs/docs/tree/f179e0db507e39965763ad31c24786bf15e928c0/pages/cloudflare). [OpenNext issue 1349](https://github.com/opennextjs/opennextjs-cloudflare/issues/1349) independently describes the same limit. An upstream issue is evidence of a reported problem. It does not impose a setup requirement.
- Keep the unmodified default result for the original fixture. A separately labeled constrained application is useful when operators can accept 25 MiB. Publish that condition wherever its result is quoted. It does not show support for the default input range. To compare equivalent constrained apps, select the same application limit before running each product.
- [Upwind 0.9.0](https://github.com/arkorlab/upwind/blob/fd7aef262fa5370133a86a15c667fbd394aa3853/packages/adapter/src/patches/resume-cache-limit.ts) changes the compiled page runtime. Its Math.min limits requested inflated output to 128 MiB while preserving lower limits. This handles the small sample without changing the input setting. Upwind's code also means success on small fixtures cannot establish parity with Node up to 500 MiB.
- The observed failure spans Next's default request to zlib and workerd's API limit. The release OpenNext path reproduced that interaction. The direct Worker isolates it from preview orchestration. No production account was used. The result cannot be extended to every other file with a similar log line. This note changes no historical or full-run verdicts.

## Reproduction

Use Linux x64, Python 3.10+, Node 24.24.0, pnpm 12.9.1 and an installed checkout containing the audited harness. Set NEXT to a checkout at 975316f40fa35190800c810527eeeeba42f09310 and EVIDENCE to the downloaded run ZIPs and digest lists. Use two CPU IDs available to your shell for taskset. The archived local runs used --offline for pnpm after warming its store. Omit that argument on a fresh system. All output and mutable state stay in new temporary directories.

```sh
WORK=$(mktemp -d)
taskset -c 0,1 python3 subshell.py "$NEXT" "$WORK" > "$WORK/http.jsonl"
for i in 1 2 3 4 5
do
  taskset -c 0,1 python3 inflate.py "$WORK" > "$WORK/engine-$i.json"
done
python3 subshell_evidence.py "$EVIDENCE" --local "$WORK/http.jsonl" \
  --engines "$WORK"/engine-*.json > "$WORK/postponed.json"
```

Transient build IDs and serialized cache byte counts can differ between machines. Compare route values, limit behavior and archived IDs. The compact output stores each first HTTP sweep with subsequent changes and per-sweep counts. The five independent engine starts use the same representation. No cache content or raw shell bytes are included.
