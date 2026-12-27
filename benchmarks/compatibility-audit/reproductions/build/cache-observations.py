"""Cross-check the corrected local CI cache run using timing, ID and log evidence.

Input: measured/cache-components from the ZIP. Produces observations.csv and timing.csv.
This verifies a specific experiment. Missing or unexpected observations require investigation.
"""
import csv
from datetime import datetime
import json
from pathlib import Path
import re
from statistics import median
import sys

base, out = map(Path, sys.argv[1:])
raw = json.loads((base / 'results.json').read_text())
rendered = json.loads((base / 'audit' / 'rendered.json').read_text())
rows, timing = [], {}
for r in raw['preflight'] + raw['runs']:
    target = r['target']
    verification = r['verification']
    probes = {f['feature']: f for f in verification['features']}
    get = lambda k: probes[k]['evidence']
    run = r['id']
    log = (base / 'logs' / (run + '.serve.log')).read_text()
    # Count matching lines only as evidence of a stack frame, never as distinct defects.
    flags = dict(queue_frame='Wrapper.executeRevalidation' in log,
                 runtime_cancellation='The Workers runtime canceled this request' in log,
                 cross_request_error='promise was created by a request that has since ended' in log)
    shell = get('shell-arrival')
    for kind, key in [('initial', 'firstReadyNavigationMs'), ('warm', 'timingsMs')]:
        sample = shell[key]
        if kind == 'warm':
            assert sample['dynamicFast'] - sample['shell'] >= 200
            assert sample['dynamicSlow'] - sample['shell'] >= 800
        if r['round'] > 0:
            timing.setdefault((kind, target), []).append(sample)
    stream = get('streaming')
    for part in ('fast', 'slow'):
        ids = stream['dynamicIds'][part]
        assert len(set(ids)) == 2 and all(ids)
    for key in ('timingsMs1', 'timingsMs2'):
        sample = stream[key]
        assert sample['dynamicSlow'] >= 800
        assert sample['dynamicSlow'] - sample['dynamicFast'] >= 600
    entry = get('shell-entry-age')['shellEntry']
    created = datetime.fromisoformat(entry['text'].replace('Z', '+00:00'))
    age = probes['shell-entry-age']
    # Successful check details are compacted on timed rows.
    delta = None
    if age['checks']:
        started = re.search(r'server started at (\S+)', age['checks'][-1]['detail'])[1]
        offset = created - datetime.fromisoformat(started.replace('Z', '+00:00'))
        delta = round(offset.total_seconds() * 1000)
        assert (delta < 0) == age['ok']
    tags = get('tag-revalidation')
    before = tags['before']
    assert [before] * 3 == get('cache-components')['entries']
    assert entry['id'] == before['shell'] and entry['text'] == before['shellCreatedAt']
    after_runtime = tags['runtimeChange']['entries']
    assert after_runtime['shell'] == before['shell']
    assert after_runtime['runtime'] != before['runtime']
    after_shell = tags['shellChange'].get('entries')
    if after_shell:
        assert after_shell['shell'] != before['shell']
        assert after_shell['runtime'] == after_runtime['runtime']
    assert bool(after_shell) == probes['tag-revalidation']['ok']
    if r['round'] == raw['settings']['rounds']:
        for part in rendered[target]['matchingFragments']:
            assert part['entry'] == entry['id'] and part['createdAt'] == entry['text']
    rows.append(dict(id=run, ready_ms=round(verification['serverReadyMs'], 2),
                     warmup=' | '.join(verification['serverWarmup']), entry_minus_start_ms=delta,
                     before=before['shell'], after=(after_shell or {}).get('shell'), **flags))


def save(name, observations):
    with (out / name).open('w', newline='') as handle:
        writer = csv.DictWriter(handle, fieldnames=list(observations[0]), lineterminator='\n')
        writer.writeheader()
        writer.writerows(observations)


save('observations.csv', rows)
medians = []
for (kind, target), samples in sorted(timing.items()):
    columns = {k: median(s[k] for s in samples)
               for k in ('headers', 'firstByte', 'shell', 'dynamicFast', 'dynamicSlow', 'end')}
    medians.append(dict(kind=kind, target=target, n=len(samples), **columns))
save('timing.csv', medians)
