"""Compare OpenNext output paths with Next's unmodified nested application fixtures."""
import argparse
from contextlib import contextmanager
import html
import http.client
import json
import os
from pathlib import Path
import re
import shutil
import signal
import socket
import subprocess
import time


def run(command, log="build", check=True, offline=False):
    with (target / (log + ".log")).open("a") as stream:
        rc = subprocess.run(command, cwd=target, env={**env, **({"pnpm_config_offline": "true"} if offline else {})},
                            stdout=stream, stderr=subprocess.STDOUT, check=check).returncode
    return rc


def free_port():
    with socket.socket() as sock:
        sock.bind(("127.0.0.1", 0))
        return sock.getsockname()[1]


@contextmanager
def server(native):
    port = free_port()
    command = ["node_modules/.bin/next", "start", str(app), "-H", "127.0.0.1", "-p", str(port)] if native else [
        "node_modules/.bin/opennextjs-cloudflare", "preview", "--ip", "127.0.0.1", "--port", str(port),
        "--inspector-port", str(free_port())]
    path = target / "server.log"
    with path.open("w") as stream:
        worker = subprocess.Popen(command, cwd=target, env=env, stdout=stream, stderr=subprocess.STDOUT,
                                  start_new_session=True)
        try:
            for _ in range(900):
                if ("Ready" if native else "Ready on ") in path.read_text(errors="replace"):
                    yield port
                    return
                if worker.poll() is not None:
                    break
                time.sleep(0.25)
            yield None
        finally:
            if worker.poll() is None:
                os.killpg(worker.pid, signal.SIGTERM)
                try:
                    worker.wait(timeout=20)
                except subprocess.TimeoutExpired:
                    os.killpg(worker.pid, signal.SIGKILL)
                    worker.wait()


def request(port, path, markers):
    conn = http.client.HTTPConnection("127.0.0.1", port, timeout=30)
    try:
        conn.request("GET", path)
        res = conn.getresponse()
        body = res.read().decode("utf-8", "replace")
        # Do not count data from inline scripts or React's RSC payload as visible DOM text.
        markup = re.sub(r"<script\b.*?</script>", "", body, flags=re.I | re.S)
        text = html.unescape(re.sub("<[^>]+>", "", markup))
        return {"path": path, "status": res.status, "htmlText": {m: m in text for m in markers}}
    finally:
        conn.close()


def prepare():
    target.mkdir()
    source = args.next / "test/e2e/app-dir" / fixture
    for name in ["apps", "packages", "content"]:
        if (source / name).is_dir():
            shutil.copytree(source / name, target / name)
    shutil.copy(source / "vercel.json", target)
    (target / "next.config.js").write_text("module.exports = {}")
    (target / "pnpm-workspace.yaml").write_text(
        "strictDepBuilds: false\nverifyDepsBeforeRun: false\npackages:\n  - 'apps/*'\n  - 'packages/*'\n")
    if (source / "package.json").is_file():
        package = json.loads((source / "package.json").read_text())
    else:
        package = {"name": "test", "private": True, "scripts": {"build": "pnpm next build apps/next-nx-test"}}
    package.update({
        "packageManager": "pnpm@12.9.1",
        "dependencies": {"@types/node": "26.1.0", "@types/react": "19.2.2", "@types/react-dom": "19.2.1",
                         "next": "16.5.3", "react": "19.3.1", "react-dom": "19.3.1", "typescript": "6.0.3"},
        "devDependencies": {"@opennextjs/cloudflare": "1.21.2", "wrangler": "4.177.0"},
    })
    package["scripts"]["build"] += " && pnpm post-build"
    package["scripts"]["post-build"] = """node -e 'const dir=require("./vercel.json").outputDirectory; console.log("BUILD_ID: "+fs.readFileSync(dir+"/BUILD_ID"))'"""
    (target / "package.json").write_text(json.dumps(package))
    run(["pnpm", "install", "--no-frozen-lockfile", "--prod=false"], "install", offline=args.offline)


def configure():
    config = (src / "adapters/opennext/open-next.config.ts").read_text()
    if variant == "harness":
        return json.loads(hook("console.log(JSON.stringify(adapter.prepareOpenNextBuild(process.cwd(),true)))"))
    wrangler = json.loads(hook('console.log(JSON.stringify(adapter.wranglerConfig("dt",[])))'))
    wrangler["images"] = {"binding": "IMAGES"}
    wrangler["assets"].update(run_worker_first=True, html_handling="none", not_found_handling="none")
    if variant != "root":
        options = {"buildOutputPath": str(output)}
        if variant == "nested":
            # Keep the root's install/build/post-build lifecycle plus the actual app's public files.
            options.update(appPath=str(app), packageJsonPath="package.json")
        config = config.replace("export default defineCloudflareConfig(", "const base = defineCloudflareConfig(")
        config += "\nexport default Object.assign(base," + json.dumps(options) + ");\n"
        wrangler["main"] = str(output / wrangler["main"])
        wrangler["assets"]["directory"] = str(output / wrangler["assets"]["directory"])
    (target / "wrangler.jsonc").write_text(json.dumps(wrangler))
    # Keep this extension constant in both arms. Preview needs a discoverable .ts config
    # when the compiled file does not live at the project root (retrieveCompiledConfig).
    (target / "open-next.config.ts").write_text(config)
    return ["exec", "opennextjs-cloudflare", "build"]


def hook(instructions):
    url = json.dumps((src / "src/account/opennext.ts").as_uri())
    return subprocess.check_output(["node", "--input-type=module", "-e",
                                    f'import * as adapter from {url}; {instructions}'], cwd=target)


def inspect_build():
    res = {"fixture": fixture, "variant": variant, "outputDirectory": str(output / ".next")}
    if not args.serve_only:
        command = ["pnpm", "build"] if variant == "native" else ["pnpm", *configure()]
        res["exit"] = run(command, check=False, offline=args.offline)
        if variant == "harness" and not res["exit"]:
            hook('adapter.finishOpenNextBuild(process.cwd(),true); adapter.writeConfig(process.cwd(),"dt",[],true)')
    manifest = Path(".next/server/middleware-manifest.json")
    res["rootManifest"] = (target / manifest).is_file()
    res["outputManifest"] = (target / output / manifest).is_file()
    res["outputId"] = (target / output / ".next/BUILD_ID").is_file()
    res["outputWorker"] = (target / output / ".open-next/worker.js").is_file()
    if res.get("exit"):
        logs = (target / "build.log").read_text(errors="replace").replace(str(target), "<root>")
        errors = [line.strip()[:190] for line in logs.splitlines() if re.search("Error:|ERROR|^ERR_|^✘", line)]
        res["firstError"] = errors[0] if errors else None
        return res
    with server(variant == "native") as port:
        if not port:
            res["previewError"] = "not ready"
        else:
            res["responses"] = [request(port, path, markers) for path, markers in checks.items()]
    return res


fixtures = {
    "non-root-project-monorepo": ("apps/web", {"/server-relative-import": ["FROM-PROJECT-DIR"],
                                            "/monorepo-package-rsc": ["Hello Typescript"],
                                            "/monorepo-package-ssr": ["Hello Typescript"]}),
    "import-meta-glob-monorepo": ("apps/web", {"/glob": ["FROM-PROJECT-DIR", '["/content/where.ts"]']}),
    "upward-distdir": ("apps/next-nx-test", {"/": ["hello world"]}),
}
parser = argparse.ArgumentParser()
parser.add_argument("next", type=Path)
parser.add_argument("output", type=Path, help="fresh directory outside a workspace")
parser.add_argument("fixture", choices=fixtures)
parser.add_argument("variants", nargs="+", choices=["native", "root", "output", "nested", "harness"])
parser.add_argument("--offline", action="store_true")
parser.add_argument("--serve-only", action="store_true")
args = parser.parse_args()
assert subprocess.check_output(["git", "-C", args.next, "rev-parse", "HEAD"]).decode().strip() == "975316f40fa35190800c810527eeeeba42f09310"
args.output.mkdir(parents=True, exist_ok=True)
env = dict(os.environ, CI="1", WRANGLER_SEND_METRICS="false", NEXT_TELEMETRY_DISABLED="1",
           NEXT_PRIVATE_TEST_MODE="e2e", CLOUDFLARE_CF_FETCH_ENABLED="false", pnpm_config_enable_pre_post_scripts="true")
fixture = args.fixture
src = Path(__file__).resolve().parents[4] / "tools/deploy-tests"
app, checks = fixtures[fixture]
output = Path(json.loads((args.next / "test/e2e/app-dir" / fixture / "vercel.json").read_text())["outputDirectory"]).parent
for variant in args.variants:
    target = (args.output / f"{fixture}-{variant}").resolve()
    if not args.serve_only:
        prepare()
    print(json.dumps(inspect_build()), flush=True)
