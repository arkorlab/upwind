import path from 'node:path';

import { jsLiteral } from '../codegen.ts';
import { dynamicLoadsOf } from '../dynamic-loads.ts';
import { isUnder } from '../fs.ts';
import { occurrencesOf, type Patch, Rewrite } from './types.ts';

/** Webpack's Node chunk loader resolves a computed file at request time. A Function can
 * require only the server modules it bundled, so give Rolldown each literal import from
 * this Function's Next.js traces. Webpack still chooses the filename and installs its chunk.
 */
const NAME = 'webpack-runtime';
const LOAD =
  /\brequire\(\s*(["'])\.\/chunks\/\1\s*\+\s*(?<filename>[\w$]+\.u\(\s*[\w$]+\s*\))\s*\)/gu;

export const webpackRuntimePatch: Patch = {
  name: NAME,
  target: /\/server\/webpack(?:-api)?-runtime\.js$/u,
  matchesFile(file, ctx) {
    const server = path.join(ctx.distDir, 'server');
    return ctx.bundler === 'webpack' && path.relative(server, path.dirname(file)) === '';
  },
  reaches: ['build-output'],
  apply(source, file, ctx) {
    // Webpack can omit the loader in a runtime that needs only its initial chunks.
    // Other entries in the same Function may still have traced chunks of their own.
    if (occurrencesOf(source, LOAD) === 0 && dynamicLoadsOf(file, source).length === 0) {
      return { contents: source, edits: 0, notes: [] };
    }
    const chunkDir = path.join(ctx.distDir, 'server', 'chunks');
    const cases = ctx.chunks
      .filter((chunk) => isUnder(chunkDir, chunk))
      .map((chunk) => {
        const name = path.relative(chunkDir, chunk).split(path.sep).join('/');
        return `    case ${jsLiteral(name)}: return require(${jsLiteral(ctx.copies?.get(chunk) ?? chunk)});`;
      });
    const result = new Rewrite(NAME, file, source)
      .expand(LOAD, '__upwindRequireWebpackChunk($<filename>)', 1, 'the Node chunk loader')
      .append(
        [
          '',
          'function __upwindRequireWebpackChunk(filename) {',
          '  switch (filename) {',
          ...cases,
          '  }',
          "  throw new Error('unknown Webpack server chunk ' + filename);",
          '}',
          '',
        ].join('\n'),
      );
    return {
      contents: result.contents,
      edits: result.edits,
      notes: [`chunk table: ${cases.length} entries`],
    };
  },
};
