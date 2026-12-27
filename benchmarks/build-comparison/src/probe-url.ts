/**
 * Probes a server that is already running.
 *
 *   node src/probe-url.ts --fixture core --url http://127.0.0.1:3000 [--started-at <ms>] [--edit-token <token>] [--browser] [--json]
 *
 * `--started-at` is the wall-clock time, in milliseconds, just before the server was started; it
 * is what separates a build-time render from a request-time one. Without it, this process's own
 * start is used, which is right only when the server was started before the build's output could
 * have been touched by anything else. Exits 1 when any probe fails.
 */
import path from 'node:path';
import { parseArgs } from 'node:util';

import { isFixtureName, runProbes } from './probes/index.ts';

const { values } = parseArgs({
  options: {
    fixture: { type: 'string' },
    url: { type: 'string' },
    'started-at': { type: 'string' },
    'edit-token': { type: 'string', default: 'bench-edit-initial' },
    browser: { type: 'boolean', default: false },
    json: { type: 'boolean', default: false },
  },
});

if (values.fixture === undefined || !isFixtureName(values.fixture) || values.url === undefined) {
  process.stderr.write(
    'usage: node src/probe-url.ts --fixture core|cache-components --url http://host:port\n',
  );
  process.exit(2);
}

const report = await runProbes(values.fixture, {
  baseUrl: values.url.replace(/\/$/u, ''),
  serverStartedAtMs: values['started-at'] === undefined ? Date.now() : Number(values['started-at']),
  editToken: values['edit-token'],
  fixtureDir: path.join(import.meta.dirname, '..', 'fixtures', values.fixture),
  browser: values.browser,
});

if (values.json) {
  process.stdout.write(`${JSON.stringify(report, null, 2)}\n`);
} else {
  for (const feature of report.features) {
    const verdict = feature.skipped === undefined ? (feature.ok ? 'PASS' : 'FAIL') : 'SKIP';
    process.stdout.write(
      `${verdict}  ${feature.feature} — ${feature.title}${feature.skipped === undefined ? '' : ` (${feature.skipped})`}\n`,
    );
    for (const check of feature.checks) {
      process.stdout.write(`    ${check.ok ? 'ok  ' : 'FAIL'} ${check.name}: ${check.detail}\n`);
    }
  }
  process.stdout.write(
    report.ok ? '\nall probes passed\n' : '\nat least one probe failed or was skipped\n',
  );
}
process.exit(report.ok ? 0 : 1);
