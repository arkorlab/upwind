"""Cross-check source-only candidates against names, never selecting by test outcome."""
import csv
import json
from pathlib import Path
import subprocess
import sys
from collections import Counter, defaultdict

from recount import ROOT, NEXT, require, write_csv

source=Path(sys.argv[1])
require(subprocess.check_output(['git','-C',source,'rev-parse','HEAD'],text=True).strip()==NEXT,'wrong checkout')
suites=defaultdict(dict)
with (ROOT/'results/case-matrix.csv').open() as f:
    for r in csv.DictReader(f):
        suites[r['suite']][r['id']]=json.loads('"'+r['full_name']+'"')
raw = subprocess.check_output(['node',ROOT/'scripts/screen.mjs',source],input=json.dumps(sorted(suites)),text=True)
observed=json.loads(raw)
counts=Counter((r['suite'],r['title']) for r in observed)
matched={}
for r in observed:
    title=r['title']
    ids=[i for i,n in suites[r['suite']].items() if n==title or n.endswith(' '+title)]
    if len(ids)!=1 or counts[r['suite'],title]!=1:
        continue
    require(ids[0] not in matched,ids[0])
    matched[ids[0]]=r
write_csv(ROOT/'results/direct-screen.csv',[dict(id=i,suite=r['suite'],line=r['line'],operations=r['operations'],checks=r['checks']) for i,r in sorted(matched.items())])
print(len(matched),'direct case candidates')
if len(sys.argv)>2:
    Path(sys.argv[2]).write_text(json.dumps(matched))
