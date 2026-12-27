"""Rebuild exact-case annotations for the original run from recount.py's private CSV."""
from collections import Counter
from pathlib import Path
import csv
import re
import sys
from zipfile import ZipFile

from pages import REQUESTS, fallback_rule

source_root = Path(sys.argv[2])
# Reviewed fixture paths only. Neither the term 'edge' by itself nor middleware alone establishes
# an Edge Runtime requirement. Verify route declarations against the release checkout as well.
EDGE_ROUTES = {
    "app-dir/actions-unrecognized/actions-unrecognized",
    "app-dir/actions/app-action",
    "app-dir/actions/app-action-node-middleware",
    "app-dir/actions/app-action-progressive-enhancement",
    "app-dir/actions/app-action-size-limit-invalid",
    "app-dir/actions/app-action-size-limit-invalid-node-middleware",
    "app-dir/app-routes-trailing-slash/app-routes-trailing-slash",
    "app-dir/app-routes/app-custom-routes",
    "app-dir/app-simple-routes/app-simple-routes",
    "app-dir/draft-mode/draft-mode",
    "app-dir/dynamic-css/index",
    "app-dir/dynamic/dynamic",
    "app-dir/edge-route-catchall/edge-route-catchall",
    "app-dir/edge-route-rewrite/edge-route-rewrite",
    "app-dir/interception-route-prefetch-cache/interception-route-prefetch-cache",
    "app-dir/metadata-edge/index",
    "app-dir/metadata-font/metadata-font",
    "app-dir/metadata-streaming-edge-bots/metadata-streaming-edge-bots",
    "app-dir/next-after-app-deploy/index",
    "app-dir/next-image/next-image",
    "app-dir/not-found/conflict-route/index",
    "app-dir/not-found/group-route/index",
    "app-dir/preferred-region/preferred-region",
    "app-dir/segment-cache/prefetch-inlining-no-cache-components/prefetch-inlining-no-cache-components",
    "app-dir/server-actions-redirect-middleware-rewrite/server-actions-redirect-middleware-rewrite",
    "app-dir/temporary-references/temporary-references",
    "cache-handlers-upstream-wiring/index",
}
for entry in EDGE_ROUTES:
    directory = (source_root / "test/e2e" / entry).parent
    assert any(re.search(r"""runtime\s*(?:=|:)\s*['"](?:experimental-)?edge['"]""", path.read_text())
               for path in directory.rglob("*") if path.suffix in {".js", ".jsx", ".ts", ".tsx"} and path.is_file()), entry

# Cases whose names omit the runtime. Match a reviewed test, the request it makes and
# the actual page, inherited layout or handler. Do not inherit a sibling's runtime.
EDGE_REQUESTS = {
    "app-dir/next-image/next-image":
        ("/", "app/page.js", "should render images on / route"),
    "app-dir/next-font/next-font":
        ("/", "app/(preload)/page.js", "should (?:have correct (?:values|styles) at /|preload correctly with server components)"),
    "app-dir/parallel-routes-and-interception-from-root/parallel-routes-and-interception-from-root":
        ("/en/example", "app/[locale]/layout.tsx", r"should interpolate \[locale\] in "),
    "app-dir/adapter-dynamic-metadata-runtime/adapter-dynamic-metadata-runtime":
        ("/robots.txt", "app/robots.ts", "should serve dynamic metadata routes with explicit runtimes"),
    "og-routes-custom-font/og-routes-custom-font":
        ("/app/og", "app/app/og/route.js", "should render og with custom font for app routes"),
}
for entry, (url, filename, _) in EDGE_REQUESTS.items():
    source = source_root / "test/e2e" / (entry + ".test.ts")
    assert "'" + url + "'" in source.read_text(), entry
    assert "export const runtime = 'edge'" in (source.parent / filename).read_text(), entry

rows = []
logs = ZipFile(Path(sys.argv[1]).parent / "51734164043/logs.zip")
blocks = {}
with open(sys.argv[1], newline="") as private:
    for case in csv.DictReader(private):
        if case["run"] != "51734164043" or case["verdict"] != "failed" or case["stopped_attempt"]:
            continue
        name, suite, msg = case["full_name"], case["suite"], case["message"]
        if (suite, name) in REQUESTS:
            if suite not in blocks:
                shard = case["shard"]
                [file] = [f for f in logs.namelist() if f.endswith(f"_opennext {shard}_64 (Node.js 24).txt")]
                log = logs.read(file).decode("utf-8", "replace")
                log = re.sub(r"^\d{4}-\d\d-\d\dT\S+ ", "", log, flags=re.M)
                log = re.sub(r"\x1b\[[0-9;?]*[A-Za-z]", "", log)
                blocks[suite] = log.partition("❌ " + suite + " output")[2].split("end of " + suite + " output")[0]
            tag = fallback_rule(source_root, suite, name, blocks[suite])
            assert tag, (suite, name)
            rows.append((suite, *tag, name))
            continue
        path = suite.removeprefix("test/e2e/").removesuffix(".test.ts")
        if (("edge" in name.lower() and path in EDGE_ROUTES) or
                (path in EDGE_REQUESTS and re.search(EDGE_REQUESTS[path][2], name))):
            code, key = "10", "ON-EDGE-ROUTE"
            if "waitForSelector" in msg:
                error = "page.waitForSelector timeout"
            elif "Internal Server Error" in msg or "Received: 500" in msg or "Status: 500" in msg:
                error = "Internal Server Error / HTTP 500"
            else:
                error = msg.split(" Expected:")[0].split(" // ")[0].split(" at ")[0].split(" 57 |")[0].split(", ")[0][:60]
        elif path == "middleware-static-files/index" and "SyntaxError:" in msg:
            code, key = "01", "ON-ASSETS"
            error = "SVG instead of middleware JSON" if "<svg" in msg else "Unexpected end of JSON input"
        elif path in {"app-dir/no-duplicate-headers-middleware/no-duplicate-headers-middleware",
                      "app-dir/no-duplicate-headers-next-config/no-duplicate-headers-next-config"}:
            assert "max-age=1234" in msg
            code, key, error = "01", "ON-ASSETS", "Expected Cache-Control max-age=1234"
        elif path == "app-dir/service-worker/service-worker-register" and msg.startswith("page.close: tracing.stop:"):
            code, key, error = "08", "ON-BROWSER", "page.close / tracing.stop / Browser closed"
        elif path.endswith("/app-i18n-contract") and "browserType.connect" in msg and "ECONNREFUSED" in msg:
            code, key, error = "08", "ON-BROWSER", "browserType.connect ECONNREFUSED"
        else:
            continue
        rows.append((suite, "assertion", code, key, error, name))

assert Counter(r[2] for r in rows) == Counter({"10": 72, "08": 6, "01": 9, "12": 14})
writer = csv.writer(sys.stdout, delimiter="\t", lineterminator="\n")
writer.writerow(["suite", "phase", "code", "group", "error", "full_name"])
writer.writerows(sorted(rows))
