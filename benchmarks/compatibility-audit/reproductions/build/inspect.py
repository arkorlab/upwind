"""Report evidence for HTML prerendering separately from the creation time of a cache entry."""
import json
from pathlib import Path
import re
import sys

base = Path(sys.argv[1])
report = {}
for target in ("next", "upwind", "opennext", "vinext"):
    app = base / "cache-components" / target
    report[target] = info = {}
    manifest = app / ".next/prerender-manifest.json"
    if manifest.exists():
        route = json.loads(manifest.read_text())["routes"]["/"]
        info.update({field: route.get(field) for field in ("renderingMode", "experimentalPPR", "response", "compute")})
    if target == "opennext":
        candidates = list((app / ".open-next/cache").rglob("index.cache"))
    elif target == "upwind":
        bundle = app / ".arkor/bundle.json"
        candidates = []
        if bundle.exists():
            candidates = [app / ".arkor/blobs" / p["body"]["sha256"]
                          for p in json.loads(bundle.read_text())["prerenders"]
                          if p.get("pathname") == "/" and p.get("body")]
    elif target == "vinext":
        output = app / ".cloudflare/output/v1/workers/default"
        info["assetsPresent"] = (output / "assets").is_dir()
        candidates = list(output.rglob("*.html"))
    else:
        candidates = [app / ".next/server/app/index.html"]
    fragments = []
    for path in candidates:
        if not path.exists():
            continue
        html = path.read_text(errors="replace")
        if path.suffix == ".cache":
            seed = json.loads(html)
            html = seed.get("html") or ""
            info["hasPostponedData"] = bool(seed["meta"].get("postponed"))
            info["tags"] = seed["meta"]["headers"].get("x-next-cache-tags")
        found = re.search(r'data-bench="cached-shell" data-id="([^"]+)"[^>]*>([^<]+)', html)
        if found:
            fragments.append(dict(path=str(path.relative_to(app)), entry=found[1], createdAt=found[2],
                                  hasFallback='data-bench="fallback-fast"' in html,
                                  hasDynamicFast='data-bench="dynamic-fast"' in html))
    info["matchingFragments"] = fragments
print(json.dumps(report, indent=2))
