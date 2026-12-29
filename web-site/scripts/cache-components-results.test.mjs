import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';

const RUN = '2026-12-29-linux-x64-node24-cache-components-newest';
const RESULTS = new URL(
  `../../benchmarks/build-comparison/results/${RUN}/results.json`,
  import.meta.url,
);

/**
 * The checks behind each row of the comparison's Cache Components table, in the order of its rows. A
 * row is a yes only where every one of its checks passed.
 */
const ROWS = [
  ['shell-first'],
  ['shell-prerendered'],
  ['streaming'],
  ['cache-components'],
  ['tag-stale-runtime', 'tag-expire-runtime'],
  ['tag-stale-shell', 'tag-expire-shell'],
];
const COLUMNS = ['upwind', 'opennext', 'vinext'];
const PAGES = [
  { file: 'resources/comparison.md', yes: 'yes', no: 'no' },
  { file: 'ja/resources/comparison.md', yes: 'はい', no: 'いいえ' },
];

const cellsOf = (line) =>
  line
    .split('|')
    .slice(1, -1)
    .map((cell) => cell.trim());

/** The first table under the heading: its header cells, then its rows. */
function tableOf(markdown) {
  const section = markdown.split('\n### Cache Components\n')[1]?.split('\n### ')[0] ?? '';
  const [header, , ...rows] = section.split('\n').filter((line) => line.startsWith('|'));
  assert.ok(header, 'the page has a table under "### Cache Components"');
  return { header: cellsOf(header), rows: rows.map(cellsOf) };
}

const results = JSON.parse(await readFile(RESULTS, 'utf8'));
const recorded = (target) => {
  const run = results.preflight.find(
    (entry) => entry.fixture === 'cache-components' && entry.target === target,
  );
  return new Map(run.verification.features.map(({ feature, ok }) => [feature, ok]));
};
const installed = (target, name) =>
  results.apps.find((app) => app.fixture === 'cache-components' && app.target === target).versions[
    name
  ];

for (const { file, yes, no } of PAGES) {
  test(`${file} says of Cache Components what ${RUN} recorded`, async () => {
    const page = await readFile(new URL(`../src/content/docs/${file}`, import.meta.url), 'utf8');
    const { header, rows } = tableOf(page);

    // A footnote's mark may follow a version or an answer.
    const plain = (cell) => cell.replace(/ [¹²³⁴]$/u, '');
    assert.deepEqual(header.slice(1).map(plain), [
      `Upwind ${installed('upwind', 'upwind')}`,
      `OpenNext ${installed('opennext', '@opennextjs/cloudflare')}`,
      `vinext ${installed('vinext', 'vinext')}`,
    ]);

    const expected = ROWS.map((features) =>
      COLUMNS.map((target) => {
        const verdicts = features.map((feature) => recorded(target).get(feature));
        assert.ok(!verdicts.includes(undefined), `${target} has a result for ${features}`);
        return verdicts.every(Boolean) ? yes : no;
      }),
    );
    assert.deepEqual(
      rows.map((row) => row.slice(1).map(plain)),
      expected,
    );
  });
}
