"""Aggregate independent HTTP observations; never rewrite scored case records."""
from collections import Counter
import csv
import json
from pathlib import Path
import sys

base = Path(sys.argv[1])
out = Path(sys.argv[2])
out.mkdir(exist_ok=True, parents=True)
with (Path(__file__).parent / "phase-cases.csv").open() as f:
    cases = list(csv.DictReader(f))
assert len({row["id"] for row in cases}) == 60
mappings = {row["route"]: row for row in cases if row["probe_field"]}
assert len(mappings) == 40

def records(file):
    return [json.loads(line) for line in (base / (file + ".ndjson")).read_text().splitlines()]

rows = []
extra = {}
profiles = ["next", "data-cache", "static-assets"]
paths = set()
for profile in profiles:
    data = records(sys.argv[3] if profile == "next" and len(sys.argv) > 3 else profile)
    current = {row["path"] for row in data}
    assert len(current) == len(data) == 47 and set(mappings) < current
    if paths:
        assert current == paths
    paths = current
    first = Counter()
    for row in data:
        assert row["mode"] == profile
        proof = mappings.get(row["path"])
        row["historical_id"] = proof["id"] if proof else ""
        row["tested_marker"] = row[proof["probe_field"]] if proof else ""
        if proof:
            first[row["tested_marker"]] += 1
        timing = row.pop("taskTiming", None)
        if timing:
            extra[profile] = {"taskTiming": timing}
        rows.append(row)
    browser = records(profile + "-browser")
    assert len(browser) == 5
    extra[profile].update(browser=browser, markers=first)
    if profile == "next" and len(sys.argv) > 3:
        # The original read used the legacy snapshot path. Keep all observed
        # HTTP fields and first timing samples, ignoring its invalid file checks.
        pilot = records("next")
        fields = ("path", "status", "phase", "page", "inner", "fallback", "firstDistinct",
                  "secondDistinct", "queryMatch", "clock")
        assert len(data) == len(pilot)
        assert all(a[k] == b[k] for a, b in zip(data, pilot) for k in fields)
        extra[profile]["pilotTaskTiming"] = next(r["taskTiming"] for r in pilot if r["path"] == "/cases/task")
        extra[profile]["pilotMatchedFields"] = fields
    print(profile, first, Counter(r["status"] for r in data))
with (out / "phase-http.csv").open("w") as f:
    writer=csv.DictWriter(f, fieldnames=list(rows[0]), lineterminator="\n")
    writer.writeheader()
    writer.writerows(rows)
(out / "phase-extra.json").write_text(json.dumps(extra, indent=2) + "\n")
