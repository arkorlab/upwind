"""Recompute stage durations and HTTP observations from individual run records.

Usage: python3 recount.py path/to/results.json output-directory
No benchmark code, network, private logs or derived summary is required.
"""
import csv
import hashlib
import json
import math
from pathlib import Path
from statistics import median, stdev
import sys

source, out = map(Path, sys.argv[1:])
out.mkdir(exist_ok=True, parents=True)
data = json.loads(source.read_text())
records = data["preflight"] + data["runs"]
assert len({r["id"] for r in records}) == len(records)
assert [r["sequence"] for r in records] == list(range(1, len(records) + 1))


def key(r):
    return (r["fixture"], r["target"])


def write(name, rows):
    if rows:
        with (out / name).open("w", newline="") as handle:
            dest = csv.DictWriter(handle, fieldnames=list(rows[0]), lineterminator="\n")
            dest.writeheader()
            dest.writerows(rows)


settings = data["settings"]
eligible = set()
builds, observations, totals = [], [], []
measures = ("next_trace_ms", "adapter_ms", "wrapper_ms", "command_ms", "wrangler_ms", "wall_ms")
preflight = set()
seen = set()
for r in records:
    k = key(r)
    scenario, nth = r["scenario"], r["round"]
    assert (k, scenario, nth) not in seen
    seen.add((k, scenario, nth))
    if nth == 0:
        preflight.add(k)
    ver = r["verification"] or {}
    probes = {f["feature"]: f for f in ver.get("features", [])}
    if r["status"] == "ok":
        assert ver["ok"] and probes and all(p["ok"] and not p.get("skipped") for p in probes.values())
        assert probes["source-edit"]["evidence"]["served"] == r["editToken"]
        if nth == 0:
            assert "hydration" in probes, "audit preflight requires browser verification"
            eligible.add(k)
    b = r["build"]
    ms = dict.fromkeys(measures)
    if b:
        steps = b["steps"]
        assert not any(s["exitCode"] or s["timedOut"] or s["signal"] for s in steps)
        assert math.isclose(sum(s["wallMs"] for s in steps), b["totalMs"])
        assert math.isclose(sum(b[m] or 0 for m in ("frameworkMs", "adapterMs", "otherMs")), b["totalMs"])
        assert len(steps) == (2 if k[1] == "opennext" else 1)
        dry = None
        if len(steps) == 2:
            assert "--dry-run" in steps[1]["command"]
            dry = steps[1]["wallMs"]
        # Vite bundles all environments inside one command. Do not invent a separate framework time.
        ms = dict(next_trace_ms=b["frameworkMs"] if k[1] != "vinext" else None,
                  adapter_ms=b["adapterMs"] - (dry or 0) if b["adapterMs"] is not None else None,
                  wrapper_ms=b["otherMs"], command_ms=steps[0]["wallMs"], wrangler_ms=dry,
                  wall_ms=b["totalMs"])
        ms = {name: round(v, 3) if v is not None else None for name, v in ms.items()}
    counted = nth > 0 and k in eligible and r["status"] == "ok"
    builds.append(dict(id=r["id"], fixture=k[0], target=k[1], scenario=scenario,
                       round=nth, sequence=r["sequence"], load=r["loadAverage"],
                       status=r["status"], counted=counted, **ms))
    if k[0] != "cache-components":
        continue
    shell = probes.get("shell-arrival", probes.get("static-shell-first", {}))
    ev = shell.get("evidence", {})
    old = "static-shell-first" in probes
    checks = shell.get("checks", [])
    if old and len(checks) == 5:
        assert "predates" in checks[-1]["name"]
        wire = all(c["ok"] for c in checks[:-1])
        age = checks[-1]["ok"]
    else:
        wire = shell.get("ok") if not old else None
        age = probes.get("shell-entry-age", {}).get("ok")
    tag = probes.get("tag-revalidation", {})
    row = dict(id=r["id"], target=k[1], status=r["status"], old_combined=shell.get("ok") if old else None,
               shell_first=wire, cache_predates_server=age, stream=probes.get("streaming", {}).get("ok"),
               reuse=probes.get("cache-components", {}).get("ok"), revalidation=tag.get("ok"),
               browser=probes.get("hydration", {}).get("ok") if not probes.get("hydration", {}).get("skipped") else None)
    for name, path in (("initial", "firstReadyNavigationMs"), ("warm", "timingsMs")):
        for mark in ("headers", "firstByte", "shell", "dynamicFast", "dynamicSlow", "end"):
            row[f"{name}_{mark}_ms"] = ev.get(path, {}).get(mark)
    for tagname in ("runtime", "shell"):
        change = tag.get("evidence", {}).get(tagname + "Change", {})
        row[tagname + "_polls"] = change.get("requests")
        row[tagname + "_poll_ms"] = change.get("elapsedMs")
        row[tagname + "_changed"] = bool(change["entries"]) if "entries" in change else (False if change else None)
        row[tagname + "_poll_errors"] = len(change["failures"]) if "failures" in change else None
    observations.append(row)

expected = {(f, t) for f in settings["fixtures"] for t in settings["targets"]}
if data["finishedAt"]:
    assert expected == preflight
    assert len(data["runs"]) == len(expected if settings["includeMismatched"] else eligible) * settings["rounds"] * len(settings["scenarios"])
for fixture, target in sorted(expected):
    for scenario in settings["scenarios"]:
        group = [r for r in builds if r["fixture"] == fixture and r["target"] == target
                 and r["scenario"] == scenario and r["round"] > 0]
        for m in measures:
            values = [r[m] for r in group if r["counted"] and r[m] is not None]
            if values:
                totals.append(dict(fixture=fixture, target=target, scenario=scenario, metric=m,
                                   attempted=len(group), n=len(values), median=median(values), minimum=min(values),
                                   maximum=max(values), sample_sd=round(stdev(values), 3) if len(values) > 1 else None))
write("attempts.csv", builds)
write("stages.csv", totals)
write("cache.csv", observations)
info = {k: data[k] for k in ("startedAt", "finishedAt", "settings", "environment")}
info["sha256"] = hashlib.sha256(source.read_bytes()).hexdigest()
info["packages"] = {a["fixture"] + "/" + a["target"]: a["versions"] for a in data["apps"]}
(out / "source.json").write_text(json.dumps(info, indent=2) + "\n")
