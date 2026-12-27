import type { Program } from '@oxc-project/types';
import type { Plugin } from 'rolldown';

import { parseModule } from './chunk-ast.ts';
import { edited } from './module-edits.ts';
import { identifier, nativeBindings } from './native-ast.ts';

/**
 * Where a module makes a `DOMMatrix` of the platform's for a variable of its own as it is loaded. A
 * module that has a class of that name, its own or one it imports, needs none of the platform's.
 */
function matricesAtStart(program: Program): number[] {
  const bindings = nativeBindings(program);
  return program.body.flatMap((statement) => {
    if (statement.type !== 'VariableDeclaration') return [];
    return statement.declarations.flatMap(({ init }) => {
      return init?.type === 'NewExpression' &&
        identifier(init.callee, 'DOMMatrix') &&
        bindings.lookup(init.callee, 'DOMMatrix') === undefined
        ? [init.start]
        : [];
    });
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
        const edits = matricesAtStart(parseModule(code)).map((start) => {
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
