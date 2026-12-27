"""Check lazy gate inputs using Next.js 16.5.3's own configuration loader, offline."""

import argparse
import json
import os
from pathlib import Path
import shutil
import subprocess
import tempfile

args = argparse.ArgumentParser(description=__doc__)
args.add_argument("nextjs", type=Path)
args.add_argument("node_modules", type=Path, help="directory containing next@16.5.3")
a = args.parse_args()
source, modules = a.nextjs.resolve(), a.node_modules.resolve()
version = json.loads((modules / "next/package.json").read_text())["version"]
if version != "16.5.3":
    raise ValueError(version)
loader = source / "test/lib/gate/load-config-child.js"
checks = [
    ("on-demand-prerender-error-boundary", False, False, False),
    ("resume-data-cache", False, True, False),
    ("resume-data-cache", True, True, True),
    ("cached-navigations-sync-io", False, True, False),
    ("cached-navigations-sync-io", True, True, True),
]
for fixture, flag, cache, partial in checks:
    with tempfile.TemporaryDirectory(dir=Path(__file__).parent) as dest:
        original = source / "test/e2e/app-dir" / fixture
        for glob in ["next.config.*", "*handler.js"]:
            for js in original.glob(glob):
                shutil.copyfile(js, Path(dest) / js.name)
        env = {"PATH": os.environ["PATH"], "NODE_PATH": str(modules), "NEXT_TELEMETRY_DISABLED": "1"}
        if flag:
            env["__NEXT_PARTIAL_PREFETCHING"] = "true"
        report = subprocess.check_output(["node", loader, dest, "phase-production-build"], cwd=dest,
                                         env=env, text=True)
        config = json.loads(report.split("__NEXT_GATE_RESOLVED_CONFIG__")[1])
        result = bool(config.get("cacheComponents")), bool(config.get("partialPrefetching"))
        if result != (cache, partial):
            raise ValueError((fixture, flag, result))
        print(f"{fixture} flag={flag} cacheComponents={cache} partialPrefetching={partial}")
