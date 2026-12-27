"""Fast consistency checks on the published tables without credentials."""
from pathlib import Path
import csv
import json
from collections import Counter,defaultdict
from hashlib import sha256

BASE=Path(__file__).resolve().parents[1]/'results'

def table(folder,name):
    with (folder/name).open() as f:
        return list(csv.DictReader(f))

def check(folder,prefix):
    summary=json.loads((folder/(prefix+'-summary.json')).read_text())
    cases=table(folder,'case-matrix.csv')
    records=defaultdict(dict)
    for row in cases:
        assert row['id'] not in records[row['adapter']]
        records[row['adapter']][row['id']]=row
        if row['verdict']=='failed':
            assert row['group'] and row['code'] and row['execution']
        assert row['status']!='blocked' or row['body']=='blocked'
    assert set(records)=={'upwind','opennext','vinext'}
    for p,rows in records.items():
        s=summary[p]
        assert sha256(''.join(sorted(rows)).encode()).hexdigest()==s['ids']
        assert set(rows)==set(records['upwind'])
        assert Counter(t['verdict'] for t in rows.values())==Counter(s['verdict'])
        assert Counter(t['raw'] for t in rows.values())==Counter({k:v for k,v in s['raw'].items() if k in {'passed','failed'}})
        assert sum(1 for t in rows.values() if t['panel']=='True')==69
        assert sum(t['observable']=='True' for t in rows.values())==25
        assert {i for i,t in rows.items() if t['direct_candidate']=='True'}=={t['id'] for t in table(BASE,'direct-screen.csv')}
        assert all(t['observable']==records['upwind'][i]['observable'] for i,t in rows.items())
        assert len(rows)==4905 and len(set(t['suite'] for t in rows.values()))==966
        assert {t['commit'] for t in rows.values()}=={s['commit']}
        assert all(t['panel']==records['upwind'][i]['panel'] for i,t in rows.items())
        assert all(t['suite']==records['upwind'][i]['suite'] for i,t in rows.items())
        if prefix=='original':
            expected={'upwind':(4786,0,119),'opennext':(3715,1109,81),'vinext':(3674,1147,84)}
            tally=Counter(t['verdict'] for t in rows.values())
            assert (tally['passed']+tally['deploy-gate'],tally['failed'],sum(tally[k] for k in ['vercel','upstream','environment']))==expected[p]
    metrics=json.loads((folder/'metrics.json').read_text())
    for p,items in records.items():
        assert Counter(r['body'] for r in items.values())==Counter(metrics[p]['exclusive_body'])
        assert Counter(r['code'] or 'unclassified-pass' for r in items.values())==Counter(metrics[p]['codes'])
        assert Counter(r['body'] for r in items.values() if r['observable']=='True')==Counter(metrics[p]['observable'])
        assert all(t['phase'] in {'build','startup'} for t in items.values() if t['execution']=='13')
    location_dir=folder if prefix=='corrected' else BASE.parent/'reproductions'/'assertions'
    located=table(location_dir,'locations.csv')
    assert Counter((t['id'],t['adapter']) for t in located)==Counter((t['id'],t['adapter']) for t in cases if t['raw']=='failed')
    for t in located:
        r=records[t['adapter']][t['id']]
        assert (r['run'],r['job'])==(t['run'],t['job'])
        if t['first_kind']=='deploy-script':
            assert r['status']=='blocked', (r['id'],r['adapter'])
    groups=json.loads((folder/'root-causes.json').read_text())
    assert Counter((t['adapter'],t['group'],t['code']) for t in cases if t['code'])==Counter({(g['adapter'],g['id'],g['code']):g['affected_cases'] for g in groups})
    assert sum(t['code']=='14' for t in cases)==len(table(folder,'unresolved-cases.csv'))
    assert {t['id'] for t in cases if t['verdict'] in ['vercel','upstream','environment']}=={t['id'] for t in table(folder,'excluded-cases.csv')}
    print(prefix,len(cases),'adapter cases checked')
    return records

if __name__=='__main__':
    if not __debug__: raise RuntimeError('Run without -O')
    orig=check(BASE,'original')
    registered=table(BASE,'registrations.csv')
    assert Counter(r['selection'] for r in registered)==Counter(active=4905,pending=6161)
    assert {r['id'] for r in registered if r['selection']=='active'}==set(orig['upwind'])
    assert len(set(r['id'] for r in registered))==len(registered)
    for r in registered:
        identity=[r['suite'],json.loads(r['ancestors']),json.loads(r['title']),json.loads(r['full_name']),int(r['occurrence'])]
        assert sha256(json.dumps(identity,ensure_ascii=False).encode()).hexdigest()[:24]==r['id']
    if (BASE/'corrected'/'case-matrix.csv').exists():
        after=check(BASE/'corrected','corrected')
        assert {p:set(rows) for p,rows in orig.items()}=={p:set(rows) for p,rows in after.items()}
        expected={(p,i) for p,rr in orig.items() for i,row in rr.items()
                  if any(row[k]!=after[p][i][k] for k in ('verdict','raw','record','body'))}
        assert expected=={(t['adapter'],t['id']) for t in table(BASE/'corrected','changes.csv')}
