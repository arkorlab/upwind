"""Run-specific adjudications. Never apply labels to an unseen run."""
import csv
import json
import re
from collections import Counter
from pathlib import Path
import sys
from zipfile import ZipFile

ROOT = Path(__file__).resolve().parent
RUN = Path(sys.argv[1]) / "51748103096"

# These startup failures are observed *after* vite preview became reachable. The
# suite still attempted requests, so keep them distinct from deploy-hook failures.
WORKER = {
    "middleware-general/test/node-runtime.test.ts":
        ("global-timer", "Disallowed operation called within global scope", 44),
    "app-dir/use-cache-og-image-top-level-await/use-cache-og-image-top-level-await.test.ts":
        ("global-timer", "Disallowed operation called within global scope", 53),
    "app-dir/use-cache-metadata-route-handler/use-cache-metadata-route-handler.test.ts":
        ("metadata-font", "no such file or directory, readAll '/bundle/assets/typewr__.ttf'", 52),
    "prerender-native-module.test.ts":
        ("native-module", "bindings: found no package.json above file:///bundle/", 19),
    "relay-graphql-swc-single-project/relay-graphql-swc-single-project.test.ts":
        ("relay", "Minified exception occurred", 29),
}


def runtime_signal(path, log):
    group, error, _ = WORKER[path]
    if error not in log or "ERR_RUNTIME_FAILURE" not in log:
        return None
    code = "14"
    if group == "relay":
        # The release explicitly lists compiler.relay as unsupported.
        # A generic minified exception would be insufficient evidence.
        if "in graphql" not in log:
            return None
        code = "10"
        error += " in graphql, compiler.relay unsupported"
    elif group == "global-timer" and "internal_timers" not in log:
        return None
    return "runtime", code, group, "ERR_RUNTIME_FAILURE: " + error


def diagnostics(log):
    # Only accept a unique rendered Jest block for an exact suite and title.
    messages = {}
    suite, active = None, None
    # Shard 22 L4357–4359 interleaves the runner's two summary lines
    # inside a rendered Jest title. Join only that exact interruption.
    log = re.sub(
        r"prerendered-http-stest/e2e/prerendered-http-status-codes/index.test.ts failed due to Error: failed with code: 1\n"
        r"\S+Z test/e2e/prerendered-http-status-codes/index.test.ts failed to pass within 0 retries\n"
        r"\S+Z tatus-codes › ", "prerendered-http-status-codes › ", log,
    )
    for line in log.splitlines():
        text = re.sub(r"^\S+Z |\x1b\[[0-9;]*m", "", line)
        if text.startswith("FAIL "):
            match = re.search(r"test/[^ ]+\.test\.[jt]sx?", text)
            suite = match[0] if match else None
            active = None
        if text.startswith("Test Suites:"):
            active = None
        if suite and text.startswith("  ● "):
            active = suite, text[4:].replace(" › ", " ").strip()
            messages.setdefault(active, []).append([])
        elif active and len(messages[active][-1]) < 10:
            messages[active][-1].append(text)
    return {k: "\n".join(v[0]) for k, v in messages.items() if len(v) == 1}


def classify(item, log, shard, messages):
    path = item["suite"].removeprefix("test/e2e/")
    name = item["fullName"]
    if path in WORKER:
        signal = runtime_signal(path, log)
        assert WORKER[path][2] == shard and signal
        return signal
    if path == "app-dir/worker/worker.test.ts":
        assert "Received: undefined" in log
        return "assertion", "14", "worker-dpl", "page.goto expected deployment token, received undefined"
    if path.endswith("metadata-streaming-parallel-routes.test.ts") and "only bundle the selected" in name:
        assert "its body failed" in item["why"]
        return "gate", "04", "metadata-bundle", "deploy gate inverted a test of next.distDir/server internals"
    if path == "react-current-version/react-current-version.test.ts":
        if "should contain dynamicIds" in name:
            return "assertion", "04", "dynamic-ids", "missing __NEXT_DATA__.dynamicIds.length"
        if "should only render once" in name:
            return "assertion", "02", "render-log", "expected one __render__ in pre-request log, received zero"
    if path == "undici-fetch/index.test.ts" and "global fetch" not in name:
        return "assertion", "04", "undici", "expected iterator function named entries"
    if path == "nullish-config/nullish-config.test.ts":
        assert "/Compiled successfully/i" in log
        return "assertion", "04", "compiled", "Hello World succeeded, /Compiled successfully/i failed"
    if path == "app-dir/cache-components-errors/module-scope.test.ts":
        return "assertion", "04", "route-symbol", "missing literal route symbol and path in cliOutput"
    if path == "prerender.test.ts" and "large amount of page data" in name:
        return "assertion", "04", "page-size", "missing /large-page-data 256 kB warning"
    if path.startswith(("app-dir/metadata-warnings/", "edge-runtime-deprecated/",
                        "middleware-src/", "middleware-src-node/")) or (
        path.endswith("image-from-node-modules.test.ts") and "should warn" in name
    ) or (path == "config-schema-check/index.test.ts"):
        return "assertion", "04", "cli-warning-" + path.split("/")[-2], "missing Next.js-specific warning text in cliOutput"
    if path == "app-dir/cache-components-errors/unstable-deprecations.test.ts":
        return "assertion", "04", "cli-deprecation", "missing recently stabilized message in cliOutput"
    if path.startswith(("app-dir/webpack-loader-", "app-dir/turbopack-loader-content-type/",
                        "turbopack-loader-config/", "webpack-loader-parse-error/")):
        return "assertion", "10", "custom-loaders", "requires a configured Turbopack/webpack loader"
    if path == "persistent-caching-migration/persistent-caching-migration.test.ts":
        return "assertion", "10", "turbopack-config", "expected rejection of removed Turbopack configuration"
    if path.startswith("app-dir/turbopack-max-chunk-size/") and "production output" in name:
        return "assertion", "10", "turbopack-chunks", "expected Turbopack split payload in script URLs"
    if path.startswith("app-dir/next-config-ts") and "/type-error/" in path:
        return "assertion", "14", "ts-validation", "expected rejection of invalid configuration type during build"
    message = messages.get((item["suite"], name), "")
    if path == "prerendered-http-status-codes/index.test.ts":
        status = re.search(r"Expected: (401|403|404|307|308)\s+Received: 200", message)
        if status and ("caught at suspense" in name or "with-suspense returns" in name):
            return "assertion", "01", "http-prerender", f"KV-only mode expected HTTP {status[1]}, received 200"
        if "caught at root" in name and "Received has value: null" in message and "content-type" in message:
            return "assertion", "01", "http-prerender", "KV-only mode matched status and Location, missing text/html on redirect"
    if path.startswith(("app-dir/cache-components/", "app-dir/io/", "app-dir/dynamic-data/")) and (
        'Expected: "at buildtime"' in message and 'Received: "at runtime"' in message
    ):
        return "assertion", "14", "build-phase", "NEXT_PHASE sentinel expected at buildtime, received at runtime"
    if "Received promise resolved instead of rejected" in message and "next.start()" in message:
        return "assertion", "14", "expected-rejection-" + path.split("/")[-2], "expected next.start() to reject, resolved"
    return None


def main():
    rows = []
    for shard in range(1, 65):
        with ZipFile(RUN / f"{shard}.zip") as z:
            verdict = json.loads(z.read("verdict.json"))
        log = next((RUN / "logs").glob(f"*_vinext {shard}_64 (Node.js 24).txt")).read_text()
        messages = diagnostics(log)
        for item in verdict["unexplained"]:
            if item["suite"] in verdict["stopped"]:
                continue
            labels = classify(item, log, shard, messages)
            if labels:
                phase, code, group, error = labels
                rows.append((item["suite"], item["fullName"], phase, code, "vinext-" + group, error))
    assert len({r[:2] for r in rows}) == len(rows)
    with (ROOT / "cases.tsv").open("w", newline="") as f:
        w = csv.writer(f, delimiter="\t", lineterminator="\n")
        w.writerow(["suite", "full_name", "phase", "code", "group", "error"])
        w.writerows(sorted(rows))
    print(len(rows), Counter(r[4] for r in rows))


if __name__ == "__main__":
    main()
