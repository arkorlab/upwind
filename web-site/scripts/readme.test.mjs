import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';

import { paintDune } from '../src/brand/upwind/sand.ts';
import { en } from '../src/content/en.ts';
import { ja } from '../src/content/ja.ts';
import { PROOF_PASSED, PROOF_ROWS, PROOF_SUBJECT, PROOF_TOOLS } from '../src/lib/landing.ts';

const figures = (row) => PROOF_ROWS.find(({ id }) => id === row).figures;

const everyFigure = (words) => [
  PROOF_PASSED,
  ...PROOF_TOOLS.map((tool, index) => `${tool} ${figures('tests')[index]}`),
  ...figures('build').map((seconds) => words.proof.seconds.replace('{n}', seconds)),
  ...PROOF_SUBJECT.versions.split(', '),
  ...PROOF_SUBJECT.dates.split(' / '),
];

// The figures are written out in the READMEs, where nothing would say that they had fallen behind.
for (const [file, stated] of [
  ['README.md', everyFigure(en)],
  ['README.ja.md', everyFigure(ja)],
  // npm's page for the command line, which gives the test results alone.
  ['packages/upwind/README.md', [PROOF_PASSED, ...figures('tests').slice(1)]],
]) {
  test(`${file} gives the figures the landing page shows`, async () => {
    const readme = await readFile(new URL(`../../${file}`, import.meta.url), 'utf8');
    assert.deepEqual(
      stated.filter((figure) => !readme.includes(figure)),
      [],
    );
  });
}

test('a dune has one grain for each test that failed, and no two touch', () => {
  const [grain, width, height] = [4, 600, 300];
  for (const figure of figures('tests').slice(1)) {
    const count = Number(figure.replace(',', ''));
    const pixels = { data: new Uint32Array(width * height), width, height };
    paintDune(pixels, {
      colour: [255, 255, 255],
      grain,
      count,
      left: 20,
      right: 580,
      top: 20,
      foot: 290,
    });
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
  }
});
