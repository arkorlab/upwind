/**
 * The palette, for what CSS cannot reach: the cards, the favicon and the README's banner.
 *
 * The same values as `tokens.css`, which is what the pages use. `scripts/brand/check.mjs` fails when
 * the two differ.
 */
export const PALETTE = {
  light: {
    field: '#0a0a0a',
    'on-field': '#ffffff',
    'on-field-muted': '#a8a8a8',
    bg: '#ffffff',
    fg: '#0a0a0a',
    muted: '#5f5f5f',
    line: '#dcdcdc',
  },
  dark: {
    field: '#050505',
    'on-field': '#f6f6f6',
    'on-field-muted': '#a8a8a8',
    bg: '#1d1d1d',
    fg: '#f6f6f6',
    muted: '#b0b0b0',
    line: '#444444',
  },
} as const;

export type Scheme = keyof typeof PALETTE;
