"""Read fresh vinext verdicts and logs. Classify only matching evidence at the audited Next revision."""
import csv
import json
from pathlib import Path
import re
import subprocess
import sys
from zipfile import ZipFile

from cases import WORKER, classify, diagnostics, runtime_signal

ROOT = Path(__file__).resolve().parent
NEXT = "975316f40fa35190800c810527eeeeba42f09310"

# Suites may stop even on successful assertions about invalid builds. Keep
# a label only if the fresh suite log also has the relevant diagnostic.
SIGNALS = {
    "cache-stages": ['MISSING_EXPORT', r'"(navigation|prefetch)" is not exported', 'shims/cache.js'],
    "partytown-message": ['partytown', 'Expected'],
    "loader-fs": ["PARSE_ERROR", "semicolon"],
    "loader-import": ["MISSING_EXPORT", "sharedValue"],
    "favicon-message": ["Processing image failed", "Failed to read metadata image dimensions"],
    "additional-roots": ["next/dist/shared/lib/router/utils/format-url", "resolve"],
    "loader-module": ["PARSE_ERROR", "semicolon"],
    "loader-resolve": ["Cannot read properties of undefined", "slice", "test-file-loader.js:5"],
    "loader-query": ["PARSE_ERROR", "Invalid Character", "mdx"],
    "local-postcss": ["module is not defined in ES module scope"],
    "false-alias": ["failed to resolve import", "some-lib"],
    "glob-text": ["PARSE_ERROR", "Invalid Character"],
    "font-path": ["failed to resolve import", "font2_roboto-mono-regular.woff2"],
    "proxy-message": ["Proxy is missing expected function export name", "Expected"],
    "optional-routing": ["Received promise resolved instead of rejected"],
    "scss-message": ["resolve", "ENOENT", "nprogress/nprogress.css"],
    "tilde-alias": ["ENOENT", "~nprogress/nprogress.css"],
    "babel-flow": ["PARSE_ERROR", "Flow is not supported"],
    "import-type": ["MISSING_EXPORT", "default", "app/api/some.js"],
    "sass-message": ["styles/global.scss", "Preprocessor dependency", "sass-embedded"],
    "parallel-message": ["two parallel pages", "two routes that resolve to the same path"],
    "nx-peers": ["react-dom/server", "renderToReadableStream", "19.0.0"],
    "empty-module-ids": ["MISSING_EXPORT", "foo", "module-with-long-name.js"],
    "esm-externals": ["failed to resolve import", "app-esm-package2/correct.js"],
    "preview-id": ["Neither NEXT_PUBLIC_BUILD_ID nor NEXT_DEPLOYMENT_ID is set"],
    "extensionless-json": ["PARSE_ERROR", "semicolon", "data:2:8"],
    "import-meta-env": ["failed to resolve import", "this-server-only-package-does-not-exist"],
}
CHECKS = {
    "worker-dpl": ["Received: undefined"],
    "route-symbol": ["○ /server"],
    "cli-deprecation": ["was recently stabilized"],
    "compiled": ["/Compiled successfully/i"],
    "ts-validation": ["Received promise resolved instead of rejected"],
    "turbopack-config": ["Received promise resolved instead of rejected"],
    "custom-loaders": ["expect.*received"],
    "turbopack-chunks": ["toBeGreaterThan", r"Received:\s*0"],
    "page-size": ["256 kB"],
    "dynamic-ids": ["reading 'length'"],
    "render-log": ["Expected: 1", "Received: 0"],
    "undici": ["Expected: true", "Received: false"],
}


def matching(text, patterns):
    return all(re.search(p, text, re.I) for p in patterns)


def blocks(log):
    current = None
    result = {}
    for line in log.splitlines(keepends=True):
        if "❌ test/" in line:
            start = re.search(r"❌ (test/[^ ]+) output", line)
            current = start[1] if start else None
            if current:
                if current in result:
                    raise ValueError(f"multiple logs for {current}")
                result[current] = []
        elif "##[endgroup]" in line or "Z end of test/" in line:
            current = None
        elif current:
            result[current].append(line)
    return {s: "".join(lines) for s, lines in result.items()}


def check_case(item, log, shard, messages):
    suite = item["suite"]
    path = suite.removeprefix("test/e2e/")
    message = messages.get((suite, item["fullName"]), "")
    if path in WORKER:
        return runtime_signal(path, log)
    try:
        match = classify(item, log, shard, messages)
    except AssertionError:
        return
    if match:
        group = match[2]
        if group.startswith("cli-warning-"):
            if "Expected" in message and "BUILD_ID:" in message:
                return match
        elif group == "worker-dpl" or group == "page-size":
            if matching(log, CHECKS[group]):
                return match
        elif matching(message, CHECKS.get(group, [])):
            return match


def main(run, upstream, out):
    if subprocess.check_output(["git", "-C", upstream, "rev-parse", "HEAD"], text=True).strip() != NEXT:
        raise ValueError("unexpected Next.js checkout")
    with (ROOT / "groups.tsv").open() as f:
        rules = {row["suite"]: row for row in csv.DictReader(f, delimiter="\t")}
    # Only these audits used KV-only mode on the HTTP status fixture.
    # A new head must be inspected separately, especially a Static Assets run.
    known_kv = json.loads((run / "run.json").read_text())["head_sha"] in {
        "96e79f1cb3f75361ffb1d42488d5fca17c69abf6",
        "950af84456c6670c9c12d315ab5466d297ddb0c3",
    }
    groups, cases = {}, {}
    for shard in range(1, 65):
        with ZipFile(run / f"{shard}.zip") as z:
            verdict = json.loads(z.read("verdict.json"))
        if (verdict["target"], verdict["shard"], verdict["next"]["commit"]) != ("vinext", shard, NEXT):
            raise ValueError(f"unexpected verdict for shard {shard}")
        log, = (run / "logs").glob(f"*_vinext {shard}_64 (Node.js 24).txt")
        logs = blocks(log.read_text(errors="replace"))
        messages = {s: diagnostics(body) for s, body in logs.items() if "FAIL " in body}
        for suite, phase in verdict["stopped"].items():
            rule = rules.get(suite)
            reasons = SIGNALS.get(rule["group"].removeprefix("vinext-")) if rule else None
            failed = any(item["suite"] == suite for item in verdict["unexplained"])
            if (rule and rule["group"]=="vinext-esm-externals" and phase=="build" and
                    'Rolldown failed to resolve import "fail"' in logs.get(suite,'') and
                    'app-esm-package1/correct.mjs' in logs[suite]):
                # Both synthetic packages deliberately import "fail" behind an impossible branch.
                # Preserve which module was reported first. The cause of resolution remains open.
                groups[suite]=[suite, "build", "14", rule["group"],
                               "Rolldown failed to resolve import fail in app-esm-package1/correct.mjs"]
            elif rule and not failed and rule["error"].endswith("test passed"):
                groups[suite] = list(rule.values())
            elif (reasons and matching(logs.get(suite, ""), reasons)
                  and (rule["phase"] not in ("build", "startup")
                       or phase == {"build": "build", "startup": "deploy"}[rule["phase"]])):
                groups[suite] = list(rule.values())
            else:
                print("Review stopped suite manually", suite, phase)
        for item in verdict["unexplained"]:
            suite = item["suite"]
            if suite in verdict["stopped"] or suite not in logs:
                continue
            key = suite, item["fullName"]
            labels = check_case(item, logs[suite], shard, messages.get(suite, {}))
            if labels:
                if key in cases:
                    raise ValueError(f"duplicate {key}")
                phase, code, group, error = labels
                if group == "http-prerender" and not known_kv:
                    continue
                cases[key] = (*key, phase, code, "vinext-" + group, error)
    out.mkdir(parents=True, exist_ok=True)
    for file, cols, rows in (("groups", ["suite"], groups), ("cases", ["suite", "full_name"], cases)):
        target = out / f"{file}.tsv"
        if target.resolve().parent == ROOT:
            raise ValueError("refusing to replace historical results")
        with target.open("w", newline="") as f:
            writer = csv.writer(f, delimiter="\t", lineterminator="\n")
            writer.writerow(cols + ["phase", "code", "group", "error"])
            writer.writerows(sorted(rows.values()))
        print(file, len(rows))


if __name__ == "__main__":
    main(*map(Path, sys.argv[1:]))
