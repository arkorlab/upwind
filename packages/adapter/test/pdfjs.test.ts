import { describe, expect, it } from 'vitest';

import { pdfjsPlugin } from '../src/pdfjs.ts';
import { projectWith } from './packages.ts';

const LIBRARY = 'node_modules/pdfjs-dist/build/pdf.mjs';

describe('the matrix pdf.js makes as it is loaded', () => {
  it.each([
    ['as it is published', 'const FULL = 1; const SCALE_MATRIX = new DOMMatrix();'],
    ['minified', 'const FULL=1,SCALE_MATRIX=new DOMMatrix,EMPTY=new Float32Array(0);'],
  ])('is not made where there is none, %s', async (_title, declaration) => {
    await using project = await projectWith({
      [LIBRARY]: `${declaration}
      export const text = 'the text of a PDF';
      export const draw = () => [SCALE_MATRIX, FULL];`,
    });
    const { exports } = await project.bundle(LIBRARY, [pdfjsPlugin()]);

    expect(() => project.load(LIBRARY)).toThrow('DOMMatrix is not defined');
    expect((exports as { text: string }).text).toBe('the text of a PDF');
  });

  it.each([
    ['a class of its own', 'class DOMMatrix { a = 1; }'],
    ['one it imports', "import { DOMMatrix } from './matrix.mjs';"],
  ])('is made of %s, where the module has one', async (_title, declaration) => {
    await using project = await projectWith({
      [LIBRARY]: `${declaration}
      const SCALE_MATRIX = new DOMMatrix();
      export const scale = () => SCALE_MATRIX.a;`,
      'node_modules/pdfjs-dist/build/matrix.mjs': 'export class DOMMatrix { a = 1; }',
    });
    const { exports } = await project.bundle(LIBRARY, [pdfjsPlugin()]);

    expect((exports as { scale(): unknown }).scale()).toBe(1);
  });

  it('is left to say that there is none where something is drawn', async () => {
    await using project = await projectWith({
      [LIBRARY]: 'export const draw = () => { const matrix = new DOMMatrix(); return matrix; };',
    });
    const { exports } = await project.bundle(LIBRARY, [pdfjsPlugin()]);

    expect(() => (exports as { draw(): unknown }).draw()).toThrow('DOMMatrix is not defined');
  });
});
