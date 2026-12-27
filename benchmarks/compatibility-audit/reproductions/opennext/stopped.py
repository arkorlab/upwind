"""Recheck historical suite flags against verdicts, logs, and upstream sources. Python 3.10+."""
import csv
import json
from pathlib import Path
import re
import sys
from zipfile import ZipFile

from diagnostics import edge_declared, metadata_bundle_failure, path_mismatch, signature

# The patterns below describe run 51734164043 only. Never apply them to a new run.
root = Path(sys.argv[1])  # <shard>.zip (or unpacked <shard>/), logs.zip
next_dir = Path(sys.argv[2])
log_zip = ZipFile(root / "logs.zip")
writer = csv.writer(sys.stdout, delimiter="\t", lineterminator="\n", quoting=csv.QUOTE_NONE)
writer.writerow(["suite", "phase", "code", "group", "error", "name"])
rows = candidates = affected = 0


def evidence(i, file):
    path = root / str(i) / file
    if path.exists():
        return json.loads(path.read_text())
    with ZipFile(root / f"{i}.zip") as artifact:
        return json.loads(artifact.read(file))


for shard in range(1, 65):
    verdict = evidence(shard, "verdict.json")
    assert verdict["next"]["commit"] == "975316f40fa35190800c810527eeeeba42f09310"
    [filename] = [f for f in log_zip.namelist() if f.endswith(f"_opennext {shard}_64 (Node.js 24).txt")]
    log = log_zip.read(filename).decode("utf-8", "replace")
    log = re.sub(r"^\d{4}-\d\d-\d\dT\S+ ", "", log, flags=re.M)
    log = re.sub(r"\x1b\[[0-9;?]*[A-Za-z]", "", log)
    for suite, stage in sorted(verdict["stopped"].items()):
        rows += 1
        assert stage == "build"
        names = [u["fullName"] for u in verdict["unexplained"] if u["suite"] == suite]
        candidates += len(names)
        result = evidence(shard, f"results/{suite}.json")
        raw = [c for c in result["cases"] if c["status"] == "failed"]
        assert sorted(names) == sorted(c["fullName"] for c in raw), suite
        source = (next_dir / suite).read_text()
        if not names:
            # Two wrapper suites import the body from an adjacent test.
            if "skipStart" not in source:
                wrapper = re.search(r"require\('([.]/[^']+[.]test)'\)", source)
                assert wrapper, suite
                source = (next_dir / suite).with_name(wrapper[1][2:] + ".ts").read_text()
            assert "cliOutput" in source and "skipStart" in source and any(c["status"] == "passed" for c in result["cases"]), suite
            detail = "Build rejection asserted" if "rejects" in source or "expect(buildError)" in source else "Build rejection tolerated to inspect warning"
            writer.writerow([suite, "expected", "04", "ON-DIAGNOSTIC", detail, ".*"])
            continue
        block = log.partition("❌ " + suite + " output")[2].split("end of " + suite + " output")[0]
        assert block and "FAIL " in block, suite
        if "/dynamic-optional-routing/" in suite:
            assert len(names) == 1 and "should fallback correctly" in names[0] and "served at" in block
            writer.writerow([suite, "mixed", "14", "ON-FALLBACK", "should fallback correctly when fallback enabled", ".*"])
            continue
        selector = ".*"
        if "/instrumentation-hook/" in suite:
            selector = "with-(async-)?edge-(api|page)"
        code, group, error = signature(block)
        count = 0
        diagnostics = re.split(r"^  ● ", block, flags=re.M)[1:]
        for name in names:
            if not re.search(selector, name):
                continue
            # Hook failure printed beside the actual test. Includes skipped rows in console, so
            # validate only names that Jest reported as failures.
            matches = [p for p in diagnostics if p.split("\n", 1)[0].replace(" › ", " ").strip() == name]
            if not matches or not any("Custom deploy script failed:" in p for p in matches):
                raise ValueError((shard, suite, name))
            if group == "ON-PATH":
                assert all(path_mismatch(next_dir, suite, p) for p in matches), (suite, name)
                code = "01"
            if group == "ON-RSC":
                assert all(metadata_bundle_failure(suite, p) for p in matches), (suite, name)
                code = "12"
            count += 1
        affected += count
        if group == "ON-EDGE":
            assert edge_declared(next_dir, suite), suite
        writer.writerow([suite, "build", code, group, error, selector])

assert (rows, candidates, affected) == (108, 559, 557)
