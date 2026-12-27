"""Python 3.11+, standard library. Never import the adapter's judge."""
import argparse
from collections import Counter, defaultdict
import csv
import hashlib
import json
from pathlib import Path
import re
import subprocess
from zipfile import ZipFile

ROOT = Path(__file__).resolve().parents[1]
NEXT = '975316f40fa35190800c810527eeeeba42f09310'
ORIGINAL = dict(upwind=51968340983, opennext=51734164043, vinext=51748103096)
SKIPS = {'disabled', 'pending', 'skipped', 'todo'}


def require(test, message):
    if not test:
        raise ValueError(message)


def write_csv(path, rows):
    with path.open('w', newline='') as file:
        writer = csv.DictWriter(file, fieldnames=list(rows[0]), lineterminator="\n")
        writer.writeheader()
        writer.writerows(rows)


def sha(data):
    return hashlib.sha256(data).hexdigest()


def messages(path):
    """Link rendered Jest diagnostics without distributing raw log contents."""
    found = defaultdict(list)
    lines = [re.sub(r'^\S+Z |\x1b\[[0-9;]*m', '', s) for s in path.read_text().splitlines()]
    suite = None
    for i, line in enumerate(lines):
        match = re.search(r'^FAIL .*?(test/.*?\.test\.[jt]sx?)(?: |$)', line)
        if match:
            suite = match[1]
        if suite and line.startswith('  ● '):
            title = line[4:]
            suffix = f'{suite} failed due to Error: failed with code: 1'
            j = i+1
            # Parent runner output can splice into a Jest title on a shared pipe.
            if (title.endswith(suffix) and j+1 < len(lines) and
                    lines[j] == f'{suite} failed to pass within 0 retries'):
                title = title.removesuffix(suffix) + lines[j+1]
                j += 2
            name = title.replace(' › ', ' ')
            # The same insertion can interrupt the first word of the failure.
            # Preserve the original heading line as the physical evidence reference.
            parts=[]
            while j<len(lines) and len(parts)<6:
                part=lines[j]
                if (part.endswith(suffix) and j+2<len(lines) and
                        lines[j+1]==f'{suite} failed to pass within 0 retries'):
                    part=part.removesuffix(suffix)+lines[j+2]
                    j+=2
                parts.append(part)
                j+=1
            body = ' '.join(x.strip() for x in parts if x.strip())[:180]
            found[suite, name].append((i+1, body))
    return found


def recount(base, product, run, partial=False, *, keep_identity=False):
    d = base / str(run)
    info = json.loads((d / 'run.json').read_text())
    commit = info['head_sha']
    target = 'cloudflare' if product == 'upwind' else product
    attempt = info['run_attempt']
    jobs = {j['name']: j for j in map(json.loads, (d/'jobs').read_text().splitlines())}
    entries = {}
    for line in (d/'files').read_text().splitlines():
        artifact, name, expired, digest = line.split()
        prefix = f'deploy-results-{run}-{attempt}-{target}-node24-'
        if name.startswith(prefix):
            index = int(name.removeprefix(prefix))
            require(index not in entries, f'duplicate shard {index}')
            entries[index] = artifact, digest
    count = len(entries)
    require(count and set(entries) == set(range(1, count+1)), f'incomplete inventory {run}')
    cases, suites, shards = {}, {}, []
    totals, failures = Counter(), Counter()
    for index, (artifact, digest) in sorted(entries.items()):
        path = d / f'{index}.zip'
        require('sha256:'+sha(path.read_bytes()) == digest, str(path))
        job = next(j for k,j in jobs.items() if k.startswith(f'{target} {index}/{count} ') or
                   (count == 1 and k.startswith(target+' ')))
        log = next((d/'logs').glob('*_'+job['name'].replace('/', '_')+'.txt'))
        errors = messages(log)
        logtext = log.read_text()
        retries = re.findall(r' Starting (test/.*?\.test\.[jt]sx?) retry (\d+)/(\d+)',logtext)
        versions = sorted(set(re.findall(r'Node.js (v[0-9.]+) builds and serves',logtext)))
        require(job['run_attempt'] == attempt, 'attempt mismatch')
        with ZipFile(path) as z:
            require(len(set(z.namelist())) == len(z.namelist()), 'duplicate zip entry')
            m, v = [json.loads(z.read(f+'.json')) for f in ('metadata','verdict')]
            require(m['next'] == v['next'] == dict(commit=NEXT, version='16.5.3') and
                    m['adapterCommit'] == commit == job['head_sha'] and
                    m['run']['id'] == run and m['run']['attempt'] == attempt and
                    m['target'] == target == v['target'] and v['node'] == '24' and
                    m['shard'] == index == v['shard'] and m['run']['shards'] == count and
                    (m['run']['selection'] != 'all') == partial and
                    m.get('population','upstream') == 'upstream', f'identity {path}')
            listed = [l.strip() for l in z.read('expected-tests.txt').decode().splitlines()
                      if re.fullmatch(r'test/.+\.test\.[jt]sx?', l.strip())]
            files = {f for f in z.namelist() if f.startswith('results/') and not f.endswith('/')}
            require(len(listed) == len(set(listed)) == v['suites']['listed'] and
                    not set(suites).intersection(listed) and not v['suites']['missing'] and
                    files == {'results/'+f+'.json' for f in listed}, f'inventory {path}')
            stopped = v.get('stopped', {})
            require(v['runnerFinished'], f'unfinished {path}')
            shards.append(dict(run=run, product=product, commit=commit, attempt=attempt, shard=index,
                               job=job['id'], status=job['conclusion'], artifact=artifact, digest=digest,
                               suites=len(listed), node='|'.join(versions),
                               starts=len(retries), retries=sum(int(n)>0 for _,n,_ in retries),
                               install_retries=logtext.count('installing once more'),
                               exit=int(z.read('runner-exit-code.txt')),
                               watchdog='|'.join(v['ended']), started=job['started_at'], end=job['completed_at']))
            adjudicated = defaultdict(list)
            for item in v['read'] + v['unexplained']:
                if 'fullName' in item:
                    adjudicated[item['suite'], item['fullName']].append(item)
                else:
                    failures['suite errors'] += 1
            tally = Counter()
            for suite in sorted(listed):
                data = json.loads(z.read('results/'+suite+'.json'))
                require(data['path'] == suite and not data['interrupted'], suite)
                suits = Counter()
                seen = Counter()
                for t in data['cases']:
                    full, raw = t['fullName'], t['status']
                    key = suite, full
                    seen[key] += 1
                    identity = [suite, t['ancestorTitles'], t['title'], full, seen[key]]
                    cid = sha(json.dumps(identity, ensure_ascii=False).encode())[:24]
                    require(cid not in cases, cid)
                    totals[raw] += 1
                    verdict, record, why = 'passed', '', ''
                    if raw in SKIPS:
                        verdict = 'skipped'
                    elif raw == 'failed' or any('body failed' in x.get('why','') for x in adjudicated[key]):
                        choices = adjudicated[key]
                        require(choices and all(x == choices[0] for x in choices), f'ambiguous {key}')
                        item = choices.pop()
                        why = item.get('why','')
                        record = item.get('record','')
                        verdict = item.get('reading','failed')
                        if verdict == 'deploy-gate':
                            require(t['failure'] == 'failing-test-passed', key)
                    else:
                        require(raw == 'passed', raw)
                    tally[verdict] += 1
                    suits[verdict] += 1
                    matches = errors.get(key,[])
                    line = '|'.join(str(i) for i,_ in matches) if raw=='failed' else ''
                    msg = matches[0][1] if matches and raw=='failed' else ''
                    cases[cid] = dict(id=cid, suite=suite, full_name=full, occurrence=seen[key],
                                      adapter=product, raw=raw, verdict=verdict, record=record, why=why,
                                      failure=t.get('failure',''), run=run, commit=commit, shard=index,
                                      artifact=artifact, job=job['id'], log_line=line,
                                      stopped_attempt=stopped.get(suite,''), invocations=t.get('invocations',''),
                                      passing_asserts=t.get('numPassingAsserts',''), message=msg)
                    # Store the full expanded identity only once in the repository. Preserve the
                    # actual titles in private memory for diagnosis of a mixed registration set.
                    if keep_identity:
                        cases[cid]['identity']=identity
                suites[suite] = dict(run=run, suite=suite, shard=index, status=data['status'],
                                     runtime_error=data['runtimeError'], stopped=stopped.get(suite,''),
                                     attempts=json.dumps(v.get('attempts',{}).get(suite),sort_keys=True),
                                     passed=suits['passed'], failed=suits['failed'], skipped=suits['skipped'])
            c = v['cases']
            require(not any(adjudicated.values()) and
                    tally == Counter({'passed':c['passed'], 'failed':c['failed'], 'deploy-gate':c['gates'],
                                      'skipped':c['skipped'], **c['reviewed']}), f'tally {path} {tally} {c}')
    active = [r for r in cases.values() if r['verdict'] != 'skipped']
    by_name = Counter((r['suite'],r['full_name']) for r in active)
    counted = Counter(r['verdict'] for r in active)
    stopped = [r for r in suites.values() if r['stopped']]
    workflow = subprocess.check_output(['git','rev-parse',commit+':.github/workflows/deploy-tests.yaml'],cwd=ROOT,text=True).strip()
    summary = dict(run=run, commit=commit, workflow_blob=workflow, attempt=attempt, next=NEXT,
                   shards=count, suites=len(suites), raw=totals, verdict=counted, active=len(active),
                   duplicate_names=sum(n>1 for n in by_name.values()), unique_names=len(by_name),
                   ids=sha(''.join(sorted(r['id'] for r in active)).encode()),
                   stopped_suites=len(stopped), stopped_with_failures=sum(r['failed']>0 for r in stopped),
                   failures_in_flagged_suites=sum(r['failed'] for r in stopped),
                   other=failures, matched_error_lines=sum(bool(r['log_line']) for r in active))
    print(product, summary, flush=True)
    return summary, cases, suites, shards


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument('data', type=Path)
    parser.add_argument('output', type=Path)
    parser.add_argument('--intermediate',action='store_true')
    parser.add_argument('--runs', nargs=3, type=int, metavar=('UPWIND','OPENNEXT','VINEXT'))
    args = parser.parse_args()
    out = args.output
    out.mkdir(parents=True, exist_ok=True)
    runs = dict(zip(ORIGINAL,args.runs)) if args.runs else ORIGINAL
    results = {p:recount(args.data,p,r,keep_identity=p=='upwind') for p,r in runs.items()}
    if args.runs:
        require(len({v[0]['commit'] for v in results.values()})==1,'mixed commits')
    first = results['upwind']
    for p, (_, rows, suites, _) in results.items():
        require(suites.keys() == first[2].keys(), 'different suites '+p)
        require(rows.keys() == first[1].keys(), 'different IDs '+p)
        require(all((rows[k]['verdict']=='skipped') == (r['verdict']=='skipped')
                    for k,r in first[1].items()), 'different pending '+p)
    registered=[]
    for cid,r in sorted(first[1].items()):
        suite,ancestors,title,name,occurrence=r.pop('identity')
        registered.append(dict(id=cid,suite=suite,ancestors=json.dumps(ancestors,ensure_ascii=False),
                         title=json.dumps(title,ensure_ascii=False),full_name=json.dumps(name,ensure_ascii=False),
                         occurrence=occurrence,selection=r['raw'] if r['raw'] in SKIPS else 'active'))
    if args.runs:
        with (ROOT/'results'/'registrations.csv').open() as f:
            prior=list(csv.DictReader(f))
        require([{k:str(v) for k,v in r.items()} for r in registered]==prior,'registered identities differ from original')
    else:
        write_csv(out/'registrations.csv',registered)
    if not args.runs:
        for p, run in [('baseline',51758240320),('partial',51758237948)]:
            adapter = 'upwind' if p=='baseline' else 'vinext'
            results[p] = recount(args.data,adapter,run,p=='partial')
            old, new = results[p][1], results[adapter][1]
            require(old.keys() <= new.keys() if p=='partial' else old.keys()==new.keys(), p)
            delta = [dict(id=k,suite=t['suite'],name=t['full_name'], run=t['run'], verdict=t['verdict'],
                          compared_run=new[k]['run'], compared_verdict=new[k]['verdict'])
                     for k,t in old.items() if p=='partial' or t['verdict']!=new[k]['verdict']]
            write_csv(out/(p+'.csv'),delta)
    prefix = ('intermediate' if args.intermediate else 'corrected') if args.runs else 'original'
    if args.runs:
        observed=[]
        fields=['node','next','react','react-dom','react-server-dom-webpack','typescript','webpack',
            '@opennextjs/cloudflare','@opennextjs/aws','wrangler','@cloudflare/vite-plugin','@vinext/cloudflare',
            '@vitejs/plugin-react','@vitejs/plugin-rsc','cf','vinext','vite','miniflare','workerd']
        for p,run in runs.items():
            for shard in results[p][3]:
                with ZipFile(args.data/str(run)/(str(shard['shard'])+'.zip')) as z:
                    v=json.loads(z.read('verdict.json'))
                if 'observed' not in v:
                    continue
                require(len(v['observed'])==v['deployments'],'incomplete attempt metadata')
                expected=Counter((suite,stage) for suite,n in v['attempts'].items() for stage,count in n.items() for _ in range(count))
                require(Counter((a['suite'],a['stage']) for a in v['observed'])==expected,'attempt metadata mismatch')
                for obs in v['observed']:
                    versions=obs['versions']
                    require(set(versions)<=set(fields) and all(re.fullmatch(r'\d+\.\d+\.\d+',s) for s in versions.values()),'unknown version')
                    observed.append(dict(run=run,adapter=p,job=shard['job'],shard=shard['shard'],suite=obs['suite'],stage=obs['stage'],
                                         **{f:versions.get(f,'') for f in fields}))
        if observed:
            write_csv(out/'dependencies.csv',sorted(observed,key=lambda r:tuple(r.values())))
    if args.intermediate:
        keys=['id','adapter','raw','verdict','record','failure','shard','log_line','invocations','passing_asserts']
        write_csv(out/'case-matrix.csv',[{f:results[p][1][k][f] for f in keys} for k in sorted(first[1]) for p in runs
            if first[1][k]['verdict']!='skipped'])
    (out/(prefix+'-summary.json')).write_text(json.dumps({p:v[0] for p,v in results.items()},indent=2)+'\n')
    write_csv(out/'shards.csv',[s for v in results.values() for s in v[3]])
    write_csv(out/'suites.csv',[s for p in runs for s in results[p][2].values()])
    # Keep unfiltered diagnostics outside git. Public tables use stable job and line references.
    write_csv(args.data/(prefix+'-private.csv'),[results[p][1][k] for k in sorted(first[1]) for p in runs])


if __name__ == '__main__':
    main()
