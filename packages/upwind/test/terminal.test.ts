import { describe, expect, it } from 'vitest';

import { terminal } from '../src/terminal.ts';

const TTY = { isTTY: true, columns: 48 };

describe('interactive output', () => {
  it('measures the URL before adding colour and respects NO_COLOR', () => {
    const address = 'http://127.0.0.1:3000/__upwind';
    const screen = terminal(TTY, { LANG: 'C.UTF-8' });
    const plain = terminal(TTY, { NO_COLOR: '1', LANG: 'ja_JP.UTF-8' });

    expect(screen.heading('upwind dev')).toContain('🐬 ');
    expect(screen.row('Local', address, true)).toContain(`\u{1B}[36m${address}`);
    expect(screen.row('Local', address, true)).not.toContain('\n');
    expect(plain.heading('upwind dev')).toBe('  🐬 upwind dev');
    expect(plain.row('Local', address, true)).toBe(`  Local   ${address}`);
  });

  it('keeps logs and dumb terminals free of decoration even with FORCE_COLOR', () => {
    const force = { FORCE_COLOR: '1' };
    const pipe = terminal({}, force);
    const dumb = terminal(TTY, { ...force, TERM: 'dumb' });
    const ci = terminal(TTY, { ...force, CI: 'true' });

    for (const screen of [pipe, dumb, ci]) {
      expect(screen.interactive).toBe(false);
      expect(screen.heading('upwind dev')).toBe('  upwind dev');
    }
  });

  it('respects the effective terminal character encoding', () => {
    expect(terminal(TTY, { LC_ALL: 'C', LANG: 'ja_JP.UTF-8' }).mark).toBe('');
    expect(terminal(TTY, { LC_CTYPE: 'en_US.ASCII' }).mark).toBe('');
    expect(terminal(TTY, { LC_ALL: 'C.utf8', LANG: 'C' }).mark).toBe('🐬 ');
  });
});
