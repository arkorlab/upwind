import { createRequire } from 'node:module';

/** The characters each slice of Noto Sans JP holds, as the package lists them. */
const RANGES = createRequire(import.meta.url)('@fontsource/noto-sans-jp/unicode.json');

const SLICES = Object.entries(RANGES).flatMap(([key, ranges]) => {
  // The numbered slices are the Japanese ones; Latin is Geist's.
  const slice = /^\[(\d+)\]$/u.exec(key)?.[1];
  return slice === undefined
    ? []
    : [
        {
          slice: Number(slice),
          ranges: ranges.split(',').map((range) => {
            const [from, to = from] = range.trim().slice(2).split('-');
            return [Number.parseInt(from, 16), Number.parseInt(to, 16)];
          }),
        },
      ];
});

const JAPANESE = /[\u3000-\u9fff\uff00-\uffef]/gu;

/** The slices a text needs, in order. */
export function slicesFor(text) {
  const found = new Set();
  for (const character of text.match(JAPANESE) ?? []) {
    const code = character.codePointAt(0);
    const entry = SLICES.find(({ ranges }) =>
      ranges.some(([from, to]) => code >= from && code <= to),
    );
    if (entry === undefined) {
      throw new Error(`Noto Sans JP has no ${character}`);
    }
    found.add(entry.slice);
  }
  return [...found].sort((a, b) => a - b);
}
