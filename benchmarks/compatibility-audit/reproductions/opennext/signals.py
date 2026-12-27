"""Locate selected Worker and framework runtime messages. Never infer case-level causes."""
from collections import Counter
import csv
import json
from pathlib import Path
import re
import sys
from zipfile import ZipFile

root = Path(sys.argv[1])
signals = {
    "worker-cancel": "The Workers runtime canceled this request",
    "module-default": "Cannot read properties of undefined (reading 'default')",
    "postponed-range": "Failed to parse postponed state {",
    "cross-request": "This promise was created by a request that has since ended",
    "pages-cache": "received non-pages cache entry in pages handler",
    "resume-name": "Expected the resume to render",
    "set-immediate": "originalSetImmediatePromisify is not a function",
}
logs = ZipFile(root / "logs.zip")
out = csv.writer(sys.stdout, delimiter="\t", lineterminator="\n")
out.writerow(["suite", "shard", "log", "line", "signal", "suite_failed_verdicts"])
for shard in range(1, 65):
    with ZipFile(root / f"{shard}.zip") as artifact:
        verdict = json.loads(artifact.read("verdict.json"))
    counts = Counter(r["suite"] for r in verdict["unexplained"])
    [filename] = [f for f in logs.namelist() if f.endswith(f"_opennext {shard}_64 (Node.js 24).txt")]
    raw = logs.read(filename).decode("utf-8", "replace").split("\n")
    block = None
    for i, line in enumerate(raw):
        line = re.sub(r"\x1b\[[0-9;?]*[A-Za-z]", "", line)
        match = re.search(r"❌ (test/.*[.]test[.][jt]sx?) output", line[:400])
        if match:
            block = match[1]
            seen = set()
        if not block or not counts[block] or block in verdict["stopped"]:
            continue
        if f"end of {block} output" in line:
            block = None
            continue
        if "[ERROR]" not in line[:65]:
            continue
        for signal, marker in signals.items():
            if marker not in line or signal in seen:
                continue
            if signal == "postponed-range" and "ERR_OUT_OF_RANGE" not in "\n".join(raw[i:i+7]):
                continue
            seen.add(signal)
            out.writerow([block, shard, filename, i+1, signal, counts[block]])
