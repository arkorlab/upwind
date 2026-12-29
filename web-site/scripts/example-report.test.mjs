import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import test from 'node:test';

import { REPORT_COPY } from '../src/content/report.ts';
import { DESCRIBED_FILES, REASONS, viewReport } from '../src/lib/example-report.ts';

const written = JSON.parse(
  await readFile(path.join(import.meta.dirname, '../src/content/example-reports.json'), 'utf8'),
);
const views = Object.entries(written.runs).map(([name, { next, report }]) =>
  viewReport(name, next, report),
);
const [success, failure, stopped] = ['success', 'failure', 'stopped'].map((name) =>
  views.find((view) => view.name === name),
);

test('the example results come from the CLI that builds the site', async () => {
  const { version } = JSON.parse(
    await readFile(new URL('../node_modules/upwind/package.json', import.meta.url), 'utf8'),
  );
  assert.equal(
    written.upwind,
    version,
    'Regenerate the results with node scripts/example-report.mjs',
  );
});

test('the page counts, names and quotes what a report holds, and nothing else', () => {
  for (const view of views) {
    const { report } = written.runs[view.name];
    assert.equal(view.outcome, report.verdict);
    assert.deepEqual(
      view.changes,
      report.changes.map(({ file, diff }) => ({ file, diff })),
    );
    assert.equal(view.manual.length, report.manual.length);
    assert.equal(new Set(view.manual).size, view.manual.length);
    assert.equal(view.unverified.length, report.notVerified.length);
    assert.equal(view.findings.length, report.steps.length + report.pages.length);
    assert.deepEqual(JSON.parse(view.output), report);
  }
  const check = success.findings.find(({ kind }) => kind === 'check');
  const { judged, passed } = written.runs.success.report.check;
  assert.deepEqual([check.judged, check.passed, check.ok], [judged, passed, true]);
  assert.ok(success.findings.every(({ ok }) => ok));
  assert.ok(failure.findings.some(({ ok }) => !ok));
});

test('the OpenNext app builds and the visits request fails separately', () => {
  assert.equal(failure.reason, 'checks-failed');
  assert.equal(failure.findings.find((step) => step.kind === 'build')?.ok, true);
  assert.deepEqual(
    failure.findings.filter((step) => !step.ok),
    [{ kind: 'page', ok: false, path: '/api/visits', status: 500 }],
  );
  assert.ok(failure.unverified.includes('visits'));
});

test('an app is said to be unchanged only where the run looked and found it so', () => {
  assert.equal(success.unchanged, true);
  assert.equal(failure.unchanged, true);
  // It stopped before it copied anything, and did not look.
  assert.equal(stopped.unchanged, false);
  const { next, report } = written.runs.success;
  assert.equal(
    viewReport('success', next, { ...report, originalUnchanged: false }).unchanged,
    false,
  );
});

test('a run that stopped is not said to show that the app does not work', () => {
  assert.equal(stopped.outcome, 'stopped');
  assert.equal(stopped.findings.length, 0);
  for (const copy of Object.values(REPORT_COPY)) {
    assert.notEqual(copy.outcome.stopped, copy.outcome.fails);
    assert.ok(copy.meaning.stopped);
  }
});

test('every sentence on a file, a step or a reason is used, and names what the report names', () => {
  const steps = new Set(views.flatMap((view) => view.manual));
  const files = new Set(views.flatMap((view) => view.changes.map(({ file }) => file)));
  assert.deepEqual([...files].sort(), [...DESCRIBED_FILES].sort());
  assert.deepEqual([...REASONS].sort(), views.flatMap(({ reason }) => reason ?? []).sort());
  for (const copy of Object.values(REPORT_COPY)) {
    assert.deepEqual(Object.keys(copy.manualStep).sort(), [...steps].sort());
    for (const { name, reason } of [failure, stopped]) {
      const said = JSON.stringify(written.runs[name].report);
      const sentence = copy.reason[reason];
      const names = [
        ...sentence.matchAll(/`([^`]+)`/gu),
        ...sentence.matchAll(/(\d+\.[\dx]+(?:\.\d+)?)/gu),
      ];
      assert.ok(names.length > 1);
      for (const [, named] of names) {
        assert.ok(said.includes(named), `${named} is not in the report`);
      }
    }
  }
});

test('a report the page has no words for is refused', () => {
  const { next, report } = written.runs.success;
  for (const changed of [
    { ...report, verdict: 'unsure' },
    { ...report, verdict: 'fails' },
    { ...report, manual: ['something new'] },
    { ...report, changes: [{ file: 'other.ts', diff: [] }] },
    { ...report, notVerified: [{ what: 'the values in .env' }] },
    { ...report, error: { code: 'something-new' } },
  ]) {
    assert.throws(() => viewReport('success', next, changed), /no words for|does not say why/u);
  }
});
