"""Only collect non-secret, observed version strings. Missing does not imply absent."""
from collections import defaultdict
import re
from pathlib import Path
import sys
import csv
from recount import write_csv

data, output = map(Path,sys.argv[1:])
patterns = {
    'node': r' node: (v[\d.]+)',
    'ubuntu': r' Image: (ubuntu-[\d.]+)',
    'runner_image': r'actions/runner-images/blob/ubuntu\d+/(\d+\.\d+(?:\.\d+)?)/',
    'pnpm': r'(?:Downloading the pnpm |using pnpm v)([0-9.]+\d)',
    'wrangler': r'(?:wrangler[ @^]|Wrangler )([0-9]+\.[\d.]+\d)',
    'workerd': r'workerd@([0-9]+\.[\d.]+\d)',
    'next':r'\+ next (16\.[0-9.]+)',
    'aws_adapter':r'@opennextjs/aws version: ([0-9.]+)',
    'cf_adapter':r'@opennextjs/cloudflare(?: version:|) ([0-9.]+)',
    'vinext':r'\+ vinext ([0-9.]+)',
    'cf_vite':r'\+ @cloudflare/vite-plugin ([0-9.]+)',
    'vite':r'\+ vite ([0-9.]+)',
    'playwright':r'\+ playwright-chromium ([0-9.]+)',
}
rows=[]
with (output/'shards.csv').open() as f:
    for r in csv.DictReader(f):
        target = 'cloudflare' if r['product']=='upwind' else r['product']
        path = next((data/r['run']/'logs').glob(f'*_{target} {r["shard"]}_* (Node.js 24).txt'))
        s=path.read_text()
        rows.append(dict(run=r['run'],job=r['job'],**{k:'|'.join(sorted(set(re.findall(p,s)))) for k,p in patterns.items()}))
write_csv(output/'observed-versions.csv',rows)
for run in sorted(set(r['run'] for r in rows)):
    print(run,{k:sorted(set(r[k] for r in rows if r['run']==run)) for k in patterns})
