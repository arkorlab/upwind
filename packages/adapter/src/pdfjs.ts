import type { Program } from '@oxc-project/types';
import type { Plugin } from 'rolldown';

import { parseChunk } from './chunk-ast.ts';
import { identifier } from './native-ast.ts';
import { edited } from './package-loads.ts';

/** Where a module makes a `DOMMatrix` for a variable of its own as it is loaded. */
function matricesAtStart(program: Program): number[] {
  return program.body.flatMap((statement) => {
    if (statement.type !== 'VariableDeclaration') return [];
    return statement.declarations.flatMap(({ init }) =>
      init?.type === 'NewExpression' && identifier(init.callee, 'DOMMatrix') ? [init.start] : [],
    );
  });
}

/**
 * pdf.js, where nothing draws. It reads the text of a PDF without a canvas, and its releases before 6,
 * one of which `pdf-parse` has, make a `DOMMatrix` to draw with as they are loaded: the browser's, or
 * the one `@napi-rs/canvas` brings to Node.js with its native addon.
 */
export function pdfjsPlugin(): Plugin {
  return {
    name: 'upwind-pdfjs',
    transform: {
      filter: { id: /[\\/]node_modules[\\/]/u, code: 'new DOMMatrix', moduleType: ['js'] },
      handler(code) {
        const edits = matricesAtStart(parseChunk(code)).map((start) => {
          return {
            start,
            end: start,
            text: 'globalThis.DOMMatrix&&',
          };
        });
        return edits.length === 0 ? null : { code: edited(code, edits) };
      },
    },
  };
}
