"""Check the extended benchmark's route evidence without importing the TypeScript harness.

Usage: python3 route-observations.py path/to/results.json > routes.csv
"""
import csv
import json
from pathlib import Path
import sys

raw = json.loads(Path(sys.argv[1]).read_text())
routes = raw['settings']['routes']
kind = routes['profile']
count = routes['count']
assert count == 32 and kind in {'ssr', 'static'}
keys = {'page-' + str(i + 1) for i in range(count)}
report = csv.writer(sys.stdout, lineterminator='\n')
report.writerow(['id', 'profile', 'target', 'status', 'route_probe_passed', 'routes_observed',
                 'complete_timestamp_pairs', 'expected_timestamp_pairs', 'checks_retained',
                 'verified_full_check_details', 'failed_checks'])
for r in raw['preflight'] + raw['runs']:
    lead = [r['id'], kind, r['target'], r['status']]
    features = (r['verification'] or {}).get('features', [])
    probe = next((f for f in features if f['feature'] == 'routes-' + kind), None)
    if probe is None:
        assert r['status'] != 'ok'
        report.writerow(lead + [''] * 7)
        continue
    evidence = probe['evidence']
    started = evidence['serverStartedAtMs']
    observed = set(evidence) - {'serverStartedAtMs'}
    assert observed <= keys
    complete = expected = checked = 0
    for key in observed:
        stamps = evidence[key]
        if len(stamps) == 2 and all(isinstance(t, int) for t in stamps):
            complete += 1
            if kind == 'static':
                expected += int(stamps[0] == stamps[1] < started)
            else:
                expected += int(min(stamps) >= started)
    checks = probe['checks']
    for c in checks:
        if not c['ok']:
            continue
        # Only preflights retain passing check details.
        page, visitor = c['name'].split()
        d = json.loads(c['detail'])
        assert d['status'] == 200 and d['name'] == page
        assert d['at'] == evidence[page][int(visitor == 'second')]
        if kind == 'ssr':
            assert d['served'] == visitor
        checked += 1
    if probe['ok']:
        assert complete == expected == count and observed == keys
        if r['round'] == 0:
            assert checked == 2 * count
            assert {c['name'] for c in checks} == {f'{k} {v}' for k in keys for v in ('first', 'second')}
    assert r['status'] != 'ok' or probe['ok']
    report.writerow(lead + [probe['ok'], len(observed), complete, expected, len(checks),
                            checked, sum(not c['ok'] for c in checks)])
