import { encode, type SourceMapMappings } from '@jridgewell/sourcemap-codec';
import {
  type EncodedSourceMap,
  encodedMap,
  FlattenMap,
  originalPositionFor,
  TraceMap,
} from '@jridgewell/trace-mapping';
import { describe, expect, it } from 'vitest';

import type { Piece } from '../src/compiled-files.ts';
import { composedMap } from '../src/composed-map.ts';

/** The map of the module `app.cjs` written in `pieces`, as whoever reads the file has it. */
function composed(pieces: readonly Piece[]): EncodedSourceMap {
  return JSON.parse(composedMap(pieces, 'app.cjs')?.join('') ?? 'null') as EncodedSourceMap;
}

/** The same map as an index map has it, flattened by the package that reads a Function's maps. */
function flattened(pieces: readonly Piece[]): string {
  let text = '';
  const sections = pieces.flatMap((piece) => {
    const lines = text.split('\n');
    const offset = { line: lines.length - 1, column: lines.at(-1)?.length ?? 0 };
    text += piece.text;
    return piece.map === undefined
      ? []
      : [{ offset, map: JSON.parse(piece.map) as EncodedSourceMap }];
  });
  return JSON.stringify(encodedMap(new FlattenMap({ version: 3, file: 'app.cjs', sections })));
}

/** A piece whose map is of `mappings`, by their numbers in full, and of `lists`. */
function mapped(
  text: string,
  mappings: SourceMapMappings,
  lists: Partial<Omit<EncodedSourceMap, 'mappings'>> = {},
): Piece {
  const map = { version: 3, names: [], sources: ['only.js'], ...lists, mappings: encode(mappings) };
  return { text, map: JSON.stringify(map) };
}

describe('the map of a module written in pieces', () => {
  it('leads from each piece to its own source, wherever on a line the piece begins', () => {
    const lines: SourceMapMappings = [
      [
        [0, 0, 0, 0],
        [4, 0, 0, 4],
      ],
      [[0, 0, 1, 0]],
    ];
    const pieces = [
      { text: 'const files=[(()=>{' },
      mapped('one();\nmore();', lines, { sources: ['one.js'] }),
      { text: '}),(()=>{' },
      mapped('two();\n', lines, { sources: ['two.js'] }),
      { text: '})];' },
    ];
    const map = new TraceMap(composed(pieces));
    const text = pieces.map((piece) => piece.text).join('');
    const placeOf = (needle: string) => {
      const before = text.slice(0, text.indexOf(needle)).split('\n');
      const at = { line: before.length, column: before.at(-1)?.length ?? 0 };
      const { source, line, column } = originalPositionFor(map, at);
      return [source, line, column];
    };

    expect(placeOf('one()')).toStrictEqual(['one.js', 1, 0]);
    expect(placeOf('more()')).toStrictEqual(['one.js', 2, 0]);
    expect(placeOf('two()')).toStrictEqual(['two.js', 1, 0]);
  });

  it('says what an index map of the pieces does', () => {
    const pieces = [
      { text: '"use strict";const files=[' },
      // Two sources, of which the second is named first, and the later mapping goes back in it.
      mapped(
        'first(alpha,beta);second();',
        [[[0, 1, 700, 12, 1], [6, 1, 3, 40, 0], [12, 0, 90_000, 2], [18], [19, 1, 0, 0, 1]]],
        {
          names: ['alpha', 'beta "quoted"'],
          sources: ['../src/a.js', '../src/b.js'],
          sourcesContent: ['const a = "日本語";\n', null],
          ignoreList: [1],
        },
      ),
      { text: ',' },
      // Begins on a line of its own, and has one with nothing on it, and no names or contents.
      mapped('\nthird();\n\nfourth()', [[], [[0, 0, 5, 5]], [], [[2, 0, 2, 9]]]),
      // Nothing of it leads anywhere.
      mapped('/*fifth*/', [], { sources: [] }),
      mapped('sixth()', [[[0], [3], [5, 0, 1, 1, 0]]], { names: ['six'], sourcesContent: ['6'] }),
      { text: '\n\n' },
      mapped('seventh()', [[[3, 0, 0, 3]]], { ignoreList: [0] }),
      { text: '];\n' },
    ];

    expect(composed(pieces)).toStrictEqual(JSON.parse(flattened(pieces)));
  });

  it('says nothing of a line break that a text was trimmed of', () => {
    const pieces = [
      mapped('one()', [[[0, 0, 0, 0]], [[0, 0, 1, 0]]]),
      { text: ';' },
      mapped('two()', [[[0, 0, 0, 0]], []]),
      mapped('three()', [[[0, 0, 0, 0]]]),
    ];

    expect(composed(pieces).mappings).toBe(
      encode([
        [
          [0, 0, 0, 0],
          [6, 1, 0, 0],
          [11, 2, 0, 0],
        ],
      ]),
    );
  });

  it('is the map of the one piece it is written in, or none where no piece has one', () => {
    const only = mapped('one();', [[[0, 0, 0, 0]]]);

    expect(composedMap([only], 'app.cjs')).toStrictEqual([only.map]);
    expect(composedMap([{ text: 'one();' }], 'app.cjs')).toBeUndefined();
    expect(composedMap([{ text: 'one();' }, { text: 'two();' }], 'app.cjs')).toBeUndefined();
  });
});
