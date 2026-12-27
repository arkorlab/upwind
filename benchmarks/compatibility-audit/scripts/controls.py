"""Link every separate probe to its archive digest, job, commits and command inputs."""
import csv
import json
import sys
from pathlib import Path
from zipfile import ZipFile

from recount import ROOT, recount, require, write_csv

results=ROOT/'results'
base=Path(sys.argv[1])
seen={}
data=[]
for control in ('targeted','sensitivity','nested','nx','form','port'):
    with (results/(control+'.csv')).open() as f:
        for case in csv.DictReader(f):
            rid=int(case['run'])
            product=case.get('adapter','opennext')
            if rid not in seen:
                summary,cases,_,shards=recount(base,product,rid,True)
                require(len(shards)==1,rid)
                seen[rid]=(product,cases)
                with ZipFile(base/str(rid)/'1.zip') as z:
                    tests=json.loads(z.read('metadata.json'))['run']['selection']
                data.append(dict(probe=control,**shards[0],workflow=summary['workflow_blob'],next=summary['next'],
                                 tests=json.dumps(tests,ensure_ascii=False),active=summary['active'],ids=summary['ids']))
            adapter,registered=seen[rid]
            require(product==adapter and case['id'] in registered,rid)
            r=registered[case['id']]
            for k in ('run','commit','raw','artifact','job'):
                require(str(r[k])==case[k],(rid,k))
            require(r['verdict']==case.get('verdict',case.get('diagnostic')),rid)
require(len(data)==26,len(data))
write_csv(results/'controls.csv',data)
