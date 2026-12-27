"""Local controls with the original deployment fixture and public packages. Never deploys."""
from pathlib import Path
import argparse
import json
import os
import signal
import shutil
import subprocess
import time
import socket
import http.client
import re

parser = argparse.ArgumentParser()
parser.add_argument("next", type=Path)
parser.add_argument("workdir", type=Path, help="outside any workspace, output will be kept")
parser.add_argument("experiments", nargs="+", choices=("params", "assets", "edge", "edge-app", "metadata", "metadata-node", "fallback"))
parser.add_argument("--offline", action="store_true")
parser.add_argument("--variant", choices=("next", "before", "mjs", "worker-first"))
parser.add_argument("--serve-only", action="store_true", help="Use builds from the same previous probe")
args = parser.parse_args()
repo = Path(__file__).resolve().parents[4]
src = repo / "tools/deploy-tests"
assert subprocess.check_output(["git", "-C", args.next, "rev-parse", "HEAD"]).decode().strip() == "975316f40fa35190800c810527eeeeba42f09310"
args.workdir.mkdir(exist_ok=True, parents=True)
env = dict(os.environ, CI="1", WRANGLER_SEND_METRICS="false", NEXT_TELEMETRY_DISABLED="1",
           NEXT_PRIVATE_TEST_MODE="e2e", CLOUDFLARE_CF_FETCH_ENABLED="false")
metadata = {
    "name": "audit-app", "private": True, "packageManager": "pnpm@12.9.1",
    "dependencies": {"@types/node": "26.1.0", "@types/react": "19.2.2", "@types/react-dom": "19.2.1",
                     "next": "16.5.3", "react": "19.3.1", "react-dom": "19.3.1", "typescript": "6.0.3"},
    "devDependencies": {"@opennextjs/cloudflare": "1.21.2", "wrangler": "4.177.0"},
    "scripts": {"build": "next build && pnpm post-build", "post-build": "echo done"},
}


def free_port():
    with socket.socket() as sock:
        sock.bind(("127.0.0.1", 0))
        return sock.getsockname()[1]


def request(port, path):
    conn = http.client.HTTPConnection("127.0.0.1", port, timeout=60)
    try:
        headers = {}
        if path.startswith("/blog/test-"):
            headers["User-Agent"] = chrome
        elif path.startswith("/blog/bot-"):
            headers["User-Agent"] = crawler
        conn.request("GET", path, headers=headers)
        response = conn.getresponse()
        raw = response.read()
        if response.getheader("Content-Type", "").startswith("image/"):
            return {"path": path, "status": response.status, "type": response.getheader("Content-Type"),
                    "bytes": len(raw), "png": raw.startswith(b"\x89PNG\r\n\x1a\n")}
        body = raw.decode("utf-8", "replace")
        if path.startswith("/blog/"):
            return {"path": path, "status": response.status, "fallback": "Loading..." in body,
                    "slugPage": "slug page" in body, "slug": path.rsplit("/", 1)[1] in body}
        return {"path": path, "status": response.status, "sample": body[:50],
                **({"runtimeMarker": "<p>runtime control</p>" in body} if path in {"/nodejs", "/edge"} else {}),
                "dynamic_params": ('id="param-id">a<' in body and 'id="param-id2">b<' in body)}
    finally:
        conn.close()


def execute(label, fixture, paths, native=False, first=False, js=False):
    target = args.workdir / label
    if args.serve_only:
        return serve(target, paths, native, {"probe": label, "buildExit": None})
    target.mkdir()
    if label.startswith("metadata-node-"):
        # A separate control app with only the Node routes. The original metadata fixture
        # above remains intact for all tests used in the comparison.
        source = args.next / "test/e2e/app-dir/metadata-dynamic-routes/app"
        (target / "app").mkdir()
        for name in ("page.tsx", "layout.tsx", "opengraph-image.tsx", "twitter-image.tsx"):
            assert "export const runtime" not in (source / name).read_text()
            shutil.copyfile(source / name, target / "app" / name)
    elif fixture:
        shutil.copytree(args.next / "test/e2e" / fixture, target, dirs_exist_ok=True)
    elif label.startswith("fallback-"):
        for path, contents in re.findall(r"'(pages/[^']+\.js)': `([^`]+)`", prerender):
            (target / path).parent.mkdir(parents=True, exist_ok=True)
            (target / path).write_text(contents)
        assert (target / "pages/blog/[slug].js").is_file()
    elif label.startswith("edge-app-"):
        (target / "app").mkdir()
        (target / "app/layout.js").write_text(
            "export default function Layout({children}){return <html><body>{children}</body></html>}")
        for runtime in ["nodejs", "edge"]:
            folder = target / "app" / runtime
            folder.mkdir()
            (folder / "page.js").write_text(
                f'export const runtime="{runtime}"; export const dynamic="force-dynamic"; '
                'export default function Page(){ return <p>runtime control</p> }')
    else:
        (target / "pages/api").mkdir(parents=True)
        (target / "pages/index.js").write_text('export default function Page(){return <p>normal</p>}')
        (target / "pages/api/demo.js").write_text(
            'export const config={runtime:"edge"}; export default function demo(){return Response.json({edge:true})}')
    # Deploy mode always supplies a next.config (test/lib/next-modes/base.ts).
    if not list(target.glob("next.config.*")):
        (target / "next.config.js").write_text("module.exports = {}")
    package = dict(metadata)
    if label.startswith("metadata-"):
        package["dependencies"] = {**metadata["dependencies"], "@vercel/og": "1.0.1"}
    (target / "package.json").write_text(json.dumps(package))
    (target / "pnpm-workspace.yaml").write_text("strictDepBuilds: false\nverifyDepsBeforeRun: false\n")
    result = {"probe": label}
    with (target / "build.log").open("w") as log:
        # NextDeployInstance sets this for fixtures supplied as a directory.
        # Next then keeps the upstream Jest driver outside the application's TS program.
        build_env = {**env, **({"NEXT_PRIVATE_LOCAL_DEV": "1"} if label.startswith("metadata-") else {})}
        options = dict(cwd=target, env=build_env, stdout=log, stderr=subprocess.STDOUT)
        subprocess.run(["pnpm", "install", "--no-frozen-lockfile", "--prod=false"] +
                       (["--offline"] if args.offline else []), check=True, **options)
        cmd = ["pnpm", "build"]
        if not native:
            config = "open-next.config.mjs" if js else "open-next.config.ts"
            shutil.copy(src / "adapters/opennext/open-next.config.ts", target / config)
            generated = subprocess.check_output(
                ["node", "--input-type=module", "-e",
                 f'import {{ wranglerConfig }} from "{src}/src/account/opennext.ts"; console.log(JSON.stringify(wranglerConfig("dt",[])))'],
                cwd=target)
            wrangler = json.loads(generated)
            wrangler["images"] = {"binding": "IMAGES"}
            if first:
                wrangler["assets"].update(run_worker_first=True, html_handling="none", not_found_handling="none")
            (target / "wrangler.jsonc").write_text(json.dumps(wrangler))
            cmd = ["pnpm", "exec", "opennextjs-cloudflare", "build"]
            if js:
                cmd.extend(["--openNextConfigPath", config])
        result["buildExit"] = subprocess.run(cmd, **options).returncode
    if result["buildExit"]:
        lines = (target / "build.log").read_text(errors="replace").splitlines()
        result["firstDiagnostic"] = next((s.replace(str(target), "<root>")[:190] for s in lines if "error TS" in s or "ERROR Error" in s or "✘" in s or "cannot use the edge runtime" in s), None)
        return result
    return serve(target, paths, native, result)


def serve(target, paths, native, result):
    port = free_port()
    cmd = ["node_modules/.bin/next", "start", "-H", "127.0.0.1", "-p", str(port)] if native else [
        "node_modules/.bin/opennextjs-cloudflare", "preview", "--ip", "127.0.0.1", "--port", str(port),
        "--inspector-port", str(free_port())]
    logfile = target / "serve.log"
    with logfile.open("w") as log:
        p = subprocess.Popen(cmd, cwd=target, env=env, stdout=log, stderr=subprocess.STDOUT, start_new_session=True)
        try:
            for _ in range(1800):
                if ("Ready" if native else "Ready on ") in logfile.read_text(errors="replace"):
                    result["http"] = [request(port, path) for path in paths]
                    # Keep stderr from the last request when Wrangler's output lags behind HTTP.
                    if not native:
                        time.sleep(2)
                    return result
                if p.poll() is not None:
                    break
                time.sleep(0.25)
            result["previewError"] = "Not ready"
            return result
        finally:
            if p.poll() is None:
                os.killpg(p.pid, signal.SIGTERM)
                try:
                    p.wait(timeout=10)
                except subprocess.TimeoutExpired:
                    os.killpg(p.pid, signal.SIGKILL)
                    p.wait()


prerender = (args.next / "test/e2e/prerender-crawler.test.ts").read_text()
chrome = re.search(r"'user-agent':\s*'([^']+)'", prerender)[1]
crawler = re.search(r"'(Mozilla[^']+Googlebot[^']+)'", prerender)[1]
for experiment in args.experiments:
    fixture, paths, variants = {
        "assets": ("middleware-static-files/app",
                   ["/file.svg", "/vercel%20copy.svg", "/another%2ffile.svg", "/another/file.svg",
                    "/glob%2ffile.svg", "/glob/file.svg", "/another/hello"], ["before", "worker-first", "next"]),
        "params": ("app-dir/use-params", ["/a/b"], ["before", "mjs", "next"]),
        "edge": (None, ["/", "/api/demo"], ["before", "next"]),
        "edge-app": (None, ["/nodejs", "/edge", "/nodejs"], ["before", "next"]),
        "metadata-node": (None, ["/", "/opengraph-image", "/twitter-image"], ["before", "next"]),
        "metadata": ("app-dir/metadata-dynamic-routes",
                     ["/robots.txt", "/sitemap.xml", "/opengraph-image", "/twitter-image", "/twitter-image2"],
                     ["before", "next"]),
        "fallback": (None, ["/blog/first"] + [f"/blog/{kind}-{i}" for i in range(1, 6) for kind in ["test", "bot"]],
                     ["before", "next"]),
    }[experiment]
    for variant in variants:
        if args.variant and variant != args.variant:
            continue
        print(json.dumps(execute(experiment + "-" + variant, fixture, paths,
                                 native=variant == "next", first=variant == "worker-first", js=variant == "mjs")), flush=True)
