"""Join historical observations, explicit findings and corrected records without replacing any run."""
import csv
import json
import re
import sys
from collections import Counter, defaultdict
from pathlib import Path

from findings import explain
from recount import ORIGINAL, ROOT, require, write_csv

EX = {'upstream','vercel','environment'}
ROUTE = 'f98d2ce7f68aff0699b865a6'
BEHAVIOR = set((ROOT/'behavioral.txt').read_text().splitlines())
SOURCE = ROOT/'reproductions'
REVIEW = {
    'an-html-404-for-a-subresource': ('05','Deployment branch expects HTML for subresources. Separate the plain-text next start comparison.'),
    'compression-at-cloudflares-edge': ('07','Missing gzip at local endpoint. Production edge not tested.'),
    'cyclic-exif-in-miniflares-images': ('07','Local optimizer timeout. Timing also changes within one version.'),
    'instrumentation-in-one-global': ('11','Registration list differs over HTTP. Retain as observable even when marked Vercel.'),
    'native-addons-on-cloudflare': ('07','No native Node Container in this local stack. Count as blocked if startup failed.'),
    'prefetches-under-a-wildcard-bot-list': ('14','Extra navigation request is observable. Prior explanation depends on another release.'),
    'runtime-logs-read-with-vercels-cli': ('05','Vercel log reader unavailable to custom deployment scripts.'),
    'svg-rejection-by-the-image-optimizer': ('05','Deployment branch expects CDN-specific response. Distinguish the rejection behavior.'),
    'x-vercel-cache': ('05','Requires proprietary cache header. Earlier assertion failures remain separately visible.'),
}
CATEGORIES = dict(enumerate('''BENCHMARK_CONFIGURATION_ERROR TEST_HARNESS_BUG MISSING_REQUIRED_SETUP NEXTJS_IMPLEMENTATION_SPECIFIC VERCEL_INFRASTRUCTURE_SPECIFIC UPSTREAM_TEST_BUG LOCAL_PREVIEW_LIMITATION ENVIRONMENT_OR_RESOURCE_FAILURE FLAKY_OR_NONDETERMINISTIC DOCUMENTED_UNSUPPORTED_FEATURE CONFIRMED_BEHAVIORAL_INCOMPATIBILITY CONFIRMED_ADAPTER_BUG BLOCKED_BY_BUILD_OR_STARTUP UNRESOLVED'''.split(),1))


def read(path, delim=','):
    with path.open() as f:
        return list(csv.DictReader(f, delimiter=delim))


def ts(name):
    return read(SOURCE/name, '\t')


def rules(original):
    by_case, by_suite = {}, {}
    for p in ('opennext','vinext'):
        folder = SOURCE/p if original else ROOT/'results'/'corrected'/p
        for row in read(folder/'groups.tsv','\t'):
            key = p, row['suite']
            require(key not in by_suite, key)
            by_suite[key] = row
        for row in read(folder/'cases.tsv','\t'):
            key = p, row['suite'], row['full_name']
            require(key not in by_case, key)
            by_case[key] = row
    return by_case, by_suite


CHECKS, GROUPS = rules('--corrected' not in sys.argv)
SPECIAL = {(r['suite'],r['full_name'],r['occurrence']):r for r in read(SOURCE/'stats/gates.csv')}
STRICT = {f for f in BEHAVIOR if '/basepath/' not in f and '/middleware-static-files/' not in f
          and '/static-fallback-csp-nonce/' not in f}


def special(row):
    return SPECIAL.get((row['suite'],row['full_name'],row['occurrence']),{}).get('kind','')


def subshell(data,row):
    """Match the independent Node / workerd sub-shell control. No implied pass."""
    if row['adapter']!='opennext' or '/sub-shell-generation/' not in row['suite']:
        return False
    sample=json.loads((SOURCE/'opennext'/'postponed.json').read_text())
    if not any(t['name']==row['full_name'] and t['original']=='failed' for t in sample['cases']):
        return False
    if not row['log_line'].isdecimal():return False
    [log]=(data/row['run']/'logs').glob('*_opennext '+row['shard']+'_64 (Node.js 24).txt')
    lines=re.sub(r'\x1b\[[0-9;?]*[A-Za-z]', '', log.read_text()).splitlines()
    starts=[i for i,t in enumerate(lines) if '❌ '+row['suite']+' output' in t]
    ends=[i for i,t in enumerate(lines) if 'end of '+row['suite']+' output' in t]
    at=int(row['log_line'])-1
    if len(starts)!=1 or len(ends)!=1 or not starts[0]<at<ends[0]: return False
    scope='\n'.join(lines[starts[0]:ends[0]])
    msg='\n'.join(lines[at:at+15])
    route=row['full_name'].split()[-1]
    return (f'[wrangler:info] GET {route} 200 ' in scope and
            'Failed to parse postponed state {' in scope and "errorCode: 'ERR_OUT_OF_RANGE'" in scope and
            'postponedStringComplete: true' in scope and 'resumeDataCacheTailIsNull: false' in scope and
            '"page": ""' in msg and '"page": "Page: (runtime)"' in msg and
            ('"langLayout": ""' in msg)==route.startswith('/es/'))


def classify(data,row):
    product, suite, name = row['adapter'], row['suite'], row['full_name']
    key = product, suite, name
    status, verdict, record = row['raw'], row['verdict'], row['record']
    msg = row['message']
    if '/metadata-streaming-parallel-routes/' in suite and name.endswith('should only bundle the selected metadata resolution implementation'):
        return 'gate','04','metadata-bundle','Inspects generated server bundle, gated outside deploy mode'
    if special(row)=='inverted' and (status=='passed' or row['failure']=='failing-test-passed'):
        if row['id']==ROUTE and row['run']==str(ORIGINAL[product]):
            return 'gate','02','reserved-error','Legacy judge inverted the result of the HTTP 404 assertion'
        if row['failure']=='failing-test-passed':
            return 'gate','','','Inverted test body completed'
        if row['id']==ROUTE and product=='upwind':
            return 'gate','11','reserved-response','404 assertion failed. Independent Next 404 and Upwind 200 control'
        return 'gate','14','expected-failure','Inverted test body failed. Jest suppressed cause'
    if verdict in EX and record in REVIEW:
        code, reason = REVIEW[record]
        phase = 'startup' if record=='native-addons-on-cloudflare' else 'assertion'
        return phase,code,record,reason
    if verdict == 'failed':
        if subshell(data,row):
            return 'assertion','11','ON-RESUME-LIMIT','HTTP 200 with missing dynamic page. Reproduced with the default inflateSync output option exceeding the workerd limit.'
        if ('/otel-middleware-trace/' in suite and name.endswith('traces a middleware rewrite to an external origin')
                and msg.startswith('The spans of trace(s)  were captured, but no later poll confirmed')):
            return 'timeout','05','trace-empty','Vercel CLI polls unavailable. No x-mw-trace-id value in this 200 response. Header difference remains unexplained.'
        if suite=='test/e2e/compression/compression.test.ts' and re.search(r'Expected: "gzip" Received: ("identity"|null)', msg):
            return 'assertion','07','compression-at-cloudflares-edge',REVIEW['compression-at-cloudflares-edge'][1]
        if '/avif-svg-signature-confusion/' in suite and 'Expected substring: "INVALID_IMAGE_OPTIMIZE_REQUEST"' in msg:
            return 'assertion','05','svg-rejection-by-the-image-optimizer',REVIEW['svg-rejection-by-the-image-optimizer'][1]
        if '/static-fallback-csp-nonce/' in suite and re.search(r'Expected: > 0 Received: +0',msg):
            return 'assertion','04','inline-marker','After 200, requires private self.__next_f scripts before nonce checks'
        if '/inject-instrumentation/' in suite and 'expect(received).toEqual(expected)' in msg:
            return 'assertion','11','instrumentation-response','Registration JSON differs at the tested endpoint, underlying cause unknown'
        if row['id']=='267895a74ca1aef81c3b5f98' and product=='vinext' and 'timeout' in msg.lower():
            return 'timeout','02','form-prefetch','Harness waits for next-router-prefetch header absent from vinext Form. Timeout location not captured'
        rule = CHECKS.get(key)
        if rule is None and row['stopped_attempt']:
            rule = GROUPS.get((product,suite))
            if rule and not re.search(rule.get('name','') or '', name):
                rule = None
        if rule:
            return tuple(rule[k] for k in ('phase','code','group','error'))
    if status=='passed':
        kind=special(row)
        if kind in {'empty','skipDeployment'}:
            return 'empty','04','empty-body','No assertions in callback'
        if kind=='constant':
            return 'constant','04','constant','Assertion on true only'
        if kind=='lazy-force':
            return 'forced','04','forced','False force-gate bypasses the original body at execution'
    if verdict=='deploy-gate':
        return 'gate','','','Inverted test body completed'
    if verdict=='passed':
        return 'reported-pass','','',''
    if 'body failed' in row['why']:
        return 'gate','14','gate-body','Inverted test body failed. Jest suppressed cause'
    phase = 'unknown'
    if msg.startswith('Custom deploy script failed'):
        phase = {'build':'build','deploy':'startup'}.get(row['stopped_attempt'],'unknown')
    elif msg.startswith(('expect(', 'Expected ', 'The same expected','Invalid MCP response')):
        phase = 'assertion'
    elif 'timeout' in msg.lower() or 'timed out' in msg.lower():
        phase = 'timeout'
    return phase,'14','unresolved','See job log and suite source'


def body(r):
    if r['status']=='blocked': return 'blocked'
    if r['phase'] in {'empty','constant','forced'}: return r['phase']
    if r['failure']=='failing-test-passed': return 'pass'
    if (r['phase']=='gate' or 'body failed' in r['why']) and r['raw']=='passed': return 'failed-body'
    if r['raw']=='passed': return 'reported-pass'
    return 'failed-result'


def process(data, out, original):
    prefix = 'original' if original else 'corrected'
    rows = read(data/(prefix+'-private.csv'))
    active = [r for r in rows if r['verdict']!='skipped']
    direct = {r['id'] for r in read(ROOT/'results'/'direct-screen.csv')}
    by_id = defaultdict(dict)
    groups = defaultdict(list)
    for r in active:
        r['phase'],r['code'],r['group'],r['detail'] = classify(data,r)
        r['status'] = 'blocked' if r['phase'] in ('build','startup') else r['phase']
        r['body'] = body(r)
        r['panel'] = r['suite'] in BEHAVIOR or r['id']==ROUTE
        r['observable'] = r['suite'] in STRICT or r['id']==ROUTE
        r['gate_or_placeholder']=special(r)
        r['direct_candidate']=r['id'] in direct
        # Diagnostic text may contain deployment tokens, pages or console output.
        # Retain constrained signatures only, plus exact job and log line references.
        msg=r.pop('message')
        signature=re.match(r'(expect\(received\)(?:[.]\w+)+|Custom deploy script failed|Expected (?:a response|sequence)|(?:page|locator)\.\w+: Timeout \d+ms|TimeoutError|Invalid MCP response|Timed out waiting|Failing test passed)',msg)
        r['signature']=signature[1] if signature else r['failure']
        r['execution']='13' if r['status']=='blocked' else r['phase']
        # Avoid binary CSV files for test parameters that contain control characters.
        r['full_name'] = json.dumps(r['full_name'],ensure_ascii=False)[1:-1]
        by_id[r['id']][r['adapter']] = r
        if r['code']:
            groups[r['adapter'],r['group'],r['code']].append(r)
    for p in ORIGINAL:
        require(len(by_id)==sum(r['adapter']==p for r in active),p)
    write_csv(out/'case-matrix.csv', active)
    write_csv(out/'unresolved-cases.csv',[dict(id=r['id'],adapter=r['adapter'],job=r['job'],line=r['log_line']) for r in active if r['code']=='14'])
    exclusions = []
    for cid, cases in by_id.items():
        excluded = [r for r in cases.values() if r['verdict'] in EX]
        if excluded:
            record = excluded[0]['record']
            exclusions.append(dict(id=cid,record=record,**{p:r['verdict'] for p,r in cases.items()},
                                   **{p+'_group':r['group'] for p,r in cases.items()},
                                   **{p+'_phase':r['phase'] for p,r in cases.items()},
                                   reassessment=REVIEW.get(record,('14','Review needed'))[1]))
    write_csv(out/'excluded-cases.csv',exclusions)
    findings = []
    for (p,group,code), members in sorted(groups.items()):
        findings.append(dict(adapter=p,id=group,code=code,classification=CATEGORIES[int(code)],
            **explain(p,group,code,members,original),
            phases=Counter(r['phase'] for r in members),affected_cases=len(members),
            affected_suites=sorted({r['suite'] for r in members}),
            evidence=sorted({r['detail'] for r in members}),
            references='case-matrix.csv (adapter + group, job and log_line), reproductions/'+p,
            independent_defects=1 if code=='12' and group in {'ON-PAGES-FALLBACK','ON-RSC'} else None))
    (out/'root-causes.json').write_text(json.dumps(findings,ensure_ascii=False,indent=2)+'\n')
    metrics={}
    for p in ORIGINAL:
        own=[r for r in active if r['adapter']==p]
        metrics[p]=dict(
            exclusive_body=Counter(r['body'] for r in own),
            common_panel=Counter(r['body'] for r in own if r['panel']),
            without_private_marker=Counter(r['body'] for r in own if r['panel'] and '/static-fallback-csp-nonce/' not in r['suite']),
            direct_candidates=Counter(r['body'] for r in own if r['direct_candidate']),
            observable=Counter(r['body'] for r in own if r['observable']),
            codes=Counter(r['code'] or 'unclassified-pass' for r in own),
            failed_verdicts=Counter(r['phase'] for r in own if r['verdict']=='failed'),
            blocked=Counter(r['phase'] for r in own if r['status']=='blocked'),
            zero_asserts=None if original else sum(r['passing_asserts']=='0' and r['raw']=='passed' for r in own),
            repeated=[r['id'] for r in own if int(r['invocations'] or 0)>1])
        print(p,metrics[p])
    (out/'metrics.json').write_text(json.dumps(metrics,indent=2)+'\n')
    if not original:
        old=read(out.parent/'case-matrix.csv')
        oldmap={(r['id'],r['adapter']):r for r in old}
        delta=[]
        for row in active:
            k=row['id'],row['adapter']
            before=oldmap.pop(k)
            if any(row[c]!=before[c] for c in ('verdict','raw','record','body')):
                delta.append(dict(id=k[0],adapter=k[1],before=before['verdict'],after=row['verdict'],
                                  raw_before=before['raw'],raw_after=row['raw'],old_group=before['group'],body_before=before['body'],body_after=row['body'],old_record=before['record'],new_record=row['record'],
                                  new_group=row['group'],old_job=before['job'],new_job=row['job']))
        require(not oldmap,'missing IDs')
        write_csv(out/'changes.csv',delta)


if __name__=='__main__':
    corrected = '--corrected' in sys.argv
    process(Path(sys.argv[1]), ROOT/'results'/('corrected' if corrected else ''), not corrected)
