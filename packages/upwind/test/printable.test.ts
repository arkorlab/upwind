import { describe, expect, it } from 'vitest';

import { printable } from '../src/printable.ts';

describe('text from outside the CLI, as it is printed', () => {
  it('escapes control characters and the marks that reorder text, and keeps the rest', () => {
    expect(printable('KV\u{1B}]52;c;aGk=\u{7}')).toBe(String.raw`KV\u001b]52;c;aGk=\u0007`);
    expect(printable('a\rb\u{9B}c\u{202E}d')).toBe(String.raw`a\u000db\u009bc\u202ed`);
    expect(printable('a\u{61C}b')).toBe(String.raw`a\u061cb`);
    expect(printable('scripts.dev: next dev\t→ upwind dev — 日本語')).toBe(
      'scripts.dev: next dev\t→ upwind dev — 日本語',
    );
  });
});
