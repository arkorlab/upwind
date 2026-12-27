import { describe, expect, it } from 'vitest';

import { COMMANDS } from '../../src/commands.ts';
import { renderHelp } from '../../src/help.ts';
import { colorFor, type HelpPage, renderPage, widthFor, wrap } from '../../src/help/render.ts';

/**
 * How a help page is laid out: in the terminal's width, its tables aligned and wrapped under
 * themselves, its examples lines that run as they are copied, and colour only where someone reads
 * it.
 */

const TTY = { isTTY: true };
const PIPE = { isTTY: false };
const ESCAPE = '\u{1B}[';

const PAGE: HelpPage = {
  description: 'Do a thing.',
  usage: ['thing [options]'],
  examples: [{ term: 'thing --fast', description: 'Do it fast' }],
  sections: [
    {
      title: 'Options',
      rows: [
        { term: '--fast', description: 'Do it fast', note: 'default: off' },
        { term: '--slow', description: 'Take every word of a long description in its stride' },
      ],
    },
    { title: 'Empty', rows: [] },
  ],
  footer: ['Docs: https://example.com'],
};

describe('colour', () => {
  it('is on in a terminal, and off in a pipe', () => {
    expect(colorFor(TTY, {})).toBe(true);
    expect(colorFor(PIPE, {})).toBe(false);
  });

  it('is off wherever NO_COLOR is set, in a dumb terminal and in CI', () => {
    expect(colorFor(TTY, { NO_COLOR: '1' })).toBe(false);
    expect(colorFor(TTY, { TERM: 'dumb' })).toBe(false);
    expect(colorFor(TTY, { CI: 'true' })).toBe(false);
    expect(colorFor(TTY, { GITHUB_ACTIONS: 'true' })).toBe(false);
  });

  it('is on where FORCE_COLOR asks for it, unless NO_COLOR is set too', () => {
    expect(colorFor(PIPE, { FORCE_COLOR: '1' })).toBe(true);
    expect(colorFor(TTY, { FORCE_COLOR: '0' })).toBe(false);
    expect(colorFor(PIPE, { FORCE_COLOR: '1', NO_COLOR: '1' })).toBe(false);
    // An empty NO_COLOR is not set, as its definition says.
    expect(colorFor(TTY, { NO_COLOR: '' })).toBe(true);
  });

  it('marks the page’s parts and nothing else: without it, the page reads the same', () => {
    const colored = renderPage(PAGE, { color: true, width: 80 });
    const plain = renderPage(PAGE, { color: false, width: 80 });

    expect(colored).toContain(ESCAPE);
    expect(plain).not.toContain(ESCAPE);
    // eslint-disable-next-line no-control-regex -- the escapes are what is being taken out
    expect(colored.replaceAll(/\u{1B}\[\d+m/gu, '')).toBe(plain);
  });
});

describe('width', () => {
  it('is the terminal’s, within reason, and 80 anywhere else', () => {
    expect(widthFor({ isTTY: true, columns: 120 })).toBe(100);
    expect(widthFor({ isTTY: true, columns: 72 })).toBe(72);
    expect(widthFor({ isTTY: true, columns: 20 })).toBe(40);
    expect(widthFor({ isTTY: false, columns: 200 })).toBe(80);
  });

  it('wraps words, and gives a word wider than the line a line alone', () => {
    expect(wrap('one two three', 7)).toStrictEqual(['one two', 'three']);
    expect(wrap('https://example.com/long', 5)).toStrictEqual(['https://example.com/long']);
    expect(wrap('', 10)).toStrictEqual(['']);
  });

  it('holds every page in the width given, its descriptions wrapped under themselves', () => {
    for (const width of [40, 60, 80, 100]) {
      for (const name of [undefined, ...COMMANDS.map((command) => command.name)]) {
        const lines = renderHelp(name, { color: false, width }).split('\n');

        expect(
          lines.filter((line) => line.length > width && !line.includes('https://')),
        ).toStrictEqual([]);
      }
    }

    const narrow = renderPage(PAGE, { color: false, width: 40 }).split('\n');

    expect(narrow).toContain('  --slow  Take every word of a long');
    expect(narrow).toContain('          description in its stride');
  });

  it('gives every option a line of its own at 80 columns', () => {
    for (const command of COMMANDS) {
      const lines = renderHelp(command.name, { color: false, width: 80 }).split('\n');
      // An option's line followed by one indented past its term is an option that wrapped.
      const continued = lines.filter(
        (line, index) =>
          /^ {2}(?:-\w, | {4})?--/u.test(line) && /^ {6,}[^\s-]/u.test(lines[index + 1] ?? ''),
      );

      expect({ command: command.name, continued }).toStrictEqual({
        command: command.name,
        continued: [],
      });
    }
  });
});

describe('layout', () => {
  it('goes description, usage, examples, options, and leaves out a group with nothing in it', () => {
    const lines = renderPage(PAGE, { color: false, width: 80 }).split('\n');

    expect(lines.slice(0, 7)).toStrictEqual([
      'Do a thing.',
      '',
      'Usage',
      '  thing [options]',
      '',
      'Examples',
      '  thing --fast  # Do it fast',
    ]);
    expect(lines.indexOf('Options')).toBeGreaterThan(lines.indexOf('Examples'));
    expect(lines).not.toContain('Empty');
    expect(lines.at(-2)).toBe('Docs: https://example.com');
  });

  it('writes each example as a line that runs as it is copied, its comment above it where narrow', () => {
    const narrow = renderPage(PAGE, { color: false, width: 20 }).split('\n');
    const examples = narrow.slice(narrow.indexOf('Examples') + 1, narrow.indexOf('Examples') + 3);

    expect(examples).toStrictEqual(['  # Do it fast', '  thing --fast']);
  });

  it('says an option’s default after what it does', () => {
    expect(renderPage(PAGE, { color: false, width: 80 })).toContain(
      '  --fast  Do it fast (default: off)',
    );
  });
});
