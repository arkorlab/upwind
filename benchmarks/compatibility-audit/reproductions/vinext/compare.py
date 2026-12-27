"""Compare the 54 HTTP responses in probe.mjs --http to status expectations in index.test.ts."""
from collections import Counter
import csv
import json
from pathlib import Path
import sys

CODES = {"not-found": 404, "unauthorized": 401, "forbidden": 403, "redirect": 307, "permanent-redirect": 308}


def expected(path):
    tokens = path.strip("/").split("/")
    if tokens[0] == "precedence":
        _, first, second, _ = tokens
        if "redirect" in first:
            return CODES[first], "/first", True
        if "redirect" in second:
            return CODES[second], "/second", True
        return CODES[first], None, True
    _, error = tokens
    redirect = "redirect" in error
    return CODES[error], "/" if redirect else None, not redirect


writer = csv.writer(sys.stdout, lineterminator="\n")
writer.writerow(["server", "cache", "path", "expected_status", "expected_location", "requires_html",
                 "status", "location", "html", "first_fallback", "second_fallback", "suspense_fallback", "difference"])
for file in sys.argv[1:]:
    for line in Path(file).read_text().splitlines():
        if not line.startswith('{"caseId"'):
            continue
        data = json.loads(line)
        cache = "next" if data["server"] == "next" else (
            "static-assets" if data["caseId"] == "static-assets" else "data-cache"
        )
        if not isinstance(data.get("served"), list):
            raise ValueError(data)
        if len({r["path"] for r in data["served"]}) != 54:
            raise ValueError("Incomplete corpus")
        counts = Counter()
        for row in data["served"]:
            status, location, html = expected(row["path"])
            errors = []
            if row["status"] != status:
                errors.append("status")
            if row["location"] != location:
                errors.append("location")
            if html and not row["html"]:
                errors.append("html")
            diff = "+".join(errors) or "none"
            counts[diff] += 1
            writer.writerow([data["server"], cache, row["path"], status, location, html, row["status"],
                             row["location"], row["html"], row["first"], row["second"], row["suspense"], diff])
        print(cache, counts, file=sys.stderr)
