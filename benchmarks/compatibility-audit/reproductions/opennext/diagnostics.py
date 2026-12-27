"""Recognize build signatures in the logged output from a given case."""
import json
import re


def signature(text):
    if "cannot use the edge runtime" in text:
        return "10", "ON-EDGE", "cannot use the edge runtime"
    if "Could not resolve" in text and "/server/edge/chunks/" in text:
        return "10", "ON-EDGE", "Could not resolve .next/server/edge/chunks/"
    if "copyfile" in text and "/server/edge/assets/Geist-Regular" in text:
        return "14", "ON-OG", "ENOENT copying .next/server/edge/assets/Geist-Regular"
    if "cloudflare-context.d.ts" in text and "Cannot find name 'Fetcher'" in text:
        return "01", "ON-TYPES", "cloudflare-context.d.ts TS2304 Cannot find name 'Fetcher'"
    if "ENOENT" in text and "/.next/server/middleware-manifest.json" in text:
        return "14", "ON-PATH", "ENOENT .next/server/middleware-manifest.json"
    if "ENOENT" in text and "/.next/standalone/.next" in text:
        return "14", "ON-STANDALONE", "ENOENT .next/standalone/.next"
    if "Cannot assign to" in text and "because it is a constant" in text:
        return "14", "ON-CONST", "Cannot assign to a constant"
    for token, key in [
        ("./dev/next-dev-server", "DEV"),
        ("sibling-", "SIBLING"),
        ("styled-jsx/style.js", "STYLED"),
        ("typescript-", "TWOSLASH"),
        ("react-server-dom-webpack/client", "RSC"),
        ("fail", "EXTERNALS"),
    ]:
        if f'Could not resolve "{token}' in text:
            return "14", "ON-" + key, "Could not resolve " + token
    raise ValueError("Missing diagnostic in the supplied logs")


def edge_declared(next_dir, suite):
    # copyTracedFiles can print the same message for another unresolved NFT.
    # A source-level runtime declaration corroborates the requirement.
    directory = (next_dir / suite).parent
    if directory.name == "test":
        directory = directory.parent  # cases and app are sibling directories
    return any(re.search(r"""runtime\s*(?:=|:)\s*['"](?:experimental-)?edge['"]""", path.read_text())
               for path in directory.rglob("*") if path.suffix in {".js", ".jsx", ".ts", ".tsx"} and path.is_file())


def path_mismatch(next_dir, suite, text):
    # Next's deploy-mode post-build reads BUILD_ID in the declared outputDirectory. Verify
    # that this succeeded before the adapter tried a different directory. A missing manifest
    # after the new output configuration, or an unrelated ENOENT, needs its own diagnosis.
    directory = (next_dir / suite).parent
    declarations = list(directory.glob("vercel*.json"))
    if not declarations:
        return False
    if not all(re.fullmatch(r"[^/]+(?:/[^/]+)*/\.next",
                            json.loads(file.read_text()).get("outputDirectory", "")) for file in declarations):
        return False
    if not re.search(r"^ *BUILD_ID: \S+", text, re.M) or "at useNodeMiddleware" not in text:
        return False
    app = re.search(r"^ *App directory: (/tmp/next-test-[^/\s]+)\s*$", text, re.M)
    return bool(app and f"open '{app[1]}/.next/server/middleware-manifest.json'" in text)


def metadata_bundle_failure(suite, text):
    # Restrict the diagnostic to the exact tested fixture. Other unresolved RSC imports
    # can have unrelated causes. A matching build error says nothing about later assertions.
    return suite == "test/e2e/app-dir/metadata-dynamic-routes/index.test.ts" and all(marker in text for marker in (
        "@opennextjs/cloudflare version: 1.21.2",
        "@opennextjs/aws version: 4.3.1",
        "next@16.5.3_",
        "Error: Build failed with 2 errors:",
        'next/dist/server/og/cache-image-response.js:19:24: ERROR: Could not resolve "react-server-dom-webpack/client"',
        'next/dist/server/app-render/react-server.node.js:41:28: ERROR: Could not resolve "react-server-dom-webpack/server.node"',
    ))
