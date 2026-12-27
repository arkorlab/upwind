"""Same-ID targeted diagnostics only. Never feed rows back into the full run."""
import csv
import json
import sys
from collections import Counter
from pathlib import Path
from recount import ROOT, recount, require, write_csv

DATA=Path(sys.argv[1])
OUT=ROOT/'results'
def indexed(prefix):
    with (DATA/(prefix+'-private.csv')).open() as f:
        return {(r['adapter'],r['id']):r for r in csv.DictReader(f)}

before,after=indexed('original'),indexed('intermediate')
rows=[]
for adapter,run,intervention in [
    ('opennext',52057311361,'limit-25mb'),
    ('vinext',52057340497,'static-assets'),
]:
    summary,cases,suites,shards=recount(DATA,adapter,run,True)
    require(set(cases)=={i for (p,i),r in before.items() if p==adapter and r['suite'] in suites},'different cases')
    require(len(suites)==(19 if adapter=='opennext' else 1), 'wrong suite selection')
    patch=(ROOT/'reproductions'/'postponed-limit.patch').read_text()
    for cid,item in sorted(cases.items()):
        if item['verdict']=='skipped':
            continue
        edited=adapter!='opennext' or str(Path(item['suite']).parent)+'/next.config.' in patch
        old,new=before[adapter,cid],after[adapter,cid]
        rows.append(dict(adapter=adapter,id=cid,suite=item['suite'],intervention=intervention if edited else 'unchanged',
                         original=old['verdict'],intermediate=new['verdict'],diagnostic=item['verdict'],
                         raw=item['raw'],asserts=item['passing_asserts'],invocations=item['invocations'],
                         run=run,commit=item['commit'],artifact=item['artifact'],job=item['job'],line=item['log_line']))
    print(Counter((r['intervention'],r['original'],r['intermediate'],r['diagnostic']) for r in rows if r['adapter']==adapter))
write_csv(OUT/'sensitivity.csv',rows)
