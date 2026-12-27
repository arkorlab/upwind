"""Separate follow-up after an OpenNext preview port conflict. No score substitution."""
from pathlib import Path
import sys

from recount import ROOT, recount, require, write_csv

ids=(ROOT/'scripts/port-runs.txt').read_text().split()
require(len(set(ids))==len(ids)==5,'expected five independent runs')
rows=[]
keys=None
for run in ids:
    summary,cases,suites,_=recount(Path(sys.argv[1]),'opennext',int(run),True)
    require(summary['commit']=='c6d961402b4e70d2b1d0bcafd6599850af20501c',run)
    require(list(suites)==['test/e2e/app-dir/scss/composes-basic/composes-basic.test.ts'],run)
    if keys is None: keys=set(cases)
    require(len(cases)==2 and set(cases)==keys,'wrong registration set')
    for case in cases.values():
        rows.append({k:case[k] for k in ['id','adapter','suite','raw','verdict','run','commit',
                     'shard','job','artifact','log_line','invocations','passing_asserts']})
write_csv(ROOT/'results'/'port.csv',rows)
