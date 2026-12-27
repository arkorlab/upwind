"""Execute the same synchronous node:zlib call in Node and the local workerd binary only."""
import base64
import http.client
import json
from pathlib import Path
import shutil
import socket
import subprocess
import sys
import tempfile
import time
import zlib

src = Path(__file__).resolve().parent
shell = Path(sys.argv[1]) / "open-default/.next/server/app/[lang]/[slug].meta"
prefix, body = json.loads(shell.read_text())["postponed"].split(":", 1)
compressed = body[int(prefix):]
assert len(compressed) < 4096
plain = zlib.decompress(base64.b64decode(compressed, validate=True))
assert 0 < len(plain) < 4096 and "store" in json.loads(plain)
# Keep bytes in a temporary module for both engines. Persist only counts and comparison results.
scratch = tempfile.TemporaryDirectory()
cwd = Path(scratch.name)
for file in ["inflate.mjs", "inflate.capnp"]:
    shutil.copyfile(src / file, cwd / file)
sample = {"compressed": compressed, "plain": base64.b64encode(plain).decode()}
(cwd / "sample.mjs").write_text("export default " + json.dumps(sample) + ";")
[worker] = list((Path(sys.argv[1]).resolve() / "next-default/node_modules/.pnpm").glob(
    "@cloudflare+workerd-linux-64@1.20261217.1/node_modules/@cloudflare/workerd-linux-64/bin/workerd"))
version = subprocess.check_output([worker, "--version"]).decode().strip()
node = subprocess.check_output(["node", "-v"]).decode().strip()
expr = "import probe from './inflate.mjs'; console.log(await probe.fetch().text());"
responses = {node: json.loads(subprocess.check_output(["node", "--input-type=module", "-e", expr], cwd=cwd))}
with socket.socket() as sock:
    sock.bind(("127.0.0.1", 0))
    port = sock.getsockname()[1]
process = subprocess.Popen([worker, "serve", "inflate.capnp", f"--socket-addr=local=127.0.0.1:{port}"], cwd=cwd)
try:
    for _ in range(120):
        if process.poll() is not None:
            raise RuntimeError("workerd exited")
        client = http.client.HTTPConnection("127.0.0.1", port, timeout=10)
        try:
            client.request("GET", "/")
            response = client.getresponse()
            assert response.status == 200
            responses[version] = json.loads(response.read())
            break
        except ConnectionRefusedError:
            time.sleep(0.25)
        finally:
            client.close()
    else:
        raise TimeoutError("workerd")
finally:
    if process.poll() is None:
        process.terminate()
        try:
            process.wait(timeout=15)
        except subprocess.TimeoutExpired:
            process.kill()
            process.wait()
scratch.cleanup()
print(json.dumps(responses, indent=2))
