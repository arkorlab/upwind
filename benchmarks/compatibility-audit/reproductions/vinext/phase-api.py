"""Check only whether the exact two upstream API calls return numbers or throw."""
from pathlib import Path
import subprocess
import sys
from tempfile import TemporaryDirectory

binary = Path(sys.argv[1]).resolve()
source = """
import crypto from 'node:crypto'
export default {test() {
  for (const count of [2, 3]) {
    try {
      const type = count === 2 ? typeof crypto.randomInt(0, 2 ** 48 - 1)
                               : typeof crypto.randomInt(0, 2 ** 48 - 1, undefined)
      console.log(count + ' arguments: ' + type)
    } catch (error) {
      console.log(count + ' arguments: ' + error.code)
    }
  }
}}
"""
with TemporaryDirectory() as tmp:
    root = Path(tmp)
    (root / 'index.mjs').write_text(source)
    (root / 'wrangler.json').write_text('{"name":"phase-check","main":"index.mjs","no_bundle":true,"compatibility_date":"2026-12-17"}')
    subprocess.run(['node','--input-type=module','-e',"import app from './index.mjs';app.test()"], cwd=tmp, check=True)
    subprocess.run([binary, 'test', 'wrangler.json'], cwd=tmp, env={'PWD':tmp}, check=True)
