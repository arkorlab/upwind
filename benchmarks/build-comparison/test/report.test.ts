/** What the tables count and say, held to results made to go wrong one way at a time. */
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readdir, readFile, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';

import { renderMarkdown } from '../src/render.ts';
import { EN } from '../src/report-text.ts';
import { summarise } from '../src/report.ts';
import type { Results } from '../src/results.ts';
import { next } from '../src/targets/next.ts';
import { upwind } from '../src/targets/upwind.ts';

/** A recorded run, as `bench.ts` wrote it: every timed build of it passed. */
async function recorded(): Promise<Results> {
  const directory = path.join(import.meta.dirname, '..', 'results');
  const [run = ''] = (await readdir(directory)).sort();
  return JSON.parse(await readFile(path.join(directory, run, 'results.json'), 'utf8')) as Results;
}

test('an application that failed the preflight is counted in nothing, whatever its timed runs did', async () => {
  const results = await recorded();
  const excluded = [
    ...results.excluded,
    { fixture: 'core' as const, target: 'vinext' as const, reason: 'probes-failed: hydration' },
  ];

  const timedAnyway = { ...results, excluded };

  const summary = summarise(timedAnyway, 'results.json');
  const { timings, artifacts } = summary;
  const ofVinext = timings.filter((row) => row.fixture === 'core' && row.target === 'vinext');

  assert.equal(ofVinext.length, 3);
  for (const row of ofVinext) {
    assert.equal(row.ok, 0);
    assert.equal(row.totalMs, null);
    assert.deepEqual(
      row.failures.map((failure) => failure.status),
      row.failures.map(() => 'preflight'),
    );
    assert.equal(row.failures.length, row.attempted);
  }
  const weighed = artifacts.find((row) => row.fixture === 'core' && row.target === 'vinext');
  assert.equal(weighed?.counted, false);

  const said = renderMarkdown(timedAnyway, summary, EN);
  assert.match(said, /15 of 90 timed runs failed/u);
  assert.match(said, /\| `r1-core-clean-vinext` \| preflight \|/u);
  assert.doesNotMatch(said, /Every one of the/u);
});

test('a run that timed nothing says so, and not that every build of it passed', async () => {
  const results = { ...(await recorded()), runs: [] };

  const said = renderMarkdown(results, summarise(results, 'results.json'), EN);

  assert.match(said, /No build was timed\./u);
  assert.doesNotMatch(said, /Every one of the/u);
});

test('fixtures prepared from different sources are told apart', async () => {
  const results = await recorded();
  const apps = results.apps.map((app) =>
    app.fixture === 'cache-components' && app.target === 'upwind'
      ? { ...app, source: { commit: 'abcdef0123456789', dirty: false } }
      : app,
  );
  const mixed = { ...results, apps };

  const said = renderMarkdown(mixed, summarise(mixed, 'results.json'), EN);

  assert.match(said, /`core`: `next@[^|]*; `cache-components`: `next@[^|]*`abcdef012345`/u);
  const once = renderMarkdown(results, summarise(results, 'results.json'), EN);
  assert.doesNotMatch(once, /`core`: `next@/u);
});

test('a build with an adapter whose trace has no span for it fails to be divided', async () => {
  const appDir = await mkdtemp(path.join(os.tmpdir(), 'trace-'));
  await mkdir(path.join(appDir, '.next'));
  const startedAtMs = Date.now();
  const span = { name: 'next-build', duration: 2_000_000, startTime: startedAtMs + 100 };
  await writeFile(path.join(appDir, '.next', 'trace-build'), `${JSON.stringify([span])}\n`);
  const step = { wallMs: 3000, startedAtMs, endedAtMs: startedAtMs + 3000 } as never;

  await assert.rejects(upwind.splitPhases(appDir, [step]), /no span for it/u);
  assert.equal((await next.splitPhases(appDir, [step])).frameworkMs, 2000);
});
