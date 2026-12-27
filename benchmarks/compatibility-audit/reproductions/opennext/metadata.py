"""Isolate the optional ImageResponse branch on an already built Next.js metadata fixture.

Diagnostic only. The second Worker uses a one-line in-memory build transformation.
Do not use these Workers or HTTP responses to update deployment verdicts.
"""
import argparse
import json
import os
from pathlib import Path
import shutil
import subprocess
import sys

parser = argparse.ArgumentParser()
parser.add_argument("next", type=Path)
parser.add_argument("workdir", type=Path)
parser.add_argument("diagnostic", type=Path)
parser.add_argument("--node-only", action="store_true")
parser.add_argument("--only", choices=["baseline", "define"])
args = parser.parse_args()
experiment = "metadata-node" if args.node_only else "metadata"
source = (args.workdir / (experiment + "-before")).resolve()
assert json.loads((source / "node_modules/@opennextjs/cloudflare/package.json").read_text())["version"] == "1.21.2"
assert json.loads((source / "node_modules/next/package.json").read_text())["version"] == "16.5.3"
assert json.loads((source / ".next/required-server-files.json").read_text())["config"]["cacheComponents"] is False
assert (source / ".next/standalone").is_dir()
env = dict(os.environ, CI="1", WRANGLER_SEND_METRICS="false", NEXT_TELEMETRY_DISABLED="1",
           NEXT_PRIVATE_TEST_MODE="e2e", NEXT_PRIVATE_LOCAL_DEV="1", CLOUDFLARE_CF_FETCH_ENABLED="false")
cli = (source / "node_modules/@opennextjs/cloudflare/dist/cli/index.js").resolve()
# Node module hooks affect one CLI process only. Do not modify the installation or the app.
hook = """
import { registerHooks } from 'node:module';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
const bundle = new URL('build/bundle-server.js', __CLI__);
const code = readFileSync(bundle, 'utf8');
const marker = '"process.env.__NEXT_PRIVATE_STANDALONE_CONFIG":';
if (code.split(marker).length !== 2) throw new Error("Unexpected adapter source");
registerHooks({
  load(url, context, nextLoad) {
    const result = nextLoad(url, context);
    if (!url.startsWith('file:') || fileURLToPath(url) !== fileURLToPath(bundle)) return result;
    console.log('Diagnostic only: pass existing cacheComponents value to esbuild');
    return { ...result, source: code.replace(marker, '"process.env.__NEXT_CACHE_COMPONENTS": JSON.stringify(nextConfig.cacheComponents), ' + marker) };
  }
});
""".replace("__CLI__", json.dumps(cli.as_uri()))

for variant in ["baseline", "define"]:
    if args.only and args.only != variant:
        continue
    dest = (args.diagnostic / variant / source.name).resolve()
    assert not dest.is_relative_to(source)
    dest.mkdir(parents=True)
    for name in ["package.json", "wrangler.jsonc", "open-next.config.ts", "next.config.js", "pnpm-lock.yaml", "pnpm-workspace.yaml"]:
        shutil.copyfile(source / name, dest / name)
    (dest / "node_modules").symlink_to(source / "node_modules", target_is_directory=True)
    for name in (["app", ".next"] if args.node_only else ["app", "assets", ".next"]):
        shutil.copytree(source / name, dest / name, symlinks=True)
    cmd = ["node"]
    if variant == "define":
        (dest / "diagnostic.mjs").write_text(hook)
        cmd.extend(["--import", "./diagnostic.mjs"])
    cmd.extend([str(cli), "build", "--skipNextBuild"])
    log = dest / "build.log"
    with log.open("w") as stream:
        rc = subprocess.run(cmd, stdin=subprocess.DEVNULL, cwd=dest, stdout=stream, stderr=subprocess.STDOUT, env=env).returncode
    text = log.read_text(errors="replace")
    output = {"probe": experiment + "-" + variant, "diagnostic": True, "buildExit": rc,
              "definesCacheComponents": "Diagnostic only: pass existing" in text,
              "rscErrors": [name for name in ("client", "server.node")
                            if f'Could not resolve "react-server-dom-webpack/{name}"' in text]}
    assert output["definesCacheComponents"] == (variant == "define"), "CLI diagnostic hook did not load"
    if rc == 0:
        result = subprocess.check_output([sys.executable, str(Path(__file__).with_name("probe.py")),
                                          str(args.next), str(dest.parent), experiment, "--variant", "before",
                                          "--serve-only"], env=env)
        responses = json.loads(result)
        for key in ["previewError", "http"]:
            if key in responses:
                output[key] = responses[key]
    print(json.dumps(output), flush=True)
