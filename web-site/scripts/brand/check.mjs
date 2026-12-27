/**
 * `node scripts/brand/check.mjs` — the rules of `src/brand/README.md` that a machine can decide.
 *
 * It prints every problem it finds rather than the first, and exits non-zero if there was one.
 */

import { readdir, readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { PALETTE } from '../../src/brand/palette.ts';
import { COMMUNITY_COPY } from '../../src/content/community.ts';
import { en } from '../../src/content/en.ts';
import { ja } from '../../src/content/ja.ts';
import { slicesFor } from './fonts.mjs';

const ROOT = fileURLToPath(new URL('../../', import.meta.url));
const problems = [];

const read = (file) => readFile(path.join(ROOT, file), 'utf8');

/** The value each `--color-*` has in each scheme, from the stylesheet the pages use. */
function schemesOf(css) {
  const [light, dark] = css.split('@variant dark');
  const values = (part) =>
    Object.fromEntries(
      [...(part ?? '').matchAll(/--color-([a-z-]+):\s*(#[0-9a-f]{6});/gu)].map((match) => [
        match[1],
        match[2],
      ]),
    );
  return { light: values(light), dark: { ...values(light), ...values(dark) } };
}

function luminance(hex) {
  const [red, green, blue] = [1, 3, 5].map((start) => {
    const value = Number.parseInt(hex.slice(start, start + 2), 16) / 255;
    return value <= 0.040_45 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * red + 0.7152 * green + 0.0722 * blue;
}

function contrast(first, second) {
  const [low, high] = [luminance(first), luminance(second)].sort((a, b) => a - b);
  return (high + 0.05) / (low + 0.05);
}

/** Text on what is behind it (WCAG 1.4.3), then the edge of a control on the page (1.4.11). */
const PAIRS = [
  ['fg', 'bg', 4.5],
  ['muted', 'bg', 4.5],
  ['muted', 'surface', 4.5],
  ['fg', 'accent', 4.5],
  ['on-field', 'field', 4.5],
  ['on-field-muted', 'field', 4.5],
  ['inverse-fg', 'inverse-bg', 4.5],
  ['control-border', 'bg', 3],
  ['frame', 'bg', 3],
];

const schemes = schemesOf(await read('src/brand/tokens.css'));
for (const [scheme, colours] of Object.entries(schemes)) {
  for (const [name, value] of Object.entries(PALETTE[scheme])) {
    if (colours[name] !== value) {
      problems.push(
        `palette.ts: ${scheme} ${name} is ${value}, and ${colours[name]} in tokens.css`,
      );
    }
  }
  for (const [front, back, least] of PAIRS) {
    const ratio = contrast(colours[front], colours[back]);
    if (ratio < least) {
      problems.push(
        `tokens.css: ${scheme} ${front} on ${back} is ${ratio.toFixed(1)}:1, under ${least}:1`,
      );
    }
  }
}

const RULES = [
  [
    /#(?:[0-9a-f]{3}|[0-9a-f]{6}|[0-9a-f]{8})\b|\b(?:rgba?|hsla?|oklch)\(/iu,
    'a colour that is not a token',
  ],
  [/\b(?:bg|text|border|fill|stroke)-(?:white|black|gray-\d+)\b/u, 'a colour that is not a token'],
  [/\brounded(?:-[a-z]+)*-(?:xs|sm|md|lg|xl|\dxl)\b|\brounded\b(?=[ '"`])/u, 'a rounded corner'],
  [/\b(?:drop-)?shadow-(?:xs|sm|md|lg|xl|\dxl)\b|\bbox-shadow:/u, 'a shadow'],
  [/\b(?:linear|radial|conic)-gradient\b|\bbg-(?:linear|gradient)-/u, 'a gradient'],
];

async function walk(directory) {
  const entries = await readdir(path.join(ROOT, directory), { withFileTypes: true });
  const files = await Promise.all(
    entries.map((entry) => {
      const file = path.join(directory, entry.name);
      return entry.isDirectory() ? walk(file) : [file];
    }),
  );
  return files.flat();
}

const files = await walk('src');
for (const file of files) {
  if (!/\.(?:tsx?|css|md)$/u.test(file)) {
    continue;
  }
  const lines = (await read(file)).split('\n');
  const drawn = /\.(?:tsx|css)$/u.test(file) && !file.endsWith('tokens.css');
  for (const [index, line] of lines.entries()) {
    const where = `${file}:${index + 1}`;
    if (line.includes('\u98a8\u4e0a')) {
      problems.push(`${where}: the name in kanji; it is Upwind in every language`);
    }
    // A comment can name what the code must not use.
    if (drawn && !/^\s*(?:\*|\/\*|\/\/)/u.test(line)) {
      for (const [pattern, what] of RULES) {
        if (pattern.test(line)) {
          problems.push(`${where}: ${what}: ${line.trim().slice(0, 80)}`);
        }
      }
    }
  }
}

// The Open Graph cards are drawn while the site is built, with the slices `share-card.ts` names.
const HEADLINES = {
  'src/app/[locale]/opengraph-image.tsx': [en.hero.title, ja.hero.title],
  'src/app/[locale]/community/opengraph-image.tsx': Object.values(COMMUNITY_COPY).map(
    ({ title }) => title,
  ),
};
const drawing = await read('src/lib/share-card.ts');
const loaded = (/JAPANESE_SLICES = \[([\d, ]+)\]/u.exec(drawing)?.[1] ?? '').split(',').map(Number);
for (const file of files.filter((name) => name.endsWith('opengraph-image.tsx'))) {
  const headlines = HEADLINES[file];
  if (headlines === undefined) {
    problems.push(
      `${file}: a card whose words nobody checks; name them in scripts/brand/check.mjs`,
    );
    continue;
  }
  for (const slice of slicesFor(headlines.flat().join(''))) {
    if (!loaded.includes(slice)) {
      problems.push(`share-card.ts: JAPANESE_SLICES needs ${slice} for the words of ${file}`);
    }
  }
}

// The words of the pages outside the documentation, which has a check of its own, and of the READMEs.
const WORDING = {
  en: [
    [/\blicence/iu, 'British spelling; the page is in American'],
    [/\b(?:seamless|effortless|blazing|supercharge|unlock)/iu, 'praise that nothing can check'],
  ],
  ja: [
    [
      // `{asOf}` is filled with a date, which ends in Japanese itself.
      /[\p{sc=Hira}\p{sc=Kana}\p{sc=Han}ー]\|?[\w`{@#]|(?:[\w`@%]|(?<!\{asOf)\})\|?[\p{sc=Hira}\p{sc=Kana}\p{sc=Han}]/u,
      'no space between Japanese and a Latin word, a number or code',
    ],
    [/あなたの|自身の/u, 'a pronoun that English needs and Japanese does not'],
    [/ディレクトリー|リポジトリー|メモリー/u, 'a long vowel that developers do not write'],
    [/シームレス|革命的|圧倒的|爆速/u, 'praise that nothing can check'],
  ],
};

function readWords(value, locale, where) {
  if (typeof value === 'string') {
    for (const [pattern, what] of WORDING[locale] ?? []) {
      const found = pattern.exec(value)?.[0];
      if (found !== undefined) {
        problems.push(`${where}: ${what}: ${found}`);
      }
    }
    return;
  }
  for (const [key, next] of Object.entries(value ?? {})) {
    readWords(next, key in WORDING ? key : locale, `${where}.${key}`);
  }
}

readWords({ en, ja }, undefined, 'content');
readWords(
  { en: await read('../README.md'), ja: await read('../README.ja.md') },
  undefined,
  "the repository's README",
);
for (const name of ['check', 'community', 'faq', 'report']) {
  readWords(await import(`../../src/content/${name}.ts`), undefined, `content/${name}.ts`);
}

for (const problem of problems) {
  console.error(problem);
}
console.log(problems.length === 0 ? 'design rules: ok' : `design rules: ${problems.length} broken`);
process.exitCode = problems.length === 0 ? 0 : 1;
