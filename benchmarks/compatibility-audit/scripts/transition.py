"""Reconcile every change to the two headline totals. Categories are distinct from raw statuses."""
from pathlib import Path
import json
from collections import Counter,defaultdict
from recount import write_csv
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
    # Count a control only on the identical application, case ID and product.
    controls=defaultdict(list)
    for block in ('targeted','form','nested','nx','sensitivity','port'):
        for t in table(before,block+'.csv'):
            controls[t.get('adapter','opennext'),t['id']].append(
                t['run']+'='+t.get('verdict',t.get('diagnostic')))
    report={}
    change_notes=[]
    for a,first in orig.items():
        last=new[a]
        assert set(first)==set(last)
        transitions=Counter()
        history=Counter()
        by_group=Counter()
        for key,r in first.items():
            middle=lookup[a,key]
            n=last[key]
            transition=score(r)+' -> '+score(n)
            transitions[transition]+=1
            history[score(r)+' -> '+score(middle)+' -> '+score(n)]+=1
            if score(r)!=score(n):
                group=r['group'] or n['group'] or 'unassigned'
                by_group[group+' | '+transition]+=1
                check_runs=sorted(controls[a,key])
                if group=='reserved-error':evidence='gate interpretation corrected'
                elif group=='cyclic-exif-in-miniflares-images':evidence='variable timeout control'
                elif group in ('ON-PATH','ON-TYPES','ON-ASSETS','vinext-preview-id','vinext-http-prerender'):
                    evidence='configuration control present' if check_runs else 'see independent configuration control'
                elif group=='ON-PORT':evidence='loopback bind failure, post-cohort controls kept separate'
                elif group=='form-prefetch':evidence='prefetch control present, original timeout location uncertain'
                else:evidence='change observed, attribution open'
                change_notes.append(dict(adapter=a,id=key,suite=r['suite'],name=r['full_name'],original=score(r),
                    intermediate=score(middle),corrected=score(n),old_group=r['group'],new_group=n['group'],
                    evidence=evidence,other_probes='|'.join(check_runs),old_job=r['job'],new_job=n['job']))
        report[a]=dict(original_to_corrected=transitions,through_intermediate=history,changes_by_signal=by_group)
        print(a,transitions)
    write_csv(after/'headline-changes.csv',change_notes)
    (after/'transitions.json').write_text(json.dumps(report,indent=2,sort_keys=True)+'\n')

if __name__=='__main__':
    if not __debug__: raise RuntimeError('Run without -O')
    compare(BASE,BASE/'corrected',BASE/'intermediate')
