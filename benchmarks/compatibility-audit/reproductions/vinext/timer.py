"""Exercise static, request and dynamic module evaluation in standalone workerd."""
from pathlib import Path
import subprocess
import sys
from tempfile import TemporaryDirectory

binary = Path(sys.argv[1]).resolve()
print(subprocess.check_output([binary, "--version"], text=True).strip())
timer = "await new Promise(resolve => setTimeout(resolve, 100))"
resolved = "await Promise.resolve()"
config = """
using Workerd = import "/workerd/workerd.capnp";
const config :Workerd.Config = (
  services = [(name="timer", worker=(
    compatibilityDate="2026-12-17",
    modules=[
      (name="index.mjs",esModule=embed "index.mjs"),
      (name="delay.mjs",esModule=embed "delay.mjs")
    ]
  ))]
);
"""

for kind, statement in [("static", timer), ("handler", timer), ("dynamic", timer), ("dynamic", resolved)]:
    with TemporaryDirectory() as tmp:
        root = Path(tmp)
        (root / "config.capnp").write_text(config)
        (root / "delay.mjs").write_text((statement if kind == "dynamic" else "") + "; export const ready=true;")
        (root / "index.mjs").write_text(
            (statement if kind == "static" else "") + "\nexport default { async test() {\n" +
            (statement if kind == "handler" else "await import('./delay.mjs')") + "\n} }\n"
        )
        result = subprocess.run([binary, "test", "config.capnp"], cwd=root, env={"PWD": tmp},
                                capture_output=True, text=True, timeout=60)
        output = result.stdout + result.stderr
        rejected = "Disallowed operation called within global scope" in output
        print(kind, statement, result.returncode, "global operation rejected" if rejected else "PASS" if "PASS" in output else output[:400])
        if statement == timer and kind != "handler":
            assert result.returncode and rejected
        else:
            assert result.returncode == 0 and "PASS" in output
