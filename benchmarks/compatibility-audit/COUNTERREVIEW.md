# Independent challenge to the comparison

I checked Upwind's evidence from the perspective of a maintainer trying to disprove the comparison. This review represents my own analysis of historical archives, job logs, source checkouts and local packages. I did not seek endorsement from the projects. The corrected full runs were still pending at review time. No remote deployment or fresh full run enters the figures below.

**The archives support the raw Jest totals. They cannot establish a compatibility ranking.** In particular, the historical scoring gave Upwind credit for a failed test body. An added wait in another test rejects the prefetch format produced by vinext.

## What survived an independent recount

I read the individual suite files without importing the judge or the audit scripts. All 257 historical ZIPs matched their supplied artifact digests. Four full runs yielded the same 11,066 case IDs, including 6,161 pending. Of 1,288 files, 322 contained only pending cases. The remaining 966 have at least one active row. The [case matrix](results/case-matrix.csv) matches every original active raw outcome.

| Original run                                                            | Raw passes | Raw failures | Files with raw failures |
| ----------------------------------------------------------------------- | ---------: | -----------: | ----------------------: |
| [Upwind](https://github.com/arkorlab/upwind/actions/runs/51968340983)   |      4,776 |          129 |                      19 |
| [OpenNext](https://github.com/arkorlab/upwind/actions/runs/51734164043) |      3,713 |        1,192 |                     210 |
| [vinext](https://github.com/arkorlab/upwind/actions/runs/51748103096)   |      3,670 |        1,235 |                     335 |

The overlap matters. Exactly 3,006 active IDs passed raw everywhere and 116 failed everywhere. Zero failed raw on Upwind alone. That last number hides a counterexample. The [reserved route test](https://github.com/vercel/next.js/blob/975316f40fa35190800c810527eeeeba42f09310/test/e2e/routing-server/router/docs-route-selection/docs-route-selection.test.ts#L72-L79) registers an inverted expectation for these runs. Both competing adapters satisfied the 404 assertion. Upwind's body failed. The exception is suppressed, so the evidence for a **200** comes from the separate [direct HTTP control](reproductions/upwind/README.md). Keep the original Jest status alongside the corrected reading.

The [earlier Upwind run](results/baseline.csv) differs by one EXIF outcome. The [vinext follow-up](results/partial.csv) has nine cases in two files, one deployment-ID header pass and eight failures. Neither supplies missing rows to a full run. The corrected workflow at `950af844` also tests different Upwind source from the release at `fd7aef26`. Compare `git diff fd7aef26 950af844 -- packages/adapter/src packages/runtime/src` even though the adapter manifest says 0.9.0 at both revisions. A before/after delta alone cannot isolate a harness change.

## A common harness can test one implementation's protocol

[The added wait](../../tools/deploy-tests/src/prepare-upstream.ts) requires a response to `/search` with request header `next-router-prefetch: 1` before clicking submit. [Upstream](https://github.com/vercel/next.js/blob/975316f40fa35190800c810527eeeeba42f09310/test/e2e/next-form/default/shared-tests.util.ts#L19-L44) clicks without that condition. [vinext's Form](https://github.com/cloudflare/vinext/blob/0e3ebc571da5ccaf3b4043dcfac9d7c57e7ff0f1/packages/vinext/src/shims/form.tsx#L334-L380) sets a loading-shell render mode. [Its header builder](https://github.com/cloudflare/vinext/blob/0e3ebc571da5ccaf3b4043dcfac9d7c57e7ff0f1/packages/vinext/src/server/app-rsc-cache-busting.ts#L327-L376) sets the Next prefetch header when passed prefetch router state. This call supplies none.

Run in the [small probe](reproductions/vinext/README.md) directory after installing vinext 1.4.9. This exercises published code without starting a server.

```sh
node --input-type=module <<'JS'
import { createRscRequestHeaders, createRscRequestUrl, VINEXT_RSC_RENDER_MODE_HEADER }
  from "./node_modules/vinext/dist/server/app-rsc-cache-busting.js"
import { APP_RSC_RENDER_MODE_PREFETCH_LOADING_SHELL as renderMode }
  from "./node_modules/vinext/dist/server/app-rsc-render-mode.js"
const headers = createRscRequestHeaders({ interceptionContext: null, renderMode })
const url = new URL(await createRscRequestUrl("/search", headers), "http://localhost")
console.log(url.pathname, headers.get("rsc"), VINEXT_RSC_RENDER_MODE_HEADER,
  headers.get(VINEXT_RSC_RENDER_MODE_HEADER), headers.get("next-router-prefetch"))
JS
```

On Node 24.22.3 and 26.15.1 I obtained `/search 1 X-Vinext-Rsc-Render-Mode prefetch-loading-shell null`. The predicate rejects this request. The [historical job](https://github.com/arkorlab/upwind/actions/runs/51748103096/job/159974810388) at lines 3384–3401 shows a 60-second timeout on case `267895a74ca1aef81c3b5f98`. The distinct upstream prefetch test `563ec322dc91bc3510e72cc8` passed on all three. No trace identifies the exact wait that expired. Keep the timeout visible and compare an unchanged run with a browser trace before assigning cause. A protocol-specific synchronization point can disadvantage another implementation even when applied uniformly.

## Stress test of the selected panel

The [selection](behavioral.txt) was informed by the historical results. Its 69 entries represent 12 files, with 19 variants of a single middleware check. Two spellings of a space produce the same encoded URL, and the [test](https://github.com/vercel/next.js/blob/975316f40fa35190800c810527eeeeba42f09310/test/e2e/middleware-static-files/index.test.ts#L33-L49) accepts a matching 404 page instead of middleware JSON. In [basePath](https://github.com/vercel/next.js/blob/975316f40fa35190800c810527eeeeba42f09310/test/e2e/basepath/redirect-and-rewrite.test.ts#L89-L135), the two negative checks labeled rewrite and redirect both fetch `/docs/rewrite-no-basePath` and look for `slug`. A separate rewrite depends on the response from `example.vercel.sh`. A passing case need not represent a distinct capability.

The [three CSP tests](https://github.com/vercel/next.js/blob/975316f40fa35190800c810527eeeeba42f09310/test/e2e/app-dir/static-fallback-csp-nonce/static-fallback-csp-nonce.test.ts#L15-L49) mix observable behavior with a private script marker. [vinext](https://github.com/arkorlab/upwind/actions/runs/51748103096/job/159974810650) lines 2124, 2142 and 2160 show zero scripts containing `self.__next_f` after HTTP 200 and the expected locale. No nonce comparison ran. [OpenNext](https://github.com/arkorlab/upwind/actions/runs/51734164043/job/159930227979) lines 1841, 1859 and 1877 show HTTP 500 at the first check. That difference remains material. Even a pass allows all nonce attributes to be absent in deploy mode.

| Historical sensitivity check                                                                     | IDs per adapter | Upwind | OpenNext | vinext |
| ------------------------------------------------------------------------------------------------ | --------------: | -----: | -------: | -----: |
| Selected panel, retaining blocked rows                                                           |              69 |     65 |       47 |     60 |
| Remove the three mixed CSP cases for everyone                                                    |              66 |     62 |       47 |     60 |
| Also remove ten cases reading `window.next.router` during query updates and the external rewrite |              55 |     51 |       37 |     49 |

Cells count `body` equal to `pass` or `reported-pass` among `panel=True` rows. The second and third rows are post hoc sensitivity checks. They neither replace the frozen panel nor establish that the remaining probes measure independent behavior. The three OpenNext 500s and the vinext marker differences stay in the ledger.

## What can be challenged by each maintainer

- **OpenNext.** Four files account for 328 raw failures in `app-dir/app`, `app-dir/app-static` and the two `middleware-general` variants. Among 466 [ON-EDGE](reproductions/opennext/README.md) build-blocked rows, 317 have unresolved Edge chunk imports and 149 have an explicit runtime rejection diagnostic. A runtime declaration somewhere in the fixture establishes a requirement. It cannot prove that each assertion needs Edge or identify which missing trace caused an error. Keep the mixed app intact for deployment feasibility. An isolated Node-only control can answer a different question. The targeted setup correction recovered 16 outcomes, including seven blocked by injected types. That control does not justify adjusting untested rows.
- **vinext.** Missing cache exports and a bare font path account for 123 blocked rows from two reproduced build differences. Neither count measures downstream assertion failures. Beyond the 175 rows blocked in build or preview hooks, [85 failures in five files](reproductions/vinext/README.md) coincide with Worker initialization errors after a listening socket appeared. A sensitivity view flagging both sets would cover 260 rows. The evidence cannot attribute all 85 requests individually. A successful preview announcement is weak evidence of service. Separately, 37 HTTP status or header mismatches disappeared in the immutable Static Assets control. That control does not cover mutable ISR or all the browser checks.
- **Next.js.** The original exclusions span 120 unique IDs. Only 65 were excluded for all three. All 53 cases excluded for Upwind's missing `x-vercel-cache` failed raw everywhere. Just 34 OpenNext and 28 vinext cases earned that same exclusion. An earlier assertion can fail before the header is examined. Dropping all 53 for everybody could erase evidence. Conversely the five [compression](https://github.com/vercel/next.js/blob/975316f40fa35190800c810527eeeeba42f09310/test/e2e/compression/compression.test.ts) assertions expected gzip everywhere. OpenNext returned `identity` ([job](https://github.com/arkorlab/upwind/actions/runs/51734164043/job/159930227975), lines 1782–1850), the others no encoding. Only the latter were excused. Report the exact local response for all three. Deployment-edge compression remains untested.
- **Upwind.** The registration lists in the instrumentation tests are visible over HTTP. Historical Vercel exclusions cannot turn extra registrations into correct results. The same JSON expectations apply to every tool. The local native Container refusal supplies a setup limitation. It supplies no evidence of successful native execution. Historical Upwind had no equivalent stopped-attempt inventory. Its zero markers cannot support a comparison with 108 OpenNext and 39 vinext markers.

A second test of exclusion consistency is the ordinary SVG request. Upwind and vinext both reached the check for the [Vercel error string](https://github.com/vercel/next.js/blob/975316f40fa35190800c810527eeeeba42f09310/test/e2e/app-dir/avif-svg-signature-confusion/avif-svg-signature-confusion.test.ts#L8-L22) after HTTP 400. Only Upwind's message matched the review rule ([Upwind](https://github.com/arkorlab/upwind/actions/runs/51968340983/job/160677315834) line 1650, [vinext](https://github.com/arkorlab/upwind/actions/runs/51748103096/job/159974810615) line 1809). OpenNext returned 404 before that check. Separate the observed status from the CDN-specific wording.

## Build and caching claims

I checked the [raw build records](../build-comparison/results/2026-12-26-linux-x64-node24-0.9.0/results.json) separately. Five clean core builds per target give median wall times of 2,037.6 ms for Next.js, 2,872.4 for Upwind preview, 9,048.1 for OpenNext including Wrangler and 4,354.9 for vinext. No account upload was measured. The 4.30 MiB minified OpenNext figure appeared in [an earlier report edit](https://github.com/arkorlab/upwind/commit/5a86499a913cba1d040e1d127d6ca8a41b53d3d1). None of the 98 December 26 records contains a `--minify` command. Keep that separate observation out of the five-build medians.

The historical preflight shows vinext's shell markers by 12.2 ms and its delayed parts at 408.8 and 1,609.9 ms. A timestamp inside a cached value cannot date the HTML. OpenNext's runtime value changed after two polls in 290 ms. Its shell change was unseen after 75 polls over 20,120 ms. The historical reader stopped early. A local deadline, request cancellation and a background refresh can interact. The figures cannot establish a permanent failure. The 90 timed builds exclude both competitors on Cache Components. Only one preflight per target informed that selection. The recorded build tree was dirty. The new offline build and full-body reader change the experiment.

The [local controls](reproductions/build/local/README.md) challenge a simple explanation in each direction. The OpenNext shell ID still did not change through eight complete polls in 21,597 ms, with zero HTTP failures. Early cancellation alone seems insufficient to explain this outcome. At the default postponed-state limit the server returned shell markup, but the dynamic markers were absent and no tag POST could run. The setup failure cannot answer whether invalidation worked. On a busy host, all ten additional vinext requests with prerendering enabled delivered shell markers first. Only six cleared the benchmark's minimum timing gaps. Delivery order, gap size and advance generation are separate observations.

## Independent verification recipe

After the historical downloads in the [README](README.md), run from this directory with Python 3.11 or newer and assertions enabled. The all-row digest for each full inventory is `38686dc10ceaac9a23166651ae322ad1948b1efdccece0eee2394b8163df4de9`. This includes pending rows. The method's active-only digest is different.

```sh
python3 - "$D" <<'PY'
import csv, hashlib, json, sys, zipfile
from collections import Counter
from pathlib import Path

def sha(b):
    return hashlib.sha256(b).hexdigest()

base = Path(sys.argv[1])
with open("results/case-matrix.csv", newline="") as f:
    published = list(csv.DictReader(f))

for run, product in [
    ("51968340983", "upwind"), ("51734164043", "opennext"),
    ("51748103096", "vinext"), ("51758240320", "baseline"),
    ("51758237948", "partial"),
]:
    d = base / run
    statuses, suites = {}, set()
    n = 0
    for line in (d / "files").read_text().splitlines():
        aid, name, expired, digest = line.split()
        if "-node24-" not in name:
            continue
        n += 1
        path = d / (name.rsplit("-", 1)[1] + ".zip")
        assert "sha256:" + sha(path.read_bytes()) == digest
        with zipfile.ZipFile(path) as z:
            for member in z.namelist():
                if not (member.startswith("results/") and member.endswith(".json")):
                    continue
                doc = json.loads(z.read(member))
                path_in_next = doc["path"]
                assert path_in_next not in suites
                suites.add(path_in_next)
                seen = Counter()
                for case in doc["cases"]:
                    full = case["fullName"]
                    seen[full] += 1
                    parts = [path_in_next, case["ancestorTitles"], case["title"], full, seen[full]]
                    cid = sha(json.dumps(parts, ensure_ascii=False).encode())[:24]
                    assert cid not in statuses
                    statuses[cid] = case["status"]
    active = {k:v for k,v in statuses.items() if v != "pending"}
    if product not in ("baseline", "partial"):
        assert active == {r["id"]:r["raw"] for r in published if r["adapter"] == product}
    print(product, n, len(suites), Counter(statuses.values()), sha("".join(sorted(statuses)).encode()))
PY
```

The ZIP comparison assumes a trusted artifact index. The extracted job logs are an additional source, with separate retention and no digest in this check. Same-title occurrences can swap without changing the inventory. Once artifacts expire, the public matrix and scripts allow arithmetic checks, but they cannot independently recover discarded messages, authenticate every classification or reconstruct the unfrozen dependency graphs. For a repeat, preserve an inventory tied to the checkout and sanitized case-level evidence before expiry. Compare each new diagnostic with the corresponding source assertion, especially where one file contains multiple deployment attempts.

## Final release challenge

A fresh reviewer used Python zipfile, json and hashlib without importing either the workflow judge or our reader. They checked the archive SHA-256 values, rebuilt occurrence-indexed identities, counted raw statuses and joined the reads and unexplained entries by suite and title. All 14,715 active product/ID pairs in the release matched on both raw and CI status. The same reviewer separately recomputed the medians from the CI attempt files and counted the six cache observations per product.

| Objection                                                                                                      | Check and disposition                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| -------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| vinext maintainers could object that a KV-backed preview and a static site provide different behavior.         | The new application-specific profile uses Static Assets only where immutable production prerendering is an explicit requirement. On 40 other mapped paths the [phase experiment](reproductions/vinext/PHASE.md) showed 27 static snapshots but changed delivery for dynamic IO. Those results were not substituted. The rerun ESM diagnostic named app-esm-package1/correct.mjs instead of package2/correct.js. Both contain a deliberate unreachable import of fail. Keep all ten cases blocked with the new signature, code 14.                                                                                                                                                                             |
| OpenNext maintainers could object to the default limit, asset handling, nested roots or double-counted builds. | Controlled fixes account for 28 original failures. Changing the configured input limit recovered real behavior but altered the requirement. Upwind itself caps decompression output. A later port collision is attributed to the environment. The CLI and Wrangler stages have separate medians.                                                                                                                                                                                                                                                                                                                                                                                                              |
| A Next.js maintainer could object that a Jest pass does not prove a body ran.                                  | The 276, 235 and 230 zero-assertion passes in the release include 197, 157 and 151 otherwise unclassified reported passes. Helpers outside Jest can assert successfully. No conversion to universal success or failure is warranted. The direct panel is heavily weighted toward three application families.                                                                                                                                                                                                                                                                                                                                                                                                  |
| A third party could challenge the runtime match and the precision of our log parser.                           | Every observed workerd release differed across Upwind and its competitors. The reports disclose both versions. The second reader located an interrupted diagnostic in [job 160979978895](https://github.com/arkorlab/upwind/actions/runs/52062476253/job/160979978895) at lines 5808–5812, 5935 and 5959. The exact parent-runner interruption split the first word of the custom deploy failure. Both readers now repair this pattern. The record for 6f8f40f963eda0d4e04260a8 moved from unresolved to an Edge build stop. Neither the CI nor the raw result changed. The corrected verification rejects any matched deployment-script failure without a blocked classification in these two fixed cohorts. |

The matched cohort was checked a second time against refreshed GitHub metadata. All 192 artifact-index entries, job IDs, heads, statuses and conclusions matched, and the 198 consolidated job texts matched byte for byte. The extra step-level log trees supplied by GitHub varied between downloads. Only the consolidated per-job files supply line references. GitHub supplied SHA-256 values for the result ZIPs.
