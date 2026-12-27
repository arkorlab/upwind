"""Compare the five targeted OpenNext files only. Do not merge them into historical totals."""
from collections import Counter
import csv
import hashlib
import json
from pathlib import Path
import sys
import zipfile

evidence = Path(sys.argv[1])
run = evidence / "52055572662"
artifact = run / "1.zip"
digest = hashlib.sha256(artifact.read_bytes()).hexdigest()
assert (run / "files").read_text().strip().endswith("sha256:" + digest)
with (evidence / "original-private.csv").open(newline="") as source:
    original = [row for row in csv.DictReader(source) if row["run"] == "51734164043"]

with zipfile.ZipFile(artifact) as archive:
    meta = json.loads(archive.read("metadata.json"))
    assert meta["adapterCommit"] == "df7bc1db1a21be4c4bf463ea33ced5b7a08bcb9f"
    assert meta["next"]["commit"] == "975316f40fa35190800c810527eeeeba42f09310"
    assert meta["target"] == "opennext" and meta["run"]["id"] == 52055572662
    verdict = json.loads(archive.read("verdict.json"))
    assert verdict["deployments"] == 5 and not verdict["stopped"]
    counts = Counter()
    checks = 0
    for suite in sorted(meta["run"]["selection"]):
        assert verdict["attempts"][suite] == {"build": 0, "deploy": 0, "served": 1}
        cases = json.loads(archive.read("results/" + suite + ".json"))["cases"]
        old = [r for r in original if r["suite"] == suite]
        assert Counter(t["fullName"] for t in cases) == Counter(r["full_name"] for r in old)
        assert all(t["status"] == "passed" and t["invocations"] == 1 and t["numPassingAsserts"] > 0
                   for t in cases)
        checks += sum(t["numPassingAsserts"] for t in cases)
        counts.update(r["raw"] for r in old)
        print(suite, len(cases), "passed in probe,", sum(r["raw"] == "failed" for r in old), "previously failed")
    assert counts == Counter(passed=16, failed=16) and checks == 36
    print("32 single invocations, 36 passing assertions")
