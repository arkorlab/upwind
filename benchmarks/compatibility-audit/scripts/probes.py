"""Separate targeted checks. Do not merge counts into either full run."""
import sys
from pathlib import Path
from recount import ROOT, recount, write_csv

data = Path(sys.argv[1])
rows = []
for product, runs in {
    'upwind':[52054735622,52055515912,52055525033,52055533423,52055540853,52055547400],
    'opennext':[52054715992,52055572662],
    'vinext':[52054707038]
}.items():
    for run in runs:
        summary,cases,_,shards = recount(data,product,run,True)
        for t in cases.values():
            rows.append(dict(run=run,commit=summary['commit'],adapter=product,artifact=t['artifact'],
                             job=t['job'],id=t['id'],name=t['full_name'],raw=t['raw'],verdict=t['verdict'],
                             invocations=t['invocations'],passing_asserts=t['passing_asserts']))
write_csv(ROOT/'results'/'targeted.csv',rows)

# The non-root output control is based on the v0.9.0 release tree with only harness changes.
_,nested,suites,_=recount(data,'opennext',52060014227,True)
expected=(ROOT/'reproductions'/'nested-suites.txt').read_text().splitlines()
if sorted(suites)!=expected: raise ValueError('nested suite selection changed')
write_csv(ROOT/'results'/'nested.csv',[{k:t[k] for k in ['id','suite','raw','verdict','commit','run','shard','job','artifact','log_line','invocations','passing_asserts']} for t in nested.values()])

# The Nx clean build originally removed OpenNext's pre-staged config.
_,split,_,_=recount(data,'opennext',52062085872,True)
if set(split)!={k for k,t in nested.items() if '/nx-handling/' in t['suite']}:
    raise ValueError('Nx controls changed')
write_csv(ROOT/'results'/'nx.csv',[{k:t[k] for k in ['id','suite','raw','verdict','commit','run','shard','job','artifact','log_line','invocations','passing_asserts']} for t in split.values()])
