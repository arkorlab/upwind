"""Extract public benchmark evidence only from local Miniflare SQLite stores."""
from datetime import datetime, timezone
import json
from pathlib import Path
import sqlite3
import sys

state = Path(sys.argv[1]).resolve() / ".wrangler/state/v3"
report = {"capturedAt": datetime.now(timezone.utc).isoformat(), "tags": [], "queues": []}
for category in ("d1", "do"):
    for file in (state / category).rglob("*.sqlite"):
        if file.name == "metadata.sqlite":
            continue
        with sqlite3.connect(file.as_uri() + "?mode=ro", uri=True) as db:
            tables = {r[0] for r in db.execute("SELECT name FROM sqlite_master WHERE type='table'")}
            if "revalidations" in tables:
                for row in db.execute("SELECT tag, revalidatedAt, stale, expire FROM revalidations WHERE tag LIKE '%/bench-shell'"):
                    report["tags"].append(dict(zip(("tag", "revalidatedAt", "stale", "expire"), row)))
            if {"failed_state", "sync"} <= tables:
                report["queues"].append({
                    "type": file.parent.name,
                    "retryCounts": [r[0] for r in db.execute(
                        "SELECT json_extract(data, '$.retryCount') FROM failed_state"
                    )],
                    "failed_state": db.execute("SELECT count(*) FROM failed_state").fetchone()[0],
                    "sync": db.execute("SELECT count(*) FROM sync").fetchone()[0],
                })
print(json.dumps(report, indent=2))
