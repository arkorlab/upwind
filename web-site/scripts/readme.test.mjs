import assert from 'node:assert/strict';
import { glob, readFile } from 'node:fs/promises';
import test from 'node:test';

import { paintDune } from '../src/brand/upwind/sand.ts';
import { DUNE, TALLY } from '../src/brand/upwind/tally.ts';
import { DEPLOY_TESTS } from '../src/lib/landing.ts';

const { cases, counted, excluded, versions, date, slug, hash } = DEPLOY_TESTS;
const number = (figure) => Number(figure.replaceAll(',', ''));

for (const [file, locale] of [
  ['README.md', ''],
  ['README.ja.md', 'ja/'],
]) {
  test(`${file} and the test report agree with the landing page`, async () => {
    const readme = await readFile(new URL(`../../${file}`, import.meta.url), 'utf8');
    const report = await readFile(
      new URL(`../src/content/docs/${locale}${slug}.md`, import.meta.url),
      'utf8',
    );
    assert.equal(number(cases), number(counted) + number(excluded));
    for (const figure of [cases, counted, excluded, ...versions.split(' · '), date]) {
      assert.ok(readme.includes(figure) && report.includes(figure), figure);
    }
    assert.ok(readme.includes(`/${locale}docs/${slug}#${hash}`));
  });
}

// Check the sources of the public pages and agent text. Historical reports keep their original data.
test('the compatibility comparison stays out of product copy during revalidation', async () => {
  const root = new URL('../../', import.meta.url);
  for (const pattern of [
    'README*.md',
    'packages/*/README.md',
    'skills/upwind/SKILL.md',
    'web-site/src/content/**/*.{md,ts}',
    'web-site/src/lib/{landing,docs/agents}.ts',
  ]) {
    for await (const file of glob(pattern, { cwd: root })) {
      const source = await readFile(new URL(file, root), 'utf8');
      assert.doesNotMatch(
        source,
        /\b(?:1,?(?:109|147)|3,?(?:674|715))\b|\b3\s*(?:\/|of)\s*4\b|4 つ中 3 つ/u,
        file,
      );
    }
  }
});

test('the dune has one grain per case in scope, and no two touch', () => {
  const { width, height } = TALLY;
  const count = number(cases);
  const pixels = { data: new Uint32Array(width * height), width, height };
  paintDune(pixels, { ...DUNE, count, colour: [255, 255, 255] });
  const { grain } = DUNE;
  const isInk = (x, y) => pixels.data[y * width + x] !== 0;
  let grains = 0;
  for (let y = 1; y < height; y += 1) {
    for (let x = 1; x < width; x += 1) {
      if (isInk(x, y) && !isInk(x - 1, y) && !isInk(x, y - 1)) {
        grains += 1;
        // Every pixel around it is bare.
        for (let step = -1; step <= grain; step += 1) {
          assert.ok(!isInk(x + step, y - 1) && !isInk(x + step, y + grain));
          assert.ok(!isInk(x - 1, y + step) && !isInk(x + grain, y + step));
        }
      }
    }
  }
  assert.equal(grains, count);
  assert.equal(pixels.data.filter(Boolean).length, count * grain * grain);
});
