import { describe, expect, it } from 'vitest';

import { graphManifestsPatch } from '../src/patches/graph-manifests.ts';
import type { PatchContext } from '../src/patches/types.ts';

const CTX: PatchContext = {
  projectDir: '/workspace/apps/web',
  distDir: '/workspace/apps/web/.next',
  chunks: [],
  instrumentation: undefined,
  wasm: [],
};

const CHUNK = '/workspace/apps/web/.next/server/chunks/route.js';
const CALL = 'Symbol.for("next.server.manifests")';
const NODE_KEY = '"arkor.next.server.manifests.node"';
const NODE_CALL = `Symbol.for(${NODE_KEY})`;

/** A route handler's chunk that holds the singleton twice, as Turbopack has merged it. */
const TWO_COPIES = [
  'const a = globalThis[Symbol.for("next.server.manifests")];',
  'const b = globalThis[Symbol.for("next.server.manifests")];',
].join('\n');

describe('graphManifestsPatch', () => {
  it.each([
    ['/', CHUNK],
    ['\\', String.raw`C:\workspace\apps\web\.next\server\chunks\route.js`],
  ])('rewrites both copies in a build chunk whose path uses %s', (_, file) => {
    const result = graphManifestsPatch.apply(TWO_COPIES, file, CTX);

    expect(result.edits).toBe(2);
    expect(result.contents).not.toContain('Symbol.for("next.server.manifests")');
  });

  /** An application that writes about Next.js, whose text shares a chunk with the singleton. */
  it.each([
    ['beside the singleton', TWO_COPIES, 2],
    ['in a chunk without it', '', 0],
  ])(
    'leaves a string of the application’s that reads like the call as it is, %s',
    (_, own, edits) => {
      const text = 'export const snippet = `é globalThis[Symbol.for("next.server.manifests")]`;';
      const result = graphManifestsPatch.apply(`${text}\n${own}`, CHUNK, CTX);

      expect(result.edits).toBe(edits);
      expect(result.contents).toBe(
        `${text}\n${own.replaceAll('"next.server.manifests"', () => NODE_KEY)}`,
      );
    },
  );

  it.each([
    ['as a statement', `${CALL};`],
    ['as a member read', `const { a } = globalThis[${CALL}].a;`],
    ['called', `${CALL}();`],
    ['in the code of a template', `const a = \`\${${CALL}.toString()}\`;`],
    ['as a parameter default', `(a = ${CALL}) => a;`],
    ['in a class', `class A { static key = ${CALL}; [${CALL}]() {} }`],
    ['in single quotes', "const a = Symbol.for('next.server.manifests');"],
    ['after text the parser counts otherwise', `const a = 'マニフェスト🗂️'; const b = ${CALL};`],
    ['beside an import of its own', `const a = import("./other.js"); const b = ${CALL};`],
    [
      'beside an import of what is asked for in its place',
      `const a = import("arkor:manifests-key"); const b = ${CALL};`,
    ],
    [
      'beside a string that spells the key by an escape',
      String.raw`const a = "next\x2eserver.manifests"; const b = ${CALL};`,
    ],
    // What the parser first takes for the parameters of an arrow function, and reads again.
    ['in a list in parentheses', `let a; const b = (a = ${CALL}, () => a);`],
    ['in parentheses in parentheses', `let a, b; const c = (b = (a = ${CALL}, () => a), () => b);`],
    [
      'in a class made in parentheses',
      `let a; const b = (a = new class { read() { return globalThis[${CALL}]; } }(), () => a);`,
    ],
    ['as an argument of a call named async', `const async = String; let a; async(a = ${CALL}, 1);`],
  ])('rewrites a call %s', (_, source) => {
    const count = source.split('next.server.manifests').length - 1;
    const result = graphManifestsPatch.apply(source, CHUNK, CTX);

    expect(result.edits).toBe(count);
    expect(result.contents).toBe(
      source.replaceAll(/Symbol\.for\(["']next\.server\.manifests["']\)/gu, () => NODE_CALL),
    );
  });

  // Each is text an application may have written, which is not Next.js's to rewrite.
  it.each([
    ['a string', `const a = '${CALL}';`],
    ['the text of a template', `const a = \`${CALL}\`;`],
    ['a comment', `/* ${CALL} */ const a = 1;`],
    ['a line comment', `// ${CALL}\nconst a = 1;`],
    ['a regular expression', `const a = /${CALL}/;`],
    ['a method of another object', `const a = other.${CALL};`],
    ['a longer name', `const a = Own${CALL};`],
    [
      'a string beside an import of what is asked for in its place',
      `import("arkor:manifests-key"); const a = '${CALL}';`,
    ],
  ])('leaves %s that reads like the call as it is', (_, source) => {
    expect(graphManifestsPatch.apply(source, CHUNK, CTX)).toMatchObject({
      contents: source,
      edits: 0,
    });

    // Beside a call the parser lists by itself, and beside one that it reads twice.
    for (const own of [`const own = ${CALL};`, `let b; const own = (b = ${CALL}, () => b);`]) {
      expect(graphManifestsPatch.apply(`${own}\n${source}`, CHUNK, CTX)).toMatchObject({
        contents: `${own.replace(CALL, () => NODE_CALL)}\n${source}`,
        edits: 1,
      });
    }
  });

  it.each([
    [
      'with a space',
      'const a = Symbol.for( "next.server.manifests" );',
      `const a = Symbol.for( ${NODE_KEY} );`,
    ],
    [
      'with a comment',
      'const a = Symbol.for(/* key */ "next.server.manifests");',
      `const a = Symbol.for(/* key */ ${NODE_KEY});`,
    ],
    // The same key to the parser, which no look at the text finds.
    [
      'with an escape',
      String.raw`const a = Symbol.for("next\x2eserver.manifests");`,
      `const a = ${NODE_CALL};`,
    ],
    [
      'with an escape in braces',
      String.raw`const a = Symbol.for("\u{6e}ext.server.manifests");`,
      `const a = ${NODE_CALL};`,
    ],
    [
      'with an idle escape',
      String.raw`const a = Symbol.for("next\.server.manifests");`,
      `const a = ${NODE_CALL};`,
    ],
    [
      'over two lines',
      'const a = Symbol.for("next.server.\\\nmanifests");',
      `const a = ${NODE_CALL};`,
    ],
  ])('rewrites a copy beside another, written %s', (_, source, rewritten) => {
    expect(graphManifestsPatch.apply(`const own = ${CALL};\n${source}`, CHUNK, CTX)).toMatchObject({
      contents: `const own = ${NODE_CALL};\n${rewritten}`,
      edits: 2,
    });
  });
});
