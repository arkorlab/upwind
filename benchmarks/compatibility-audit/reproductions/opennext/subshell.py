"""Compare the unmodified sub-shell-generation app with a 25mb diagnostic.
No GitHub or production accounts. OpenNext preview uses its local emulated storage bindings.
Run with Node 24.24.0, pnpm 12.9.1 and Python 3.10+ from an installed Upwind checkout.
"""
import argparse
from contextlib import contextmanager
import hashlib
from html.parser import HTMLParser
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

ENTRY = "test/e2e/app-dir/sub-shell-generation"
ROUTES = ["/es/1", "/es/2", "/en/1", "/en/2", "/fr/2", "/fr/3", "/fr/1"]
IDS = ("root-layout", "lang-layout", "page")
RUNS = ("next-default", "open-default", "open-25mb", "next-25mb")
parser = argparse.ArgumentParser()
parser.add_argument("next", type=Path, help="Next.js v16.5.3 source")
parser.add_argument("work", type=Path, help="fresh location outside workspaces")
parser.add_argument("--arm", choices=RUNS)
parser.add_argument("--offline", action="store_true")
args = parser.parse_args()
assert subprocess.check_output(["git", "-C", args.next, "rev-parse", "HEAD"]).decode().strip() == "975316f40fa35190800c810527eeeeba42f09310"
assert subprocess.check_output(["node", "-v"]).strip() == b"v24.24.0"
assert subprocess.check_output(["pnpm", "-v"]).strip() == b"12.9.1"
env = dict(os.environ, CI="1", NEXT_PRIVATE_LOCAL_DEV="1", NEXT_PRIVATE_TEST_MODE="e2e",
           NEXT_TELEMETRY_DISABLED="1", WRANGLER_SEND_METRICS="false", CLOUDFLARE_CF_FETCH_ENABLED="false",
           UV_THREADPOOL_SIZE="2", RAYON_NUM_THREADS="2", GOMAXPROCS="2")
src = Path(__file__).resolve().parents[4] / "tools/deploy-tests"
package = {
    "name": "audit-shell", "private": True, "packageManager": "pnpm@12.9.1",
    "dependencies": {"@types/node": "26.1.0", "@types/react": "19.2.2", "@types/react-dom": "19.2.1",
                     "next": "16.5.3", "react": "19.3.1", "react-dom": "19.3.1", "typescript": "6.0.3"},
    "devDependencies": {"@opennextjs/cloudflare": "1.21.2", "wrangler": "4.177.0"},
    "scripts": {"build": "next build && pnpm post-build", "post-build": "echo done"},
}


class Sentinels(HTMLParser):
    def __init__(self):
        super().__init__()
        self.current = None
        self.markers = {key: "" for key in IDS}

    def handle_starttag(self, tag, attrs):
        self.current = dict(attrs).get("id")

    def handle_endtag(self, tag):
        self.current = None

    def handle_data(self, data):
        if self.current in self.markers:
            self.markers[self.current] += data


def request(port, path):
    conn = http.client.HTTPConnection("127.0.0.1", port, timeout=60)
    try:
        conn.request("GET", path)
        result = conn.getresponse()
        markup = result.read().decode("utf-8", "replace")
        html = Sentinels()
        html.feed(markup)
        html.close()
        got = list(html.markers.values())
        expected = ["Root Layout: (buildtime)",
                    "Lang Layout: (runtime)" if path.startswith("/es/") else "Lang Layout: (buildtime)",
                    "Page: (buildtime)" if path == "/fr/1" else "Page: (runtime)"]
        return {"path": path, "status": result.status, "postponed": result.getheader("x-nextjs-postponed"),
                "text": got, "matches": result.status == 200 and got == expected}
    finally:
        conn.close()


def free_port():
    with socket.socket() as sock:
        sock.bind(("127.0.0.1", 0))
        return sock.getsockname()[1]


@contextmanager
def preview(app, native):
    port = free_port()
    command = (["node_modules/.bin/next", "start", "-H", "127.0.0.1", "-p", str(port)] if native else
               ["node_modules/.bin/opennextjs-cloudflare", "preview", "--ip", "127.0.0.1", "--port", str(port),
                "--inspector-port", str(free_port())])
    path = app / "preview.log"
    with path.open("w") as log:
        process = subprocess.Popen(command, cwd=app, env=env, stdout=log, stderr=subprocess.STDOUT, start_new_session=True)
        try:
            for _ in range(1800):
                if ("Ready" if native else "Ready on ") in path.read_text(errors="replace"):
                    yield port
                    return
                if process.poll() is not None:
                    break
                time.sleep(0.25)
            raise RuntimeError(f"No ready signal for {app.name}")
        finally:
            if process.poll() is None:
                os.killpg(process.pid, signal.SIGTERM)
                try:
                    process.wait(timeout=15)
                except subprocess.TimeoutExpired:
                    os.killpg(process.pid, signal.SIGKILL)
                    process.wait()


def run(arm):
    app = args.work.resolve() / arm
    native = arm.startswith("next-")
    shutil.copytree(args.next / ENTRY, app)
    if arm.endswith("-25mb"):
        file = app / "next.config.js"
        text = file.read_text()
        assert text.count("module.exports = nextConfig") == 1 and "maxPostponedStateSize" not in text
        file.write_text(text.replace("module.exports = nextConfig", "module.exports = { ...nextConfig, experimental: { ...Reflect.get(nextConfig, 'experimental'), maxPostponedStateSize: '25mb' } }"))
    (app / "package.json").write_text(json.dumps(package))
    (app / "pnpm-workspace.yaml").write_text("strictDepBuilds: false\nverifyDepsBeforeRun: false\n")
    with (app / "build.log").open("w") as log:
        opts = dict(cwd=app, env=env, stdout=log, stderr=subprocess.STDOUT)
        subprocess.run(["pnpm", "install", "--no-frozen-lockfile", "--prod=false"] +
                       (["--offline"] if args.offline else []), check=True, **opts)
        cmd = ["pnpm", "build"]
        if not native:
            url = json.dumps((src / "src/account/opennext.ts").as_uri())
            flags = subprocess.check_output(["node", "--input-type=module", "-e",
                                             f'import {{ prepareOpenNextBuild }} from {url}; console.log(JSON.stringify(prepareOpenNextBuild(process.cwd(), true)))'], cwd=app)
            cmd = ["pnpm", *json.loads(flags)]
        rc = subprocess.run(cmd, **opts).returncode
    record = {"arm": arm, "exit": rc,
              "lockSHA256": hashlib.sha256((app / "pnpm-lock.yaml").read_bytes()).hexdigest()}
    if rc:
        return record
    config = json.loads((app / ".next/required-server-files.json").read_text())["config"]
    assert config["cacheComponents"] is True
    record["maxPostponedStateSize"] = config["experimental"].get("maxPostponedStateSize")
    with preview(app, native) as port:
        sweeps = [[request(port, path) for path in ROUTES] for _ in range(5)]
        time.sleep(3)
    log = (app / "preview.log").read_text(errors="replace")
    live, _, replay = log.partition("ERROR Wrangler dev command failed:")
    record.update(first=sweeps[0], matchedPerSweep=[sum(item["matches"] for item in run) for run in sweeps],
                  changed=[{"sweep": i, "results": run} for i, run in enumerate(sweeps[1:], 2) if run != sweeps[0]],
                  parseFailures=log.count("Failed to parse postponed state {"),
                  rangeErrors=log.count("ERR_OUT_OF_RANGE"),
                  liveRangeErrors=live.count("ERR_OUT_OF_RANGE"),
                  replayedRangeErrors=replay.count("ERR_OUT_OF_RANGE"))
    return record


for arm in RUNS:
    if args.arm is None or args.arm == arm:
        print(json.dumps(run(arm)), flush=True)
