"""Recount sampled RSS, Worker modules and static asset bytes per eligible clean core build."""
import csv
import json
from pathlib import Path
from statistics import median
import sys

data = json.loads(Path(sys.argv[1]).read_text())
eligible = {r['target'] for r in data['preflight'] if r['fixture'] == 'core' and r['status'] == 'ok'}
columns = ['target', 'n', 'peak_tree_rss', 'worker_modules', 'worker_js', 'per_module_gzip', 'assets']
writer = csv.writer(sys.stdout, lineterminator='\n')
writer.writerow(columns)
for target in sorted(eligible):
    measurements = []
    for r in data['runs']:
        if (r['fixture'], r['target'], r['scenario'], r['status']) != ('core', target, 'clean', 'ok'):
            continue
        build, artifacts = r['build'], r['artifacts']
        rss = build['peakTreeRssBytes']
        assert rss == max(step['peakTreeRssBytes'] for step in build['steps'])
        worker = artifacts.get('worker') or {}
        measurements.append((rss, worker.get('bytes'), worker.get('jsBytes'), worker.get('gzipBytes'),
                             artifacts['assets']['bytes']))
    if measurements:
        writer.writerow([target, len(measurements), *[median(column) if None not in column else ''
                                                   for column in zip(*measurements)]])
