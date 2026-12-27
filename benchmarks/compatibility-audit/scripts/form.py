"""No patched outcomes substituted. Compare every case in the affected upstream suite."""
from pathlib import Path
import sys
from recount import ROOT, recount, require, write_csv

runs = {
    'unmodified': {'vinext':[52058461798,52058466818,52058471816,52058475406,52058479414]},
    'both-protocols':{'upwind':[52058858631], 'opennext':[52058864417], 'vinext':[52058870702]},
}
rows=[]
keys=None
for protocol,group in runs.items():
    for adapter,ids in group.items():
        for rid in ids:
            summary,cases,suites,_=recount(Path(sys.argv[1]),adapter,rid,True)
            require(summary['commit'].startswith('525acabd' if protocol=='unmodified' else 'dd0235ea'),rid)
            require(list(suites)==['test/e2e/next-form/default/app-dir.test.ts'],rid)
            if keys is None: keys=set(cases)
            require(keys==set(cases),rid)
            for cid,row in sorted(cases.items()):
                rows.append(dict(protocol=protocol,adapter=adapter,id=cid,run=rid,commit=summary['commit'],
                                 job=row['job'],artifact=row['artifact'],raw=row['raw'],verdict=row['verdict'],
                                 line=row['log_line'],asserts=row['passing_asserts'],invocations=row['invocations']))
write_csv(ROOT/'results'/'form.csv',rows)
