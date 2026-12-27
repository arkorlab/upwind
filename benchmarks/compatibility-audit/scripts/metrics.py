"""Write a scannable four-view comparison from a verified evidence folder."""
from collections import Counter
from pathlib import Path
import json
from verify import BASE, table

ADAPTERS=['upwind','opennext','vinext']

def compare(folder,label):
    rows=table(folder,'case-matrix.csv')
    summary=json.loads((folder/(label+'-summary.json')).read_text())
    suites=table(folder,'suites.csv')
    lines=['# '+label.title()+' evidence by unit','',
           'A case is a non-pending Jest registration. A gate can invert its result. '
           'One fixture can block many cases. Unknown independent cause counts are left open.','']
    def heading(title):
        lines.extend(['## '+title,'','| Metric | Upwind | OpenNext | vinext |','| --- | ---: | ---: | ---: |'])
    def add(name,values):
        lines.append('| '+name+' | '+' | '.join(f'{v:,}' if type(v)==int else v for v in values)+' |')
    def count(name,f):
        add(name,[sum(bool(f(r)) for r in rows if r['adapter']==a) for a in ADAPTERS])
    def counter(name,field,key):
        count(name,lambda r:r[field]==key)
    heading('A. Raw Jest and the workflow judge')
    count('Total active cases',lambda r:True)
    counter('Raw passed','raw','passed')
    counter('Raw failed','raw','failed')
    add('Pending, outside total',[summary[p]['raw']['pending'] for p in ADAPTERS])
    count('Passed in CI including gates',lambda r:r['verdict'] in {'passed','deploy-gate'})
    counter('Failed in CI','verdict','failed')
    count('Set aside by CI',lambda r:r['verdict'] in {'vercel','upstream','environment'})
    lines.append('')
    heading('B. Identical case sets')
    for key,group in [('observable','Direct HTTP and browser sample'),('panel','Original exploratory sample'),('direct_candidate','Automated HTTP or browser candidates')]:
        def included(r): return r[key]=='True'
        count(group,included)
        count('Ordinary reported pass or completed inverted body',lambda r:included(r) and r['body'] in {'pass','reported-pass'})
        count('Failed result or failed inverted body',lambda r:included(r) and r['body'] in {'failed-body','failed-result'})
        count('Blocked',lambda r:included(r) and r['body']=='blocked')
    lines.extend(['','The 25 cases are a subset of 69. The separate source screen selects candidates mechanically and can include nonportable setup. See behavioral.txt, the methodology and COUNTERREVIEW. No population estimate.',''])
    heading('C. Local deployment and case signals')
    for title,field in [('Files with a stopped attempt','stopped_suites'),('Of those, files with failed verdicts','stopped_with_failures')]:
        add(title,['unrecorded' if label=='original' and p=='upwind' else summary[p][field] for p in ADAPTERS])
    if label!='original':
        attempts=[[json.loads(r['attempts']) for r in suites if int(r['run'])==summary[p]['run'] and r['attempts']!='null'] for p in ADAPTERS]
        for field in ('build','deploy','served'):
            add({'build':'Failed build attempts','deploy':'Failed launch attempts','served':'Served attempts'}[field],
                [sum(r[field] for r in group) for group in attempts])
        add('Files with served and stopped attempts',[sum(r['served']>0 and r['build']+r['deploy']>0 for r in group) for group in attempts])
    counter('Blocked by build, cases','phase','build')
    counter('Blocked by startup, cases','phase','startup')
    count('Failure with explicit expect(received) matcher',lambda r:r['signature'].startswith('expect(received)'))
    locations=BASE.parent/'reproductions'/'assertions' if label=='original' else folder
    if (locations/'locations.csv').is_file():
        traces=table(locations,'locations.csv')
        def evidence(name,predicate):
            add(name,[sum(bool(predicate(r)) for r in traces if r['adapter']==a) for a in ADAPTERS])
        evidence('Explicit matcher located in source',lambda r:r['matcher_statement']=='1')
        evidence('Of those, expected 200 and received 500',lambda r:r['expected_status']=='200' and r['received_status']=='500')
    add('All failed assertions including non-Jest checks',['unknown']*3)
    count('Jest pass with inverted failed body',lambda r:r['body']=='failed-body')
    if label!='original':
        count('Jest pass with zero passing assertions',lambda r:r['raw']=='passed' and r['passing_asserts']=='0')
        count('Multiple Jest invocations',lambda r:int(r['invocations'] or 0)>1)
    lines.extend(['','Rows above overlap. A matched Jest assertion is a signal and may itself concern setup or a compiler diagnostic. A missing match does not exclude an assertion failure.',''])
    heading('D. Cause or scope assigned to affected cases')
    categories=['Configuration errors','Harness errors','Missing setup','Implementation specific','Vercel infrastructure',
        'Upstream test bug','Local preview','Environment or resource','Flaky, separately attributed','Documented unsupported scope',
        'Confirmed behavioral differences including public build requirements','Confirmed adapter bug']
    for i,k in enumerate(categories,1):
        counter(f'{i:02}. '+k,'code',f'{i:02}')
    counter('14. Unresolved','code','14')
    counter('Pass without assigned category','code','')
    count('Not applicable to a portable score, 04 or 05 only',lambda r:r['code'] in {'04','05'})
    add('All independent root causes',['unknown']*3)
    groups=json.loads((folder/'root-causes.json').read_text())
    add('Isolated implementation defects, confirmed minimum',
        [sum(g['independent_defects'] or 0 for g in groups if g['adapter']==a) for a in ADAPTERS])
    lines.extend(['','Codes above, excluding the last three rows, partition all active cases. 13 is a separate execution flag. '
        'A recorded behavior does not identify the responsible package. A zero indicates no separate attribution at the stated threshold. '
        'EXIF variability is shown separately in targeted.csv. The scope row is an observed minimum, never a product-specific score adjustment.',''])
    heading('Mutually exclusive execution outcomes')
    for name,code in [('Ordinary reported passes','reported-pass'),('Inverted body completed','pass'),
                      ('Empty callback','empty'),('Constant assertion','constant'),('Forced pass','forced'),
                      ('Blocked','blocked'),('Inverted body failed','failed-body'),('Other failed results','failed-result')]:
        counter(name,'body',code)
    count('Total active cases',lambda r:True)
    lines.extend(['','The first row is a residual, not proof that each body meaningfully exercised a feature. Raw and CI outcomes remain available for every ID.',''])
    (folder/'TABLES.md').write_text('\n'.join(lines))

if __name__=='__main__':
    compare(BASE,'original')
    if (BASE/'corrected'/'case-matrix.csv').exists():
        compare(BASE/'corrected','corrected')
