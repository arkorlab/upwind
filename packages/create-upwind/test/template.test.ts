import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import path from 'node:path';

import ts from 'typescript';
import { afterEach, describe, expect, it, vi } from 'vitest';

/**
 * The starter page as Next.js renders it, under each `NODE_ENV` a run of the project has: `upwind
 * dev`'s `development`, and the `production` a build — and so a preview or a deployment of it — is
 * made under. `/__upwind` is `upwind dev`'s alone, so only the first may link to it.
 *
 * The page is compiled as Next.js compiles it, with the automatic JSX runtime, against a runtime of
 * the test's own that makes plain objects of elements: what is asserted is which link the page
 * chose, not how React draws it.
 */

const PAGE = path.join(import.meta.dirname, '../templates/default/app/page.tsx');

/** A JSX runtime that keeps each element as its type and props. */
const RUNTIME = `
exports.jsx = (type, props) => ({ type, props });
exports.jsxs = exports.jsx;
exports.Fragment = 'fragment';
`;

const made: string[] = [];

/** Every `href` the tree holds, in order. */
function hrefsOf(node: unknown): string[] {
  if (Array.isArray(node)) {
    return node.flatMap((child) => hrefsOf(child));
  }
  if (typeof node !== 'object' || node === null || !('props' in node)) {
    return [];
  }
  const props = (node as { readonly props: Readonly<Record<string, unknown>> }).props;
  const href = props['href'];
  return [...(typeof href === 'string' ? [href] : []), ...hrefsOf(props['children'])];
}

/** The page's default export rendered with `NODE_ENV` as given, as a tree of plain elements. */
async function renderedUnder(nodeEnv: string): Promise<unknown> {
  vi.stubEnv('NODE_ENV', nodeEnv);
  const dir = await mkdtemp(path.join(tmpdir(), 'create-upwind-page-'));
  made.push(dir);
  const { outputText } = ts.transpileModule(await readFile(PAGE, 'utf8'), {
    compilerOptions: {
      jsx: ts.JsxEmit.ReactJSX,
      jsxImportSource: '.',
      module: ts.ModuleKind.CommonJS,
      target: ts.ScriptTarget.ES2022,
    },
  });
  await writeFile(path.join(dir, 'jsx-runtime.cjs'), RUNTIME);
  // `jsxImportSource: '.'` makes the page require `./jsx-runtime`, which this names as the file above.
  await writeFile(
    path.join(dir, 'page.cjs'),
    outputText.replaceAll('"./jsx-runtime"', '"./jsx-runtime.cjs"'),
  );
  const page = createRequire(path.join(dir, 'index.cjs'))('./page.cjs') as {
    readonly default: () => unknown;
  };
  return page.default();
}

describe('the starter page', () => {
  afterEach(async () => {
    vi.unstubAllEnvs();
    await Promise.all(made.splice(0).map((dir) => rm(dir, { recursive: true, force: true })));
  });

  it('links to /__upwind while `upwind dev` serves it', async () => {
    expect(hrefsOf(await renderedUnder('development'))).toStrictEqual(['/__upwind']);
  });

  it('links to the documentation in a build, where /__upwind is not served', async () => {
    expect(hrefsOf(await renderedUnder('production'))).toStrictEqual([
      'https://www.stayingupwind.com/docs',
    ]);
  });
});
