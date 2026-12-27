"""Compare the five targeted nested-output files only. Do not merge them into historical totals."""
from collections import Counter
import csv
import hashlib
import json
from pathlib import Path
import sys
import zipfile

evidence = Path(sys.argv[1])
run = evidence / "52060014227"
artifact = run / "1.zip"
digest = hashlib.sha256(artifact.read_bytes()).hexdigest()
assert (run / "files").read_text().strip().endswith("sha256:" + digest)
with (evidence / "original-private.csv").open(newline="") as source:
    original = [row for row in csv.DictReader(source) if row["run"] == "51734164043"]

with zipfile.ZipFile(artifact) as archive:
    meta = json.loads(archive.read("metadata.json"))
    assert meta["adapterCommit"] == "2f4c399aa0fada75d94bb26d6e61071f6b70c798"
    assert meta["next"]["commit"] == "975316f40fa35190800c810527eeeeba42f09310"
    assert meta["target"] == "opennext" and meta["run"]["id"] == 52060014227
    verdict = json.loads(archive.read("verdict.json"))
    assert verdict["runnerFinished"] and not verdict["suites"]["missing"]
    assert verdict["deployments"] == 6
    [blocked] = verdict["stopped"]
    assert blocked.endswith("/nx-handling.test.ts") and verdict["stopped"][blocked] == "build"
    assert verdict["attempts"][blocked] == {"build": 1, "deploy": 0, "served": 0}
    transitions = Counter()
    checks = 0
    for suite in sorted(meta["run"]["selection"]):
        cases = json.loads(archive.read("results/" + suite + ".json"))["cases"]
        old = [r for r in original if r["suite"] == suite]
        previous = {(r["full_name"], int(r["occurrence"])): r["raw"] for r in old}
        seen = Counter()
        assert Counter(t["fullName"] for t in cases) == Counter(r["full_name"] for r in old)
        for test in cases:
            name = test["fullName"]
            seen[name] += 1
            transition = (previous[(name, seen[name])], test["status"])
            transitions[transition] += 1
            if test["status"] == "pending":
                continue
            assert test["invocations"] == 1
            if suite == blocked:
                assert test["status"] == "failed" and test["numPassingAsserts"] == 0
            else:
                assert test["status"] == "passed" and test["numPassingAsserts"] > 0
                checks += test["numPassingAsserts"]
        print(suite, Counter(t["status"] for t in cases))
    assert transitions == {("failed", "passed"): 8, ("failed", "failed"): 4, ("pending", "pending"): 8}
    assert checks == 13
    print("Eight passes, four blocked, eight pending. Thirteen passing assertions.")

with zipfile.ZipFile(run / "logs.zip") as logs:
    [job] = [name for name in logs.namelist() if name.endswith("_opennext 1_1 (Node.js 24).txt")]
    text = logs.read(job).decode("utf-8", "replace")
    heading, cleanup, after = text.partition("$ rm -rf dist; nx run next-nx-test:build && pnpm post-build")
    assert cleanup and "@opennextjs/cloudflare version: 1.21.2" in heading
    assert "@opennextjs/aws version: 4.3.1" in heading
    _, marker, after = after.partition("BUILD_ID: ")
    assert marker
    [error] = [line for line in after.splitlines()[:30] if "Error: ENOENT:" in line and "copyfile" in line]
    assert "/dist/apps/next-nx-test/.open-next/.build/open-next.config.edge.mjs'" in error
