"""Corroborate fresh OpenNext diagnostics against retained records. Requires Python 3.10+."""
from collections import Counter, defaultdict
import csv
import json
from pathlib import Path
import re
import subprocess
import sys
from zipfile import ZipFile

from pages import fallback_rule
from diagnostics import edge_declared, metadata_bundle_failure, path_mismatch, signature

root, next_dir, out = map(Path, sys.argv[1:])
out.mkdir(exist_ok=True, parents=True)
if out.resolve() == Path(__file__).resolve().parent:
    raise ValueError("Never overwrite the historical annotations")
next_commit = subprocess.check_output(["git", "-C", next_dir, "rev-parse", "HEAD"]).decode().strip()
with ZipFile(root / "1.zip") as initial:
    metadata = json.loads(initial.read("metadata.json"))
run = metadata["run"]
assert metadata["target"] == "opennext" and run["id"] == int(root.name)
assert next_commit == metadata["next"]["commit"] == "975316f40fa35190800c810527eeeeba42f09310"
total = run["shards"]
groups = []
cases = []
logs = ZipFile(root / "logs.zip")
scope = {}
with Path(__file__).with_name("cases.tsv").open() as annotations:
    # No config-related or disconnect findings transfer. Only the requirement that this
    # exact test at this exact Next commit needs an unsupported runtime can be reused.
    edge = {(r["suite"], r["full_name"]) for r in csv.DictReader(annotations, delimiter="\t")
            if r["group"] == "ON-EDGE-ROUTE"}


def annotate(suite, name, diagnostics, stage, block):
    details = [item for item in diagnostics if "Custom deploy script failed:" in item]
    if details:
        if stage not in {"build", "deploy"}:
            return None
        if stage == "deploy":
            if any(re.search(r"Address already in use \(127\.0\.0\.1:\d+\)\.", d) for d in details):
                return "startup", "08", "ON-PORT", "Wrangler could not bind a loopback port. This application did not reach its assertion."
            return "startup", "14", "ON-START", "Deploy hook failed after build"
        text = "\n".join(details)
        try:
            code, group, detail = signature(text)
        except ValueError:
            return "build", "14", "ON-OTHER", "Custom deploy script failed during build"
        if group == "ON-EDGE" and not edge_declared_for(suite):
            return "build", "14", "ON-OTHER", "Edge diagnostic without corroborating declaration"
        if group == "ON-TYPES":
            code = "14"  # A new type error needs its own causal check.
        if group == "ON-PATH" and path_mismatch(next_dir, suite, text):
            code = "01"
        if group == "ON-RSC" and all(metadata_bundle_failure(suite, p) for p in details):
            code = "12"
        return "build", code, group, detail
    text = "\n".join(diagnostics)
    if "browserType.connect" in text and "ECONNREFUSED" in text:
        return "browser", "08", "ON-BROWSER", "browserType.connect ECONNREFUSED"
    if "page.close: tracing.stop:" in text and "Browser closed" in text:
        return "browser", "08", "ON-BROWSER", "Browser closed"
    if text and not stage and (fallback := fallback_rule(next_dir, suite, name, block)):
        return fallback
    if text and (suite, name) in edge and edge_declared_for(suite):
        phase = "timeout" if "Timeout" in text else "assertion"
        return phase, "10", "ON-EDGE-ROUTE", "Route requires Next Edge Runtime"
    return None


def edge_declared_for(suite):
    if suite not in scope:
        scope[suite] = edge_declared(next_dir, suite)
    return scope[suite]


for i in range(1, total + 1):
    [filename] = [f for f in logs.namelist() if f.endswith(f"_opennext {i}_{total} (Node.js 24).txt")]
    log = logs.read(filename).decode("utf-8", "replace")
    log = re.sub(r"^\d{4}-\d\d-\d\dT\S+ ", "", log, flags=re.M)
    log = re.sub(r"\x1b\[[0-9;?]*[A-Za-z]", "", log)
    with ZipFile(root / f"{i}.zip") as archive:
        meta = json.loads(archive.read("metadata.json"))
        verdict = json.loads(archive.read("verdict.json"))
        assert all(meta["run"][key] == run[key] for key in ("id", "attempt", "selection", "shards"))
        assert meta["shard"] == verdict["shard"] == i
        assert meta["adapterCommit"] == metadata["adapterCommit"] and meta["target"] == "opennext"
        assert verdict["next"] == metadata["next"] and verdict["runnerFinished"]
        assert not verdict["suites"]["missing"]
        failed = defaultdict(list)
        for r in verdict["unexplained"]:
            if "fullName" in r:
                failed[r["suite"]].append(r["fullName"])
        for suite, names in failed.items():
            result = json.loads(archive.read(f"results/{suite}.json"))
            registered = Counter(r["fullName"] for r in result["cases"])
            raw = {r["fullName"] for r in result["cases"] if r["status"] == "failed"}
            block = log.partition("❌ " + suite + " output")[2].split("end of " + suite + " output")[0]
            # Runner summaries can be spliced into Jest output, even inside "Custom".
            # Join only the exact two-line interruption for the file being read.
            block = block.replace(
                f"{suite} failed due to Error: failed with code: 1\n{suite} failed to pass within 0 retries\n", "")
            diagnostics = defaultdict(list)
            # A Next build prints an indented "●  (SSG)" legend before its final diagnostics.
            for entry in re.split(r"^  ● ", block, flags=re.M)[1:]:
                caption, _, detail = entry.partition("\n")
                diagnostics[caption.replace(" › ", " ").strip()].append(detail)
            stage = verdict.get("stopped", {}).get(suite)
            attempts = verdict.get("attempts", {}).get(suite, {})
            if attempts.get("build") and attempts.get("deploy"):
                stage = None
            tagged = []
            for name, count in Counter(names).items():
                if registered[name] != count or name not in raw:
                    continue
                if count > 1:
                    # Duplicates can share a diagnosis only when every occurrence failed
                    # with the same unambiguous build/startup signal.
                    if len(diagnostics[name]) != count or not stage:
                        continue
                    tags = {annotate(suite, name, [entry], stage, block) for entry in diagnostics[name]}
                    if len(tags) != 1 or None in tags or next(iter(tags))[0] not in {"build", "startup"}:
                        continue
                tag = annotate(suite, name, diagnostics[name], stage, block)
                if tag:
                    tagged.append((*tag, name))
            # Only fold a file into a rule when all its failed cases have matching evidence.
            if (stage and tagged and len(tagged) == len(set(names)) and
                    len({t[:4] for t in tagged}) == 1 and tagged[0][0] in {"build", "startup"}):
                groups.append((suite, *tagged[0][:4], ".*"))
            else:
                cases.extend((suite, *tag) for tag in tagged)

for name, key, output in [("groups", "name", groups), ("cases", "full_name", cases)]:
    with (out / f"{name}.tsv").open("w", newline="") as file:
        writer = csv.writer(file, delimiter="\t", lineterminator="\n")
        writer.writerow(["suite", "phase", "code", "group", "error", key])
        writer.writerows(sorted(output))
    print(name, len(output))
