"""Independent historical recount. Takes the artifact directory and a Next.js source checkout."""

import argparse
import csv
import hashlib
import json
import re
import subprocess
from collections import Counter, defaultdict
from pathlib import Path
from zipfile import ZipFile

RUNS = {
    "upwind": (51968340983, "cloudflare", "fd7aef262fa5370133a86a15c667fbd394aa3853"),
    "opennext": (51734164043, "opennext", "2e6d63a5013a98c535808f3e344534731f7df2cc"),
    "vinext": (51748103096, "vinext", "96e79f1cb3f75361ffb1d42488d5fca17c69abf6"),
    "older_upwind": (51758240320, "cloudflare", "655cb8e3b21b2462b7a6060ce9de1d9aeb88a064"),
}
NEXT = {"version": "16.5.3", "commit": "975316f40fa35190800c810527eeeeba42f09310"}
EX = {"vercel", "environment", "upstream"}


def check(ok, detail):
    if not ok:
        raise ValueError(detail)


def write_csv(path, header, rows):
    with path.open("w", encoding="utf-8", newline="") as f:
        writer = csv.writer(f, lineterminator="\n")
        writer.writerow(header)
        writer.writerows(rows)


def load(folder, label):
    run, target, sha = RUNS[label]
    here = folder / str(run)
    cases, suites, verdict, why, shards = {}, {}, {}, {}, {}
    watchdog, exits, stopped = [], Counter(), Counter()
    for n in range(1, 65):
        with ZipFile(here / f"{n}.zip") as z:
            check(len(z.namelist()) == len(set(z.namelist())) and z.testzip() is None, (label, n))
            m = json.loads(z.read("metadata.json"))
            v = json.loads(z.read("verdict.json"))
            check(m["shard"] == v["shard"] == n and m["target"] == v["target"] == target
                  and m["adapterCommit"] == sha and m["next"] == v["next"] == NEXT
                  and m["cache"] == "none" and v["node"] == "24", (n, m))
            meta = m["run"]
            check(meta["id"] == run and meta["attempt"] == 1 and meta["selection"] == "all"
                  and meta["shards"] == 64 and v["runnerFinished"], (n, meta))
            exits[z.read("runner-exit-code.txt").decode().strip()] += 1
            watchdog.extend(v["ended"])
            stopped.update(v.get("stopped", {}).values())
            manifest = z.read("expected-tests.txt").decode().splitlines()
            listed = [p for p in manifest if p.startswith("test/")]
            got = [p[8:-5] for p in z.namelist() if p.startswith("results/") and p.endswith(".json")]
            check(sorted(listed) == sorted(got) and len(set(listed)) == v["suites"]["listed"]
                  and not v["suites"]["missing"], (n, listed, got))
            by_name = defaultdict(list)
            for p in listed:
                s = json.loads(z.read("results/" + p + ".json"))
                check(p == s["path"] and p not in suites and s["cases"] and not s["interrupted"]
                      and not s["runtimeError"], (p, n))
                suites[p] = s["status"]
                shards[p] = n
                for row in s["cases"]:
                    k = (p, row["fullName"])
                    key = (*k, len(by_name[k]) + 1)
                    by_name[k].append(key)
                    cases[key] = row
                    state = row["status"]
                    check(state in {"passed", "failed", "pending"}, (key, state))
                    verdict[key] = state
            for x in v["read"]:
                key, = by_name[x["suite"], x["fullName"]]
                check(verdict[key] == "failed", key)
                verdict[key] = x["reading"]
            for x in v["unexplained"]:
                key = x["suite"], x["fullName"]
                # Repeated titles may have multiple failures. Consume their occurrences in order.
                k = next(k for k in by_name[key] if k not in why)
                check(verdict[k] in {"failed", "passed"}, k)
                why[k] = x["why"]
                verdict[k] = "failed"
            counts = Counter(verdict[k] for group in by_name.values() for k in group)
            check(counts == Counter({"passed": v["cases"]["passed"], "failed": v["cases"]["failed"],
                                      "pending": v["cases"]["skipped"], "deploy-gate": v["cases"]["gates"],
                                      **v["cases"]["reviewed"]})
                  and counts["failed"] == len(v["unexplained"]), (n, counts, v["cases"]))
    stats = dict(raw=Counter(c["status"] for c in cases.values()), verdict=Counter(verdict.values()),
                 suites=Counter(suites.values()), watchdog=watchdog, exits=exits, stopped=stopped)
    return dict(cases=cases, suites=suites, verdict=verdict, shards=shards, why=why, stats=stats)


# Pinned source review. The expression and position are checked against the checkout.
# Restrict to active cases, including wrappers which import another test file.
GATES = [
    ("native-proxy-go-security", "native proxy authorization ", 105, "turbopack && !deploy && !cacheComponents"),
    ("native-proxy-go-security", "adapter Go proxy authorization ", 158, "turbopack && start && !cacheComponents"),
    ("on-demand-prerender-error-boundary", " partial prerender recovery ", 24, "prod && cacheComponents"),
    ("resume-data-cache", "fills the RDC from the cache handler", 299, "start && partialPrefetchingGlobal"),
    ("expire-time", "blocking revalidation", 21, "isNextDeploy ? it.failing : it"),
    ("metadata-streaming-parallel-routes", "should only bundle the selected", 42, "!deploy"),
    ("prerender-encoding", "encoded slash in an exact closed", 35, "!deploy"),
    ("prerender-encoding", "encoded slash in an open", 50, "!deploy || !adapter"),
    ("segment-cache-metadata", "requests only the head", 150, "!deploy"),
    ("proxy-normalization-config", "shows Proxy the data URL as sent", 27, "!deploy"),
    ("rsc-contract", "runs Proxy without a matcher on image optimization", 122, "!deploy"),
    ("docs-handler-cache", "caches an opted-in GET at /cached ", 38, "dev"),
    ("docs-router-contract", "applies Pages config redirects on client", 199, "FIXME"),
    ("docs-route-selection", "keeps the reserved Pages error route inaccessible", 75, "!(deploy && adapter)"),
    ("cached-navigations-sync-io.partial-prefetching", "finishes a full prefetch after", 119, "!partialPrefetchingGlobal"),
]
EMPTY = re.compile(r"""\b(?:it|test)\(\s*['"]([^'"]+)['"],\s*(?:async )?\(\) => \{\s*(expect\(true\).toBe\(true\)\s*)?\}""")


def gates(source, observations):
    cache = {}

    def read(p):
        if p not in cache:
            cache[p] = (source / p).read_text(encoding="utf-8")
        return cache[p]

    special, by_file = {}, {}
    for k, row in observations["upwind"]["cases"].items():
        p, name, _ = k
        if row["status"] == "pending":
            continue
        if row["title"] == "should skip next deploy":
            special[k] = ("skipDeployment", "test/lib/e2e-utils/index.ts", 386, "skipDeployment")
        if p not in by_file:
            by_file[p] = list(EMPTY.finditer(read(p)))
        for m in by_file[p]:
            if row["title"] == m[1]:
                line = read(p).count("\n", 0, m.start()) + 1
                special[k] = ("constant" if m[2] else "empty", p, line, "literal callback")
        for suite, needle, line, expr in GATES:
            if not (p.endswith("/" + suite + ".test.ts") or
                    (suite == "resume-data-cache" and p.endswith("/resume-data-cache.partial-prefetching.test.ts"))):
                continue
            if needle not in name:
                continue
            src = p.replace(".partial-prefetching.test.ts", ".test.ts")
            text = read(src).splitlines()[line - 1]
            check(expr in text, (src, line, expr))
            if p != src:
                check(Path(src).stem in read(p) and "__NEXT_PARTIAL_PREFETCHING = 'true'" in read(p), p)
            check(k not in special, k)
            special[k] = ("lazy-force" if "@force-gate" in text else "inverted", src, line, expr)
    check("should skip next deploy" in read("test/lib/e2e-utils/index.ts").splitlines()[385], "skipDeployment")
    check(Counter(s[0] for s in special.values()) == Counter(
        {"empty": 27, "constant": 1, "skipDeployment": 23, "lazy-force": 28, "inverted": 14}),
        Counter(s[0] for s in special.values()))
    rows = []
    for k, entry in sorted(special.items()):
        values = []
        for data in observations.values():
            c = data["cases"][k]
            if entry[0] != "inverted" and c["status"] == "failed":
                values.append("indeterminate")
            elif entry[0] != "inverted":
                values.append("forced-pass" if entry[0] == "lazy-force" else "placeholder")
            elif c["status"] == "passed":
                values.append("expected-failure")
            elif c["failure"] == "failing-test-passed":
                values.append("unexpected-pass")
            else:
                values.append("indeterminate")
        rows.append((*k, *entry, *values))
    return rows


def case_id(k, row):
    p, name, index = k
    payload = json.dumps([p, row["ancestorTitles"], row["title"], name, index], ensure_ascii=False)
    return hashlib.sha256(payload.encode()).hexdigest()[:24]


def compare_matrix(path, records):
    expected = {(label, case_id(k, row)): (row["status"], d["verdict"][k], d["shards"][k[0]])
                for label, d in records.items() if label != "older_upwind"
                for k, row in d["cases"].items() if row["status"] != "pending"}
    with path.open(encoding="utf-8", newline="") as f:
        for row in csv.DictReader(f):
            key = row["adapter"], row["id"]
            check(expected.pop(key) == (row["raw"], row["verdict"], int(row["shard"])), key)
    check(not expected, len(expected))


def signatures(data, subset):
    ids = [case_id(k, data["cases"][k]) for k in subset]
    check(len(ids) == len(set(ids)), "case ID collision")
    return hashlib.sha256("".join(sorted(ids)).encode()).hexdigest()


def names(subset):
    counts = Counter(k[:2] for k in subset)
    return dict(rows=len(subset), distinct_full_names=len({k[1] for k in subset}),
                suite_name_pairs=len(counts), pairs_by_multiplicity=Counter(counts.values()))


def logs(here, label, data):
    run, target, _ = RUNS[label]
    paths = data["shards"]
    result = Counter()
    timings = {}
    warning = Counter()
    coverage = Counter()
    with ZipFile(here / str(run) / "logs.zip") as archive:
        for name in archive.namelist():
            match = re.fullmatch(r"\d+_" + target + r" (\d+)_64 \(Node.js 24\).txt", name)
            if not match:
                continue
            n = int(match[1])
            raw = archive.read(name).decode("utf-8", "replace")
            result["shards"] += 1
            result["install_retry_messages"] += raw.count("installing once more")
            listed = sorted(p for p in paths if paths[p] == n)
            starts, finished, failed = [], [], []
            for line in raw.split("\n"):
                if "--test output start-- " in line:
                    result["jest_report_starts"] += 1
                    if not line.endswith(" --test output end--"):
                        continue
                    report = json.loads(line.split("--test output start-- ", 1)[1].rsplit(" --test output end--", 1)[0])
                    result["complete_jest_reports"] += 1
                    for suite in report["testResults"]:
                        p = "test/e2e/" + suite["name"].split("/test/e2e/", 1)[1]
                        seen = Counter()
                        for row in suite["assertionResults"]:
                            title = row["fullName"]
                            seen[title] += 1
                            k = p, title, seen[title]
                            check(data["cases"][k]["status"] == row["status"], k)
                            if row["status"] == "pending":
                                continue
                            coverage[row.get("invocations", "absent")] += 1
                            result["retry_reasons"] += len(row.get("retryReasons", []))
                    continue
                msg = line.partition("Z ")[2].strip()
                if msg.startswith("Starting test/e2e/"):
                    check(msg.endswith(" retry 0/0"), msg)
                    starts.append(msg[len("Starting "):-len(" retry 0/0")])
                elif msg.startswith("test/e2e/") and " finished on retry " in msg:
                    finished.append(msg.split(" finished on retry ")[0])
                elif msg.startswith("test/e2e/") and msg.endswith(" failed to pass within 0 retries"):
                    failed.append(msg.split(" failed to pass within ")[0])
                elif "skipped by " in msg and "@force-gate" in msg:
                    warning[msg.split("@force-gate ")[1].split(chr(96))[0]] += 1
                elif re.fullmatch(r"\[[0-9:.]+Z\] Retrying(?: .*)? in \d+ms", msg):
                    result["visible_retry_messages"] += 1
                elif "does not invent orientation from a truncated value array (" in msg:
                    match = re.search(r"\((\d+) ms\)$", msg)
                    if match:
                        timings["truncated_exif_ms"] = int(match[1])
            check(sorted(starts) == sorted(finished + failed) == listed, (label, n, starts, finished, failed))
            check(set(failed) == {p for p in listed if data["suites"][p] == "failed"} |
                  (set(data["stats"]["watchdog"]) & set(listed)), (n, failed))
            result.update(starts=len(starts), finished=len(finished), failed=len(failed))
    check(result["shards"] == 64 and len(timings) == 1, result)
    return dict(**result, **timings, visible_force_gate_warnings=warning, invocations=coverage)


def summary(records, source, special):
    primary = records["upwind"]
    keys = set(primary["cases"])
    active = {k for k in keys if primary["cases"][k]["status"] != "pending"}
    pending = keys - active
    exclusions = {label: {k for k, value in d["verdict"].items() if value in EX}
                  for label, d in records.items()}
    reference = exclusions["upwind"]
    selected = [exclusions[x] for x in ("upwind", "opennext", "vinext")]
    union = set.union(*selected)
    common = set.intersection(*selected)
    panels = {"active": active, "pending": pending, "registered": keys}
    result = dict(populations={label: names(panel) for label, panel in panels.items()})
    result["common_exclusions"] = len(common)
    result["union_exclusions"] = len(union)
    result["suites_with_active_rows"] = len({k[0] for k in active})
    result["repeated_active_pairs"] = [[*k, count] for k, count in sorted(Counter(k[:2] for k in active).items())
                                        if count > 1]
    manifest = json.loads((source / "test/deploy-tests-manifest.json").read_text())
    filtered = manifest["rules"]["exclude"]
    check(not set(filtered) & set(primary["suites"]), filtered)
    result["manifest_excluded_files"] = len(filtered)
    flags = defaultdict(Counter)
    for p, labels in manifest["suites"].items():
        for category, labels_here in labels.items():
            for name in labels_here:
                k = p, name, 1
                flags[category]["pending" if k in pending else "active" if k in active else "absent"] += 1
    result["manifest_named"] = dict(flags)
    result["raw_patterns"] = Counter("/".join(d["cases"][k]["status"] for d in records.values()) for k in active)
    result["upwind_changed"] = sorted([k for k in active if primary["cases"][k] != records["older_upwind"]["cases"][k]])
    for idx, (label, data) in enumerate(records.items()):
        c = data["cases"]
        check(set(c) == keys and data["shards"] == primary["shards"], label)
        check({k for k in c if c[k]["status"] == "pending"} == pending, label)
        for k, row in c.items():
            base = primary["cases"][k]
            check((row["title"], row["ancestorTitles"]) == (base["title"], base["ancestorTitles"]), k)
            check(row["status"] == c[k[:2] + (1,)]["status"], ("mixed status", k))
        outcomes = {tuple(row[:3]): row[7 + idx] for row in special}
        check({k for k in c if c[k].get("failure") == "failing-test-passed"} ==
              {k for k, outcome in outcomes.items() if outcome == "unexpected-pass"}, label)
        historical = data["verdict"]
        retained = {k for k in reference if historical[k] == "failed"}
        data["stats"].update(
            special=Counter(outcomes.values()),
            set_digests={panel: signatures(data, subset) for panel, subset in panels.items()},
            upwind_excluded_here=Counter(historical[k] for k in reference),
            upwind_excluded_failure_reasons=Counter(data["why"][k].split(", but")[0] for k in retained),
            excluded_only_outside_reference=sorted(exclusions[label] - reference),
            raw_to_historical=Counter(c[k]["status"] + " -> " + historical[k] for k in active),
            # This counterfactual retains the historical treatment of the ten gates.
            fixed_mask={name: Counter(historical[k] for k in active - mask)
                        for name, mask in (("intersection", common), ("upwind", reference), ("union", union))})
    result["runs"] = {label: dict(run=RUNS[label][0], **data["stats"]) for label, data in records.items()}
    return result


def main():
    args = argparse.ArgumentParser(description=__doc__)
    args.add_argument("artifacts", type=Path)
    args.add_argument("nextjs", type=Path)
    args.add_argument("--out", type=Path, default=Path(__file__).parent)
    args.add_argument("--compare", type=Path, help="optional historical case-matrix.csv cross-check")
    a = args.parse_args()
    revision = subprocess.check_output(["git", "-C", a.nextjs, "rev-parse", "HEAD"], text=True).strip()
    check(revision == NEXT["commit"], revision)
    a.out.mkdir(parents=True, exist_ok=True)
    records = {label: load(a.artifacts, label) for label in RUNS}
    if a.compare:
        compare_matrix(a.compare, records)
    special = gates(a.nextjs, records)
    write_csv(a.out / "gates.csv", ["suite", "full_name", "occurrence", "kind", "source", "line",
                                     "condition", *RUNS], special)
    audit = summary(records, a.nextjs, special)
    for label, data in records.items():
        audit["runs"][label]["logs"] = logs(a.artifacts, label, data)
    (a.out / "recount.json").write_text(json.dumps(audit, indent=2, sort_keys=True) + "\n", encoding="utf-8")


if __name__ == "__main__":
    main()
