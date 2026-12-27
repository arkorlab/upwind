"""Rebuild the CI case comparison from retained logs and artifacts, retaining local controls separately."""
import argparse
import hashlib
import json
from pathlib import Path
import re
from zipfile import ZipFile

suite = "test/e2e/app-dir/sub-shell-generation/sub-shell-generation.test.ts"
parser = argparse.ArgumentParser()
parser.add_argument("evidence", type=Path)
parser.add_argument("--local", type=Path, help="subshell.py JSONL")
parser.add_argument("--engines", type=Path, nargs="+", help="one JSON file per independent inflate.py invocation")
args = parser.parse_args()


def load(run_id, shard, total, commit):
    root = args.evidence / str(run_id)
    file = root / f"{shard}.zip"
    sha256 = hashlib.sha256(file.read_bytes()).hexdigest()
    [row] = [row for row in (root / "files").read_text().splitlines() if row.endswith("sha256:" + sha256)]
    with ZipFile(file) as archive:
        meta = json.loads(archive.read("metadata.json"))
        assert meta["run"]["id"] == run_id and meta["run"]["attempt"] == 1
        assert meta["next"]["commit"] == "975316f40fa35190800c810527eeeeba42f09310"
        assert meta["adapterCommit"] == commit and meta["target"] == "opennext"
        verdict = json.loads(archive.read("verdict.json"))
        assert verdict["runnerFinished"] and suite not in verdict["stopped"]
        raw = json.loads(archive.read(f"results/{suite}.json"))["cases"]
        assert len(set(c["fullName"] for c in raw)) == len(raw) == 7
    with ZipFile(root / "logs.zip") as archive:
        [name] = [n for n in archive.namelist() if n.endswith(f"_opennext {shard}_{total} (Node.js 24).txt")]
        lines = archive.read(name).decode("utf-8", "replace").splitlines()
    lines = [re.sub(r"\x1b\[[0-9;?]*[A-Za-z]", "", line) for line in lines]
    ref = {"run": run_id, "commit": commit, "shard": shard, "artifact": int(row.split()[0]),
           "sha256": sha256, "log": name}
    if total > 1:
        [start] = [i for i, line in enumerate(lines) if f"❌ {suite} output" in line]
        [end] = [i for i, line in enumerate(lines) if f"end of {suite} output" in line]
        ref["lines"] = [start + 1, end + 1]
        parse = [i for i in range(start, end) if "Failed to parse postponed state {" in lines[i]]
        ref["postponedDiagnostics"] = [i + 1 for i in parse]
        for i in parse:
            assert "errorCode: 'ERR_OUT_OF_RANGE'" in lines[i+4]
            assert "postponedStringComplete: true" in lines[i+7]
            assert "resumeDataCacheTailIsNull: false" in lines[i+9]
        [replay] = [i for i in range(start, end) if "ERROR Wrangler dev command failed:" in lines[i]]
        assert sum(i < replay for i in parse) == sum(i > replay for i in parse) == 6
        ref["replayedFromLine"] = replay + 1
        for case in raw:
            path = case["title"].split()[-1]
            [request] = [i for i in range(start, end) if f"[wrangler:info] GET {path} 200 " in lines[i]]
            case["requestLine"] = request + 1
            if case["status"] == "failed":
                [assertion] = [i for i in range(start, end) if "● " in lines[i] and lines[i].endswith(case["title"])]
                message = "\n".join(lines[assertion:assertion + 15])
                assert '"page": ""' in message and '"page": "Page: (runtime)"' in message
                assert ('"langLayout": ""' in message) == path.startswith("/es/")
                case["diffLine"] = assertion + 1
    else:
        assert verdict["attempts"][suite] == {"build": 0, "deploy": 0, "served": 1}
        [start] = [i for i, line in enumerate(lines) if f"Starting {suite} retry 0/0" in line]
        [finish] = [i for i, line in enumerate(lines) if f"{suite} finished on retry 0/0" in line]
        ref["lines"] = [start + 1, finish + 1]
        ref["requestLogging"] = "No per-request output retained for this passing suite"
        assert all(c["invocations"] == 1 and c["numPassingAsserts"] == 2 for c in raw)
    return ref, raw


old, before = load(51734164043, 4, 64, "2e6d63a5013a98c535808f3e344534731f7df2cc")
diagnostic, after = load(52057311361, 1, 1, "543dff06209c471745e9ad624ba1be6754b0dc50")
assert [c["fullName"] for c in before] == [c["fullName"] for c in after]
assert [c["status"] for c in before] == ["failed"] * 6 + ["passed"]
assert all(c["status"] == "passed" for c in after)
data = {"suite": suite, "original": old, "diagnostic25mb": diagnostic,
        "cases": [{"name": a["fullName"], "original": a["status"], "GET200Line": a["requestLine"],
                   "originalFailureLine": a.get("diffLine"), "diagnostic": b["status"],
                   "diagnosticPassingAssertions": b["numPassingAsserts"]} for a, b in zip(before, after)]}
if args.local:
    data["localHTTP"] = [json.loads(line) for line in args.local.read_text().splitlines()]
    assert len(data["localHTTP"]) == 4 and len({row["arm"] for row in data["localHTTP"]}) == 4
    for row in data["localHTTP"]:
        assert row["exit"] == 0 and len(row["matchedPerSweep"]) == 5
        assert [res["path"] for res in row["first"]] == [c["title"].split()[-1] for c in before]
if args.engines:
    runs = [json.loads(file.read_text()) for file in args.engines]
    data["engineProbes"] = {"runs": len(runs), "first": runs[0],
                            "changed": [{"run": i, "result": run} for i, run in enumerate(runs, 1) if run != runs[0]]}
print(json.dumps(data, indent=2, ensure_ascii=False))
