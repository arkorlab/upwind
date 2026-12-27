/**
 * Draws the brand's pictures from their templates in `src/brand/upwind`: `card.ts` for the banners and
 * releases, `tally.ts` for the test results in the README.
 *
 *   node scripts/brand/render.mjs            the README's pictures and the site's icons, in place
 *   node scripts/brand/render.mjs --check    the same, compared with what is committed
 *   node scripts/brand/render.mjs release --version 0.8.0 --en "The open-source|Next.js adapter." \
 *        [--ja "…"] [--print great-wave|ejiri] [--scheme dark] [--out out]
 *                                            the picture of a release, 1200 × 630
 *
 * `|` breaks the headline. A release's headline says what Upwind is, as every card does, and its
 * label is the version: what is new belongs in the post beside the picture. A release is drawn with
 * the ripples; `--print` draws it with one of Hokusai's prints instead, and is for the few releases
 * that should stop somebody scrolling.
 *
 * The Open Graph cards are not here: the site's build draws them, `src/lib/share-card.ts`.
 */

import { mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';

import { ImageResponse } from 'next/og.js';
import { createElement } from 'react';

import { PALETTE } from '../../src/brand/palette.ts';
import { card, CARD_FONTS, japaneseFamily } from '../../src/brand/upwind/card.ts';
import { MARK_PATH, MARK_VIEW_BOX } from '../../src/brand/upwind/mark.ts';
import { TALLY, tally } from '../../src/brand/upwind/tally.ts';
import { en } from '../../src/content/en.ts';
import { ja } from '../../src/content/ja.ts';
import { PROOF_ROWS, PROOF_TOOLS } from '../../src/lib/landing.ts';
import { slicesFor } from './fonts.mjs';

const ROOT = fileURLToPath(new URL('../../', import.meta.url));
const ASSETS = path.join(ROOT, '../.github/assets');
const BANNER = { width: 1760, height: 760 };
const RELEASE = { width: 1200, height: 630 };

const font = (file) => readFile(path.join(ROOT, 'node_modules', file));

/** A picture as a PNG: `picture` is given the slices of Noto Sans JP that `words` need. */
async function png(words, { width, height }, picture) {
  const japaneseSlices = slicesFor(words);
  const [medium, bold, mono, ...japanese] = await Promise.all([
    font('geist/dist/fonts/geist-sans/Geist-Medium.ttf'),
    font('geist/dist/fonts/geist-sans/Geist-Bold.ttf'),
    font('geist/dist/fonts/geist-mono/GeistMono-Medium.ttf'),
    ...japaneseSlices.map((slice) =>
      font(`@fontsource/noto-sans-jp/files/noto-sans-jp-${slice}-700-normal.woff`),
    ),
  ]);
  const response = new ImageResponse(picture(japaneseSlices), {
    width,
    height,
    fonts: [
      { name: CARD_FONTS.sans, data: medium, weight: 500 },
      { name: CARD_FONTS.sans, data: bold, weight: 700 },
      { name: CARD_FONTS.mono, data: mono, weight: 500 },
      ...japanese.map((data, index) => ({
        name: japaneseFamily(japaneseSlices[index]),
        data,
        weight: 700,
      })),
    ],
  });
  return Buffer.from(await response.arrayBuffer());
}

const draw = (input) =>
  png(input.title.join(''), input, (japaneseSlices) => card({ ...input, japaneseSlices }));

/** Next.js's own deployment tests that failed with each tool, from the figures the site shows. */
function drawTests({ proof }) {
  const { figures } = PROOF_ROWS.find(({ id }) => id === 'tests');
  // On one line here: a `|` is where the page may end one.
  const title = proof.rows.tests.replaceAll('|', '');
  const counts = PROOF_TOOLS.map((name, index) => ({ name, figure: figures[index] }));
  return png(title, TALLY, (japaneseSlices) => tally({ title, counts, japaneseSlices }));
}

/** The mark on a tab, in the colour that shows on the reader's own browser. */
function iconSvg() {
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${MARK_VIEW_BOX}" width="32" height="32">
  <title>Upwind</title>
  <!-- Written by scripts/brand/render.mjs. A browser draws a tab on its own chrome, so the mark follows the reader's colour scheme. -->
  <style>
    path { fill: ${PALETTE.light.fg}; }
    @media (prefers-color-scheme: dark) { path { fill: ${PALETTE.dark.fg}; } }
  </style>
  <path fill-rule="evenodd" d="${MARK_PATH}" />
</svg>
`;
}

/** The mark on a home screen, where the system cuts the corners and nothing may be transparent. */
async function touchIcon() {
  const size = 180;
  const response = new ImageResponse(
    createElement(
      'div',
      {
        style: {
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
          width: '100%',
          height: '100%',
          background: PALETTE.light.field,
        },
      },
      createElement(
        'svg',
        { viewBox: MARK_VIEW_BOX, width: 112, height: 112 },
        createElement('path', {
          d: MARK_PATH,
          fill: PALETTE.light['on-field'],
          fillRule: 'evenodd',
        }),
      ),
    ),
    { width: size, height: size },
  );
  return Buffer.from(await response.arrayBuffer());
}

/** Everything committed, as `[file, contents]`. */
async function committed() {
  const banners = await Promise.all(
    [
      ['banner', en],
      ['banner-ja', ja],
    ].flatMap(([name, copy]) =>
      ['light', 'dark'].map(async (scheme) => [
        path.join(ASSETS, `${name}-${scheme}.png`),
        await draw({ title: copy.hero.title, scheme, ...BANNER }),
      ]),
    ),
  );
  return [
    ...banners,
    [path.join(ASSETS, 'tests.png'), await drawTests(en)],
    [path.join(ASSETS, 'tests-ja.png'), await drawTests(ja)],
    [path.join(ROOT, 'src/app/icon.svg'), Buffer.from(iconSvg())],
    [path.join(ROOT, 'src/app/apple-icon.png'), await touchIcon()],
  ];
}

/** Where to look in each print, down its height. */
const PRINTS = {
  'great-wave': { from: 0.2, down: 0.3 },
  ejiri: { from: 0.5, down: 0.4 },
};

async function printTone(name, scheme) {
  const { from, down } = PRINTS[name];
  const { default: sharp } = await import('sharp');
  const { data, info } = await sharp(path.join(ROOT, `src/brand/upwind/prints/${name}.webp`))
    .greyscale()
    .raw()
    .toBuffer({ resolveWithObject: true });
  // The art's box is the right-hand part of the card; the print covers it.
  const aspect = 640 / RELEASE.height;
  const height = Math.min(info.height, info.width / aspect);
  const width = height * aspect;
  const left = (info.width - width) * from;
  const top = (info.height - height) * down;
  const at = (x, y) =>
    data[
      Math.min(info.height - 1, Math.floor(y)) * info.width * info.channels +
        Math.min(info.width - 1, Math.floor(x)) * info.channels
    ] / 255;
  const dark = scheme === 'dark';
  return (x, y) => {
    const light = at(left + x * width, top + y * height);
    const ink = Math.min(1, Math.max(0, ((dark ? light : 1 - light) - 0.04) * 1.12));
    return ink ** (dark ? 1.7 : 1.5);
  };
}

async function release(options) {
  const { version, out, scheme } = options;
  if (version === undefined || (options.en === undefined && options.ja === undefined)) {
    throw new Error('release needs --version, and --en or --ja');
  }
  if (options.print !== undefined && !Object.hasOwn(PRINTS, options.print)) {
    throw new Error(`--print is one of ${Object.keys(PRINTS).join(', ')}`);
  }
  const print = options.print === undefined ? undefined : await printTone(options.print, scheme);
  await mkdir(out, { recursive: true });
  for (const language of ['en', 'ja']) {
    const title = options[language]?.split('|');
    if (title !== undefined) {
      const file = path.join(out, `release-${version}-${language}.png`);
      await writeFile(file, await draw({ title, label: version, scheme, print, ...RELEASE }));
      console.log(file);
    }
  }
}

const { values, positionals } = parseArgs({
  allowPositionals: true,
  options: {
    check: { type: 'boolean', default: false },
    version: { type: 'string' },
    en: { type: 'string' },
    ja: { type: 'string' },
    print: { type: 'string' },
    scheme: { type: 'string', default: 'light' },
    out: { type: 'string', default: path.join(ROOT, 'out') },
  },
});

if (positionals[0] === 'release') {
  await release(values);
} else {
  for (const [file, contents] of await committed()) {
    const name = path.relative(path.join(ROOT, '..'), file);
    if (!values.check) {
      await writeFile(file, contents);
      console.log(name);
    } else if (!contents.equals(await readFile(file).catch(() => Buffer.alloc(0)))) {
      console.error(`${name} is out of date: run \`node scripts/brand/render.mjs\``);
      process.exitCode = 1;
    }
  }
}
