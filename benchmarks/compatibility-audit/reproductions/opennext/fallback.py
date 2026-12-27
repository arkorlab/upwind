"""Diagnostic-only seed correction for Next's prerender-crawler fixture.

Leaves the original build, dependencies, cache and preview state unchanged.
Pass the workdir previously used for probe.py fallback and an empty sibling location.
"""
import argparse
import json
from pathlib import Path
import shutil
import subprocess
import sys


def read(file):
    return json.loads(file.read_text())


args = argparse.ArgumentParser()
args.add_argument("next")
args.add_argument("workdir", type=Path)
args.add_argument("diagnostic", type=Path)
opts = args.parse_args()
before = (opts.workdir / "fallback-before").resolve()
after = (opts.diagnostic / "fallback-before").resolve()
assert not after.is_relative_to(before)
assert (before / ".open-next/worker.js").is_file()
assert "OpenNext build complete." in (before / "build.log").read_text()
assert read(before / "node_modules/@opennextjs/cloudflare/package.json")["version"] == "1.21.2"
assert read(before / "node_modules/next/package.json")["version"] == "16.5.3"
pages = before / ".next/server/pages/blog"
assert (pages / "[slug].html").is_file() and not (pages / "[slug].json").exists()
route = read(pages / "[slug].meta")["routeCache"]
assert route["owner"] == {"kind": "PAGES", "sourceRoute": "/blog/[slug]"}
assert route["isFallback"] is True
[key] = [p for p in (before / ".open-next/cache").rglob("*.cache")
         if read(p).get("meta", {}).get("routeCache", {}).get("key") == route["key"]]
rel = key.relative_to(before)
seed = read(key)
assert seed["type"] == "app" and "json" not in seed
assert "Loading..." in seed["html"]
# Keep node_modules read-only from this script's perspective. All mutable Worker state is
# created in the new directory. The preview command is the unmodified adapter executable.
after.mkdir(parents=True)
for name in ["package.json", "wrangler.jsonc", "open-next.config.ts", "pnpm-lock.yaml", "pnpm-workspace.yaml"]:
    shutil.copyfile(before / name, after / name)
(after / "node_modules").symlink_to(before / "node_modules", target_is_directory=True)
shutil.copytree(before / ".open-next", after / ".open-next", symlinks=True)
# Next.js FileSystemCache reads a Pages fallback with empty pageData instead of a .json file.
(after / rel).write_text(json.dumps({**seed, "type": "page", "json": {}}, separators=(",", ":")))
assert read(key) == seed
result = subprocess.check_output([sys.executable, str(Path(__file__).with_name("probe.py")), opts.next,
                                  str(opts.diagnostic), "fallback", "--variant", "before", "--serve-only"])
out = json.loads(result)
out.update(probe="fallback-diagnostic-only", sourceRoute=route["owner"], isFallback=route["isFallback"],
           originalType=seed["type"], changedFields={"type": "page", "json": {}})
print(json.dumps(out))
