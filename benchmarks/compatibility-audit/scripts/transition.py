"""Reconcile every change to the two headline totals. Categories are distinct from raw statuses."""
from pathlib import Path
import json
from collections import Counter
from verify import BASE,table,check

def compare(before,after,s):
    orig=check(before,'original')
    new=check(after,'corrected')
    interim=table(s,'case-matrix.csv')
    lookup={(r['adapter'],r['id']):r for r in interim}
    assert len(lookup)==len(interim)==14715
    def score(r):
        if r['verdict'] in ('deploy-gate','passed'):return 'pass'
        return 'fail' if r['verdict']=='failed' else 'set-aside'
    report={}
    for a,first in orig.items():
        last=new[a]
        assert set(first)==set(last)
        transitions=Counter()
        history=Counter()
        for key,r in first.items():
            middle=lookup[a,key]
            n=last[key]
            transition=score(r)+' -> '+score(n)
            transitions[transition]+=1
            history[score(r)+' -> '+score(middle)+' -> '+score(n)]+=1
        report[a]=dict(original_to_corrected=transitions,through_intermediate=history)
        print(a,transitions)
    (after/'transitions.json').write_text(json.dumps(report,indent=2,sort_keys=True)+'\n')

if __name__=='__main__':
    if not __debug__: raise RuntimeError('Run without -O')
    compare(BASE,BASE/'corrected',BASE/'intermediate')
